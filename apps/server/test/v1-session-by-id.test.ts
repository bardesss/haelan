import { describe, it, expect, afterEach, vi } from 'vitest'
import { DERIVATION_VERSION, PersonQuery, insertSample, readBodyAgeInput, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { vi.restoreAllMocks(); await harness?.cleanup(); harness = null })

const OFFSET_MINUTES = 120

async function get(h: Harness, token: string, path: string, personId = 'p1') {
  return h.app.inject({
    method: 'GET',
    url: `/api/v1/p/${personId}${path}`,
    headers: { authorization: `Bearer ${token}` },
  })
}

function seedSource(h: Harness, personId: string, sourceId: string): void {
  h.app.haelan.instance.db.insert(schema.sources).values({
    // The phone's externalId as describe() builds it for a companion upload: a phone source.
    id: sourceId, personId, externalId: sourceId === 'phone' ? 'HEALTH_CONNECT:com.haelan.android' : sourceId, displayName: sourceId,
    kind: 'device', createdAtMs: 0,
  }).onConflictDoNothing().run()
}

function seedWorkout(h: Harness, input: {
  id: string, personId?: string, sourceId?: string, attrs?: unknown,
}): void {
  const personId = input.personId ?? 'p1'
  const sourceId = input.sourceId ?? 'watch'
  seedSource(h, personId, sourceId)
  const startMs = Date.parse('2026-08-18T09:00:00Z') - OFFSET_MINUTES * 60_000
  h.app.haelan.instance.db.insert(schema.sessions).values({
    id: input.id, personId, sourceId, kind: 'exercise', externalId: input.id,
    startMs, startOffsetMinutes: OFFSET_MINUTES,
    endMs: startMs + 3_600_000, endOffsetMinutes: OFFSET_MINUTES,
    localDate: '2026-08-18',
    attrs: JSON.stringify(input.attrs ?? { exerciseType: 'RUNNING' }),
    rawPayloadId: null,
  }).run()
}

// seedWorkout always writes an exercise row. This one writes a row of whichever of these
// four kinds, so a test can vary the kind and nothing else.
function seedOfKind(h: Harness, input: { id: string, kind: 'sleep' | 'exercise' | 'ecg' | 'food', attrs?: unknown }): void {
  seedSource(h, 'p1', 'watch')
  h.app.haelan.instance.db.insert(schema.sessions).values({
    id: input.id, personId: 'p1', sourceId: 'watch', kind: input.kind, externalId: input.id,
    startMs: 1, startOffsetMinutes: OFFSET_MINUTES, endMs: 2, endOffsetMinutes: OFFSET_MINUTES,
    localDate: '2026-08-18', attrs: JSON.stringify(input.attrs ?? {}), rawPayloadId: null,
  }).run()
}

