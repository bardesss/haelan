import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, sessionRoutes, sessions, sourcePriority, sources } from '../src/db/schema/index.ts'
import { seedOverride } from '../src/testing/fixtures.ts'
import { dayMetricTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { MIN_RUN_DAYS } from '../src/api/runs.ts'
import { readAllTime } from '../src/query/allTime.ts'
import { routeSignature } from '../src/api/routeMatch.ts'

// routeSignature as itself, only watched: Records never matches routes, so it should never sign one.
vi.mock('../src/api/routeMatch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/routeMatch.ts')>()
  return { ...actual, routeSignature: vi.fn(actual.routeSignature) }
})

let test: TestDatabase
let sessionsInserted = 0
beforeEach(() => {
  sessionsInserted = 0
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  test.db.insert(sources).values({
    id: 'watch', personId: 'p1', externalId: 'x', displayName: 'Watch',
    kind: 'device', createdAtMs: 0,
  }).run()
})
afterEach(() => test.cleanup())

const insertDaily = (o: {
  localDate: string, value: number, metric?: string, source?: string, personId?: string,
}) => {
  test.db.insert(daily).values({
    personId: o.personId ?? 'p1', localDate: o.localDate, metric: o.metric ?? 'steps',
    agg: 'sum', source: o.source ?? 'merged', value: o.value, coverage: 0.9, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

/** `days` consecutive dates from `from`, one row each. */
const insertRun = (from: string, days: number, o: { metric?: string, source?: string, value?: number } = {}) => {
  const start = Date.parse(`${from}T00:00:00Z`)
  for (let i = 0; i < days; i += 1) {
    insertDaily({
      localDate: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: o.value ?? 1000, metric: o.metric, source: o.source,
    })
  }
}

const insertSession = (o: {
  kind: 'exercise' | 'sleep', localDate: string, id: string,
  minutes?: number, attrs?: Record<string, unknown>,
}) => {
  // Each session six hours after the last, longer than any fixture here lasts, so sixty sessions
  // filed under one date are sixty workouts rather than one event recorded sixty times: workouts
  // are counted merged, and sessions sharing an interval merge into one.
  const startMs = Date.parse(`${o.localDate}T08:00:00Z`) + sessionsInserted * 6 * 3_600_000
  sessionsInserted += 1
  test.db.insert(sessions).values({
    id: o.id, personId: 'p1', sourceId: 'watch', kind: o.kind, externalId: o.id,
    startMs, startOffsetMinutes: 0, endMs: startMs + (o.minutes ?? 60) * 60_000,
    endOffsetMinutes: 0, localDate: o.localDate,
    attrs: JSON.stringify(o.attrs ?? {}), rawPayloadId: null,
  }).run()
}

describe('readAllTime', () => {
  it('reads floors from the provider tier, where it is the only place it exists', () => {
    // The defect this exists to prevent: every other page in this app filters to `merged`, and
    // floors has no merged row at all - measured, 230 days of provider rows and none merged. A
    // merged-only reader reports no floors data while the archive holds two thirds of a year of
    // it, and nothing about the page looks broken.
    insertDaily({ metric: 'steps', source: 'merged', localDate: '2026-01-01', value: 9000 })
    insertDaily({ metric: 'floors', source: 'provider', localDate: '2026-01-01', value: 12 })

    const { records } = readAllTime(test.db, 'p1')
    expect(records.find((r) => r.metric === 'floors')).toMatchObject({ tier: 'provider', value: 12 })
    expect(records.find((r) => r.metric === 'steps')).toMatchObject({ tier: 'merged', value: 9000 })
  })

  it('prefers the merged tier when a metric has both', () => {
    // Merged is the reconciled figure; provider is what one upstream said. A household whose
    // device reports floors per source should get the merged answer without a code change,
    // which is why the tier is chosen by what exists rather than hardcoded per metric.
    insertDaily({ metric: 'floors', source: 'merged', localDate: '2026-01-01', value: 20 })
    insertDaily({ metric: 'floors', source: 'provider', localDate: '2026-01-01', value: 12 })

    expect(readAllTime(test.db, 'p1').records.find((r) => r.metric === 'floors'))
      .toMatchObject({ tier: 'merged', value: 20 })
  })

  it('leaves out a metric with no rows in either tier rather than showing a zero record', () => {
    insertDaily({ metric: 'steps', localDate: '2026-01-01', value: 9000 })
    const metrics = readAllTime(test.db, 'p1').records.map((r) => r.metric)
    expect(metrics).toEqual(['steps'])
  })

  it('leaves out a provider day its person excluded, in the record and in the span', () => {
    insertDaily({ metric: 'total_calories', source: 'provider', localDate: '2024-08-25', value: 9000 })
    insertDaily({ metric: 'total_calories', source: 'provider', localDate: '2026-01-01', value: 2000 })
    seedOverride(test.db, {
      personId: 'p1', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2024-08-25', metric: 'total_calories' }),
    })

    const { records, span } = readAllTime(test.db, 'p1')
    expect(records.find((r) => r.metric === 'total_calories')).toMatchObject({ value: 2000, localDate: '2026-01-01', days: 1 })
    expect(span.from).toBe('2026-01-01')
  })

  it('keeps a derived day its person excluded until it is re-derived, and hides the provider one', () => {
    insertDaily({ metric: 'total_calories', source: 'provider', localDate: '2024-08-25', value: 9000 })
    insertDaily({ metric: 'steps', source: 'merged', localDate: '2024-08-26', value: 7000 })
    insertDaily({ metric: 'steps', source: 'watch', localDate: '2024-08-27', value: 6000 })
    for (const [localDate, metric] of [
      ['2024-08-25', 'total_calories'], ['2024-08-26', 'steps'], ['2024-08-27', 'steps'],
    ] as const) {
      seedOverride(test.db, { personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }) })
    }

    const { records } = readAllTime(test.db, 'p1')
    expect(records.find((r) => r.metric === 'total_calories')).toBeUndefined()
    expect(records.find((r) => r.metric === 'steps')).toMatchObject({ value: 7000, localDate: '2024-08-26' })
  })

  it('gives the eddington number its own window, not the page span', () => {
    // The case the archive actually exhibits: the first row is from 2024 and steps do not start
    // until 2026, so E rests on a fraction of the span and must say which.
    insertDaily({ metric: 'total_calories', source: 'provider', localDate: '2024-08-25', value: 2000 })
    insertRun('2026-01-21', 20, { value: 12000 })

    const { span, eddington } = readAllTime(test.db, 'p1')
    expect(span.from).toBe('2024-08-25')
    expect(eddington).toMatchObject({ from: '2026-01-21', days: 20 })
    expect(eddington!.from).not.toBe(span.from)
  })

  it('answers no eddington number at all when there are no step rows', () => {
    insertDaily({ metric: 'floors', source: 'provider', localDate: '2026-01-01', value: 12 })
    expect(readAllTime(test.db, 'p1').eddington).toBeNull()
  })

  it('dates a record milestone to the day the record was set', () => {
    insertDaily({ metric: 'steps', localDate: '2026-01-01', value: 9000 })
    insertDaily({ metric: 'steps', localDate: '2026-02-14', value: 21000 })

    const record = readAllTime(test.db, 'p1').milestones
      .find((m) => m.kind === 'record' && m.metric === 'steps')
    expect(record).toMatchObject({ localDate: '2026-02-14' })
  })

  it('counts workouts and nights separately, never one as the other', () => {
    // The confusion that produced 65.10 TRIMP for a sleeping person in #191, in a new place.
    // Both kinds present and neither at its own next threshold: 60 workouts earns the 50th and
    // 60 nights earns nothing, because nights are marked every hundred. A reader summing the
    // two would see 120 and emit a 100th workout and a 100th night, neither of which happened.
    for (let i = 0; i < 60; i += 1) {
      insertSession({ kind: 'exercise', id: `e${i}`, localDate: '2026-01-01' })
      insertSession({ kind: 'sleep', id: `s${i}`, localDate: '2026-01-01' })
    }
    const counts = readAllTime(test.db, 'p1').milestones.filter((m) => m.kind === 'count')
    expect(counts).toEqual([{ kind: 'count', metric: 'exercise', count: 50, localDate: '2026-01-01' }])
  })

  it('does not count a session the person excluded', () => {
    // `sessions` is the ingested table, not a derived one: nothing deletes an excluded row, and
    // every other reader drops it at read through applyToSessions (sleepNights.ts:104,
    // deriveDay.ts:105). Counting raw rows here would credit somebody a 50th workout they had
    // already thrown out, and could name an excluded session as their first ever.
    for (let i = 0; i < 50; i += 1) {
      insertSession({ kind: 'exercise', id: `e${i}`, localDate: '2026-01-01' })
    }
    seedOverride(test.db, {
      personId: 'p1', scope: 'session', action: 'exclude',
      targetKey: JSON.stringify({ session: 'e49' }), reason: 'test',
    })

    const counts = readAllTime(test.db, 'p1').milestones.filter((m) => m.kind === 'count')
    expect(counts).toEqual([])
  })

  it('does not name an excluded session as the first recorded one', () => {
    insertSession({ kind: 'exercise', id: 'e-first', localDate: '2026-01-05' })
    insertSession({ kind: 'exercise', id: 'e-second', localDate: '2026-01-09' })
    seedOverride(test.db, {
      personId: 'p1', scope: 'session', action: 'exclude',
      targetKey: JSON.stringify({ session: 'e-first' }), reason: 'test',
    })

    const first = readAllTime(test.db, 'p1').milestones.find((m) => m.kind === 'first')
    expect(first).toMatchObject({ metric: 'exercise', localDate: '2026-01-09' })
  })

  it('marks the first recorded session of each kind', () => {
    insertSession({ kind: 'exercise', id: 'e1', localDate: '2026-01-27' })
    insertSession({ kind: 'sleep', id: 's1', localDate: '2026-01-24' })

    const firsts = readAllTime(test.db, 'p1').milestones.filter((m) => m.kind === 'first')
    expect(firsts).toEqual([
      { kind: 'first', metric: 'sleep', localDate: '2026-01-24' },
      { kind: 'first', metric: 'exercise', localDate: '2026-01-27' },
    ])
  })

  it('reads the three session records out of what the payloads recorded', () => {
    insertSession({
      kind: 'exercise', id: 'long', localDate: '2026-06-19', minutes: 264,
      attrs: { exerciseType: 'CARDIO_WORKOUT' },
    })
    insertSession({
      kind: 'exercise', id: 'far', localDate: '2026-09-12', minutes: 70,
      attrs: {
        exerciseType: 'RUNNING',
        metricsSummary: { distanceMillimeters: 12_850_000 },
        splits: [
          { splitType: 'DISTANCE', activeDuration: '308.5s', metricsSummary: { distanceMillimeters: 1_000_000 } },
          // Not a kilometre, so it must not win the pace record by being short.
          { splitType: 'DISTANCE', activeDuration: '120s', metricsSummary: { distanceMillimeters: 400_000 } },
        ],
      },
    })

    const { sessionRecords } = readAllTime(test.db, 'p1')
    expect(sessionRecords.find((r) => r.kind === 'longest' && r.category === 'cardio')).toMatchObject({
      sessionId: 'long', exerciseType: 'CARDIO_WORKOUT', value: 264 * 60_000,
    })
    expect(sessionRecords.find((r) => r.kind === 'furthest')).toMatchObject({
      sessionId: 'far', value: 12_850,
    })
    expect(sessionRecords.find((r) => r.kind === 'fastest-1k')).toMatchObject({
      // The 308.5 s split, in whole seconds as every fastest record is (sessionRecords.ts).
      sessionId: 'far', value: 309,
    })
  })

  it('does not let an excluded session hold a session record', () => {
    insertSession({ kind: 'exercise', id: 'excluded', localDate: '2026-01-01', minutes: 300 })
    insertSession({ kind: 'exercise', id: 'kept', localDate: '2026-01-02', minutes: 60 })
    seedOverride(test.db, {
      personId: 'p1', scope: 'session', action: 'exclude',
      targetKey: JSON.stringify({ session: 'excluded' }), reason: 'test',
    })

    expect(readAllTime(test.db, 'p1').sessionRecords.find((r) => r.kind === 'longest'))
      .toMatchObject({ sessionId: 'kept' })
  })

  const metresPerDegree = (6_371_000 * Math.PI) / 180
  // Due north, a fix every 10 s at `speed` m/s for `fixes` fixes, from the session's own start.
  const seedRoute = (sessionId: string, speed: number, fixes: number) => {
    const startMs = test.db.select().from(sessions).all().find((row) => row.id === sessionId)!.startMs
    test.db.insert(sessionRoutes).values(Array.from({ length: fixes + 1 }, (_, i) => ({
      id: `${sessionId}-${i}`, sessionId, ordinal: i, atMs: startMs + i * 10_000,
      latitude: 52 + (i * speed * 10) / metresPerDegree, longitude: 5,
      altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
    }))).run()
  }
  const countRouteReads = (read: () => void) => {
    const prepare = vi.spyOn(test.db.$client, 'prepare')
    read()
    const count = prepare.mock.calls.filter(([source]) => String(source).includes('"session_routes"')).length
    prepare.mockRestore()
    return count
  }

  it('reads every route in one query, and takes the fastest efforts off them', () => {
    insertSession({ kind: 'exercise', id: 'long-run', localDate: '2026-03-01', attrs: { exerciseType: 'RUNNING' } })
    insertSession({ kind: 'exercise', id: 'quick-km', localDate: '2026-04-01', attrs: { exerciseType: 'RUNNING' } })
    insertSession({ kind: 'exercise', id: 'no-route', localDate: '2026-05-01', attrs: { exerciseType: 'RUNNING' } })
    seedRoute('long-run', 3, 200)
    seedRoute('quick-km', 4, 30)

    let sessionRecords: ReturnType<typeof readAllTime>['sessionRecords'] = []
    vi.mocked(routeSignature).mockClear()
    const prepare = vi.spyOn(test.db.$client, 'prepare')
    sessionRecords = readAllTime(test.db, 'p1').sessionRecords
    const routeReads = prepare.mock.calls.map(([source]) => String(source)).filter((source) => source.includes('"session_routes"'))
    prepare.mockRestore()
    expect(routeReads).toHaveLength(1)
    // Only the columns the efforts read, and no signature for a match Records never makes.
    expect(routeReads[0]).toMatch(/"latitude"/)
    expect(routeReads[0]).not.toMatch(/altitude|accuracy/)
    expect(routeSignature).not.toHaveBeenCalled()
    expect(sessionRecords.find((r) => r.kind === 'fastest-1k')).toMatchObject({ sessionId: 'quick-km' })
    expect(sessionRecords.find((r) => r.kind === 'fastest-1k')!.value).toBe(250)
    expect(sessionRecords.find((r) => r.kind === 'fastest-mile')).toMatchObject({ sessionId: 'long-run' })
    expect(sessionRecords.find((r) => r.kind === 'fastest-5k')!.value).toBe(1667)
  })

  it("takes a ride's records off its GPS over the ride's distances, and never a run's", () => {
    // 56 km at 8 m/s: a 20 km and a 40 km, no 100 km.
    insertSession({ kind: 'exercise', id: 'ride', localDate: '2026-03-01', attrs: { exerciseType: 'BIKING' } })
    seedRoute('ride', 8, 700)
    let sessionRecords: ReturnType<typeof readAllTime>['sessionRecords'] = []
    expect(countRouteReads(() => { sessionRecords = readAllTime(test.db, 'p1').sessionRecords })).toBe(1)
    expect(sessionRecords.map((r) => [r.category, r.kind, r.value]))
      .toEqual([['ride', 'longest', 60 * 60_000], ['ride', 'fastest-20k', 2500], ['ride', 'fastest-40k', 5000]])

    insertSession({ kind: 'exercise', id: 'run', localDate: '2026-03-02', attrs: { exerciseType: 'RUNNING' } })
    seedRoute('run', 3, 200)
    expect(readAllTime(test.db, 'p1').sessionRecords.map((r) => [r.category, r.kind, r.sessionId])).toEqual([
      ['run', 'longest', 'run'], ['run', 'fastest-1k', 'run'], ['run', 'fastest-mile', 'run'], ['run', 'fastest-5k', 'run'],
      ['ride', 'longest', 'ride'], ['ride', 'fastest-20k', 'ride'], ['ride', 'fastest-40k', 'ride'],
    ])
  })

  it("reads a trail run's route as a run's, and no treadmill's, walk's or indoor ride's route at all", () => {
    insertSession({ kind: 'exercise', id: 'trail', localDate: '2026-03-01', attrs: { exerciseType: 'TRAIL_RUN' } })
    seedRoute('trail', 3, 200)
    for (const [id, exerciseType] of [['treadmill', 'TREADMILL'], ['walk', 'WALKING'], ['spin', 'SPINNING']] as const) {
      insertSession({ kind: 'exercise', id, localDate: '2026-03-02', attrs: { exerciseType } })
      seedRoute(id, 5, 200)
    }
    const spy = vi.spyOn(test.db.$client, 'prepare')
    const { sessionRecords } = readAllTime(test.db, 'p1')
    const routeReads = spy.mock.calls.map(([source]) => String(source)).filter((source) => source.includes('"session_routes"'))
    spy.mockRestore()
    expect(routeReads).toHaveLength(1)
    // One session id bound into that one read: the trail run's.
    expect(routeReads[0]!.match(/\?/g)).toHaveLength(1)
    expect(sessionRecords.find((r) => r.kind === 'fastest-5k')).toMatchObject({ category: 'run', sessionId: 'trail', value: 1667 })
    expect(sessionRecords.filter((r) => r.kind.startsWith('fastest-')).map((r) => r.sessionId)).toEqual(['trail', 'trail', 'trail'])
  })

  it('reads the routes of 250 runs in three queries of at most a hundred sessions', () => {
    for (let i = 0; i < 250; i += 1) {
      insertSession({ kind: 'exercise', id: `run-${i}`, localDate: '2026-03-01', minutes: 30, attrs: { exerciseType: 'RUNNING' } })
      seedRoute(`run-${i}`, 3, 1)
    }
    expect(countRouteReads(() => readAllTime(test.db, 'p1'))).toBe(3)
  })

  it('names the source that set a daily record', () => {
    // The merged row carries the mix that produced it, so a record can say which device was on
    // the wrist that day rather than leaving an unattributed number.
    test.db.insert(daily).values({
      personId: 'p1', localDate: '2026-03-14', metric: 'steps', agg: 'sum', source: 'merged',
      value: 21_000, coverage: 0.9,
      sourceMix: JSON.stringify([{ source: 'watch', hours: 20 }]),
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()

    expect(readAllTime(test.db, 'p1').records.find((r) => r.metric === 'steps'))
      .toMatchObject({ sourceName: 'Watch' })
  })

  it('leaves a record unattributed rather than guessing when the row carries no mix', () => {
    // Provider rows never carry one - rollup.ts writes it null - and floors is provider only.
    insertDaily({ metric: 'floors', source: 'provider', localDate: '2026-01-01', value: 12 })
    expect(readAllTime(test.db, 'p1').records.find((r) => r.metric === 'floors'))
      .toMatchObject({ sourceName: null })
  })

  it('marks each millionth cumulative step on the day it was crossed', () => {
    // Implemented since the first version of this reader and never tested at any layer, which
    // is how its label reached the page interpolating a raw 1000000.
    insertDaily({ metric: 'steps', localDate: '2026-01-01', value: 600_000 })
    insertDaily({ metric: 'steps', localDate: '2026-01-02', value: 600_000 })
    insertDaily({ metric: 'steps', localDate: '2026-01-03', value: 100 })

    const crossings = readAllTime(test.db, 'p1').milestones
      .filter((m) => m.kind === 'count' && m.metric === 'steps')
    expect(crossings).toEqual([
      { kind: 'count', metric: 'steps', count: 1_000_000, localDate: '2026-01-02' },
    ])
  })

  it('reports the longest run of days carrying a reading', () => {
    insertRun('2026-01-01', MIN_RUN_DAYS + 3)
    const run = readAllTime(test.db, 'p1').milestones.find((m) => m.kind === 'run')
    expect(run).toMatchObject({ days: MIN_RUN_DAYS + 3, localDate: '2026-01-10' })
  })

  it('counts the run over worn days, not over days some provider filed a row for', () => {
    // Measured against the real archive, and the reason this milestone exists at all: the
    // provider tier carries a total_calories row on EVERY day of the span, worn or not, so a run
    // over any row at all answers 751 days - the length of the archive, dressed up as a habit.
    // Over merged rows it answers 732, which is the same thing. Only the step history, which
    // exists when somebody carried the device, answers the question the page is asking.
    insertRun('2026-01-01', 40, { metric: 'total_calories', source: 'provider' })
    insertRun('2026-01-01', MIN_RUN_DAYS + 1, { metric: 'steps' })

    const run = readAllTime(test.db, 'p1').milestones.find((m) => m.kind === 'run')
    expect(run).toMatchObject({ days: MIN_RUN_DAYS + 1 })
  })

  it('withholds the run below the floor rather than naming a short one', () => {
    insertRun('2026-01-01', MIN_RUN_DAYS - 1)
    expect(readAllTime(test.db, 'p1').milestones.find((m) => m.kind === 'run')).toBeUndefined()
  })

  it('answers a person with no rows at all rather than throwing', () => {
    const all = readAllTime(test.db, 'p1')
    expect(all.records).toEqual([])
    expect(all.eddington).toBeNull()
    expect(all.milestones).toEqual([])
    expect(all.span.days).toBe(0)
  })

  it('never reads another person’s rows', () => {
    seedPerson(test.db, 'p2')
    insertDaily({ metric: 'steps', localDate: '2026-01-01', value: 9000 })
    insertDaily({ metric: 'steps', localDate: '2026-01-02', value: 99000, personId: 'p2' })

    expect(readAllTime(test.db, 'p1').records.find((r) => r.metric === 'steps'))
      .toMatchObject({ value: 9000 })
  })
})

describe('readAllTime session records over merged workouts', () => {
  // One run, recorded twice: once by the watch through Google, once by the phone through Health
  // Connect, the phone's copy a minute longer and 200m further. The workout page reads the merged
  // workout and names the watch's copy; the Records page has to name the same copy, with the
  // value the merged workout carries, or the two pages disagree about what the person's best was.
  const START = Date.parse('2026-09-20T07:00:00Z')
  const MINUTE = 60_000

  beforeEach(() => {
    for (const id of ['fitbit', 'phone']) {
      test.db.insert(sources).values({
        id, personId: 'p1', externalId: id, displayName: id, kind: 'app', createdAtMs: 0,
      }).run()
    }
    test.db.insert(sourcePriority).values([
      { personId: 'p1', metric: 'exercise', sourceId: 'fitbit', rank: 0 },
      { personId: 'p1', metric: 'exercise', sourceId: 'phone', rank: 1 },
    ]).run()
  })

  const insertCopy = (o: {
    id: string, sourceId: string, minutes: number, attrs: Record<string, unknown>, day?: number,
  }) => {
    const startMs = START + (o.day ?? 0) * 86_400_000
    test.db.insert(sessions).values({
      id: o.id, personId: 'p1', sourceId: o.sourceId, kind: 'exercise', externalId: o.id,
      startMs, startOffsetMinutes: 0, endMs: startMs + o.minutes * MINUTE, endOffsetMinutes: 0,
      localDate: new Date(startMs).toISOString().slice(0, 10), attrs: JSON.stringify(o.attrs), rawPayloadId: null,
    }).run()
  }
  const exclude = (id: string) => seedOverride(test.db, {
    personId: 'p1', scope: 'session', action: 'exclude', targetKey: JSON.stringify({ session: id }), reason: 'test',
  })

  const insertRunTwice = () => {
    insertCopy({
      id: 'fitbit-run', sourceId: 'fitbit', minutes: 30,
      attrs: { exerciseType: 'RUNNING', metricsSummary: { distanceMillimeters: 5_000_000 } },
    })
    insertCopy({
      id: 'phone-run', sourceId: 'phone', minutes: 31,
      attrs: { exerciseType: 'RUNNING', metricsSummary: { distanceMillimeters: 5_200_000 } },
    })
  }

  it('counts a run recorded twice once, naming the merged primary with its value', () => {
    insertRunTwice()

    const { sessionRecords } = readAllTime(test.db, 'p1')
    expect(sessionRecords.find((r) => r.kind === 'furthest'))
      .toMatchObject({ sessionId: 'fitbit-run', value: 5_000 })
    expect(sessionRecords.find((r) => r.kind === 'longest'))
      .toMatchObject({ sessionId: 'fitbit-run', value: 30 * MINUTE })
  })

  it('reads a field the primary lacks from the copy the merge fills it from', () => {
    insertCopy({ id: 'fitbit-run', sourceId: 'fitbit', minutes: 30, attrs: { exerciseType: 'RUNNING', metricsSummary: null } })
    insertCopy({
      id: 'phone-run', sourceId: 'phone', minutes: 31,
      attrs: { exerciseType: 'RUNNING', metricsSummary: { distanceMillimeters: 5_200_000 } },
    })

    expect(readAllTime(test.db, 'p1').sessionRecords.find((r) => r.kind === 'furthest'))
      .toMatchObject({ sessionId: 'fitbit-run', value: 5_200 })
  })

  it('names the kept copy when the primary was excluded, as the workout page does', () => {
    insertRunTwice()
    exclude('fitbit-run')

    expect(readAllTime(test.db, 'p1').sessionRecords.find((r) => r.kind === 'furthest'))
      .toMatchObject({ sessionId: 'phone-run', value: 5_200 })
  })

  it('keeps the primary and its own value when only the alternate was excluded', () => {
    insertRunTwice()
    exclude('phone-run')

    expect(readAllTime(test.db, 'p1').sessionRecords.find((r) => r.kind === 'furthest'))
      .toMatchObject({ sessionId: 'fitbit-run', value: 5_000 })
  })

  it('counts a run recorded on two devices once toward a workout milestone', () => {
    // Fifty runs, each recorded by the watch and the phone: fifty workouts, not a hundred rows.
    // Counted raw, the 50th workout would land on the 25th run and a 100th would appear.
    for (let day = 0; day < 50; day += 1) {
      insertCopy({ id: `fitbit-${day}`, sourceId: 'fitbit', minutes: 30, attrs: {}, day })
      insertCopy({ id: `phone-${day}`, sourceId: 'phone', minutes: 31, attrs: {}, day })
    }

    const counts = readAllTime(test.db, 'p1').milestones.filter((m) => m.kind === 'count')
    expect(counts).toEqual([{ kind: 'count', metric: 'exercise', count: 50, localDate: '2026-11-08' }])
  })

  it('holds no record for an event every copy of which was excluded', () => {
    insertRunTwice()
    exclude('fitbit-run')
    exclude('phone-run')

    expect(readAllTime(test.db, 'p1').sessionRecords).toEqual([])
  })
})

describe('readAllTime, sessions that are not a workout', () => {
  it('holds no record for them and leaves them out of the workout milestones', () => {
    insertSession({ kind: 'exercise', localDate: '2026-01-01', id: 'train', minutes: 180, attrs: { exerciseType: 'TRAIN_TRAVEL' } })
    for (let i = 0; i < 50; i += 1) {
      insertSession({ kind: 'exercise', localDate: i === 49 ? '2026-03-01' : '2026-02-01', id: `yoga-${i}`, minutes: 30, attrs: { exerciseType: 'YOGA' } })
    }
    const { sessionRecords, milestones } = readAllTime(test.db, 'p1')
    expect(sessionRecords.map((r) => [r.kind, r.exerciseType])).toEqual([['longest', 'YOGA']])
    expect(milestones.filter((m) => 'metric' in m && m.metric === 'exercise').map((m) => [m.kind, m.localDate]))
      .toEqual([['first', '2026-02-01'], ['count', '2026-03-01']])
  })
})
