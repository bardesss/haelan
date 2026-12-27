import { lte } from 'drizzle-orm'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { ConfigError } from '../src/errors.ts'
import { daily, sessions, sessionRoutes, sources } from '../src/db/schema/index.ts'
import type { SessionKind } from '../src/db/schema/index.ts'
import { METRICS } from '../src/derive/metrics.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { dayMetricTarget } from '../src/derive/targetKey.ts'

let test: TestDatabase
let query: PersonQuery

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  query = new PersonQuery(test.db, 'p1')
})
afterEach(() => test.cleanup())

const insertDaily = (o: {
  localDate: string, value: number | null, metric?: string, agg?: string,
  source?: string, coverage?: number | null, personId?: string, updatedAtMs?: number | null,
  basis?: string | null, sourceMix?: string | null,
}) => {
  test.db.insert(daily).values({
    personId: o.personId ?? 'p1',
    localDate: o.localDate,
    metric: o.metric ?? 'steps',
    agg: o.agg ?? 'sum',
    source: o.source ?? 'merged',
    value: o.value,
    coverage: o.coverage === undefined ? 0.9 : o.coverage,
    sourceMix: o.sourceMix ?? null,
    derivationVersion: DERIVATION_VERSION,
    updatedAtMs: o.updatedAtMs === undefined ? null : o.updatedAtMs,
    basis: o.basis ?? null,
  }).run()
}

const insertSource = (id: string, personId = 'p1', displayName = id) =>
  test.db.insert(sources).values({
    id, personId, externalId: id, displayName, kind: 'device', createdAtMs: 0,
  }).run()

const addSample = (o: {
  utcMs: number, value: number, personId?: string, sourceId?: string,
}) =>
  insertSample(test.db, {
    personId: o.personId ?? 'p1', sourceId: o.sourceId ?? 'p1-watch', metric: 'heart_rate',
    utcMs: o.utcMs, agg: 'mean', value: o.value,
  })

const insertSession = (o: {
  id: string, kind: SessionKind, personId?: string, sourceId?: string,
  startMs: number, endMs: number, localDate: string,
}) =>
  test.db.insert(sessions).values({
    id: o.id, personId: o.personId ?? 'p1', sourceId: o.sourceId ?? 'p1-watch', kind: o.kind,
    externalId: o.id, startMs: o.startMs, startOffsetMinutes: 0, endMs: o.endMs,
    endOffsetMinutes: 0, localDate: o.localDate, attrs: '{}', rawPayloadId: null,
  }).run()

