import { describe, it, expect, afterEach } from 'vitest'
import { DERIVATION_VERSION, insertSample, schema } from '@haelan/core'
import { RECOVERY_HARVEST_EVENT_KIND } from '@haelan/core/recovery-index'
import { sourceNamer } from '../src/routes/v1/shared.ts'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

async function get(h: Harness, token: string, path: string) {
  return h.app.inject({
    method: 'GET',
    url: `/api/v1/p/p1${path}`,
    headers: { authorization: `Bearer ${token}` },
  })
}

describe('GET /api/v1/p/:personId/glance', () => {
  it('answers the glance for the person\'s own today, in their own zone', async () => {
    harness = await withServer()
    // 23:30 UTC on 19 August is already 20 August in Europe/Amsterdam, every harness person's zone.
    // Set before signIn so the session's own expiry is stamped from the same instant the request
    // below runs at, rather than from the harness's default clock thirty-plus days earlier.
    harness.clock.nowMs = Date.parse('2026-08-19T23:30:00Z')
    const token = await harness.signIn()
    const reply = await get(harness, token, '/glance')
    expect(reply.statusCode).toBe(200)
    const body = reply.json()
    expect(body.today).toBe('2026-08-20')
    expect(body).toHaveProperty('recovery.index')
    expect(body).toHaveProperty('day.steps')
    expect(body).toHaveProperty('week')
    expect(body.week).toEqual({ steps: null, activeMinutes: null, asleep: null })
  })

  // The route rebuilds `day` to round its figures, and a rebuild that named its fields one by one
  // would drop any it did not know about. Today's workouts have nothing to round and must survive.
  it('carries today\'s workouts through, merged across the sources that recorded them', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T10:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    for (const id of ['google', 'phone']) {
      db.insert(schema.sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
    }
    const startMs = Date.parse('2026-08-20T06:00:00Z')
    for (const [id, sourceId] of [['google-run', 'google'], ['phone-run', 'phone']] as const) {
      db.insert(schema.sessions).values({
        id, personId: 'p1', sourceId, kind: 'exercise', externalId: id,
        startMs, startOffsetMinutes: 120, endMs: startMs + 30 * 60_000, endOffsetMinutes: 120,
        localDate: '2026-08-20', attrs: JSON.stringify({ exerciseType: 'RUNNING' }), rawPayloadId: null,
      }).run()
    }

    const body = (await get(harness, token, '/glance')).json()
    expect(body.day.workouts.map((w: { id: string, alternateIds: string[] }) => [w.id, w.alternateIds]))
      .toEqual([['google-run', ['phone-run']]])
  })

  it('answers 304 to a repeat request carrying the first one\'s ETag, a minute later', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const first = await get(harness, token, '/glance')
    expect(first.statusCode).toBe(200)
    // A minute on, same day, same rows. Moving the clock is the point: anything time-of-request
    // in the hashed body would change the ETag, and the harness clock otherwise stands still.
    harness.clock.nowMs += 60_000
    const again = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/glance',
      headers: { authorization: `Bearer ${token}`, 'if-none-match': first.headers.etag as string },
    })
    expect(again.statusCode).toBe(304)
  })

  it('sends what is worth noting, rounded as its metric prints, and nothing for a person without data', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    expect((await get(harness, token, '/glance')).json().worthNoting).toEqual([])

    const db = harness.app.haelan.instance.db
    const daily = (metric: string, daysAgo: number, value: number) => db.insert(schema.daily).values({
      personId: 'p1', localDate: new Date(Date.parse('2026-08-20T00:00:00Z') - daysAgo * 86_400_000).toISOString().slice(0, 10),
      metric, agg: 'last', source: 'merged', value, coverage: 1, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    for (let i = 1; i <= 60; i += 1) daily('sleep_temperature', i, 33.5)
    daily('sleep_temperature', 0, 34.5678)
    daily('weight', 9, 84_000)
    daily('weight', 0, 84_049.96)

    const reply = await get(harness, token, '/glance')
    expect(reply.json().worthNoting).toEqual([
      { kind: 'vital', metric: 'sleep_temperature', value: 34.6, standing: 'above' },
      { kind: 'weight', value: 84_050, direction: null, gapDays: 9 },
    ])
    const again = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/glance',
      headers: { authorization: `Bearer ${token}`, 'if-none-match': reply.headers.etag as string },
    })
    expect(again.statusCode).toBe(304)
  })

  it('rounds every figure to its metric\'s catalogue precision, as /series and /intraday do', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    const row = (metric: string, localDate: string, value: number) => db.insert(schema.daily).values({
      personId: 'p1', localDate, metric, agg: 'sum', source: 'merged', value, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    // Sixty days alternating 1000.4 and 2000.9: a centre of 1500.65 and a fractional spread, so
    // the band's three numbers all arrive unrounded unless the route rounds them.
    for (let i = 0; i < 60; i += 1) {
      const localDate = new Date(Date.parse('2026-08-19T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      row('steps', localDate, i % 2 === 0 ? 1000.4 : 2000.9)
    }
    row('steps', '2026-08-20', 1234.6)
    row('active_minutes_light', '2026-08-20', 12.7)
    insertSample(db, {
      personId: 'p1', sourceId: 'w1', metric: 'heart_rate', utcMs: Date.parse('2026-08-20T07:30:00Z'),
      tzOffsetMinutes: 120, agg: 'mean', value: 64.4,
    })
    const body = (await get(harness, token, '/glance')).json()
    const { steps } = body.day
    expect(steps.value).toBe(1235)
    for (const n of [steps.baseline.center, steps.baseline.low, steps.baseline.high]) expect(Number.isInteger(n)).toBe(true)
    expect(steps.strip.at(-2).value).toBe(1000)
    expect(body.day.activeMinutes.value).toBe(13)
    expect(body.day.heartRate.points[0].mean).toBe(64)
  })

  // roundFigure rebuilds each strip day to round its value; a rebuild that named only `value`
  // would silently drop `standing`. roundGlance also rebuilds `recovery.restingHeartRate` through
  // `roundFigure`, so its own `standing` must survive the same way, not merely by luck of `...figure`.
  it('carries a strip day\'s standing through the route\'s rounding, and the recovery figure\'s own standing', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    const row = (metric: string, agg: string, localDate: string, value: number) => db.insert(schema.daily).values({
      personId: 'p1', localDate, metric, agg, source: 'merged', value, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    for (let i = 0; i < 60; i += 1) {
      const localDate = new Date(Date.parse('2026-08-19T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      if (localDate === '2026-08-18') continue
      row('steps', 'sum', localDate, 8000)
      row('resting_heart_rate', 'last', localDate, 55 + (i % 3))
    }
    // A day pushed above the steps band; today's resting heart rate back within its own.
    row('steps', 'sum', '2026-08-18', 20000)
    row('steps', 'sum', '2026-08-20', 8000)
    row('resting_heart_rate', 'last', '2026-08-20', 56)
    const body = (await get(harness, token, '/glance')).json()
    const stepsStrip = body.day.steps.strip as Array<{ localDate: string, standing: string | null }>
    expect(stepsStrip.find((d) => d.localDate === '2026-08-18')?.standing).toBe('above')
    expect(body.recovery.restingHeartRate.standing).toBe('within')
  })

  // Task 19a, item 3: standing is computed in core on unrounded numbers, but the route rounds the
  // band it sends; a value that only clears an unrounded high must not disagree with the rounded
  // band the reader is actually shown once both round to the same whole number.
  it('recomputes standing from the rounded numbers, so a value just above an unrounded high comes back within once both round the same', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    const row = (localDate: string, value: number) => db.insert(schema.daily).values({
      personId: 'p1', localDate, metric: 'resting_heart_rate', agg: 'last', source: 'merged', value, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    // Sixty days at 59.6: an unrounded high of 59.6 (spread 0), which rounds to 60. Today's 59.8 is
    // unrounded-above that high, but also rounds to 60 - the standing must follow the rounded pair.
    for (let i = 0; i < 60; i += 1) {
      const localDate = new Date(Date.parse('2026-08-19T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      row(localDate, 59.6)
    }
    row('2026-08-20', 59.8)
    const body = (await get(harness, token, '/glance')).json()
    expect(body.recovery.restingHeartRate.value).toBe(60)
    expect(body.recovery.restingHeartRate.baseline.high).toBe(60)
    expect(body.recovery.restingHeartRate.standing).toBe('within')
    // `judged` follows the rounded standing too: core judged the unrounded 59.8 worse (above, and a
    // higher resting heart rate is worse), and a red dot beside "within your usual" is the mismatch
    // the per-day judgement exists to prevent. The strip's last day is the figure's own.
    expect(body.recovery.restingHeartRate.judged).toBeNull()
    expect(body.recovery.restingHeartRate.strip.at(-1).judged).toBeNull()
  })

  // Each strip day carries its judgement (the metric's direction over its standing), through the
  // route's rounding, so a dot can take the verdict line's colour rather than a colour of its own.
  it('judges each strip day and each figure by its metric\'s direction', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    const row = (metric: string, agg: string, localDate: string, value: number) => db.insert(schema.daily).values({
      personId: 'p1', localDate, metric, agg, source: 'merged', value, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    for (let i = 0; i < 60; i += 1) {
      const localDate = new Date(Date.parse('2026-08-19T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      if (localDate === '2026-08-18' || localDate === '2026-08-17') continue
      row('steps', 'sum', localDate, 8000 + (i % 3) * 100)
      row('resting_heart_rate', 'last', localDate, 55 + (i % 3))
    }
    row('steps', 'sum', '2026-08-18', 20000)
    row('steps', 'sum', '2026-08-17', 8100)
    row('resting_heart_rate', 'last', '2026-08-18', 70)
    row('resting_heart_rate', 'last', '2026-08-20', 70)
    const body = (await get(harness, token, '/glance')).json()
    const judgedOn = (strip: Array<{ localDate: string, judged: string | null }>, date: string) => strip.find((d) => d.localDate === date)?.judged
    expect(judgedOn(body.day.steps.strip, '2026-08-18')).toBe('better')
    expect(judgedOn(body.day.steps.strip, '2026-08-17')).toBeNull()
    expect(judgedOn(body.recovery.restingHeartRate.strip, '2026-08-18')).toBe('worse')
    expect(body.recovery.restingHeartRate.judged).toBe('worse')
  })

  it('carries a steps pace once today has a step sample, rounded to a whole step', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    // 06:00Z at +02:00 is 08:00 local, before today's 09:00-local cutoff (07:00Z at +02:00), so
    // every baseline day's reading actually reaches the band - at 09:00Z it would land at 11:00
    // local, after the cutoff, and be excluded from every day's sum, leaving a vacuous band of
    // zeros that Number.isInteger passes on even with the route's rounding deleted.
    for (let i = 0; i < 60; i += 1) {
      const localDate = new Date(Date.parse('2026-08-19T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      insertSample(db, { personId: 'p1', sourceId: 'w1', metric: 'steps', utcMs: Date.parse(`${localDate}T06:00:00Z`), tzOffsetMinutes: 120, value: 1000.4 })
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'steps', agg: 'sum', source: 'merged', value: 1000.4, coverage: 1, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }
    insertSample(db, { personId: 'p1', sourceId: 'w1', metric: 'steps', utcMs: Date.parse('2026-08-20T07:00:00Z'), tzOffsetMinutes: 120, value: 500 })
    db.insert(schema.daily).values({
      personId: 'p1', localDate: '2026-08-20', metric: 'steps', agg: 'sum', source: 'merged', value: 500, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    const body = (await get(harness, token, '/glance')).json()
    expect(body.day.stepsPace).not.toBeNull()
    // Every baseline day's own 1000.4 reaches the band unrounded; 1000 is what the route's own
    // rounding at 'steps' precision must produce, not merely "some integer".
    expect(body.day.stepsPace.center).toBe(1000)
  })

  it('answers 304 to a repeat request carrying the first one\'s ETag, once a steps pace is present', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    // 06:00Z at +02:00 is 08:00 local, before today's 09:00-local cutoff, so every baseline day's
    // reading reaches the band. Today's own sample is later, so its pace has something to compare.
    for (let i = 0; i < 60; i += 1) {
      const localDate = new Date(Date.parse('2026-08-19T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      insertSample(db, { personId: 'p1', sourceId: 'w1', metric: 'steps', utcMs: Date.parse(`${localDate}T06:00:00Z`), tzOffsetMinutes: 120, value: 1000 })
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'steps', agg: 'sum', source: 'merged', value: 1000, coverage: 1, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }
    insertSample(db, { personId: 'p1', sourceId: 'w1', metric: 'steps', utcMs: Date.parse('2026-08-20T07:00:00Z'), tzOffsetMinutes: 120, value: 500 })
    db.insert(schema.daily).values({
      personId: 'p1', localDate: '2026-08-20', metric: 'steps', agg: 'sum', source: 'merged', value: 500, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    const first = await get(harness, token, '/glance')
    expect(first.statusCode).toBe(200)
    expect(first.json().day.stepsPace).not.toBeNull()
    harness.clock.nowMs += 60_000
    const again = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/glance',
      headers: { authorization: `Bearer ${token}`, 'if-none-match': first.headers.etag as string },
    })
    expect(again.statusCode).toBe(304)
  })

  it('names a stale source that fed the figure before it went quiet, by the name the person gave it', async () => {
    harness = await withServer()
    // Set before signIn for the same reason the first case does.
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'FITBIT', kind: 'device', createdAtMs: 0 }).run()
    db.insert(schema.sources).values({ id: 'ph', personId: 'p1', externalId: 'ph', displayName: 'Phone', kind: 'device', createdAtMs: 0 }).run()
    harness.app.haelan.instance.sourceAliases.put({ personId: 'p1', sourceId: 'w1', alias: 'My watch', nowMs: harness.clock.nowMs })
    const row = (localDate: string, source: string, sourceMix: string | null) => db.insert(schema.daily).values({
      personId: 'p1', localDate, metric: 'steps', agg: 'sum', source, value: 1000, coverage: 1, sourceMix,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    const mix = (...ids: string[]) => JSON.stringify(ids.map((source) => ({ source, share: 1 / ids.length })))
    // The shape derivation writes when a device stops: the watch and the phone both report through
    // July, and each day's merged row names both; from August on only the phone reports, and the
    // merged rows name only it. Nothing in the last week mentions the watch.
    //
    // The watch also measures heart rate and the phone does not. Without that the phone would
    // carry on with everything the watch reported, which is a renamed device rather than a dead
    // one, and no card warns about it (core's sourceActivity.ts, `continuedElsewhere`).
    for (let d = 1; d <= 31; d += 1) {
      const localDate = `2026-07-${String(d).padStart(2, '0')}`
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'heart_rate', agg: 'mean', source: 'w1', value: 60, coverage: 1, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
      row(localDate, 'w1', null)
      row(localDate, 'ph', null)
      row(localDate, 'merged', mix('w1', 'ph'))
    }
    for (let d = 1; d <= 20; d += 1) {
      const localDate = `2026-08-${String(d).padStart(2, '0')}`
      row(localDate, 'ph', null)
      row(localDate, 'merged', mix('ph'))
    }
    const body = (await get(harness, token, '/glance')).json()
    // Exactly the watch: the phone fed the same figure and is still reporting.
    expect(body.day.steps.staleSources).toEqual([expect.objectContaining({ sourceId: 'w1', name: 'My watch' })])
  })
})

// Task 4 (M9c: day navigation): `?day=` asks for a finished day instead of today. today is
// 2026-08-20 throughout (08:00Z is 10:00 in Europe/Amsterdam); steps is seeded every day from
// 2026-08-01 (the first day with data) through 2026-08-19, except 2026-08-10, a deliberate gap
// the 404 case below reads back through `nearest`.
describe('GET /api/v1/p/:personId/glance?day=', () => {
  const FIRST_DAY = '2026-08-01'
  const GAP_DAY = '2026-08-10'

  async function seedDays(h: Harness): Promise<void> {
    const db = h.app.haelan.instance.db
    for (let d = 1; d <= 19; d += 1) {
      const localDate = `2026-08-${String(d).padStart(2, '0')}`
      if (localDate === GAP_DAY) continue
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'steps', agg: 'sum', source: 'merged', value: 8000, coverage: 1, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }
  }

  it('answers a past day with data as a finished day, today naming that day', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const reply = await get(harness, token, '/glance?day=2026-08-18')
    expect(reply.statusCode).toBe(200)
    const body = reply.json()
    expect(body.finished).toBe(true)
    expect(body.today).toBe('2026-08-18')
    expect(body.nav).toEqual({ previous: '2026-08-17', next: '2026-08-19' })
  })

  it('leaves today unfinished when no day is given', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const body = (await get(harness, token, '/glance')).json()
    expect(body.finished).toBe(false)
    expect(body.today).toBe('2026-08-20')
  })

  it('refuses a day in the future', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const reply = await get(harness, token, '/glance?day=2026-08-21')
    expect(reply.statusCode).toBe(400)
    expect(reply.json()).toMatchObject({ error: { kind: 'config' } })
  })

  it('refuses a day before the first day with data', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const reply = await get(harness, token, `/glance?day=2026-07-31`)
    expect(reply.statusCode).toBe(400)
    expect(reply.json()).toMatchObject({ error: { kind: 'config' } })
  })

  it.each(['2026-9-1', 'abc'])('refuses a malformed day %s', async (day) => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const reply = await get(harness, token, `/glance?day=${day}`)
    expect(reply.statusCode).toBe(400)
  })

  it('answers 404 with the nearest earlier day when the requested day is a gap', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const reply = await get(harness, token, `/glance?day=${GAP_DAY}`)
    expect(reply.statusCode).toBe(404)
    expect(reply.json()).toEqual({ nearest: '2026-08-09' })
  })

  it('answers 304 to a repeat request for a finished day, carrying the first one\'s ETag', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const first = await get(harness, token, '/glance?day=2026-08-18')
    expect(first.statusCode).toBe(200)
    const again = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/glance?day=2026-08-18',
      headers: { authorization: `Bearer ${token}`, 'if-none-match': first.headers.etag as string },
    })
    expect(again.statusCode).toBe(304)
  })

  it('judges a finished day\'s whole-day steps against the whole-day baseline, with no pace', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const body = (await get(harness, token, '/glance?day=2026-08-18')).json()
    expect(body.day.stepsPace).toBeNull()
    expect(body.day.steps.value).toBe(8000)
    expect(body.day.steps.partial).toBe(false)
  })

  // FIRST_DAY itself always has data (it is defined as the earliest day that does), so this proves
  // the gate compares against it rather than merely refusing everything before today.
  it('allows the first day with data itself', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    await seedDays(harness)
    const reply = await get(harness, token, `/glance?day=${FIRST_DAY}`)
    expect(reply.statusCode).toBe(200)
    expect(reply.json().finished).toBe(true)
  })
})

// M9c: the day's log rides on the glance only for a person who turned quick logging on, so a
// client never needs a second read to know whether to show the button. Absent, not null, when off.
describe('log on the glance', () => {
  it('carries no log key while the switch is off', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const body = (await get(harness, token, '/glance')).json()
    expect('log' in body).toBe(false)
  })

  it("carries today's log, with the seed presets and no mood yet, once the switch is on; a saved mood moves the etag", async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    harness.app.haelan.stores.people.setQuickLogEnabled('p1', true)

    const first = await get(harness, token, '/glance')
    const firstBody = first.json()
    expect(firstBody.log).toMatchObject({
      presets: [
        'illness', 'travel', 'alcohol', 'medication', 'injury', 'caffeine',
        'meditation', 'sauna', 'reading', 'screen_free', 'stretching',
      ],
      mood: null, today: '2026-08-20',
    })

    const written = await harness.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/moods/2026-08-20',
      headers: { authorization: `Bearer ${token}`, origin: 'http://localhost:4235', host: 'localhost:4235' },
      payload: { score: 3 },
    })
    expect(written.statusCode).toBe(200)

    const second = await get(harness, token, '/glance')
    expect(second.headers.etag).not.toBe(first.headers.etag)
    expect(second.json().log.mood).toBe(3)

    const again = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/glance',
      headers: { authorization: `Bearer ${token}`, 'if-none-match': second.headers.etag as string },
    })
    expect(again.statusCode).toBe(304)
  })

  it('carries a past day\'s own log for ?day=', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    harness.app.haelan.stores.people.setQuickLogEnabled('p1', true)
    const db = harness.app.haelan.instance.db
    for (let d = 1; d <= 19; d += 1) {
      const localDate = `2026-08-${String(d).padStart(2, '0')}`
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'steps', agg: 'sum', source: 'merged', value: 8000, coverage: 1, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }
    await harness.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/moods/2026-08-18',
      headers: { authorization: `Bearer ${token}`, origin: 'http://localhost:4235', host: 'localhost:4235' },
      payload: { score: 5 },
    })
    for (const kind of ['sauna', RECOVERY_HARVEST_EVENT_KIND]) {
      harness.app.haelan.instance.events.add({
        personId: 'p1', kind, startedAtMs: Date.parse('2026-08-18T10:00:00Z'), startedAtOffsetMinutes: 120,
      })
    }

    const body = (await get(harness, token, '/glance?day=2026-08-18')).json()
    expect(body.log.mood).toBe(5)
    expect(body.log.counts).toEqual({ sauna: 1 })
    // The glance's own `today` names the day shown; only the log still carries the real today,
    // which is what the Log button needs to know where its › stops and which day a tap may go to.
    expect(body.today).toBe('2026-08-18')
    expect(body.log.today).toBe('2026-08-20')
  })
})

