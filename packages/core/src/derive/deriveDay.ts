import { and, eq, gte, inArray, lte, ne } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { daily, samples, sessions, sessionSegments } from '../db/schema/index.ts'
import { SampleKeys } from '../db/keys.ts'
import { rollUpDay, PROVIDER_SOURCE, MERGED_SOURCE } from './rollup.ts'
import type { SampleLike } from './rollup.ts'
import { heldDrinks, mergeDay } from './merge.ts'
import type { Priority } from './priority.ts'
import { localDateOf, shiftLocalDate, widenedUtcWindow } from './localDay.ts'
import { applyToDay, applyToSamples, applyToSessions, excludedMetrics } from './overrides.ts'
import type { OverrideLike } from './overrides.ts'
import { deriveSleepDay, mainSleepOf, sessionsFiledOn } from './sleep.ts'
import type { SleepSessionLike } from './sleep.ts'
import { mergeSleepDay } from './sleepMerge.ts'
import { countedOfSource, countedWorkouts, excludedFollowers, workoutGroups } from './handMerge.ts'
import { exerciseRowsAround, readHandPairs } from '../store/handPairs.ts'
import { deriveExerciseDay } from './exercise.ts'
import { deriveCardioLoadDay } from './cardioLoad.ts'
import { deriveWorkoutZonesDay } from './workoutZones.ts'
import { deriveActivityBandsDay, expandBandExclusions, mergeActivityBandsDay } from './activityBands.ts'
import { deriveFoodDay, expandFoodExclusions } from './food.ts'

export interface DeriveDayInput {
  personId: string
  localDate: string
  /**
   * The person's birthday, which the heart rate zone formula needs for a day without the
   * provider's ceilings (derive/workoutZones.ts). Passed in, the way priority is, so a drain
   * reads it once per person rather than once per day.
   */
  birthDate: string | null
  priority: Priority
  overrides: OverrideLike[]
  gapMinutes: number
  overlapRatio: number
  nowMs: number
}

/**
 * Replaces one person's derived rows for one local date, through the handle it is given.
 *
 * The transaction belongs to the caller. The queue drain wraps one day at a time so a crash
 * costs one day; a rebuild wraps a whole person so no reader ever sees them half rebuilt. Both
 * need the same arithmetic, and two copies of it would be two answers to what a day means.
 */
