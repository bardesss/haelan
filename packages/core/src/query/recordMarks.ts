import { sql } from 'drizzle-orm'
import { readsEfforts, sessionForRecords, sessionMarksOf } from '../api/sessionRecords.ts'
import type { SessionForRecords } from '../api/sessionRecords.ts'
import type { RecordMark } from '../api/recordHistory.ts'
import { countsAsWorkout, countsForDistanceRecords, exerciseCategory } from '../api/exerciseCategory.ts'
import { workoutSummary } from '../api/workoutSummary.ts'
import type { DbOrTx } from '../db/open.ts'
import type { NewestRecord } from './allTime.ts'
import { dayMetricNotExcluded } from './dayExclusion.ts'
import { mergeRuleFor, mergeWorkouts } from './mergedWorkouts.ts'
import { readSessions } from './sessions.ts'
import type { WorkoutSession } from './sessions.ts'
import { readRouteSummaries } from './workoutDerived.ts'

// The values that compete for a record, days' and workouts' alike: what the Records page (allTime.ts)
// and the glance's record item (worthNoting.ts) both read, so the two cannot disagree on what a record is.

/**
 * The metrics an all-time record means something for.
 *
 * Deliberately not every metric in the catalogue: an all-time maximum resting heart rate is not
 * an achievement, it is a bad night.
 */
export const RECORD_METRICS = ['steps', 'distance', 'floors', 'active_energy', 'total_calories']

/**
 * The derived tiers, in the order a record should prefer them.
 *
 * Both, not merged alone, and this is the finding that decides whether the page works. Measured
 * against the household archive: `floors` and `total_calories` have **no merged row at all**,
 * 230 and 750 days of them living only under `provider`. A reader that asked only for merged
 * rows would report two of its five metrics as absent while looking perfectly healthy.
 *
 * `PersonQuery.series` already accepts either tier, so the fallback is not novel - an earlier
 * version of this comment claimed every other page filters to merged, which is wrong and would
 * have sent the next reader looking for a problem that is not there. What IS particular here is
 * choosing per metric rather than per row: see the note on that below.
 */
const TIERS = ['merged', 'provider'] as const
export type Tier = (typeof TIERS)[number]

export interface DayRow { localDate: string, value: number }

/**
 * A day's value in the whole unit it is printed in, distance in millimetres of whole metres: two days
 * that print the same are a tie, and no step of a history reads "0 m more".
 */
export const wholeUnits = (metric: string, value: number): number =>
  (metric === 'distance' ? Math.round(value / 1000) * 1000 : Math.round(value))

/**
 * A metric's days with a value, oldest first, all from one tier; null where no tier has any.
 *
 * Whichever tier actually has rows, asked rather than assumed, so a household whose device
 * reports floors per source gets the merged answer without a code change here.
 *
 * **Chosen once for the metric's whole history, which is deliberately not what
 * `preferMerged` (personQuery.ts) does per row.** That function's own comment warns that "a
 * metric can gain a merged row partway through its history", and mixing the two tiers row by
 * row is right for a series: each day shows the best answer available for that day. A record
 * is one day compared against every other, so mixing would compare a reconciled figure
 * against an unreconciled one and call the larger a personal best. The cost is the case that
 * comment names: one stray merged row makes this read the merged tier alone and ignore a
 * longer provider history. Accepted, because a wrong record is worse than a short one, and
 * the record's own `from`/`days` say which history it was drawn from.
 */
export function dayRowsOf(db: DbOrTx, personId: string, metric: string): { tier: Tier, rows: DayRow[] } | null {
  for (const tier of TIERS) {
    const rows = db.all<DayRow>(sql`
      SELECT local_date AS localDate, value FROM daily
       WHERE person_id = ${personId} AND metric = ${metric} AND source = ${tier}
         AND agg = 'sum' AND value IS NOT NULL
         AND ${dayMetricNotExcluded()}
       ORDER BY local_date`)
    if (rows.length > 0) return { tier, rows }
  }
  return null
}

