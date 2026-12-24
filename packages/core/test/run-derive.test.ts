import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import type { QueueEntry } from '../src/store/deriveQueue.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { sampleTarget, dayMetricTarget, sessionTarget } from '../src/derive/targetKey.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { daily, deriveQueue, samples, sessions, sources } from '../src/db/schema/index.ts'

const OFFSET = 120
const MIDNIGHT_UTC = Date.UTC(2026, 7, 21, 22, 0)
const LOCAL_DATE = '2026-08-22'

let test: TestDatabase
let queue: DeriveQueue
let priority: SourcePriorityStore
let overrideStore: OverrideStore
let settings: SettingsStore
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  for (const id of ['watch', 'phone']) {
    test.db.insert(sources).values({
      id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0,
    }).run()
  }
  queue = new DeriveQueue(test.db)
  priority = new SourcePriorityStore(test.db, queue)
  overrideStore = new OverrideStore(test.db, queue)
  settings = new SettingsStore(test.db)
  settings.put({ baseUrl: 'http://localhost:4235', consentPath: 'localhost', nowMs: 1 })
})
afterEach(() => test.cleanup())

const addSample = (o: { metric: string, value: number, hour: number, sourceId?: string, tzOffsetMinutes?: number }) =>
  insertSample(test.db, {
    personId: 'p1', sourceId: o.sourceId ?? 'watch', metric: o.metric,
    utcMs: MIDNIGHT_UTC + o.hour * 3_600_000, tzOffsetMinutes: o.tzOffsetMinutes ?? OFFSET,
    value: o.value,
  })

const dailyRows = () => test.db.select().from(daily).where(eq(daily.personId, 'p1')).all()
const perSourceRows = () => dailyRows().filter((r) => r.source !== 'merged' && r.source !== 'provider')
const mergedRows = () => dailyRows().filter((r) => r.source === 'merged')

const insertSleep = (o: {
  id: string, sourceId?: string, startHour: number, endHour: number, mainSleep?: boolean | null,
}) => {
  test.db.insert(sessions).values({
    id: o.id, personId: 'p1', sourceId: o.sourceId ?? 'watch', kind: 'sleep', externalId: o.id,
    startMs: MIDNIGHT_UTC + o.startHour * 3_600_000, startOffsetMinutes: OFFSET,
    endMs: MIDNIGHT_UTC + o.endHour * 3_600_000, endOffsetMinutes: OFFSET,
    localDate: LOCAL_DATE, attrs: JSON.stringify({ mainSleep: o.mainSleep ?? null }),
    rawPayloadId: null,
  }).run()
}

const dailyValue = (metric: string, source = 'merged') =>
  dailyRows().find((r) => r.metric === metric && r.source === source)?.value

const insertExercise = (o: { id: string, sourceId?: string, startHour: number, endHour: number, exerciseType?: string }) => {
  test.db.insert(sessions).values({
    id: o.id, personId: 'p1', sourceId: o.sourceId ?? 'watch', kind: 'exercise', externalId: o.id,
    startMs: MIDNIGHT_UTC + o.startHour * 3_600_000, startOffsetMinutes: OFFSET,
    endMs: MIDNIGHT_UTC + o.endHour * 3_600_000, endOffsetMinutes: OFFSET,
    localDate: LOCAL_DATE, attrs: JSON.stringify(o.exerciseType === undefined ? {} : { exerciseType: o.exerciseType }),
    rawPayloadId: null,
  }).run()
}