export function deriveDayInto(tx: DbOrTx, input: DeriveDayInput): number {
  // A person can carry years of samples, so scanning every row of their history per queued
  // day is not an option: the spec puts sample volume at roughly 3.2 million rows a year.
  // The provider API can report offsets from UTC-12 to UTC+14, so a local day's instants can
  // land up to 14 hours either side of its UTC midnight. Widen the query by that much, then
  // apply the exact per-row filter below: the result is identical to an unbounded scan, only
  // the number of rows read to get there changes.
  const { start: windowStart, end: windowEnd } = widenedUtcWindow(input.localDate)

  // Bound to the caller's transaction, whether that is the queue drain's one-day transaction or a
  // rebuild's whole-person one. Its cache is what keeps the translation below affordable: a day of
  // heart rate is thousands of rows naming a handful of metrics and one or two sources, so this
  // costs a query per distinct name rather than a query per row.
  const keys = new SampleKeys(tx)

  // Translated back to names before anything derives from them. Everything downstream - the
  // rollups, the merge, the priority list, the override keys - is keyed on the metric name and the
  // source id a person actually configured, and pushing refs through it would mean teaching every
  // one of those a database representation none of them has any use for.
  const dayRows: SampleLike[] = tx.select().from(samples).where(and(
    eq(samples.personRef, keys.personRef(input.personId)),
    gte(samples.utcMs, windowStart),
    lte(samples.utcMs, windowEnd),
  )).all()
    .filter((row) => localDateOf(row.utcMs, row.tzOffsetMinutes) === input.localDate)
    .map((row) => keys.sampleText(row))

  const personOverrides = input.overrides
  // Before aggregation, so an excluded reading is absent from the mean rather than removed
  // from it afterwards, and so an hour whose only reading was excluded is not an hour won.
  const kept = applyToSamples(dayRows, personOverrides)

  const derived = rollUpDay({
    personId: input.personId,
    localDate: input.localDate,
    rows: kept,
  })
  const merged = mergeDay({
    personId: input.personId,
    localDate: input.localDate,
    rows: kept,
    held: heldDrinks(dayRows, kept),
    priority: input.priority,
  })

  // From the same kept rows as the rollup above: the day's samples are already in memory, filtered
  // to this local date and override applied, so the intersection costs no extra query.
  const bandSources = [...new Set(kept.map((row) => row.sourceId))]
  const perSourceBands = bandSources.flatMap((source) => deriveActivityBandsDay({
    personId: input.personId,
    localDate: input.localDate,
    source,
    rows: kept.filter((row) => row.sourceId === source),
  }))
  const mergedBands = mergeActivityBandsDay({
    personId: input.personId,
    localDate: input.localDate,
    rows: kept,
    priority: input.priority,
  })

  // sessions.local_date is computed at ingest and indexed, so unlike samples this needs no
  // widened window and no per row filter. The neighbouring dates are loaded because a night split
  // at midnight is filed on the date its last piece ends, whichever date each piece carries.
  const sleepRows = tx.select().from(sessions).where(and(
    eq(sessions.personId, input.personId),
    inArray(sessions.localDate, [
      shiftLocalDate(input.localDate, -1), input.localDate, shiftLocalDate(input.localDate, 1),
    ]),
    eq(sessions.kind, 'sleep'),
  )).all()

  const sleepSessions: SleepSessionLike[] = sessionsFiledOn({
    sessions: applyToSessions(
      sleepRows.map((row) => ({
        id: row.id, sourceId: row.sourceId, kind: row.kind, startMs: row.startMs, endMs: row.endMs,
      })),
      personOverrides,
    ).map((kept) => {
      const row = sleepRows.find((r) => r.id === kept.id)!
      return {
        id: row.id,
        sourceId: row.sourceId,
        startMs: row.startMs,
        startOffsetMinutes: row.startOffsetMinutes,
        endMs: row.endMs,
        endOffsetMinutes: row.endOffsetMinutes,
        mainSleep: mainSleepOf(row.attrs),
        localDate: row.localDate,
      }
    }),
    localDate: input.localDate,
    gapMinutes: input.gapMinutes,
  })

  const segments = sleepSessions.length === 0 ? [] : tx.select().from(sessionSegments)
    .where(inArray(sessionSegments.sessionId, sleepSessions.map((s) => s.id))).all()

  const perSourceSleep = [...new Set(sleepSessions.map((s) => s.sourceId))].flatMap((source) =>
    deriveSleepDay({
      personId: input.personId,
      localDate: input.localDate,
      source,
      sessions: sleepSessions.filter((s) => s.sourceId === source),
      segments,
      gapMinutes: input.gapMinutes,
    }))

  const mergedSleep = mergeSleepDay({
    personId: input.personId,
    localDate: input.localDate,
    sessions: sleepSessions,
    segments,
    gapMinutes: input.gapMinutes,
    overlapRatio: input.overlapRatio,
    priority: input.priority,
  })

  // A workout counts on the day of its best ranked copy alone, as in the list, so the sessions its other
  // copies can be among are looked at too.
  const pairs = readHandPairs(tx, input.personId)
  const rule = { priority: input.priority, overlapRatio: input.overlapRatio, pairs }
  const exerciseRows = exerciseRowsAround(tx, { personId: input.personId, localDate: input.localDate, pairs })
  const keptExercise = new Set(applyToSessions(exerciseRows, personOverrides).map((kept) => kept.id))
  const recordedExercise = exerciseRows.map((row) => ({
    id: row.id,
    sourceId: row.sourceId,
    kind: row.kind,
    localDate: row.localDate,
    startMs: row.startMs,
    endMs: row.endMs,
    startOffsetMinutes: row.startOffsetMinutes,
    exerciseType: row.exerciseType,
    excluded: !keptExercise.has(row.id),
  }))
  // Asked with the excluded sessions still there, since those are what another copy follows.
  const followers = excludedFollowers(recordedExercise, rule)
  const markedExercise = recordedExercise.map((s) => ({ ...s, excluded: s.excluded || followers.has(s.id) }))
  const groups = workoutGroups(markedExercise, rule)
  const keptSessions = markedExercise.filter((s) => !s.excluded)
  // Without a kept session of its own, a day counts nothing, whatever is on the days around it.
  const exerciseSessions = keptSessions.some((s) => s.localDate === input.localDate) ? keptSessions : []

  const counted = (given: readonly (typeof exerciseSessions)[number][], source: string) => (source === MERGED_SOURCE
    ? countedWorkouts(given, groups, rule, input.localDate)
    : countedOfSource(given, groups, input.localDate))

  const perSourceExercise = [...new Set(exerciseSessions.map((s) => s.sourceId))].flatMap((source) =>
    deriveExerciseDay({
      personId: input.personId,
      localDate: input.localDate,
      source,
      sessions: counted(exerciseSessions.filter((s) => s.sourceId === source), source),
      priority: input.priority,
      overlapRatio: input.overlapRatio,
    }))

  const mergedExercise = deriveExerciseDay({
    personId: input.personId,
    localDate: input.localDate,
    source: MERGED_SOURCE,
    sessions: counted(exerciseSessions, MERGED_SOURCE),
    priority: input.priority,
    overlapRatio: input.overlapRatio,
  })

  const foodRows = tx.select().from(sessions).where(and(
    eq(sessions.personId, input.personId),
    eq(sessions.localDate, input.localDate),
    eq(sessions.kind, 'food'),
  )).all()
  const keptFood = new Set(applyToSessions(foodRows, personOverrides).map((kept) => kept.id))
  const food = deriveFoodDay({
    personId: input.personId,
    localDate: input.localDate,
    entries: foodRows,
    kept: keptFood,
    priority: input.priority,
  })

  const excluded = excludedMetrics(personOverrides, input.localDate)

  // Zone minutes for a day whose sources sent none, from the workouts' own heart rate. Before the
  // load below, which reads them as it reads Google's, so a phone-only day gets a load too.
  const workoutZones = deriveWorkoutZonesDay(tx, {
    personId: input.personId,
    localDate: input.localDate,
    birthDate: input.birthDate,
    sessions: exerciseSessions,
    counted,
    rows: [...derived, ...merged],
    excluded,
    priority: input.priority,
    overlapRatio: input.overlapRatio,
  })

  // Computed from the zone rows that survive exclusion, not from the ones before it. A person who
  // threw out a day's zone minutes threw out the load computed from them, and reading the
  // unfiltered list here would leave the load standing on numbers no longer on any chart.
  // applyToDay is a pure filter, so running it twice costs one pass and cannot differ from itself.
  const cardioLoad = deriveCardioLoadDay({
    personId: input.personId,
    localDate: input.localDate,
    rows: applyToDay([...derived, ...merged, ...workoutZones], excluded),
  })

  // Widened so an excluded level or an excluded peak total takes its overlap rows with it - see
  // expandBandExclusions's own comment - and excluded calories take the day's other food figures.
  // Only those two families need the wider set: cardioLoad already saw the unwidened `excluded`
  // above, and every other family here has no such sibling to chase.
  const rows = applyToDay(
    [...derived, ...merged, ...perSourceSleep, ...mergedSleep, ...perSourceBands, ...mergedBands,
      ...perSourceExercise, ...mergedExercise, ...workoutZones, ...cardioLoad, ...food],
    expandFoodExclusions(expandBandExclusions(excluded)),
  )

  // Everything we derive for this day goes, then comes back. Provider rows are excluded
  // because they are ingested rather than derived and nothing here could recompute them. That
  // includes one a day_metric exclusion names: it is kept, and the exclusion is applied where
  // it is read (query/dayExclusion.ts), so removing the override restores the figure.
  tx.delete(daily).where(and(
    eq(daily.personId, input.personId),
    eq(daily.localDate, input.localDate),
    ne(daily.source, PROVIDER_SOURCE),
  )).run()

  // One multi-row insert per chunk rather than one statement per row. drizzle compiles and
  // prepares a fresh better-sqlite3 statement on every `.run()`, and a rebuild calls this function
  // once per local date, so a per-row loop here prepared a statement for every derived row of
  // every day a person has. That was the whole of the rebuild's remaining memory climb after
  // #281 fixed the sample path: 392 MB to 646 MB over the derive phase alone. Batching cannot be
  // replaced by hoisting a prepared statement the way the sample upsert was, because this function
  // is entered afresh per day and a statement prepared inside it would not outlive one.
  //
  // Chunked because SQLite binds a limited number of parameters per statement (999 on the
  // conservative default). `daily` has eleven columns, so 80 rows is 880 parameters, and the chunk
  // count is what bounds the distinct statements this prepares rather than the row count.
  const DAILY_INSERT_CHUNK = 80
  for (let i = 0; i < rows.length; i += DAILY_INSERT_CHUNK) {
    const chunk = rows.slice(i, i + DAILY_INSERT_CHUNK)
      .map((row) => ({ ...row, updatedAtMs: input.nowMs }))
    tx.insert(daily).values(chunk).run()
  }

  return rows.length
}