export function dayMarksOf(metric: string, rows: readonly DayRow[]): RecordMark[] {
  return rows.map((row) => ({ localDate: row.localDate, value: wholeUnits(metric, row.value) }))
}

/**
 * Every merged workout this person kept, oldest first, sessions that are not a workout
 * (countsAsWorkout) left out: what the session records and the workout counts both read.
 * `sessionForRecords` does the parsing for the records.
 *
 * Merged, not raw rows, so a run the watch and the phone both recorded is one workout rather
 * than two. Read raw, the phone's copy of a run - often a minute longer or a few hundred metres
 * further - could hold a record the workout page, which reads merged workouts, never shows, under
 * an id that page answers as an alternate; and the same run counted twice toward a 50th workout.
 * The merge is mergeWorkouts with the person's own rule, the one PersonQuery.sessions and the
 * workout page's best read through, over the whole history.
 *
 * Exclusion is the merge's: a merged workout is excluded only when every copy is, because a kept
 * copy always outranks an excluded one. A connected app's copy is excluded with any other copy that
 * is, so it never keeps a workout by itself that was thrown out elsewhere. Excluding the watch's
 * copy therefore leaves the phone's standing as the workout, as it already did when this read raw
 * rows, but not the app's. The other difference from the raw read is enrichment: an excluded copy
 * can still fill a field the kept primary stored null, exactly as it does on the workout page, which
 * is the figure a record has to agree with.
 */
export function keptWorkouts(db: DbOrTx, personId: string): WorkoutSession[] {
  const raw = readSessions(db, { personId, kind: 'exercise', from: '0000-01-01', to: '9999-12-31' })
  return mergeWorkouts(raw, mergeRuleFor(db, personId))
    .filter((workout) => !workout.excluded && countsAsWorkout(workoutSummary(workout.attrs).exerciseType))
}

/**
 * Every workout in the shape sessionMarksOf reads, in the same order, each parsed once. Only a
 * category with effort distances (run and ride: readsEfforts) reads efforts off a route, so only
 * its workouts have their routes read, in chunks, through readRouteSummaries.
 */
export function sessionsForRecords(db: DbOrTx, workouts: readonly WorkoutSession[]): SessionForRecords[] {
  const parsed = workouts.map((workout) => sessionForRecords(workout))
  // A treadmill run or an indoor ride holds no speed record, so its route (if it has one) goes unread.
  const routed = workouts.filter((_, i) => {
    const type = parsed[i]!.exerciseType
    return readsEfforts(exerciseCategory(type)) && countsForDistanceRecords(type)
  })
  // Records never matches routes, so it asks for no signatures.
  const summaries = readRouteSummaries(db, routed, { efforts: true, signatures: false })
  return parsed.map((session) => {
    const summary = summaries.get(session.sessionId)
    return summary === undefined ? session : { ...session, efforts: summary.efforts }
  })
}

/** Every value that competes for one record, by the record's name. */
export interface RecordMarks { name: NewestRecord, lower: boolean, marks: RecordMark[] }

/**
 * The values up to and with the day `to`, for every record the Records page keeps, in its order: the
 * days' first, then the workouts', which are read only when asked for.
 */
export function recordMarksUpTo(db: DbOrTx, personId: string, { to, workouts }: { to: string, workouts: boolean }): RecordMarks[] {
  const upTo = <M extends { localDate: string }>(marks: readonly M[]): M[] => marks.filter((mark) => mark.localDate <= to)
  const ofDays = RECORD_METRICS.map((metric): RecordMarks => ({
    name: { of: 'day', metric }, lower: false, marks: upTo(dayMarksOf(metric, dayRowsOf(db, personId, metric)?.rows ?? [])),
  }))
  if (!workouts) return ofDays
  const ofWorkouts = sessionMarksOf(sessionsForRecords(db, upTo(keptWorkouts(db, personId))))
    .map(({ category, kind, lower, marks }): RecordMarks => ({ name: { of: 'session', category, kind }, lower, marks }))
  return [...ofDays, ...ofWorkouts]
}