// A strip dot opens its own day, and the route re-judges both on rounded numbers: the dot against
// its own day's rounded band, the opened day against the same rounded band. Rounding matters here:
// 08-14's 420.4 minutes is above an unrounded high of 420.2 (sixty days of exactly 420.2 behind
// it), and within once both round to 420, so a dot judged on core's unrounded numbers would say
// "outside" and open "within". 08-19's 600 widens only the shown day's own band, so 08-16's 425 is
// outside its own usual and within the shown day's: the dot has to be judged against its own.
describe('the night strip on the wire', () => {
  it('agrees, day by day, with the day each dot opens and with that day\'s calendar dot', async () => {
    harness = await withServer()
    harness.clock.nowMs = Date.parse('2026-08-20T08:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'w1', personId: 'p1', externalId: 'w1', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
    for (let i = 0; i < 80; i += 1) {
      const localDate = new Date(Date.parse('2026-08-20T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'sleep_asleep_minutes', agg: 'sum', source: 'merged',
        value: ({ '2026-08-14': 420.4, '2026-08-16': 425, '2026-08-19': 600 } as Record<string, number>)[localDate] ?? 420.2, coverage: null, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
      const endMs = Date.parse(`${localDate}T04:10:00Z`)
      db.insert(schema.sessions).values({
        id: `n-${localDate}`, personId: 'p1', sourceId: 'w1', kind: 'sleep', externalId: `n-${localDate}`,
        startMs: endMs - 7 * 3_600_000, startOffsetMinutes: 120, endMs, endOffsetMinutes: 120,
        localDate, attrs: JSON.stringify({}), rawPayloadId: null,
      }).run()
    }
    type Band = { low: number, high: number } | null
    type Figure = { standing: string | null, baseline: Band, strip: { localDate: string, value: number | null, band: Band, standing: string | null }[] }
    const strip = ((await get(harness, token, '/glance')).json().sleep.asleep as Figure).strip
    const calendar = new Map(((await get(harness, token, '/glance/calendar?month=2026-08')).json().days as { localDate: string, sleep: string | null }[])
      .map((d) => [d.localDate, d.sleep]))
    expect(strip.find((d) => d.localDate === '2026-08-14')).toMatchObject({ value: 420, standing: 'within' })
    expect(strip.find((d) => d.localDate === '2026-08-16')).toMatchObject({ value: 425, standing: 'above' })
    for (const day of strip) {
      const path = day.localDate === '2026-08-20' ? '/glance' : `/glance?day=${day.localDate}`
      const own = (await get(harness, token, path)).json().sleep.asleep as Figure
      expect({ date: day.localDate, standing: day.standing, band: day.band }).toEqual({ date: day.localDate, standing: own.standing, band: own.baseline })
      const mapped = day.standing === null ? null : day.standing === 'within' ? 'within' : 'outside'
      expect({ date: day.localDate, calendar: mapped }).toEqual({ date: day.localDate, calendar: calendar.get(day.localDate) })
    }
  })

  it('says which source of one device it names, when two are listed together', async () => {
    harness = await withServer()
    await harness.signIn()
    const { db, sourceGroups } = harness.app.haelan.instance
    for (const [id, displayName] of [['w1', 'Pixel Watch 4'], ['w2', 'Pixel Watch 4 (45mm)']] as const) {
      db.insert(schema.sources).values({ id, personId: 'p1', externalId: id, displayName, kind: 'device', createdAtMs: 0 }).run()
    }
    sourceGroups.setName({ personId: 'p1', sourceId: 'w1', name: 'My watch', nowMs: 0 })
    const nameOf = sourceNamer(harness.app, 'p1')
    expect([nameOf('w1'), nameOf('w1', ['w1', 'w2']), nameOf('w2', ['w1', 'w2'])])
      .toEqual(['My watch', 'My watch (Pixel Watch 4)', 'My watch (Pixel Watch 4, 45mm)'])
  })
})