describe('PersonQuery.series', () => {
  it('returns the days in the range, oldest first', () => {
    insertDaily({ localDate: '2026-08-03', value: 300 })
    insertDaily({ localDate: '2026-08-01', value: 100 })
    insertDaily({ localDate: '2026-08-02', value: 200 })

    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-03' })
    expect(points.map((p) => p.localDate)).toEqual(['2026-08-01', '2026-08-02', '2026-08-03'])
    expect(points.map((p) => p.value)).toEqual([100, 200, 300])
  })

  it('says which days rest on the zone formula', () => {
    const metric = 'time_in_heart_rate_zone_moderate_minutes'
    insertDaily({ localDate: '2026-08-01', value: 12, metric, basis: 'zone_formula' })
    insertDaily({ localDate: '2026-08-02', value: 30, metric })

    const { points } = query.series({ metric, agg: 'sum', from: '2026-08-01', to: '2026-08-02' })
    expect(points.map((p) => p.basis)).toEqual(['zone_formula', null])
  })

  it('includes both ends of the range', () => {
    insertDaily({ localDate: '2026-08-01', value: 100 })
    insertDaily({ localDate: '2026-08-05', value: 500 })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-05' })
    expect(points).toHaveLength(2)
  })

  it('excludes days outside the range', () => {
    insertDaily({ localDate: '2026-07-31', value: 1 })
    insertDaily({ localDate: '2026-08-01', value: 100 })
    insertDaily({ localDate: '2026-08-06', value: 1 })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-05' })
    expect(points.map((p) => p.value)).toEqual([100])
  })

  it('reads the merged row by default, because that is the answer to what happened', () => {
    insertDaily({ localDate: '2026-08-01', value: 400, source: 'watch' })
    insertDaily({ localDate: '2026-08-01', value: 900, source: 'merged' })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([900])
  })

  it('reads one source when asked, so provenance stays reachable', () => {
    // Registered as well as written to `daily`, because series() now refuses a source this
    // person does not have. A row whose source is in no registry cannot arise from a real
    // derivation either: mapping registers the device before it writes a thing under its id.
    insertSource('watch')
    insertDaily({ localDate: '2026-08-01', value: 400, source: 'watch' })
    insertDaily({ localDate: '2026-08-01', value: 900, source: 'merged' })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-01', source: 'watch' })
    expect(points.map((p) => p.value)).toEqual([400])
  })

  it('separates aggregates of the same metric', () => {
    insertDaily({ localDate: '2026-08-01', value: 52, metric: 'heart_rate', agg: 'min' })
    insertDaily({ localDate: '2026-08-01', value: 88, metric: 'heart_rate', agg: 'max' })
    const { points } = query.series({ metric: 'heart_rate', agg: 'max', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([88])
  })

  it('carries coverage through, including a null one', () => {
    insertDaily({ localDate: '2026-08-01', value: 480, metric: 'sleep_asleep_minutes', coverage: null })
    const { points } = query.series({ metric: 'sleep_asleep_minutes', agg: 'sum', from: '2026-08-01', to: '2026-08-01' })
    expect(points[0]?.coverage).toBeNull()
  })

  it('drops a row with no value, because that is not a measurement', () => {
    // Nothing writes one today: every producer skips a null before it builds a row. The guard
    // is here so a future producer that does cannot silently put a hole in a mean.
    insertDaily({ localDate: '2026-08-01', value: null })
    insertDaily({ localDate: '2026-08-02', value: 200 })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-02' })
    expect(points.map((p) => p.value)).toEqual([200])
  })

  it('returns an empty series rather than throwing when there is nothing', () => {
    expect(query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-05' }).points).toEqual([])
  })

  it('falls back to the provider row for a metric that has no merged one', () => {
    // total_calories and floors are written only as provider rows: Google reconciles them
    // itself and there is no sample underneath either for a merge to work from. Asking what
    // happened that day has to answer with the row that says it.
    insertDaily({ localDate: '2026-08-01', value: 2200, metric: 'total_calories', source: 'provider' })
    const { points } = query.series({ metric: 'total_calories', agg: 'sum', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([2200])
    expect(points.map((p) => p.source)).toEqual(['provider'])
  })

  it('falls back per row, so one stray merged row cannot hide a provider series', () => {
    insertDaily({ localDate: '2026-08-01', value: 2200, metric: 'total_calories', source: 'provider' })
    insertDaily({ localDate: '2026-08-02', value: 2300, metric: 'total_calories', source: 'provider' })
    insertDaily({ localDate: '2026-08-02', value: 2350, metric: 'total_calories', source: 'merged' })
    const { points } = query.series({ metric: 'total_calories', agg: 'sum', from: '2026-08-01', to: '2026-08-02' })
    expect(points.map((p) => p.value)).toEqual([2200, 2350])
    expect(points.map((p) => p.source)).toEqual(['provider', 'merged'])
  })

  it('ignores the provider row on a day that has a merged one', () => {
    insertDaily({ localDate: '2026-08-01', value: 900, source: 'merged' })
    insertDaily({ localDate: '2026-08-01', value: 400, source: 'provider' })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([900])
  })

  // The HTTP surface's ETag needs the newest updated_at_ms among the rows an answer drew on,
  // and daily is the only reader over that column anywhere in core.
  it('carries updatedAtMs through, including a null one', () => {
    insertDaily({ localDate: '2026-08-01', value: 900, updatedAtMs: 1_770_000_000_000 })
    insertDaily({ localDate: '2026-08-02', value: 800 })
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-02' })
    expect(points[0]?.updatedAtMs).toBe(1_770_000_000_000)
    expect(points[1]?.updatedAtMs).toBeNull()
  })

  it('returns only merged rows when merged is named, so provenance stays askable', () => {
    // Not the same question as the default. This one asks which days we reconciled ourselves.
    insertDaily({ localDate: '2026-08-01', value: 2200, metric: 'total_calories', source: 'provider' })
    insertDaily({ localDate: '2026-08-02', value: 2350, metric: 'total_calories', source: 'merged' })
    const { points } = query.series({
      metric: 'total_calories', agg: 'sum', from: '2026-08-01', to: '2026-08-02', source: 'merged',
    })
    expect(points.map((p) => p.value)).toEqual([2350])
  })
})

describe('PersonQuery.series, the metric a phone rolls up instead of a daily type', () => {
  it('answers daily_hrv from the rolled up hrv when nothing wrote the daily name', () => {
    // The measured shape of a companion instance: `hrv` has rows, `daily_hrv` has none, because
    // Health Connect computes no daily HRV summary and the phone has no Google daily type to
    // send. The card asks for the daily name and used to get an empty series while the number
    // sat one name away, already derived.
    insertDaily({ localDate: '2026-08-01', value: 42, metric: 'hrv', agg: 'mean', source: 'merged' })

    const { points } = query.series({ metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([42])
  })

  it('reads the merged hrv rather than one device, the same choice every series makes', () => {
    insertSource('phone')
    insertDaily({ localDate: '2026-08-01', value: 30, metric: 'hrv', agg: 'mean', source: 'phone' })
    insertDaily({ localDate: '2026-08-01', value: 42, metric: 'hrv', agg: 'mean', source: 'merged' })

    const { points } = query.series({ metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([42])
    expect(points.map((p) => p.source)).toEqual(['merged'])
  })

  // The fallback reads a second name, and the two halves of one answer have to agree about which
  // source wins. A person on both paths keeps a Google watch and a phone reporting the same
  // reading, so `hrv` holds a provider row and a merged one for the same date. `#rowsOf` orders by
  // localDate alone, which is the prefix of `daily_natural`, so SQLite answers it in rowid order:
  // the tie fell to whichever row was written last, which is the second row in each pair below.
  // Writing the provider row there is what makes the unfixed read answer 30 for a day whose merged
  // row says 42, so the fix is visible here and the order it depended on is pinned by the next test.
  it('prefers merged on a day both names hold a row for, rolled fallback included', () => {
    insertDaily({ localDate: '2026-08-01', value: 30, metric: 'hrv', agg: 'mean', source: 'provider' })
    insertDaily({ localDate: '2026-08-01', value: 42, metric: 'hrv', agg: 'mean', source: 'merged' })

    const { points } = query.series({ metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([42])
    expect(points.map((p) => p.source)).toEqual(['merged'])
  })

  it('picks the same row whichever order the two arrived in', () => {
    // Passes before the fix as well, and is here for that reason: it pins the nondeterminism the
    // test above depends on, so a reader cannot conclude that the pair is ordered by anything but
    // insertion. A fix that only reversed the comparison would pass one of the two and fail this.
    insertDaily({ localDate: '2026-08-01', value: 42, metric: 'hrv', agg: 'mean', source: 'merged' })
    insertDaily({ localDate: '2026-08-01', value: 30, metric: 'hrv', agg: 'mean', source: 'provider' })

    const { points } = query.series({ metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([42])
  })

  it('holds the same rule on a series that mixes the two names', () => {
    // The shape the fallback exists for: the daily name has one day, the rolled name has both,
    // and the day only the rolled name answers is the one carrying the tie. The provider row is
    // inserted last for the reason above, so the unfixed read answers 42 instead of 97.
    insertDaily({ localDate: '2026-08-01', value: 55, metric: 'daily_spo2', agg: 'last', source: 'provider' })
    insertDaily({ localDate: '2026-08-02', value: 97, metric: 'spo2', agg: 'mean', source: 'merged' })
    insertDaily({ localDate: '2026-08-02', value: 96, metric: 'spo2', agg: 'mean', source: 'provider' })

    const { points } = query.series({ metric: 'daily_spo2', agg: 'last', from: '2026-08-01', to: '2026-08-02' })
    expect(points.map((p) => p.value)).toEqual([55, 97])
    expect(points.map((p) => p.source)).toEqual(['provider', 'merged'])
  })

  it('still reads one source alone when a source is named, rolled fallback included', () => {
    // The other half of the same rule. Naming a source asks what that device reported, and the
    // fallback must not answer it with the row we merged from every device.
    insertSource('phone')
    insertDaily({ localDate: '2026-08-01', value: 30, metric: 'hrv', agg: 'mean', source: 'provider' })
    insertDaily({ localDate: '2026-08-01', value: 42, metric: 'hrv', agg: 'mean', source: 'merged' })
    insertDaily({ localDate: '2026-08-01', value: 28, metric: 'hrv', agg: 'mean', source: 'phone' })

    const { points } = query.series({
      metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-01', source: 'phone',
    })
    expect(points.map((p) => p.value)).toEqual([28])
    expect(points.map((p) => p.source)).toEqual(['phone'])
  })

  it('does not take the fallback when the daily row exists for that date', () => {
    // The one that must not move. daily_hrv is the device's own summary, and a fallback that
    // outranked it would answer a question about the watch with a number about the phone. This
    // says nothing about a Google instance in general: see the marking tests below for the day
    // that does change, and DEVICE_ROLLED_EQUIVALENT's comment for why it changes on purpose.
    insertDaily({ localDate: '2026-08-01', value: 55, metric: 'daily_hrv', agg: 'last', source: 'provider' })
    insertDaily({ localDate: '2026-08-01', value: 42, metric: 'hrv', agg: 'mean', source: 'merged' })

    const { points } = query.series({ metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-01' })
    expect(points.map((p) => p.value)).toEqual([55])
    expect(points.map((p) => p.source)).toEqual(['provider'])
    expect(points.map((p) => p.filled)).toEqual([false])
  })

  it('marks the filled day and leaves the answered day unmarked, in the same series', () => {
    // The two shapes a reader has to be able to tell apart, from one query: a day the daily name
    // answered itself, and a day only the rolled fallback did. Same call, same result array,
    // `filled` is the one field a consumer can branch on to say which is which.
    insertDaily({ localDate: '2026-08-01', value: 55, metric: 'daily_spo2', agg: 'last', source: 'provider' })
    insertDaily({ localDate: '2026-08-02', value: 97, metric: 'spo2', agg: 'mean', source: 'merged' })

    const { points } = query.series({ metric: 'daily_spo2', agg: 'last', from: '2026-08-01', to: '2026-08-02' })
    expect(points.map((p) => p.value)).toEqual([55, 97])
    expect(points.map((p) => p.filled)).toEqual([false, true])
  })

  it('answers nothing for respiratory_rate, because the phone only has the night', () => {
    // The asymmetry, held on purpose. Google summarises a whole day of breathing; the phone
    // summarises the night, under `sleep_respiratory_rate`. Mapping the day's card onto the
    // night's number would answer the question it asked with a different one.
    insertDaily({ localDate: '2026-08-01', value: 14, metric: 'sleep_respiratory_rate', agg: 'last', source: 'merged' })

    const { points } = query.series({ metric: 'respiratory_rate', agg: 'last', from: '2026-08-01', to: '2026-08-01' })
    expect(points).toEqual([])
  })
})

describe('PersonQuery.series with a point budget', () => {
  it('thins on the index, keeping the first and last local date', () => {
    for (let day = 1; day <= 20; day += 1) {
      insertDaily({ localDate: `2026-08-${String(day).padStart(2, '0')}`, value: day })
    }
    const { points } = query.series({
      metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-20', points: 5,
    })
    expect(points.length).toBeLessThanOrEqual(5)
    expect(points[0]?.localDate).toBe('2026-08-01')
    expect(points.at(-1)?.localDate).toBe('2026-08-20')
  })

  it('returns every point when no budget is given', () => {
    for (let day = 1; day <= 5; day += 1) {
      insertDaily({ localDate: `2026-08-0${day}`, value: day })
    }
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-05' })
    expect(points).toHaveLength(5)
  })

  // The spec is explicit that reduction is not optional politeness: a client handed 200 points
  // where 365 existed, with no way to know, cannot state the basis of what it drew. series used
  // to discard thin's reduction outright; it now answers the same shape intraday already does.
  it('reports the reduction when it thins, matching intraday\'s shape', () => {
    for (let day = 1; day <= 20; day += 1) {
      insertDaily({ localDate: `2026-08-${String(day).padStart(2, '0')}`, value: day })
    }
    const { reduction } = query.series({
      metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-20', points: 5,
    })
    expect(reduction).toMatchObject({ method: 'lttb', from: 20 })
  })

  it('reports no reduction when nothing was thinned', () => {
    for (let day = 1; day <= 5; day += 1) {
      insertDaily({ localDate: `2026-08-0${day}`, value: day })
    }
    const { reduction } = query.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-05' })
    expect(reduction).toBeNull()
  })

  it('keeps the filled mark on a point that survives thinning', () => {
    // thin() carries the same DailyPoint object through, so LTTB always keeping the first and
    // last index is what makes this deterministic: day one has its own daily_hrv row, day twenty
    // has only the rolled hrv fallback, and both are guaranteed to survive a budget of 5.
    for (let day = 1; day <= 19; day += 1) {
      insertDaily({ localDate: `2026-08-${String(day).padStart(2, '0')}`, value: day, metric: 'daily_hrv', agg: 'last' })
    }
    insertDaily({ localDate: '2026-08-20', value: 99, metric: 'hrv', agg: 'mean' })

    const { points } = query.series({
      metric: 'daily_hrv', agg: 'last', from: '2026-08-01', to: '2026-08-20', points: 5,
    })
    expect(points[0]?.localDate).toBe('2026-08-01')
    expect(points[0]?.filled).toBe(false)
    expect(points.at(-1)?.localDate).toBe('2026-08-20')
    expect(points.at(-1)?.filled).toBe(true)
  })
})

describe('PersonQuery.intraday', () => {
  const NINE_AM = Date.UTC(2026, 7, 22, 9, 0)

  it("reads the person's own samples for the local day", () => {
    insertSource('p1-watch')
    addSample({ utcMs: NINE_AM, value: 62 })
    const out = query.intraday({ metric: 'heart_rate', localDate: '2026-08-22' })
    expect(out.points).toHaveLength(1)
    expect(out.points[0]?.mean).toBe(62)
  })

  it('is bound to its own person rather than one sharing the same instant', () => {
    seedPerson(test.db, 'other')
    insertSource('p1-watch', 'p1')
    insertSource('other-watch', 'other')
    addSample({ utcMs: NINE_AM, value: 62, personId: 'p1', sourceId: 'p1-watch' })
    addSample({ utcMs: NINE_AM, value: 999, personId: 'other', sourceId: 'other-watch' })

    const out = query.intraday({ metric: 'heart_rate', localDate: '2026-08-22' })
    expect(out.points.map((p) => p.mean)).toEqual([62])
  })

  it('refuses a malformed local date', () => {
    expect(() => query.intraday({ metric: 'heart_rate', localDate: 'not-a-date' })).toThrow(ConfigError)
  })

  // Every other reader validates its metric through requireMetricAndAgg. intraday called only
  // requireDate, so a typo answered with an empty result rather than an error: an emptiness
  // indistinguishable from "this person has no data", which in M4 becomes an agent stating a
  // false thing about a health record.
  it('refuses a metric the catalogue does not declare', () => {
    expect(() => query.intraday({ metric: 'not_a_metric', localDate: '2026-08-22' })).toThrow(ConfigError)
  })
})

describe('PersonQuery.sleepNights', () => {
  const BEDTIME = Date.UTC(2026, 7, 21, 21, 0)
  const H = 3_600_000

  it("reads the person's own nights in range", () => {
    insertSource('p1-watch')
    insertSession({
      id: 'n1', kind: 'sleep', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22',
    })
    const nights = query.sleepNights({ from: '2026-08-22', to: '2026-08-22' })
    expect(nights).toHaveLength(1)
    expect(nights[0]?.sessionIds).toEqual(['n1'])
  })

  it('is bound to its own person rather than one sleeping the same night', () => {
    seedPerson(test.db, 'other')
    insertSource('p1-watch', 'p1')
    insertSource('other-watch', 'other')
    insertSession({
      id: 'n1', kind: 'sleep', personId: 'p1', sourceId: 'p1-watch',
      startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22',
    })
    insertSession({
      id: 'n2', kind: 'sleep', personId: 'other', sourceId: 'other-watch',
      startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22',
    })

    const nights = query.sleepNights({ from: '2026-08-22', to: '2026-08-22' })
    expect(nights).toHaveLength(1)
    expect(nights[0]?.sessionIds).toEqual(['n1'])
  })

  it('refuses a reversed range', () => {
    expect(() => query.sleepNights({ from: '2026-08-31', to: '2026-08-01' })).toThrow(ConfigError)
  })
})

describe('PersonQuery.sessions', () => {
  const START = Date.UTC(2026, 7, 21, 17, 0)
  const H = 3_600_000

  it("reads the person's own sessions of the requested kind", () => {
    insertSource('p1-watch')
    insertSession({
      id: 'run', kind: 'exercise', startMs: START, endMs: START + H, localDate: '2026-08-21',
    })
    const out = query.sessions({ kind: 'exercise', from: '2026-08-21', to: '2026-08-21' })
    expect(out.map((s) => s.id)).toEqual(['run'])
  })

  it('is bound to its own person rather than one exercising the same day', () => {
    seedPerson(test.db, 'other')
    insertSource('p1-watch', 'p1')
    insertSource('other-watch', 'other')
    insertSession({
      id: 'run', kind: 'exercise', personId: 'p1', sourceId: 'p1-watch',
      startMs: START, endMs: START + H, localDate: '2026-08-21',
    })
    insertSession({
      id: 'other-run', kind: 'exercise', personId: 'other', sourceId: 'other-watch',
      startMs: START, endMs: START + H, localDate: '2026-08-21',
    })

    const out = query.sessions({ kind: 'exercise', from: '2026-08-21', to: '2026-08-21' })
    expect(out.map((s) => s.id)).toEqual(['run'])
  })

  it('refuses a reversed range', () => {
    expect(() => query.sessions({ kind: 'exercise', from: '2026-08-31', to: '2026-08-01' }))
      .toThrow(ConfigError)
  })

  // kind is typed as 'sleep' | 'exercise', but the two direct consumers, an HTTP query string
  // and a language model's tool arguments, both sit outside the type system: a caller passing
  // anything else has the same shape at runtime as the metric typo requireMetricAndAgg exists to
  // catch, so it gets the same treatment rather than reading the sessions table for a kind that
  // can never match a row and calling the empty result an answer.
  it('refuses a kind other than sleep or exercise', () => {
    expect(() => query.sessions({
      kind: 'workout' as unknown as 'exercise', from: '2026-08-01', to: '2026-08-01',
    })).toThrow(ConfigError)
  })
})

describe('PersonQuery.workoutRoute', () => {
  const START = Date.UTC(2026, 7, 21, 17, 0)
  const H = 3_600_000

  const insertRoutePoint = (o: {
    id: string, sessionId: string, ordinal: number, atMs: number,
    latitude: number, longitude: number, altitudeMetres?: number | null,
    horizontalAccuracyMetres?: number | null, verticalAccuracyMetres?: number | null,
  }) =>
    test.db.insert(sessionRoutes).values({
      id: o.id, sessionId: o.sessionId, ordinal: o.ordinal, atMs: o.atMs,
      latitude: o.latitude, longitude: o.longitude,
      altitudeMetres: o.altitudeMetres ?? null,
      horizontalAccuracyMetres: o.horizontalAccuracyMetres ?? null,
      verticalAccuracyMetres: o.verticalAccuracyMetres ?? null,
    }).run()

  it("reads the person's own route, oldest point first regardless of insertion order", () => {
    insertSource('p1-watch')
    insertSession({
      id: 'run', kind: 'exercise', startMs: START, endMs: START + H, localDate: '2026-08-21',
    })
    insertRoutePoint({
      id: 'run-1', sessionId: 'run', ordinal: 1, atMs: START + 60_000,
      latitude: 10.2, longitude: 20.4,
    })
    insertRoutePoint({
      id: 'run-0', sessionId: 'run', ordinal: 0, atMs: START,
      latitude: 10.1, longitude: 20.3, altitudeMetres: 5, horizontalAccuracyMetres: 3, verticalAccuracyMetres: 4,
    })

    const out = query.workoutRoute({ sessionId: 'run' })
    expect(out?.map((p) => p.latitude)).toEqual([10.1, 10.2])
    expect(out?.[0]).toMatchObject({ altitudeMetres: 5, horizontalAccuracyMetres: 3, verticalAccuracyMetres: 4 })
  })

  it('answers an empty route, not null, for a session that recorded none', () => {
    insertSource('p1-watch')
    insertSession({
      id: 'run', kind: 'exercise', startMs: START, endMs: START + H, localDate: '2026-08-21',
    })
    expect(query.workoutRoute({ sessionId: 'run' })).toEqual([])
  })

  it('answers null for a session id naming nothing this person owns', () => {
    expect(query.workoutRoute({ sessionId: 'missing' })).toBeNull()
  })

  // readSession serves sleep rows too, and a route left behind under one by a bad write must not
  // surface: the same kind guard readWorkoutSplits and readWorkoutCardioLoad already state.
  it('answers an empty route for a sleep session even if a route row exists under it', () => {
    insertSource('p1-watch')
    insertSession({
      id: 'night', kind: 'sleep', startMs: START, endMs: START + 8 * H, localDate: '2026-08-21',
    })
    insertRoutePoint({ id: 'night-0', sessionId: 'night', ordinal: 0, atMs: START, latitude: 10.1, longitude: 20.3 })

    expect(query.workoutRoute({ sessionId: 'night' })).toEqual([])
  })

  it('is bound to its own person rather than one exercising the same day', () => {
    seedPerson(test.db, 'other')
    insertSource('p1-watch', 'p1')
    insertSource('other-watch', 'other')
    insertSession({
      id: 'run', kind: 'exercise', personId: 'p1', sourceId: 'p1-watch',
      startMs: START, endMs: START + H, localDate: '2026-08-21',
    })
    insertSession({
      id: 'other-run', kind: 'exercise', personId: 'other', sourceId: 'other-watch',
      startMs: START, endMs: START + H, localDate: '2026-08-21',
    })
    insertRoutePoint({ id: 'other-run-0', sessionId: 'other-run', ordinal: 0, atMs: START, latitude: 10.1, longitude: 20.3 })

    expect(query.workoutRoute({ sessionId: 'other-run' })).toBeNull()
  })
})

describe('PersonQuery.trend', () => {
  const seedFlat = (personId: string, value: number) => {
    for (let day = 1; day <= 10; day += 1) {
      insertDaily({ localDate: `2026-08-${String(day).padStart(2, '0')}`, value, personId })
    }
  }

  it("smooths the person's own series", () => {
    seedFlat('p1', 80)
    const out = query.trend({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-10' })
    expect(out.every((p) => p.value === 80)).toBe(true)
  })

  it('is bound to its own person rather than one with wildly different readings', () => {
    seedPerson(test.db, 'other')
    seedFlat('p1', 80)
    seedFlat('other', 999)
    const out = query.trend({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-10' })
    expect(out.every((p) => p.value === 80)).toBe(true)
  })

  it('refuses an unknown metric', () => {
    expect(() => query.trend({ metric: 'sleep', agg: 'sum', from: '2026-08-01', to: '2026-08-10' }))
      .toThrow(ConfigError)
  })
})

describe('PersonQuery argument validation', () => {
  // Every emptiness these would otherwise return is indistinguishable from "this person has no
  // data", which in M4 becomes an agent stating a false thing about a health record.
  it('refuses an unpadded date rather than silently comparing it as a string', () => {
    // '2026-08-05' >= '2026-8-1' is false, so the whole month would come back empty.
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: '2026-8-1', to: '2026-08-31' }))
      .toThrow(ConfigError)
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-8-1' })).toThrow(ConfigError)
    expect(() => query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-8-1', to: '2026-08-31' }))
      .toThrow(ConfigError)
  })

  it('names the offending value, so a caller can say which argument was wrong', () => {
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-8-1' })).toThrow(/2026-8-1/)
  })

  it('refuses a reversed range rather than returning nothing', () => {
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: '2026-08-31', to: '2026-08-01' }))
      .toThrow(ConfigError)
    expect(() => query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-31', to: '2026-08-01' }))
      .toThrow(ConfigError)
  })

  it('refuses a plainly malformed date in every method', () => {
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: 'last tuesday', to: '2026-08-31' }))
      .toThrow(ConfigError)
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: 'last tuesday' })).toThrow(ConfigError)
    expect(() => query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: 'last tuesday' }))
      .toThrow(ConfigError)
  })

  it('refuses a metric the catalogue does not declare', () => {
    // 'sleep' is the data type id, not a metric. It has no rows and never will.
    expect(() => query.series({ metric: 'sleep', agg: 'sum', from: '2026-08-01', to: '2026-08-07' }))
      .toThrow(ConfigError)
    expect(() => query.baseline({ metric: 'sleep', agg: 'sum', on: '2026-08-07' })).toThrow(ConfigError)
    expect(() => query.comparePeriods({ metric: 'sleep', agg: 'sum', from: '2026-08-01', to: '2026-08-07' }))
      .toThrow(ConfigError)
  })

  it('refuses an aggregate the metric does not declare', () => {
    // Summing heart rate is not a number anyone means, and 'avg' is not what the column is called.
    expect(() => query.series({ metric: 'heart_rate', agg: 'sum', from: '2026-08-01', to: '2026-08-07' }))
      .toThrow(ConfigError)
    expect(() => query.series({ metric: 'heart_rate', agg: 'avg', from: '2026-08-01', to: '2026-08-07' }))
      .toThrow(/mean/)
  })
})

// `source` was the last parameter on this surface still answering a value it could not honour
// with 200 and an empty result. Every read that takes one narrows with an equality test, so a
// typo matched no row and came back indistinguishable from "this person has no data" for the
// range asked for, which in M4 becomes an agent stating a false thing about a health record.
describe('PersonQuery source validation', () => {
  const RANGE = { metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-07' }

  it('refuses an unknown source on every daily backed read', () => {
    insertSource('watch')
    expect(() => query.series({ ...RANGE, source: 'wtach' })).toThrow(ConfigError)
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-07', source: 'wtach' }))
      .toThrow(ConfigError)
    expect(() => query.comparePeriods({ ...RANGE, source: 'wtach' })).toThrow(ConfigError)
    expect(() => query.trend({ ...RANGE, source: 'wtach' })).toThrow(ConfigError)
  })

  it('refuses an unknown source on every tier 2 read', () => {
    insertSource('p1-watch')
    expect(() => query.intraday({ metric: 'heart_rate', localDate: '2026-08-22', sourceId: 'p1-wtach' }))
      .toThrow(ConfigError)
    expect(() => query.sleepNights({ from: '2026-08-01', to: '2026-08-07', sourceId: 'p1-wtach' }))
      .toThrow(ConfigError)
    expect(() => query.sessions({ kind: 'exercise', from: '2026-08-01', to: '2026-08-07', sourceId: 'p1-wtach' }))
      .toThrow(ConfigError)
  })

  it('names the value it refused and what this person actually has', () => {
    insertSource('watch')
    expect(() => query.series({ ...RANGE, source: 'wtach' })).toThrow(/'wtach'/)
    expect(() => query.series({ ...RANGE, source: 'wtach' })).toThrow(/watch/)
  })

  it('says plainly when the person has no sources at all, rather than listing nothing', () => {
    expect(() => query.intraday({ metric: 'heart_rate', localDate: '2026-08-22', sourceId: 'watch' }))
      .toThrow(/no sources at all/)
  })

  // The registry, not the rows in range: a device that reported nothing on the days asked for is
  // a real source whose answer is genuinely empty, and refusing it would turn a true empty result
  // into an error.
  it('accepts a registered source with no rows in the range asked for', () => {
    insertSource('watch')
    expect(query.series({ ...RANGE, source: 'watch' }).points).toEqual([])
  })

  it('keeps accepting merged and provider on a daily backed read, since neither is a device', () => {
    insertDaily({ localDate: '2026-08-01', value: 900, source: 'merged' })
    insertDaily({ localDate: '2026-08-02', value: 800, source: 'provider' })
    expect(query.series({ ...RANGE, source: 'merged' }).points.map((p) => p.value)).toEqual([900])
    expect(query.series({ ...RANGE, source: 'provider' }).points.map((p) => p.value)).toEqual([800])
  })

  // `samples`, `sessions` and `session_segments` are the normalized tier, written per device.
  // Nothing there ever carries a merge's name, so asking for one is the same empty answer a typo
  // gave, and gets the same refusal.
  it('refuses merged on a tier 2 read, where no row can ever carry it', () => {
    insertSource('p1-watch')
    expect(() => query.intraday({ metric: 'heart_rate', localDate: '2026-08-22', sourceId: 'merged' }))
      .toThrow(ConfigError)
  })

  // The registry is read per person, so this is the isolation rule showing up in a refusal: the
  // id exists, and it still is not one of this person's to ask about.
  it("refuses another person's source id", () => {
    seedPerson(test.db, 'other')
    insertSource('other-watch', 'other')
    expect(() => query.series({ ...RANGE, source: 'other-watch' })).toThrow(ConfigError)
  })
})

describe('PersonQuery.baseline', () => {
  const seedRun = (fromDay: number, count: number, value: (at: number) => number) => {
    for (let at = 0; at < count; at += 1) {
      insertDaily({ localDate: `2026-08-${String(fromDay + at).padStart(2, '0')}`, value: value(at) })
    }
  }

  it('averages the window ending the day before the date asked about', () => {
    // Five days at 10, then a wild reading on the sixth. The baseline for the sixth must not
    // contain it, or the reading would be judged against a centre it moved itself.
    seedRun(1, 5, () => 10)
    insertDaily({ localDate: '2026-08-06', value: 1000 })

    const baseline = query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-06', windowDays: 5 })
    expect(baseline?.center).toBeCloseTo(10, 10)
    expect(baseline?.n).toBe(5)
  })

  it('reaches back exactly the window it was given', () => {
    seedRun(1, 10, (at) => at)
    // Window of 3 ending on the day before the 8th: the 5th, 6th and 7th, values 4, 5 and 6.
    const baseline = query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-08', windowDays: 3 })
    expect(baseline?.n).toBe(3)
    expect(baseline?.center).toBeCloseTo(5, 10)
  })

  it('defaults to the stated window', () => {
    seedRun(1, 10, () => 100)
    const baseline = query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-20' })
    // The default reaches far enough back to include all ten days and finds no more.
    expect(baseline?.n).toBe(10)
  })

  it('marks a short history thin rather than pretending', () => {
    seedRun(1, 3, () => 100)
    expect(query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-20' })?.thin).toBe(true)
  })

  it('returns null when there is no history at all', () => {
    expect(query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-20' })).toBeNull()
  })

  it('refuses a windowDays that is not a positive integer, rather than computing a reversed range', () => {
    // windowDays: 0 used to compute a `from` after `to` and throw a ConfigError naming dates the
    // caller never passed. The caller passed windowDays; that is what the message should name.
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-10', windowDays: 0 }))
      .toThrow(ConfigError)
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-10', windowDays: 0 }))
      .toThrow(/windowDays/)
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-10', windowDays: -5 }))
      .toThrow(ConfigError)
    expect(() => query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-10', windowDays: 1.5 }))
      .toThrow(ConfigError)
  })

  it('counts only the days that have a row, so a gap is absent rather than zero', () => {
    insertDaily({ localDate: '2026-08-01', value: 10 })
    insertDaily({ localDate: '2026-08-05', value: 20 })
    const baseline = query.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-10', windowDays: 60 })
    expect(baseline?.n).toBe(2)
    expect(baseline?.center).toBeCloseTo(15, 10)
  })

  it('drops barely worn days for a metric whose coverage says something', () => {
    // A watch worn only in the mornings gives a day at 0.2 coverage whose mean is a systematic
    // undercount, not a low reading. Left in, the centre sinks and the first properly worn day
    // scores a large positive z, which is a wear artefact reported as a health signal.
    for (let at = 0; at < 10; at += 1) {
      insertDaily({
        localDate: `2026-08-${String(1 + at).padStart(2, '0')}`,
        value: 60, metric: 'heart_rate', agg: 'mean', coverage: 0.9,
      })
      insertDaily({
        localDate: `2026-08-${String(11 + at).padStart(2, '0')}`,
        value: 30, metric: 'heart_rate', agg: 'mean', coverage: 0.2,
      })
    }
    const baseline = query.baseline({ metric: 'heart_rate', agg: 'mean', on: '2026-08-21', windowDays: 20 })
    expect(baseline?.n).toBe(10)
    expect(baseline?.center).toBeCloseTo(60, 10)
  })

  it('keeps every day for a metric whose coverage is not a quality signal', () => {
    // resting_heart_rate arrives once a day, so a perfect day reads 1/24. Dropping those would
    // leave the metric behind the product's flagship example question with no baseline at all.
    for (let at = 0; at < 20; at += 1) {
      insertDaily({
        localDate: `2026-08-${String(1 + at).padStart(2, '0')}`,
        value: 58, metric: 'resting_heart_rate', agg: 'last', coverage: 1 / 24,
      })
    }
    const baseline = query.baseline({ metric: 'resting_heart_rate', agg: 'last', on: '2026-08-21', windowDays: 20 })
    expect(baseline?.n).toBe(20)
    expect(baseline?.thin).toBe(false)
  })

  it('keeps a day whose coverage is null, because null is not a zero', () => {
    for (let at = 0; at < 20; at += 1) {
      insertDaily({
        localDate: `2026-08-${String(1 + at).padStart(2, '0')}`,
        value: 420, metric: 'sleep_asleep_minutes', coverage: null,
      })
    }
    const baseline = query.baseline({ metric: 'sleep_asleep_minutes', agg: 'sum', on: '2026-08-21', windowDays: 20 })
    expect(baseline?.n).toBe(20)
  })
})

describe('PersonQuery.comparePeriods', () => {
  const seedWeek = (fromDay: number, value: number, coverage: number | null = 0.9) => {
    for (let at = 0; at < 7; at += 1) {
      insertDaily({
        localDate: `2026-08-${String(fromDay + at).padStart(2, '0')}`, value, coverage,
      })
    }
  }

  it('compares a week against the week immediately before it', () => {
    seedWeek(1, 80)
    seedWeek(8, 100)
    const insight = query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-14' })
    expect(insight.current).toBeCloseTo(100, 10)
    expect(insight.previous).toBeCloseTo(80, 10)
    expect(insight.delta).toBeCloseTo(20, 10)
    expect(insight.periodDays).toBe(7)
    expect(insight.suppressed).toBe(false)
  })

  it('suppresses when the current week is full of holes', () => {
    seedWeek(1, 80)
    insertDaily({ localDate: '2026-08-08', value: 100 })
    insertDaily({ localDate: '2026-08-09', value: 100 })
    const insight = query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-14' })
    expect(insight.suppressed).toBe(true)
    expect(insight.reason).toBe('thin-days')
    expect(insight.delta).toBeNull()
  })

  it('does not suppress a sleep comparison for having null coverage', () => {
    // Every sleep row carries a null coverage on purpose. If that counted as zero, the sleep
    // page would never show an insight at all, which is the opposite of what the rule is for.
    for (let at = 0; at < 7; at += 1) {
      insertDaily({ localDate: `2026-08-${String(1 + at).padStart(2, '0')}`, value: 420, metric: 'sleep_asleep_minutes', coverage: null })
      insertDaily({ localDate: `2026-08-${String(8 + at).padStart(2, '0')}`, value: 480, metric: 'sleep_asleep_minutes', coverage: null })
    }
    const insight = query.comparePeriods({ metric: 'sleep_asleep_minutes', agg: 'sum', from: '2026-08-08', to: '2026-08-14' })
    expect(insight.suppressed).toBe(false)
    expect(insight.delta).toBeCloseTo(60, 10)
  })

  it('measures the previous period as the same number of days, immediately before', () => {
    // A three day window ending the 10th compares against the 5th to the 7th, not against a
    // week or a calendar month.
    for (const day of [5, 6, 7]) insertDaily({ localDate: `2026-08-0${day}`, value: 10 })
    for (const day of [8, 9]) insertDaily({ localDate: `2026-08-0${day}`, value: 20 })
    insertDaily({ localDate: '2026-08-10', value: 20 })
    const insight = query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-10' })
    expect(insight.periodDays).toBe(3)
    expect(insight.previousDays).toBe(3)
    expect(insight.previous).toBeCloseTo(10, 10)
    expect(insight.current).toBeCloseTo(20, 10)
  })

  it('does not suppress a once-a-day metric for reading one hour in twenty four', () => {
    // resting_heart_rate arrives once a day, so coverage is 1/24 = 0.0417 on a perfect week.
    // Judged against a threshold of 0.5 it was suppressed always and forever, which blanked the
    // whole Recovery page and the metric behind the product's own flagship example question.
    for (let at = 0; at < 7; at += 1) {
      insertDaily({
        localDate: `2026-08-${String(1 + at).padStart(2, '0')}`,
        value: 58, metric: 'resting_heart_rate', agg: 'last', coverage: 1 / 24,
      })
      insertDaily({
        localDate: `2026-08-${String(8 + at).padStart(2, '0')}`,
        value: 62, metric: 'resting_heart_rate', agg: 'last', coverage: 1 / 24,
      })
    }
    const insight = query.comparePeriods({
      metric: 'resting_heart_rate', agg: 'last', from: '2026-08-08', to: '2026-08-14',
    })
    expect(insight.suppressed).toBe(false)
    expect(insight.delta).toBeCloseTo(4, 10)
    // Null rather than 0.0417: the number exists in the row and means nothing about quality here.
    expect(insight.currentCoverage).toBeNull()
  })

  it('still suppresses a continuously sampled metric that was barely worn', () => {
    // heart_rate is sampled all day, so 0.1 is a watch worn for a couple of hours and its mean
    // is an artefact. The gate has to keep working exactly where coverage does mean something.
    for (let at = 0; at < 7; at += 1) {
      insertDaily({
        localDate: `2026-08-${String(1 + at).padStart(2, '0')}`,
        value: 58, metric: 'heart_rate', agg: 'mean', coverage: 0.1,
      })
      insertDaily({
        localDate: `2026-08-${String(8 + at).padStart(2, '0')}`,
        value: 62, metric: 'heart_rate', agg: 'mean', coverage: 0.1,
      })
    }
    const insight = query.comparePeriods({
      metric: 'heart_rate', agg: 'mean', from: '2026-08-08', to: '2026-08-14',
    })
    expect(insight.suppressed).toBe(true)
    expect(insight.reason).toBe('thin-coverage')
    expect(insight.currentCoverage).toBeCloseTo(0.1, 10)
  })

  it('says which two ranges it compared, so nothing downstream re-derives them', () => {
    seedWeek(1, 80)
    seedWeek(8, 100)
    const insight = query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-14' })
    expect(insight.currentRange).toEqual({ from: '2026-08-08', to: '2026-08-14' })
    expect(insight.previousRange).toEqual({ from: '2026-08-01', to: '2026-08-07' })
    expect(insight.currentCoverage).toBeCloseTo(0.9, 10)
    expect(insight.previousCoverage).toBeCloseTo(0.9, 10)
  })

  it('still says what it compared when it refuses, because that is the explanation', () => {
    seedWeek(1, 80)
    insertDaily({ localDate: '2026-08-08', value: 100 })
    const insight = query.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-14' })
    expect(insight.suppressed).toBe(true)
    expect(insight.currentRange).toEqual({ from: '2026-08-08', to: '2026-08-14' })
    expect(insight.previousRange).toEqual({ from: '2026-08-01', to: '2026-08-07' })
    expect(insight.currentDays).toBe(1)
    expect(insight.previousDays).toBe(7)
    expect(insight.currentCoverage).toBeCloseTo(0.9, 10)
    expect(insight.delta).toBeNull()
  })

  // The comparison period is derived, never supplied. Stepping a wide range back by its own
  // length lands outside the calendar, and the refusal used to name that derived date: a caller
  // who sent 1000-01-01 read `got '-008000-01'` and had a range to find in their own code that
  // was not in it.
  it('names the range the caller passed when the period before it falls off the calendar', () => {
    const wide = { metric: 'steps', agg: 'sum', from: '1000-01-01', to: '9999-12-31' }
    expect(() => query.comparePeriods(wide)).toThrow(ConfigError)
    expect(() => query.comparePeriods(wide)).toThrow(/1000-01-01/)
    expect(() => query.comparePeriods(wide)).toThrow(/9999-12-31/)
    // And says where the range it is refusing came from, since the caller never wrote that one.
    expect(() => query.comparePeriods(wide)).toThrow(/period of equal length immediately before/)
    expect(() => query.comparePeriods(wide)).not.toThrow(/-008000/)
  })
})

describe('PersonQuery.compare', () => {
  const NOW = { from: '2026-06-09', to: '2026-09-06' }
  const BEFORE = { from: '2026-03-11', to: '2026-06-08' }
  type Row = Parameters<typeof insertDaily>[0]
  /** A row for each day of a span; `at` gets the day's place in it. */
  const seed = (span: { from: string, to: string }, at: (i: number, localDate: string) => Omit<Row, 'localDate'> | null) =>
    datesIn(span).forEach((localDate, i) => {
      const row = at(i, localDate)
      if (row !== null) insertDaily({ localDate, ...row })
    })
  const steps = { metric: 'steps', agg: 'sum' }

  it('answers for weight with 49 and 52 weigh-ins in 90 days, on the trend line', () => {
    const weighIns = (count: number, grams: number) => (i: number) =>
      (Math.floor((i + 1) * count / 90) > Math.floor(i * count / 90)
        ? { metric: 'weight', agg: 'last', coverage: null, value: grams - 20 * i + (i % 2 === 0 ? 200 : -200) }
        : null)
    seed(BEFORE, weighIns(52, 86_000))
    seed(NOW, weighIns(49, 84_200))
    const question = { metric: 'weight', agg: 'last', ...NOW }
    const insight = query.comparePeriods(question)
    expect(insight).toMatchObject({
      suppressed: false, reason: null, basis: 'trend-line', outcome: 'changed', size: null, since: null,
      currentDays: 49, previousDays: 52, periodDays: 90, currentCoverage: null, previousRange: BEFORE,
    })
    // The Weight page's own figure for the same days.
    const page = query.weightPeriod({ range: '90days', anchor: NOW.to, today: NOW.to })
    expect(page.period).toMatchObject(NOW)
    expect(insight.current).toBe(page.weight!.value)
    expect(insight.delta).toBe(page.weight!.change)
  })

  it('counts no body fat of a weigh-in the person excluded', () => {
    const question = { metric: 'body_fat', agg: 'last', ...NOW }
    const bodyFat = () => ({ metric: 'body_fat', agg: 'last', coverage: null, value: 20 })
    seed(NOW, bodyFat)
    expect(query.compare(question)).toMatchObject({ outcome: 'not_enough', reason: 'few-readings', days: [90, 0] })
    seed(BEFORE, bodyFat)
    expect(query.compare(question)).toMatchObject({ outcome: 'same', days: [90, 90], delta: 0 })
    new OverrideStore(test.db, new DeriveQueue(test.db)).put({
      personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: '2026-07-01', metric: 'weight' }),
      action: 'exclude', reason: 'test', nowMs: 2,
    })
    expect(query.compare(question)).toMatchObject({ outcome: 'same', days: [89, 90] })
  })

  it('compares VO2 max by the last reading of each period', () => {
    const reading = (localDate: string, value: number) => insertDaily({ localDate, value, metric: 'daily_vo2_max', agg: 'last', coverage: null })
    reading('2026-04-01', 40)
    reading('2026-06-01', 43.5)
    const question = { metric: 'daily_vo2_max', agg: 'last', ...NOW }
    expect(query.comparePeriods(question)).toMatchObject({ suppressed: true, reason: 'few-readings', currentDays: 0, previousDays: 2, delta: null })
    reading('2026-07-01', 50)
    reading('2026-09-01', 44.6)
    expect(query.comparePeriods(question)).toMatchObject({
      suppressed: false, outcome: 'improved', basis: 'latest-reading', current: 44.6, previous: 43.5, currentDays: 2, size: null,
    })
  })

  it('compares the weight of one scale when that is asked for', () => {
    insertSource('home')
    insertSource('gym')
    const weight = { metric: 'weight', agg: 'last', coverage: null }
    for (const span of [BEFORE, NOW]) {
      seed(span, (i) => ({ ...weight, source: 'home', value: (span === NOW ? 84_000 : 86_000) + (i % 2 === 0 ? 200 : -200) }))
      seed(span, (i) => ({ ...weight, source: 'gym', value: 90_000 + (i % 2 === 0 ? 200 : -200) }))
      // The gym's scale won every day.
      seed(span, (i) => ({ ...weight, value: 90_000 + (i % 2 === 0 ? 200 : -200) }))
    }
    const question = { metric: 'weight', agg: 'last', ...NOW }
    const home = query.compare({ ...question, source: 'home' })
    expect(home).toMatchObject({ outcome: 'changed', days: [90, 90], device: 'same' })
    expect(home.now! / 1000).toBeCloseTo(84, 1)
    expect(query.compare({ ...question, source: 'gym' })).toMatchObject({ outcome: 'same' })
    expect(query.compare(question)).toMatchObject({ outcome: 'same' })
  })

  it.each([
    ['weight', 'trend-line'], ['body_fat', 'trend-line'], ['lean_mass', 'trend-line'],
    ['body_water', 'trend-line'], ['bone_mass', 'trend-line'],
    ['daily_vo2_max', 'latest-reading'], ['vo2_max', 'latest-reading'], ['run_vo2_max', 'latest-reading'],
    ['steps', 'daily-mean'],
  ] as const)('compares %s by its %s', (metric, basis) => {
    expect(query.compare({ metric, agg: METRICS[metric]!.aggs[0]!, ...NOW }).basis).toBe(basis)
  })

  it('takes blood glucose by the rule for daily figures', () => {
    for (const localDate of ['2026-06-01', '2026-07-01']) insertDaily({ localDate, value: 90, metric: 'blood_glucose', agg: 'last', coverage: null })
    expect(query.comparePeriods({ metric: 'blood_glucose', agg: 'last', ...NOW }))
      .toMatchObject({ suppressed: true, reason: 'thin-days', basis: 'daily-mean', currentDays: 1, previousDays: 1 })
  })

  it('counts a barely observed step day in neither the mean nor currentDays', () => {
    seed({ from: '2026-08-01', to: '2026-08-07' }, () => ({ value: 80 }))
    seed({ from: '2026-08-08', to: '2026-08-14' }, (i) => (i === 3 ? { value: 1, coverage: 0.1 } : { value: 100 }))
    const insight = query.comparePeriods({ ...steps, from: '2026-08-08', to: '2026-08-14' })
    expect(insight).toMatchObject({ current: 100, previous: 80, currentDays: 6, previousDays: 7, periodDays: 7 })
    // The coverage is still over every day read, so a refusal for it can show why.
    expect(insight.currentCoverage).toBeCloseTo((6 * 0.9 + 0.1) / 7, 10)
  })

  it('reads the 26 weeks up to the end, and says improved only with those', () => {
    const question = { ...steps, from: '2026-08-24', to: '2026-09-06' }
    const day = (i: number) => ({ value: 1000 + (i % 7) * 10 })
    const swings = { from: '2026-03-09', to: '2026-08-09' }
    seed({ from: '2026-08-10', to: '2026-08-23' }, day)
    seed({ from: '2026-08-24', to: '2026-09-06' }, (i) => ({ value: 1100 + (i % 7) * 10 }))
    expect(query.compare(question)).toMatchObject({ outcome: 'unclear', delta: 100 })
    seed(swings, day)
    const answer = query.compare(question)
    expect(answer).toMatchObject({ metric: 'steps', outcome: 'improved', basis: 'daily-mean', days: [14, 14] })
    expect(answer.size).toBeGreaterThan(4)
    expect(answer.spans).toEqual({ now: { from: '2026-08-24', to: '2026-09-06' }, before: { from: '2026-08-10', to: '2026-08-23' } })
    // Only the oldest of the 26 weeks is out of line, and that alone is enough swing to doubt it.
    test.db.update(daily).set({ value: 9000 }).where(lte(daily.localDate, '2026-03-15')).run()
    expect(query.compare(question).outcome).toBe('unclear')
  })

  it('compares November with 1 to 31 October', () => {
    seed({ from: '2026-10-01', to: '2026-10-31' }, () => ({ value: 80 }))
    seed({ from: '2026-11-01', to: '2026-11-30' }, () => ({ value: 100 }))
    expect(query.comparePeriods({ ...steps, from: '2026-11-01', to: '2026-11-30' })).toMatchObject({
      currentRange: { from: '2026-11-01', to: '2026-11-30' }, previousRange: { from: '2026-10-01', to: '2026-10-31' },
      currentDays: 30, previousDays: 31, periodDays: 30,
    })
  })

  describe('with today', () => {
    const december = { from: '2026-12-01', to: '2026-12-31', today: '2026-12-27' }
    beforeEach(() => {
      seed({ from: '2026-11-04', to: '2026-12-31' }, (_, localDate) => ({ value: localDate === '2026-12-27' ? 5 : 100 }))
      seed({ from: '2026-11-04', to: '2026-12-27' }, () => ({ value: 420, metric: 'sleep_asleep_minutes', coverage: null }))
    })

    it('leaves out the days after it, and today itself for steps', () => {
      const earlier = { from: '2026-11-04', to: '2026-11-30' }
      expect(query.comparePeriods({ ...december, ...steps })).toMatchObject({
        currentRange: { from: '2026-12-01', to: '2026-12-26' }, previousRange: earlier, periodDays: 26, currentDays: 26, current: 100,
      })
      expect(query.comparePeriods({ ...december, metric: 'sleep_asleep_minutes', agg: 'sum' })).toMatchObject({
        currentRange: { from: '2026-12-01', to: '2026-12-27' }, previousRange: earlier, periodDays: 27, currentDays: 27,
      })
    })

    it('leaves nothing out of a period that ended before it, nor without it', () => {
      const week = { ...steps, from: '2026-12-20', to: '2026-12-26' }
      expect(query.comparePeriods({ ...week, today: '2026-12-27' })).toEqual(query.comparePeriods(week))
      const { today: _, ...whole } = december
      expect(query.comparePeriods({ ...whole, ...steps })).toMatchObject({
        currentRange: whole, previousRange: { from: '2026-11-01', to: '2026-11-30' }, periodDays: 31, currentDays: 31,
      })
    })

    it('answers not enough when today was the only day', () => {
      const only = { ...steps, from: '2026-12-27', to: '2026-12-27', today: '2026-12-27' }
      expect(query.comparePeriods(only)).toMatchObject({
        outcome: 'not_enough', suppressed: true, reason: 'thin-days', currentDays: 0, previousDays: 1, periodDays: 0,
        currentRange: { from: '2026-12-27', to: '2026-12-27' }, currentCoverage: null, current: null,
      })
    })

    it('leaves it out for naps, as one can still come, and keeps it for the night', () => {
      const today = '2026-12-27'
      const question = { from: '2026-12-21', to: today, today }
      // A 9 today, so that a mean with it in it shows.
      const answers = (metric: string, agg: string, o: { from: string, to: string, today: string }) => {
        test.db.delete(daily).run()
        seed({ from: '2026-12-01', to: today }, (i) => ({ metric, agg, coverage: null, value: i === 26 ? 9 : 2 }))
        const { spans, days, now } = query.compare({ metric, agg, ...o })
        const { currentRange, currentDays, current, periodDays } = query.comparePeriods({ metric, agg, ...o })
        expect([currentRange, currentDays, current]).toEqual([spans.now, days[0], now])
        return { to: spans.now.to, days, now, periodDays }
      }
      const naps = [['sleep_nap_count', 'count'], ['sleep_nap_minutes', 'sum']] as const
      for (const [metric, agg] of naps) {
        expect(answers(metric, agg, question), metric).toEqual({ to: '2026-12-26', days: [6, 7], now: 2, periodDays: 6 })
        expect(answers(metric, agg, { ...question, to: '2026-12-26' }), metric).toEqual({ to: '2026-12-26', days: [6, 6], now: 2, periodDays: 6 })
      }
      for (const [metric, agg] of [['sleep_asleep_minutes', 'sum'], ['sleep_deep_minutes', 'sum'], ['sleep_bedtime_minutes', 'last']] as const) {
        expect(answers(metric, agg, question), metric).toEqual({ to: today, days: [7, 7], now: 3, periodDays: 7 })
      }
    })

    it('refuses a period that starts after it', () => {
      expect(() => query.compare({ ...steps, from: '2026-12-28', to: '2026-12-31', today: '2026-12-27' }))
        .toThrow(/the period starts after today/)
    })
  })

  it('compares with a year earlier, and with a period of another length', () => {
    seed({ from: '2025-08-01', to: '2025-08-31' }, () => ({ value: 70 }))
    seed({ from: '2026-08-01', to: '2026-08-31' }, () => ({ value: 100 }))
    const august = { ...steps, from: '2026-08-01', to: '2026-08-31' }
    expect(query.comparePeriods({ ...august, against: { kind: 'year_earlier' } }))
      .toMatchObject({ previous: 70, previousRange: { from: '2025-08-01', to: '2025-08-31' } })
    expect(query.comparePeriods({ ...august, against: { kind: 'chosen', from: '2025-08-10', to: '2025-08-14' } }))
      .toMatchObject({ previous: 70, previousDays: 5, periodDays: 31, previousRange: { from: '2025-08-10', to: '2025-08-14' } })
  })

  it('counts the filled and formula days among those that count', () => {
    const earlier = { from: '2026-08-01', to: '2026-08-07' }
    const later = { from: '2026-08-08', to: '2026-08-14' }
    seed(earlier, () => ({ value: 50, metric: 'daily_hrv', agg: 'last', coverage: null }))
    seed(later, (i) => (i < 3
      ? { value: 51, metric: 'hrv', agg: 'mean', coverage: null }
      : { value: 51, metric: 'daily_hrv', agg: 'last', coverage: null }))
    expect(query.compare({ metric: 'daily_hrv', agg: 'last', ...later }).estimatedDays).toEqual([3, 0])

    const zone = { metric: 'time_in_heart_rate_zone_peak_minutes', agg: 'sum' }
    seed(earlier, (i) => ({ ...zone, value: 5, basis: i < 2 ? 'zone_formula' : null }))
    seed(later, () => ({ ...zone, value: 5 }))
    expect(query.compare({ ...zone, ...later }).estimatedDays).toEqual([0, 2])

    // A barely observed day does not count, so it is not an estimated one either. No metric has days
    // of both kinds yet, so these steps are made up.
    seed(earlier, (i) => ({ value: 100, basis: i < 2 ? 'zone_formula' : null, coverage: i === 0 ? 0.1 : 0.9 }))
    seed(later, () => ({ value: 100 }))
    expect(query.compare({ ...steps, ...later })).toMatchObject({ estimatedDays: [0, 1], days: [7, 6] })
  })

  describe('device', () => {
    const earlier = { from: '2026-08-01', to: '2026-08-07' }
    const later = { from: '2026-08-08', to: '2026-08-14' }
    const mix = (...sources: string[]) => JSON.stringify(sources.map((source, i) => ({ source, hours: 20 - i })))
    const device = (before: (i: number) => string | null, now: (i: number) => string | null, source?: string) => {
      test.db.delete(daily).run()
      seed(earlier, (i) => ({ value: 100, sourceMix: before(i) }))
      seed(later, (i) => ({ value: 100, sourceMix: now(i) }))
      return query.compare({ ...steps, ...later, source }).device
    }

    it('differs when most merged days come from another source', () => {
      expect(device((i) => (i < 5 ? mix('a', 'b') : mix('b')), (i) => (i < 4 ? mix('b', 'a') : mix('a')))).toBe('different')
    })

    it('is the same for one device, also beside another with fewer hours or days', () => {
      expect(device(() => mix('a'), () => mix('a'))).toBe('same')
      expect(device(() => mix('a', 'b'), (i) => (i < 4 ? mix('a') : mix('b')))).toBe('same')
    })

    it('is unknown unless over half the days of both sides name a source', () => {
      expect(device(() => null, () => null)).toBe('unknown')
      expect(device(() => mix('a'), (i) => (i < 3 ? mix('b') : null))).toBe('unknown')
      expect(device(() => mix('a'), (i) => (i < 4 ? mix('b') : null))).toBe('different')
      expect(device(() => mix('a'), () => 'not json')).toBe('unknown')
    })

    it('is unknown when exactly half the days name a source', () => {
      const ofEight = (named: number) => {
        test.db.delete(daily).run()
        seed({ from: '2026-08-01', to: '2026-08-08' }, () => ({ value: 100, sourceMix: mix('a') }))
        seed({ from: '2026-08-09', to: '2026-08-16' }, (i) => ({ value: 100, sourceMix: i < named ? mix('b') : null }))
        return query.compare({ ...steps, from: '2026-08-09', to: '2026-08-16' }).device
      }
      expect(ofEight(4)).toBe('unknown')
      expect(ofEight(5)).toBe('different')
    })

    it("is unknown for Google's own summary, which names no device", () => {
      seed(earlier, () => ({ value: 100, source: 'provider' }))
      seed(later, () => ({ value: 100, source: 'provider' }))
      expect(query.compare({ ...steps, ...later, source: 'provider' })).toMatchObject({ device: 'unknown', days: [7, 7] })
    })

    it('is the same for a chosen source, but `merged` is not one', () => {
      expect(device(() => mix('a'), () => mix('b'), 'merged')).toBe('different')
      insertSource('watch')
      seed(later, () => ({ value: 100, source: 'watch' }))
      expect(query.compare({ ...steps, ...later, source: 'watch' }).device).toBe('same')
    })

    it('is the same when two devices won equally many days and either is the other side its device', () => {
      const tied = (i: number) => (i < 3 ? mix('a') : i < 6 ? mix('b') : null)
      for (const one of ['a', 'b']) {
        expect(device(() => mix(one), tied), one).toBe('same')
        expect(device(tied, () => mix(one)), one).toBe('same')
      }
      expect(device(tied, () => mix('c'))).toBe('different')
    })

    describe('of a figure that stands on one reading a side', () => {
      const of = (metric: string, days: Record<string, readonly [value: number, source: string | null]>, o: { from: string, to: string }) => {
        test.db.delete(daily).run()
        for (const [on, [value, source]] of Object.entries(days)) {
          seed({ from: on, to: on }, () => ({ metric, agg: 'last', coverage: null, value, sourceMix: source === null ? null : mix(source) }))
        }
        return query.compare({ metric, agg: 'last', ...o })
      }
      const vo2 = (before: (string | null)[], now: (string | null)[]) => of('daily_vo2_max', Object.fromEntries([
        ...before.map((source, i) => [`2026-08-0${i + 1}`, [43, source]] as const),
        ...now.map((source, i) => [`2026-08-1${i}`, [45, source]] as const),
      ]), later).device

      it('a latest reading goes by the last one of each period, however many another device has', () => {
        expect(vo2(['b'], ['a', 'a', 'b'])).toBe('same')
        expect(vo2(['a'], ['a', 'a', 'b'])).toBe('different')
        expect(vo2(['b', 'b', 'a'], ['a'])).toBe('same')
      })

      it('is unknown when either of the two names no source', () => {
        expect(vo2(['a', 'a'], ['a', null])).toBe('unknown')
        expect(vo2(['a', null], ['a', 'a'])).toBe('unknown')
        expect(vo2([null, 'a'], [null, 'a'])).toBe('same')
      })

      /** A weigh-in a day over the span, on the scale `on` says. */
      const weighed = (span: { from: string, to: string }, on: (i: number) => string) => Object.fromEntries(
        datesIn(span).map((date, i) => [date, [80_000 + (i % 2) * 200, on(i)] as const]))
      const june = { from: '2026-06-01', to: '2026-06-30' }

      it('a trend line goes by the last weigh-in of each period', () => {
        const may = weighed({ from: '2026-05-01', to: '2026-05-31' }, () => 'a')
        expect(of('weight', { ...may, ...weighed(june, () => 'a') }, june).device).toBe('same')
        // Changed for the last two days only.
        expect(of('weight', { ...may, ...weighed(june, (i) => (i < 28 ? 'a' : 'b')) }, june).device).toBe('different')
      })

      it('a trend line that starts again goes by the weigh-in it starts on', () => {
        const old = weighed({ from: '2026-05-01', to: '2026-05-10' }, () => 'a')
        const since = { from: '2026-06-15', to: '2026-06-30' }
        expect(of('weight', { ...old, ...weighed(since, () => 'b') }, june)).toMatchObject({ since: '2026-06-15', device: 'same' })
        expect(of('weight', { ...old, ...weighed(since, (i) => (i === 0 ? 'a' : 'b')) }, june)).toMatchObject({ since: '2026-06-15', device: 'different' })
      })
    })

    describe('counted as the Sources page shows them', () => {
      const own = { personId: 'p1', nowMs: 1 }
      const between = (before: string, now: string, source?: string) => device(() => mix(before), () => mix(now), source)
      let groups: SourceGroupStore
      beforeEach(() => {
        groups = new SourceGroupStore(test.db)
        // One watch, by way of Google and by way of the phone, and another one.
        insertSource('google', 'p1', 'Google Pixel Watch 4 (45mm)')
        insertSource('phone', 'p1', 'Pixel Watch 4 (com.fitbit.FitbitMobile)')
        insertSource('sense', 'p1', 'Fitbit Sense')
      })

      it('is the same for one watch that reports in two ways, until one of them is taken out', () => {
        expect(between('google', 'phone')).toBe('same')
        groups.takeOut({ ...own, sourceId: 'phone' })
        expect(between('google', 'phone')).toBe('different')
      })

      it('is the same for two devices the person joined', () => {
        expect(between('google', 'sense')).toBe('different')
        groups.join({ ...own, sourceId: 'google', joinedId: 'sense' })
        expect(between('phone', 'sense')).toBe('same')
      })

      it('is the same for a device that was given a name', () => {
        groups.setName({ ...own, sourceId: 'phone', name: 'My watch' })
        expect(between('google', 'phone')).toBe('same')
        expect(between('phone', 'sense')).toBe('different')
      })

      it('adds up the days of one device before it says which has the most', () => {
        // Per source id the Sense would win the earlier week, 3 days against 2 and 2.
        const week = (i: number) => mix(i < 3 ? 'sense' : i < 5 ? 'google' : 'phone')
        expect(device(week, () => mix('phone'))).toBe('same')
        expect(device(week, () => mix('sense'))).toBe('different')
      })

      it('takes a source that is no longer there for a device of its own', () => {
        expect(between('gone', 'gone')).toBe('same')
        expect(between('gone', 'google')).toBe('different')
      })

      it('is the same for a whole device that was asked for', () => {
        seed(earlier, () => ({ value: 100, source: 'google' }))
        seed(later, () => ({ value: 100, source: 'phone' }))
        expect(query.compare({ ...steps, ...later, source: 'device:google' })).toMatchObject({ device: 'same', days: [7, 7] })
      })

      it('reads the rows once per comparison, and not when they are handed in', () => {
        const read = vi.spyOn(query, 'sourceRowKeys')
        expect(between('google', 'phone')).toBe('same')
        expect(read).toHaveBeenCalledTimes(1)
        expect(query.compare({ ...steps, ...later }, new Map([['google', 'x'], ['phone', 'y']])).device).toBe('different')
        expect(read).toHaveBeenCalledTimes(1)
      })

      it('is on the answer of comparePeriods unless it is the same or there is no comparison', () => {
        const insight = (before: string | null, now: string | null, value = 100) => {
          device(() => before, () => now)
          test.db.update(daily).set({ value }).where(lte(daily.localDate, earlier.to)).run()
          return query.comparePeriods({ ...steps, ...later })
        }
        expect(insight(mix('google'), mix('phone'))).not.toHaveProperty('device')
        expect(insight(mix('google'), mix('sense'))).toMatchObject({ outcome: 'same', device: 'different' })
        expect(insight(null, mix('sense'), 90)).toMatchObject({ outcome: 'unclear', device: 'unknown' })

        insight(mix('google'), mix('sense'))
        test.db.delete(daily).where(lte(daily.localDate, '2026-08-05')).run()
        expect(query.compare({ ...steps, ...later })).toMatchObject({ outcome: 'not_enough', device: 'different' })
        expect(query.comparePeriods({ ...steps, ...later })).not.toHaveProperty('device')
      })
    })
  })
})

describe('PersonQuery date validation, out of range components', () => {
  // The format check alone lets '2026-13-45' through: it is four digits, two, two. The three
  // methods then diverge, which is the exact failure the padded-month check was added to end.
  // series compares it as a string and finds nothing, while the other two hand it to Date.parse,
  // get NaN, and throw a RangeError from three frames down. The consumers here are an HTTP query
  // string and a language model picking tool arguments, so an off by one month is ordinary.
  const nonsense = ['2026-13-01', '2026-00-15', '2026-02-30', '2026-01-32', '2026-01-00']

  it('refuses an impossible month or day from series', () => {
    for (const on of nonsense) {
      expect(() => query.series({ metric: 'steps', agg: 'sum', from: on, to: '2026-08-28' }), on)
        .toThrow(ConfigError)
    }
  })

  it('refuses an impossible month or day from baseline', () => {
    for (const on of nonsense) {
      expect(() => query.baseline({ metric: 'steps', agg: 'sum', on }), on).toThrow(ConfigError)
    }
  })

  it('refuses an impossible month or day from comparePeriods', () => {
    for (const on of nonsense) {
      expect(() => query.comparePeriods({ metric: 'steps', agg: 'sum', from: on, to: '2026-08-28' }), on)
        .toThrow(ConfigError)
    }
  })

  it('still accepts a real leap day, so the check rejects only what the calendar rejects', () => {
    // 2028 is a leap year and 2026 is not. A round trip check that simply reformatted the parsed
    // date would pass both, so this is what proves it compares against the calendar.
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: '2028-02-29', to: '2028-03-01' }))
      .not.toThrow()
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: '2026-02-29', to: '2026-03-01' }))
      .toThrow(ConfigError)
  })
})