describe('GET /sessions/:sessionId', () => {
  it('fills a workout still waiting for the Google copy from its samples, the load beside it and the list alike', async () => {
    harness = await withServer()
    // The hour after the run: Google's copy is still promised.
    harness.clock.nowMs = Date.parse('2026-08-18T09:00:00Z')
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    // A phone-only treadmill run, as the companion stores it: every key, no metricsSummary.
    seedWorkout(harness, { id: 'bare', sourceId: 'phone', attrs: { exerciseType: 'TREADMILL', metricsSummary: null } })
    const startMs = Date.parse('2026-08-18T09:00:00Z') - OFFSET_MINUTES * 60_000
    for (let i = 0; i < 60; i += 1) {
      for (const agg of ['min', 'mean', 'max'] as const) {
        insertSample(db, { personId: 'p1', sourceId: 'phone', metric: 'heart_rate', utcMs: startMs + i * 60_000, tzOffsetMinutes: OFFSET_MINUTES, agg, value: 150 })
      }
      insertSample(db, { personId: 'p1', sourceId: 'phone', metric: 'steps', utcMs: startMs + i * 60_000, tzOffsetMinutes: OFFSET_MINUTES, value: 100 })
    }
    for (const [zone, value] of [['light', 113], ['moderate', 137], ['vigorous', 162], ['peak', 187]] as const) {
      db.insert(schema.daily).values({
        personId: 'p1', localDate: '2026-08-18', metric: `heart_rate_zone_${zone}_max_bpm`, agg: 'last', source: 'merged', value,
        coverage: 1, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }

    const byId = vi.spyOn(PersonQuery.prototype, 'sessionById')
    const session = (await get(harness, token, '/sessions/bare')).json()
    expect(session.attrs).toMatchObject({ awaitingSummary: true, filledFromSamples: true, metricsSummary: { steps: 6000, averageHeartRateBeatsPerMinute: 150 } })
    // Sixty minutes at 150 bpm, all vigorous: 3 * 60.
    expect(session.cardioLoad.edwards).toBe(180)
    // Filled once: the load is read off the session the route already filled, not a second fill of its id.
    expect(byId.mock.calls.filter(([input]) => input.fill === true)).toHaveLength(1)

    const list = (await get(harness, token, '/sessions?kind=exercise&from=2026-08-18&to=2026-08-18')).json()
    expect(list.items[0].attrs).toMatchObject({ awaitingSummary: true, metricsSummary: { steps: 6000 } })
  })

  // A bare row costs some eight reads, and an all-Android household's workouts are all bare: the
  // list pages first and fills only the rows it answers.
  it('fills only the page the list answers, however long the range', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    seedSource(harness, 'p1', 'phone')
    const days = ['2026-08-16', '2026-08-17', '2026-08-18']
    for (const localDate of days) {
      const startMs = Date.parse(`${localDate}T09:00:00Z`)
      db.insert(schema.sessions).values({
        id: `bare-${localDate}`, personId: 'p1', sourceId: 'phone', kind: 'exercise', externalId: `bare-${localDate}`,
        startMs, startOffsetMinutes: OFFSET_MINUTES, endMs: startMs + 1_800_000, endOffsetMinutes: OFFSET_MINUTES,
        localDate, attrs: JSON.stringify({ exerciseType: 'RUNNING', metricsSummary: null }), rawPayloadId: null,
      }).run()
      for (let i = 0; i < 30; i += 1) {
        insertSample(db, { personId: 'p1', sourceId: 'phone', metric: 'steps', utcMs: startMs + i * 60_000, tzOffsetMinutes: OFFSET_MINUTES, value: 100 })
      }
    }
    const prepare = vi.spyOn(db.$client, 'prepare')
    const sampleReads = async (path: string) => {
      prepare.mockClear()
      const body = (await get(harness!, token, path)).json()
      return { body, reads: prepare.mock.calls.filter(([sql]) => String(sql).includes('"samples"')).length }
    }

    const one = await sampleReads('/sessions?kind=exercise&from=2026-08-18&to=2026-08-18')
    const paged = await sampleReads('/sessions?kind=exercise&from=2017-01-01&to=2026-12-31&limit=1')
    expect(paged.body.items).toHaveLength(1)
    expect(paged.body.items[0].attrs).toMatchObject({ filledFromSamples: true, metricsSummary: { steps: 3000 } })
    // The one row it answers costs what a range of that one row does, the two rows it does not answer nothing.
    expect(one.reads).toBeGreaterThan(0)
    expect(paged.reads).toBe(one.reads)
    // A list of the phone's own rows fills its bare rows too.
    const own = await sampleReads('/sessions?kind=exercise&from=2026-08-16&to=2026-08-18&source=phone')
    expect(own.body.items.map((s: { attrs: { metricsSummary: { steps: number } | null } }) => s.attrs.metricsSummary?.steps)).toEqual([3000, 3000, 3000])
  })

  it('answers the session itself, not a one-item list', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedWorkout(harness, {
      id: 'run1',
      attrs: { exerciseType: 'RUNNING', displayName: 'Evening Run', splits: [{ splitType: 'DISTANCE' }] },
    })

    const res = await get(harness, token, '/sessions/run1')

    expect(res.statusCode).toBe(200)
    const session = res.json()
    // The object directly. A detail read has exactly one answer, so an items array would make
    // every caller index into a list of one before it could use anything.
    expect(session.id).toBe('run1')
    expect(session.sourceId).toBe('watch')
    expect(session.localDate).toBe('2026-08-18')
    expect(session.excluded).toBe(false)
    // attrs reaches the client parsed and whole, splits included: this route is the only reason
    // the mapper was widened.
    expect(session.attrs.displayName).toBe('Evening Run')
    expect(session.attrs.splits).toEqual([{ splitType: 'DISTANCE' }])
  })

  it("sends the session's rate as its category reads it, rounded to the figure's precision", async () => {
    harness = await withServer(); const token = await harness.signIn()
    // 20 km in 40 minutes is 8.333... m/s: sent at the workout page's two decimals, never unrounded.
    seedWorkout(harness, { id: 'ride1', attrs: { exerciseType: 'BIKING', activeDuration: '2400s', metricsSummary: { distanceMillimeters: 20_000_000 } } })
    const ride = (await get(harness, token, '/sessions/ride1')).json()
    expect(ride.rate).toEqual({ key: 'speed', unit: 'meters_per_second', value: 8.33 })
    expect(ride).not.toHaveProperty('speedMetersPerSecond')
  })

  it('answers 404 in the envelope shape for an id that names nothing', async () => {
    harness = await withServer(); const token = await harness.signIn()

    const res = await get(harness, token, '/sessions/nope')

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({
      error: { kind: 'not_found', code: 'no_such_session', message: "no session 'nope'" },
    })
  })

  it("answers 404, not 403, for another person's session id", async () => {
    harness = await withServer(); const token = await harness.signIn()
    await harness.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
    seedWorkout(harness, { id: 'their-run', personId: 'p2', sourceId: 'their-watch' })

    // The row exists, under a path this caller is entitled to ask about. 403 would confirm the id
    // is real, which is the one thing this caller must not learn. The table-driven suite in
    // v1-isolation.test.ts cannot express this case: its path(personId) builds a path for one
    // person, and this is p1's own path carrying p2's id.
    const res = await get(harness, token, '/sessions/their-run')

    expect(res.statusCode).toBe(404)
    // The full envelope, byte for byte the same shape the nonexistent-id case above asserts, with
    // only the id substituted: kind, code and message must all fail to distinguish "no such id"
    // from "somebody else's id", not merely kind. A regression that kept kind: 'not_found' but
    // changed code to something like 'not_your_session', or wrote a message admitting the row
    // exists, would still pass a kind-only check and would still be the exact leak this route
    // exists to prevent.
    expect(res.json()).toEqual({
      error: { kind: 'not_found', code: 'no_such_session', message: "no session 'their-run'" },
    })
    // Nothing about the other person's session leaks into the message.
    expect(res.body).not.toContain('their-watch')
  })

  it('sends the sets with the app they are from, whichever copy the id names, and null without any', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    seedWorkout(harness, { id: 'watched', attrs: { exerciseType: 'STRENGTH_TRAINING' } })
    const read = async (id: string) => (await get(harness!, token, `/sessions/${id}`)).json()
    expect((await read('watched')).sets).toBeNull()

    db.insert(schema.sources).values({ id: 'openGym', personId: 'p1', externalId: 'openGym', displayName: 'openGym', kind: 'app', createdAtMs: 0 }).run()
    seedWorkout(harness, { id: 'gym', sourceId: 'openGym', attrs: { exerciseType: 'STRENGTH_TRAINING' } })
    const set = { sessionId: 'gym', exerciseOrdinal: 0, exerciseName: 'swing', reps: 10 }
    db.insert(schema.sessionSets).values([
      { ...set, ordinal: 0, setNumber: 1, kind: 'warmup', kg: 12 }, { ...set, ordinal: 1, setNumber: 2, kg: 24 },
    ]).run()
    const { id, sets } = await read('gym')
    expect(id).toBe('watched')
    expect(sets).toMatchObject({
      sourceId: 'openGym', totals: { sets: 1, reps: 10, kg: 240, seconds: null },
      exercises: [{ name: 'swing', sets: [{ set: 1, kind: 'warmup', kg: 12, reps: 10 }, { set: 2, kg: 24, reps: 10 }], best: { set: 2, kg: 24, reps: 10 } }],
    })
    expect((await read('watched')).sets).toEqual(sets)
  })

  it('says when its sets make a workout count as strength training, and not once it is excluded', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const strength = async (id: string) => (await get(harness!, token, `/sessions/${id}`)).json().strengthBySets
    seedWorkout(harness, { id: 'gym', attrs: { exerciseType: 'WORKOUT' } })
    expect(await strength('gym')).toBe(false)
    harness.app.haelan.instance.db.insert(schema.sessionSets).values({
      sessionId: 'gym', ordinal: 0, exerciseOrdinal: 0, exerciseName: 'swing', setNumber: 1,
    }).run()
    expect(await strength('gym')).toBe(true)
    await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/overrides', headers: { authorization: `Bearer ${token}` },
      payload: { scope: 'session', targetKey: JSON.stringify({ session: 'gym' }), action: 'exclude', reason: 'r' },
    })
    expect(await strength('gym')).toBe(false)
  })

  it('says that a walk of the watch has the work sets of an app, and counts it only while it is marked', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    seedWorkout(harness, { id: 'walk', attrs: { exerciseType: 'WALKING' } })
    // An app, so that the watch ranks first.
    db.insert(schema.sources).values({ id: 'openGym', personId: 'p1', externalId: 'openGym', displayName: 'openGym', kind: 'app', createdAtMs: 0 }).run()
    seedWorkout(harness, { id: 'gym', sourceId: 'openGym', attrs: { exerciseType: 'WORKOUT' } })
    const set = { sessionId: 'gym', exerciseOrdinal: 0, exerciseName: 'swing' }
    db.insert(schema.sessionSets).values({ ...set, ordinal: 0, setNumber: 1, kind: 'warmup' }).run()
    // The body age reads from the first day with any figure.
    db.insert(schema.daily).values({
      personId: 'p1', localDate: '2026-08-18', metric: 'resting_heart_rate', agg: 'last', source: 'merged', value: 60,
      coverage: 1, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    const read = async () => (await get(harness!, token, '/sessions/gym')).json()
    const counted = () => readBodyAgeInput(db, 'p1', { today: '2026-08-18' }).input.strengthSessionDates
    expect(await read()).toMatchObject({ id: 'walk', alternateIds: ['gym'], attrs: { exerciseType: 'WALKING' }, hasWorkSets: false })

    db.insert(schema.sessionSets).values({ ...set, ordinal: 1, setNumber: 2 }).run()
    expect(await read()).toMatchObject({ hasWorkSets: true, strengthBySets: false })
    expect(counted()).toEqual([])

    const headers = { authorization: `Bearer ${token}` }
    const marked = await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/overrides', headers,
      payload: { scope: 'session_strength', targetKey: JSON.stringify({ session: 'walk' }), action: 'confirm', reason: 'r' },
    })
    expect(counted()).toEqual(['2026-08-18'])
    await harness.app.inject({ method: 'DELETE', url: `/api/v1/p/p1/overrides/${marked.json().id}`, headers })
    expect(counted()).toEqual([])
  })

  it('carries the exclusion and its reason', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedWorkout(harness, { id: 'run1' })
    await harness.app.inject({
      method: 'POST',
      url: '/api/v1/p/p1/overrides',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        scope: 'session',
        targetKey: JSON.stringify({ session: 'run1' }),
        action: 'exclude',
        reason: 'forgot to stop the timer',
      },
    })

    const session = (await get(harness, token, '/sessions/run1')).json()
    expect(session.excluded).toBe(true)
    expect(session.excludeReason).toBe('forgot to stop the timer')
  })

  it('sets a weak ETag and answers 304 when it is sent back', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedWorkout(harness, { id: 'run1' })

    const first = await get(harness, token, '/sessions/run1')
    const etag = first.headers.etag
    expect(etag).toBeDefined()

    const second = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/p/p1/sessions/run1',
      headers: { authorization: `Bearer ${token}`, 'if-none-match': String(etag) },
    })
    expect(second.statusCode).toBe(304)
  })

  it('answers a sleep session too, since an id names one row across the two kinds it serves', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedOfKind(harness, { id: 'night1', kind: 'sleep' })

    expect((await get(harness, token, '/sessions/night1')).json().id).toBe('night1')
  })

  it('carries the cardio load beside the session', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedWorkout(harness, {
      id: 'run1',
      attrs: {
        exerciseType: 'RUNNING',
        // 600s each -> 10 minutes each -> Edwards = 1*10 + 2*10 + 3*10 + 4*10 = 100.
        metricsSummary: {
          heartRateZoneDurations: {
            lightTime: '600s', moderateTime: '600s', vigorousTime: '600s', peakTime: '600s',
          },
        },
      },
    })

    const session = (await get(harness, token, '/sessions/run1')).json()

    // The whole object, not just edwards: banister stays null with no heart rate profile seeded,
    // and a load folded into `session` rather than carried beside it would still pass a
    // one-field check.
    expect(session.cardioLoad).toEqual({ edwards: 100, banister: null, banisterBasis: null })
  })

  it('carries autoSplits and laps beside the session, filled from the trace where the provider left them null', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const startMs = Date.parse('2026-08-18T09:00:00Z') - OFFSET_MINUTES * 60_000
    seedWorkout(harness, {
      id: 'run1',
      attrs: {
        exerciseType: 'RUNNING',
        splits: [{
          startTime: new Date(startMs).toISOString(),
          endTime: new Date(startMs + 5 * 60_000).toISOString(),
          splitType: 'DISTANCE', activeDuration: '300s',
          metricsSummary: { distanceMillimeters: 1_000_000, averagePaceSecondsPerMeter: 0.3 },
          // No averageHeartRateBeatsPerMinute: the provider left this split's own heart rate null.
        }],
      },
    })
    // One reading a minute across the split's window, mean 170.
    for (let i = 0; i < 5; i += 1) {
      insertSample(harness.app.haelan.instance.db, {
        personId: 'p1', sourceId: 'watch', metric: 'heart_rate',
        utcMs: startMs + i * 60_000, tzOffsetMinutes: OFFSET_MINUTES, agg: 'mean', value: 170,
      })
    }

    const session = (await get(harness, token, '/sessions/run1')).json()

    expect(session.autoSplits).toHaveLength(1)
    expect(session.autoSplits[0].averageHeartRateBpm).toBe(170)
    expect(session.autoSplits[0].averageHeartRateBpmSource).toBe('trace')
    expect(session.laps).toEqual([])
  })

  // Links made before workouts were merged name whichever copy the reader clicked, the phone's as
  // often as Google's. Asked by the phone copy's id, the route answers the merged workout: the
  // primary's id and times, Google's name filled in, and the phone's route drawn, since Google
  // never sends one.
  it('answers the merged workout for an alternate\'s id, joined detail included', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedWorkout(harness, {
      id: 'google-run', sourceId: 'google',
      attrs: {
        exerciseType: 'RUNNING', displayName: 'Evening Run', routeConsentRequired: null,
        metricsSummary: { heartRateZoneDurations: { lightTime: '600s', moderateTime: '600s', vigorousTime: '600s', peakTime: '600s' } },
      },
    })
    seedWorkout(harness, {
      id: 'phone-run', sourceId: 'phone',
      attrs: { exerciseType: 'RUNNING', displayName: null, routeConsentRequired: null, metricsSummary: null },
    })
    harness.app.haelan.instance.db.insert(schema.sessionRoutes).values({
      id: 'phone-run-route-0', sessionId: 'phone-run', ordinal: 0,
      atMs: Date.parse('2026-08-18T09:05:00Z'), latitude: 52.1, longitude: 4.3,
      altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
    }).run()

    const res = await get(harness, token, '/sessions/phone-run')

    expect(res.statusCode).toBe(200)
    const session = res.json()
    expect(session.id).toBe('google-run')
    expect(session.sourceId).toBe('google')
    expect(session.sources).toEqual(['google', 'phone'])
    expect(session.alternateIds).toEqual(['phone-run'])
    expect(session.attrs.displayName).toBe('Evening Run')
    expect(session.cardioLoad).toEqual({ edwards: 100, banister: null, banisterBasis: null })
    expect(session.route.map((p: { latitude: number }) => p.latitude)).toEqual([52.1])
  })

  it('answers 404 for an ecg id, in the same envelope as an id that names nothing', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedOfKind(harness, { id: 'ecg1', kind: 'ecg' })

    const res = await get(harness, token, '/sessions/ecg1')

    // The row is this person's and it exists. The list route refuses kind=ecg because nothing has
    // designed an ECG response, and readSession refuses it for the same reason, so the two agree.
    // The full envelope, not just the status: the 404 must carry the same code and the same
    // message an absent id gets, or "this id is an ECG" becomes a way to confirm an id is real -
    // the same leak the cross-person case above exists to prevent.
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({
      error: { kind: 'not_found', code: 'no_such_session', message: "no session 'ecg1'" },
    })
  })

  it('answers 404 for a food id, in the same envelope as an id that names nothing', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedOfKind(harness, { id: 'food1', kind: 'food', attrs: { name: 'Lentil soup', mealType: 'LUNCH', kcal: 420, nutrients: {} } })

    const res = await get(harness, token, '/sessions/food1')

    // The whole envelope, so neither that the entry exists nor what was eaten is in it.
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({
      error: { kind: 'not_found', code: 'no_such_session', message: "no session 'food1'" },
    })
  })

  // Task 7: this route is the household's own read of their own session, the surface the export
  // principle names - "an export is the household asking for their own data, and getting less
  // than they own would be wrong" - unlike get_workout and sql_query, which keep coordinates out
  // on purpose. A regression here would mean Step 2's tool-layer exclusion had leaked backwards
  // into the one place coordinates belong.
  it('carries a route\'s coordinates, the one surface that deliberately does', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedWorkout(harness, { id: 'run1' })
    harness.app.haelan.instance.db.insert(schema.sessionRoutes).values({
      id: 'run1-route-0', sessionId: 'run1', ordinal: 0,
      atMs: Date.parse('2026-08-18T09:05:00Z'), latitude: 52.1, longitude: 4.3,
      altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
    }).run()

    const session = (await get(harness, token, '/sessions/run1')).json()

    expect(session.route).toEqual([{
      atMs: Date.parse('2026-08-18T09:05:00Z'), latitude: 52.1, longitude: 4.3,
      altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
    }])
  })
})
