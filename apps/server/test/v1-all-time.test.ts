import { describe, it, expect, afterEach } from 'vitest'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

function seedDaily(h: Harness, input: {
  localDate: string, value: number, metric?: string, source?: string,
}): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate: input.localDate, metric: input.metric ?? 'steps', agg: 'sum',
    source: input.source ?? 'merged', value: input.value, coverage: 0.9, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

describe('GET /p/:personId/all-time', () => {
  it('answers the span, the records and the eddington number in one call', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-01-01', value: 9000 })
    seedDaily(harness, { localDate: '2026-01-02', value: 21000 })

    const response = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` },
    })
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.span).toMatchObject({ from: '2026-01-01', to: '2026-01-02', days: 2 })
    expect(body.records).toEqual([{
      metric: 'steps', tier: 'merged', localDate: '2026-01-02', value: 21000,
      from: '2026-01-01', days: 2, sourceName: null, sourceDefaultName: null,
      history: [{ localDate: '2026-01-01', value: 9000 }, { localDate: '2026-01-02', value: 21000 }],
      top: [{ localDate: '2026-01-02', value: 21000 }, { localDate: '2026-01-01', value: 9000 }],
      before: { localDate: '2026-01-01', value: 9000 }, clear: true, isNew: false,
      yearBest: null, almost: null, bars: { size: 1, values: [9000, 21000], record: 1 },
    }])
    expect(body.newest).toEqual({ of: 'day', metric: 'steps' })
    expect(body.eddington).toMatchObject({ from: '2026-01-01', days: 2 })
  })

  it('carries a metric that lives only in the provider tier, which is most of the point', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-01-01', value: 12, metric: 'floors', source: 'provider' })

    const response = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` },
    })
    expect(response.json().records).toEqual([{
      metric: 'floors', tier: 'provider', localDate: '2026-01-01', value: 12,
      from: '2026-01-01', days: 1, sourceName: null, sourceDefaultName: null,
      history: [{ localDate: '2026-01-01', value: 12 }], top: [{ localDate: '2026-01-01', value: 12 }],
      before: null, clear: false, isNew: false, yearBest: null, almost: null,
      bars: { size: 1, values: [12], record: 0 },
    }])
  })

  it('takes no parameters, because the page it serves has no range', async () => {
    // A query string is not merely ignored, it is meaningless here: a caller passing one has
    // misunderstood the route, and the answer must be identical either way rather than quietly
    // filtered.
    harness = await withServer()
    const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-01-01', value: 9000 })
    const headers = { authorization: `Bearer ${token}` }

    const plain = await harness.app.inject({ method: 'GET', url: '/api/v1/p/p1/all-time', headers })
    const withRange = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time?from=2026-01-01&to=2026-01-01', headers,
    })
    expect(withRange.statusCode).toBe(200)
    expect(withRange.json()).toEqual(plain.json())
  })

  it('answers an empty archive rather than failing on it', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const response = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      records: [], sessionRecords: [], newest: null, eddington: null, milestones: [], totals: [],
    })
  })

  // Set on 2026-01-04, new through 2026-02-02. Amsterdam is an hour ahead of UTC in February, so at
  // 23:30 UTC on the 2nd it is already the 3rd there.
  const at = (iso: string) => Date.parse(iso)
  const seedRecord = (h: Harness) => {
    seedDaily(h, { localDate: '2026-01-01', value: 9000 })
    seedDaily(h, { localDate: '2026-01-04', value: 21000 })
  }

  it("decides new on the person's own day, not the server's", async () => {
    harness = await withServer()
    const token = await harness.signIn()
    seedRecord(harness)
    const isNew = async () => (await harness!.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` },
    })).json().records[0].isNew
    harness.clock.nowMs = at('2026-02-02T22:30:00Z')
    expect(await isNew()).toBe(true)
    harness.clock.nowMs = at('2026-02-02T23:30:00Z')
    expect(await isNew()).toBe(false)
  })

  it('answers 304 to the same ETag, and a new body the day a record stops being new', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    seedRecord(harness)
    const get = (etag?: string) => harness!.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time',
      headers: { authorization: `Bearer ${token}`, ...(etag === undefined ? {} : { 'if-none-match': etag }) },
    })
    harness.clock.nowMs = at('2026-02-02T10:00:00Z')
    const etag = (await get()).headers.etag as string
    harness.clock.nowMs = at('2026-02-02T22:59:00Z')
    expect((await get(etag)).statusCode).toBe(304)
    harness.clock.nowMs = at('2026-02-02T23:01:00Z')
    const next = await get(etag)
    expect(next.statusCode).toBe(200)
    expect(next.json().records[0]).toMatchObject({ clear: true, isNew: false })
  })

  it('answers exactly the fields of the contract, no more', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    // A record of last year that beat one, a near miss and a best of this year, over more than the
    // seven days a week needs.
    harness.clock.nowMs = at('2026-02-01T10:00:00Z')
    seedDaily(harness, { localDate: '2025-12-19', value: 20_000 })
    seedDaily(harness, { localDate: '2025-12-20', value: 30_000 })
    seedDaily(harness, { localDate: '2025-12-22', value: 29_900 })
    seedRecord(harness)
    for (const day of [6, 8, 10]) seedDaily(harness, { localDate: `2026-01-${String(day).padStart(2, '0')}`, value: 8000 })
    db.insert(schema.sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'watch', kind: 'device', createdAtMs: 0 }).run()
    for (const [id, day, minutes] of [['a', 1, 30], ['b', 2, 60]] as const) {
      const startMs = Date.UTC(2026, 0, day, 8)
      db.insert(schema.sessions).values({
        id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: id,
        startMs, startOffsetMinutes: 60, endMs: startMs + minutes * 60_000, endOffsetMinutes: 60,
        localDate: `2026-01-0${day}`, rawPayloadId: null, attrs: JSON.stringify({ exerciseType: 'YOGA' }),
      }).run()
    }
    const body = (await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` },
    })).json()
    const keys = (value: object) => Object.keys(value).sort()
    const story = ['almost', 'before', 'clear', 'history', 'isNew', 'top', 'yearBest']

    expect(keys(body)).toEqual(['eddington', 'milestones', 'newest', 'records', 'sessionRecords', 'span', 'totals'])
    expect(keys(body.span)).toEqual(['days', 'from', 'to'])
    const [day] = body.records
    expect(keys(day)).toEqual([
      ...story, 'bars', 'days', 'from', 'localDate', 'metric', 'sourceDefaultName', 'sourceName', 'tier', 'value',
    ].sort())
    expect(keys(day.bars)).toEqual(['record', 'size', 'values'])
    for (const mark of [...day.history, ...day.top, day.before, day.yearBest, day.almost]) expect(keys(mark)).toEqual(['localDate', 'value'])
    const [session] = body.sessionRecords
    expect(keys(session)).toEqual([
      ...story, 'category', 'exerciseType', 'kind', 'localDate', 'sessionId', 'value',
    ].sort())
    for (const mark of [...session.history, ...session.top, session.before]) {
      expect(keys(mark)).toEqual(['localDate', 'sessionId', 'value'])
    }
    // The steps record is from last December, the yoga one from January 2nd.
    expect(body.newest).toEqual({ of: 'session', category: 'other', kind: 'longest' })
    expect(body.totals).toHaveLength(2)
    for (const total of body.totals) {
      expect(keys(total)).toEqual([
        'bars', 'days', 'from', 'history', 'metric', 'perDay', 'periods', 'range', 'running', 'since', 'tier', 'to', 'top', 'value',
      ])
      expect(keys(total.bars)).toEqual(['record', 'size', 'values'])
      for (const period of [...total.history, ...total.top]) expect(keys(period)).toEqual(['days', 'from', 'to', 'value'])
    }
    expect(keys(body.eddington)).toEqual(['busiest', 'days', 'e', 'from', 'nextNeeds'])
    expect(body.milestones).toEqual([{ kind: 'first', metric: 'exercise', localDate: '2026-01-01' }])
  })

  // One straight 6 km run at 3 m/s: the GPS fastest kilometre is 333.33 s, the mile 536.4 and the
  // 5 km 1666.67, and a record's seconds go out whole, as the workout page's efforts do.
  it('sends the GPS records in whole seconds', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'watch', kind: 'device', createdAtMs: 0 }).run()
    const startMs = Date.UTC(2026, 8, 4, 5, 0)
    db.insert(schema.sessions).values({
      id: 'run', personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: 'run',
      startMs, startOffsetMinutes: 120, endMs: startMs + 2_000_000, endOffsetMinutes: 120,
      localDate: '2026-09-04', rawPayloadId: null,
      attrs: JSON.stringify({
        type: null, mainSleep: null, stagesStatus: null, summary: null, shortAwakenings: null,
        splitSummaries: null, exerciseEvents: null, displayName: null, notes: null, routeConsentRequired: null,
        exerciseMetadata: { hasGps: true }, exerciseType: 'RUNNING', metricsSummary: null, splits: null, activeDuration: null,
      }),
    }).run()
    const metresPerDegree = (6_371_000 * Math.PI) / 180
    db.insert(schema.sessionRoutes).values(Array.from({ length: 21 }, (_, i) => ({
      id: `run-${i}`, sessionId: 'run', ordinal: i, atMs: startMs + i * 100_000,
      latitude: 52 + (i * 300) / metresPerDegree, longitude: 5,
      altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
    }))).run()

    const response = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` },
    })
    const records = response.json().sessionRecords as { category: string, kind: string, value: number }[]
    const byKind = Object.fromEntries(records.map((r) => [r.kind, r.value]))
    expect(byKind['fastest-1k']).toBe(333)
    expect(byKind['fastest-mile']).toBe(536)
    expect(byKind['fastest-5k']).toBe(1667)
    // Every record is the run category's, and says so.
    expect(new Set(records.map((r) => r.category))).toEqual(new Set(['run']))
    expect(response.body).not.toMatch(/latitude|longitude/)
  })
})