describe('runDerive', () => {
  it('derives a queued day and clears it', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    const report = runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(report.daysDerived).toBe(1)
    expect(queue.size()).toBe(0)
    expect(perSourceRows().map((r) => [r.metric, r.agg, r.value])).toEqual([['steps', 'sum', 400]])
  })

  // The sync runner quarantines a person whose rebuild failed, because their tier 2 was built by
  // an older mapper. Deriving their queued days anyway would write tier 3 at the current version
  // on top of it, which is the one mixing the version stamp exists to prevent.
  it('derives only for the people it was given, leaving the rest queued', () => {
    seedPerson(test.db, 'p2')
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    queue.markDirty({ personId: 'p2', localDate: LOCAL_DATE, nowMs: 2 })

    const report = runDerive({
      db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1, personIds: ['p1'],
    })

    expect(report.daysDerived).toBe(1)
    expect(queue.claim(10)).toEqual([{ personId: 'p2', localDate: LOCAL_DATE }])
  })

  it('is idempotent: draining twice writes the same rows, not twice the rows', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    // One per source row and one merged row. Draining twice is still one of each.
    expect(dailyRows()).toHaveLength(2)
  })

  it('removes a row whose samples went away, rather than leaving a stale number', () => {
    // An override that excludes the only sample of a day has to leave the day empty, not
    // leave yesterday's answer standing.
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    test.db.delete(samples).run()
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(dailyRows()).toEqual([])
  })

  it('leaves provider rows alone, because nothing here derives them', () => {
    test.db.insert(daily).values({
      personId: 'p1', localDate: LOCAL_DATE, metric: 'total_calories', agg: 'sum',
      source: 'provider', value: 2500, coverage: null, derivationVersion: 1,
    }).run()
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(dailyRows().filter((r) => r.source === 'provider')).toHaveLength(1)
  })

  it('reads only the queued day, not the ones either side of it', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    addSample({ metric: 'steps', value: 999, hour: 30 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(perSourceRows().map((r) => r.value)).toEqual([400])
  })

  it('keeps a source split rather than adding two devices together', () => {
    addSample({ metric: 'steps', value: 400, hour: 9, sourceId: 'watch' })
    addSample({ metric: 'steps', value: 900, hour: 9, sourceId: 'phone' })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(perSourceRows().map((r) => r.value).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([400, 900])
  })

  it('stops at the batch size and leaves the rest queued', () => {
    for (const localDate of ['2026-08-20', '2026-08-21', '2026-08-22']) {
      queue.markDirty({ personId: 'p1', localDate, nowMs: 1 })
    }
    const report = runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1, batch: 2 })
    expect(report.daysDerived).toBe(2)
    expect(queue.size()).toBe(1)
  })

  it('includes a sample at the UTC-12 extreme, at the far end of the same widened window', () => {
    // The other edge of the widened query, and the one nothing held. runDerive anchors on
    // 2026-08-22T00:00Z for LOCAL_DATE; at tz -720 (UTC-12) that local day does not end until
    // 2026-08-23T12:00Z, nearly 36 hours past the anchor. Cutting the +38 hour upper bound to
    // +24 leaves every other test in this file green and drops this row silently.
    insertSample(test.db, {
      personId: 'p1', sourceId: 'watch', metric: 'steps',
      utcMs: Date.UTC(2026, 7, 23, 11, 59), tzOffsetMinutes: -720, value: 222,
    })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(perSourceRows().map((r) => r.value)).toEqual([222])
  })

  it('includes a sample at the UTC+14 extreme whose local date still falls on the queued day', () => {
    // UTC midnight for LOCAL_DATE is 2026-08-21T22:00Z. At tz +840 (UTC+14), an instant at
    // 2026-08-21T10:05Z is already 2026-08-22 locally, 11h55m before that UTC midnight and
    // outside a naive same-day scan. The bounded query in runDerive must widen far enough
    // (14h before midnight) to still catch it, or this row would silently vanish.
    insertSample(test.db, {
      personId: 'p1', sourceId: 'watch', metric: 'steps',
      utcMs: Date.UTC(2026, 7, 21, 10, 5), tzOffsetMinutes: 840, value: 111,
    })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(perSourceRows().map((r) => r.value)).toEqual([111])
  })

  it('writes a merged row beside the per source rows, never instead of them', () => {
    // Invariant 4: merging never happens on write. The per source rows are what a merge is
    // inspected against, so a merged row that replaced them would destroy its own evidence.
    addSample({ metric: 'steps', value: 400, hour: 9, sourceId: 'watch' })
    addSample({ metric: 'steps', value: 900, hour: 15, sourceId: 'phone' })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(perSourceRows().map((r) => r.value).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([400, 900])
    const merged = mergedRows()
    expect(merged).toHaveLength(1)
    expect(merged[0]?.value).toBe(1300)
    // encodeMix breaks a tie in hours by source id ascending, so 'phone' sorts before 'watch'.
    expect(merged[0]?.sourceMix).toBe('[{"source":"phone","hours":1},{"source":"watch","hours":1}]')
  })

  it('follows a stored priority list rather than the fallback', () => {
    addSample({ metric: 'steps', value: 400, hour: 9, sourceId: 'watch' })
    addSample({ metric: 'steps', value: 900, hour: 9, sourceId: 'phone' })
    priority.put({ personId: 'p1', metric: 'steps', sourceIds: ['phone', 'watch'], nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(mergedRows()[0]?.value).toBe(900)
  })

  it('replaces a merged row wholesale, so a stale merge cannot outlive its inputs', () => {
    addSample({ metric: 'steps', value: 400, hour: 9, sourceId: 'watch' })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    test.db.delete(samples).run()
    addSample({ metric: 'steps', value: 50, hour: 9, sourceId: 'watch' })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(mergedRows().map((r) => r.value)).toEqual([50])
  })

  it('excludes an overridden reading from both the per source row and the merged one', () => {
    addSample({ metric: 'heart_rate', value: 210, hour: 9 })
    addSample({ metric: 'heart_rate', value: 60, hour: 10 })
    overrideStore.put({
      personId: 'p1', scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: MIDNIGHT_UTC + 9 * 3_600_000 }),
      action: 'exclude', reason: 'strap glitch', nowMs: 1,
    })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(perSourceRows().find((r) => r.agg === 'max')?.value).toBe(60)
    expect(mergedRows().find((r) => r.agg === 'max')?.value).toBe(60)
  })

  it('restores the original exactly when the override is removed', () => {
    // The point of applying at derivation: tier 1 was never modified, so removal is not a repair.
    addSample({ metric: 'heart_rate', value: 210, hour: 9 })
    addSample({ metric: 'heart_rate', value: 60, hour: 10 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    const before = dailyRows()

    const id = overrideStore.put({
      personId: 'p1', scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: MIDNIGHT_UTC + 9 * 3_600_000 }),
      action: 'exclude', reason: 'strap glitch', nowMs: 2,
    })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(dailyRows()).not.toEqual(before)

    overrideStore.remove({ personId: 'p1', id, nowMs: 3 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(dailyRows()).toEqual(before)
  })

  it('substitutes a corrected reading', () => {
    addSample({ metric: 'weight', value: 205, hour: 9 })
    overrideStore.put({
      personId: 'p1', scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'weight', utcMs: MIDNIGHT_UTC + 9 * 3_600_000 }),
      action: 'correct', correctedValue: 80.5, reason: 'pounds, not kilos', nowMs: 1,
    })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(perSourceRows().find((r) => r.agg === 'last')?.value).toBe(80.5)
  })

  it('keeps a provider row under a day_metric exclusion and gives it back when the exclusion is removed', () => {
    test.db.insert(daily).values({
      personId: 'p1', localDate: LOCAL_DATE, metric: 'total_calories', agg: 'sum',
      source: 'provider', value: 2500, coverage: null, sourceMix: null, derivationVersion: 1,
    }).run()
    addSample({ metric: 'steps', value: 400, hour: 9 })
    const id = overrideStore.put({
      personId: 'p1', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'total_calories' }),
      action: 'exclude', reason: 'device was on the dog', nowMs: 1,
    })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    // The row stays: the exclusion is applied where it is read, so removing it can restore it.
    expect(dailyRows().filter((r) => r.source === 'provider').map((r) => r.value)).toEqual([2500])
    const series = () => new PersonQuery(test.db, 'p1').series({
      metric: 'total_calories', agg: 'sum', from: LOCAL_DATE, to: LOCAL_DATE,
    }).points
    expect(series()).toEqual([])
    expect(dailyRows().filter((r) => r.metric === 'steps').length).toBeGreaterThan(0)

    overrideStore.remove({ personId: 'p1', id, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 2 })
    expect(series().map((p) => p.value)).toEqual([2500])
  })

  it('leaves another day of the same metric alone', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    overrideStore.put({
      personId: 'p1', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-08-21', metric: 'steps' }),
      action: 'exclude', reason: 'yesterday', nowMs: 1,
    })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    expect(perSourceRows().map((r) => r.value)).toEqual([400])
  })

  it('files a night joined across midnight on the date its last piece ends', () => {
    const insertSleepAt = (o: { id: string, startIso: string, endIso: string, localDate: string }) => {
      test.db.insert(sessions).values({
        id: o.id, personId: 'p1', sourceId: 'watch', kind: 'sleep', externalId: o.id,
        startMs: Date.parse(o.startIso), startOffsetMinutes: 120,
        endMs: Date.parse(o.endIso), endOffsetMinutes: 120,
        localDate: o.localDate, attrs: JSON.stringify({ mainSleep: null }), rawPayloadId: null,
      }).run()
    }
    insertSleepAt({ id: 'p1', startIso: '2026-08-21T19:30:00Z', endIso: '2026-08-21T21:40:00Z', localDate: '2026-08-21' })
    insertSleepAt({ id: 'p2', startIso: '2026-08-21T22:20:00Z', endIso: '2026-08-22T04:30:00Z', localDate: '2026-08-22' })
    queue.markDirty({ personId: 'p1', localDate: '2026-08-21', nowMs: 1 })
    queue.markDirty({ personId: 'p1', localDate: '2026-08-22', nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    const onDate = (localDate: string, metric: string, source: string) =>
      dailyRows().find((r) => r.localDate === localDate && r.metric === metric && r.source === source)?.value
    expect(onDate('2026-08-22', 'sleep_in_bed_minutes', 'watch')).toBe(540)
    expect(onDate('2026-08-22', 'sleep_in_bed_minutes', 'merged')).toBe(540)
    expect(onDate('2026-08-22', 'sleep_nap_count', 'merged')).toBe(0)
    expect(dailyRows().filter((r) => r.localDate === '2026-08-21' && r.metric.startsWith('sleep_'))).toEqual([])
  })

  it('derives a night into daily rows, per source and merged', () => {
    insertSleep({ id: 'n', startHour: -1, endHour: 7 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyValue('sleep_in_bed_minutes', 'watch')).toBe(480)
    expect(dailyValue('sleep_in_bed_minutes', 'merged')).toBe(480)
  })

  it('assembles a night the watch split in two', () => {
    // The whole reason night assembly exists. Reported as two sessions, this is one night of
    // eight hours in bed, not a five hour night plus a two hour nap.
    insertSleep({ id: 'first', startHour: -1, endHour: 4, mainSleep: true })
    insertSleep({ id: 'second', startHour: 5, endHour: 7, mainSleep: false })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyValue('sleep_in_bed_minutes', 'merged')).toBe(480)
    expect(dailyValue('sleep_nap_count', 'merged')).toBe(0)
  })

  it('excludes a session an override threw out, and the night shrinks', () => {
    insertSleep({ id: 'night', startHour: -1, endHour: 7 })
    insertSleep({ id: 'film', startHour: 14, endHour: 16 })
    overrideStore.put({
      personId: 'p1', scope: 'session', targetKey: sessionTarget('film'),
      action: 'exclude', reason: 'that was a film', nowMs: 1,
    })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyValue('sleep_nap_count', 'merged')).toBe(0)
    expect(dailyValue('sleep_in_bed_minutes', 'merged')).toBe(480)
  })

  it('replaces sleep rows wholesale, so a stale night cannot outlive its sessions', () => {
    insertSleep({ id: 'n', startHour: -1, endHour: 7 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    test.db.delete(sessions).run()
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyRows().filter((r) => r.metric.startsWith('sleep_'))).toEqual([])
  })

  it('derives a workout into daily rows, per source and merged', () => {
    insertExercise({ id: 'run', startHour: 7, endHour: 8 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyValue('workout_count', 'watch')).toBe(1)
    expect(dailyValue('workout_minutes', 'watch')).toBe(60)
    expect(dailyValue('workout_count', 'merged')).toBe(1)
    expect(dailyValue('workout_minutes', 'merged')).toBe(60)
    // The per source row has nothing to be inspected against; the merged row is the one the
    // schema promises a mix on.
    expect(dailyRows().find((r) => r.metric === 'workout_count' && r.source === 'watch')?.sourceMix)
      .toBeNull()
    expect(dailyRows().find((r) => r.metric === 'workout_count' && r.source === 'merged')?.sourceMix)
      .toBe('[{"source":"watch","hours":1}]')
  })

  it('leaves a train journey out of the count and the minutes, per source and merged', () => {
    insertExercise({ id: 'run', startHour: 7, endHour: 8, exerciseType: 'RUNNING' })
    insertExercise({ id: 'train', startHour: 9, endHour: 12, exerciseType: 'TRAIN_TRAVEL' })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    for (const source of ['watch', 'merged']) {
      expect(dailyValue('workout_count', source)).toBe(1)
      expect(dailyValue('workout_minutes', source)).toBe(60)
    }
  })

  it('writes no workout rows at all for a day with no exercise sessions', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyRows().filter((r) => r.metric.startsWith('workout_'))).toEqual([])
  })

  it('counts one workout once in the merged row when two sources both recorded it', () => {
    // The double count grouping exists to prevent, at the full pipeline: a watch and a phone
    // recording the same run must not report two workouts merged.
    insertExercise({ id: 'watch-run', sourceId: 'watch', startHour: 7, endHour: 8 })
    insertExercise({ id: 'phone-run', sourceId: 'phone', startHour: 7, endHour: 8 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyValue('workout_count', 'watch')).toBe(1)
    expect(dailyValue('workout_count', 'phone')).toBe(1)
    expect(dailyValue('workout_count', 'merged')).toBe(1)
  })

  it('excludes a session an override threw out, and the workout count shrinks', () => {
    insertExercise({ id: 'run', startHour: 7, endHour: 8 })
    insertExercise({ id: 'ride', startHour: 14, endHour: 15 })
    overrideStore.put({
      personId: 'p1', scope: 'session', targetKey: sessionTarget('ride'),
      action: 'exclude', reason: 'forgot to end it', nowMs: 1,
    })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyValue('workout_count', 'merged')).toBe(1)
  })

  it('replaces workout rows wholesale, so a stale count cannot outlive its sessions', () => {
    insertExercise({ id: 'run', startHour: 7, endHour: 8 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })
    test.db.delete(sessions).run()
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1 })

    expect(dailyRows().filter((r) => r.metric.startsWith('workout_'))).toEqual([])
  })

  it('stamps every derived row with the clock it was derived at', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1_700_000_000_000 })
    expect(dailyRows().every((r) => r.updatedAtMs === 1_700_000_000_000)).toBe(true)
  })

  // The column exists to answer "what changed since", so a row that did not change must not claim
  // it did. Re-deriving replaces rows wholesale, so this is a real question, not a hypothetical.
  it('moves the stamp when a day is derived again', () => {
    addSample({ metric: 'steps', value: 400, hour: 9 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 1 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 1_000 })
    queue.markDirty({ personId: 'p1', localDate: LOCAL_DATE, nowMs: 2 })
    runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, nowMs: 2_000 })
    expect(dailyRows().every((r) => r.updatedAtMs === 2_000)).toBe(true)
  })

  describe('a day that always throws', () => {
    // The trigger fires on the queue delete, which runs after the day's rows are written, so the
    // transaction rolls back rows that deriveDayInto had already counted.
    const poison = (localDate: string) => test.db.$client.exec(
      `CREATE TRIGGER poison BEFORE DELETE ON derive_queue WHEN OLD.local_date = '${localDate}' `
      + `BEGIN SELECT RAISE(ABORT, 'poisoned day'); END`,
    )
    const run = (extra: { nowMs: number, batch?: number, onDayFailed?: (entry: QueueEntry, error: unknown, failures: number | null) => void }) =>
      runDerive({ db: test.db, queue, priority, overrides: overrideStore, settings, ...extra })

    it('carries on past a day that throws and sends that day to the back of the queue', () => {
      addSample({ metric: 'steps', value: 300, hour: -39 })
      addSample({ metric: 'steps', value: 400, hour: -15 })
      queue.markDirty({ personId: 'p1', localDate: '2026-08-20', nowMs: 1 })
      queue.markDirty({ personId: 'p1', localDate: '2026-08-21', nowMs: 2 })
      poison('2026-08-20')

      const failed: Array<[QueueEntry, string]> = []
      const report = run({ nowMs: 10, onDayFailed: (entry, error) => { failed.push([entry, (error as Error).message]) } })

      expect(report.daysDerived).toBe(1)
      expect(report.daysFailed).toBe(1)
      // Only the good day's rows: the failed day's transaction rolled back, so its rows are not written.
      expect(report.rowsWritten).toBe(dailyRows().length)
      expect(report.rowsWritten).toBeGreaterThan(0)
      expect(failed).toEqual([[{ personId: 'p1', localDate: '2026-08-20' }, 'poisoned day']])
      expect(test.db.select().from(deriveQueue).all()).toEqual([
        { personId: 'p1', localDate: '2026-08-20', queuedAtMs: 10, failures: 1 },
      ])
    })

    it('tells onDayFailed how many times the day has now failed', () => {
      queue.markDirty({ personId: 'p1', localDate: '2026-08-21', nowMs: 1 })
      poison('2026-08-21')
      const counts: Array<number | null> = []
      run({ nowMs: 10, onDayFailed: (_entry, _error, failures) => { counts.push(failures) } })
      run({ nowMs: 20, onDayFailed: (_entry, _error, failures) => { counts.push(failures) } })
      expect(counts).toEqual([1, 2])
    })

    it('derives a day queued after a failing one first', () => {
      queue.markDirty({ personId: 'p1', localDate: '2026-08-20', nowMs: 1 })
      queue.markDirty({ personId: 'p1', localDate: '2026-08-21', nowMs: 2 })
      poison('2026-08-20')
      run({ nowMs: 10 })
      queue.markDirty({ personId: 'p1', localDate: '2026-08-22', nowMs: 5 })

      const next = run({ nowMs: 20, batch: 1 })

      expect(next.daysDerived).toBe(1)
      expect(queue.has({ personId: 'p1', localDate: '2026-08-22' })).toBe(false)
    })
  })
})
