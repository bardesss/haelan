import { sql } from 'drizzle-orm'
import { eddingtonOf } from '../api/eddington.ts'
import { barsOf } from '../api/recordBars.ts'
import type { RecordBars } from '../api/recordBars.ts'
import { gainShareOf, storyOf } from '../api/recordHistory.ts'
import type { RecordMark, RecordStory, StoryRule, WorkoutMark } from '../api/recordHistory.ts'
import { almostOf, yearBestOf } from '../api/recordNear.ts'
import type { RecordExtras } from '../api/recordNear.ts'
import { periodSumsOf } from '../api/recordPeriods.ts'
import type { PeriodSum } from '../api/recordPeriods.ts'
import { longestRun, MIN_RUN_DAYS } from '../api/runs.ts'
import { readsEfforts, sessionForRecords, sessionMarksOf } from '../api/sessionRecords.ts'
import { countsAsWorkout, countsForDistanceRecords, exerciseCategory } from '../api/exerciseCategory.ts'
import type { ExerciseCategory } from '../api/exerciseCategory.ts'
import { workoutSummary } from '../api/workoutSummary.ts'
import type { SessionForRecords, SessionMark, SessionMarks, SessionRecordKind } from '../api/sessionRecords.ts'
import { dayMetricNotExcluded } from './dayExclusion.ts'
import { namedSourcesOf } from '../store/sourceAliases.ts'
import type { NamedSource } from '../store/sourceAliases.ts'
import type { DefaultName } from '../api/sourceNames.ts'
import { parseSessionTarget } from '../derive/targetKey.ts'
import type { DbOrTx } from '../db/open.ts'
import { mergeRuleFor, mergeWorkouts } from './mergedWorkouts.ts'
import { readSessions } from './sessions.ts'
import type { WorkoutSession } from './sessions.ts'
import { readRouteSummaries } from './workoutDerived.ts'

/**
 * Everything the all-time page shows, in one read.
 *
 * M6 exists because this project argues its value is a complete mirror outliving Google's
 * retention windows, while every page it shipped rendered a window. These are the figures that
 * cannot be computed from the range on screen.
 *
 * Per CONTRIBUTING.md's rule for a reader whose output is printed as a number:
 *
 * - **Session kinds:** both, and separately. Workout counts read `exercise` and night counts read
 *   `sleep`; neither is ever summed with the other, which is the confusion that produced 65.10
 *   TRIMP for a sleeping person in #191.
 * - **Override actions:** both, and the two tables this reads need opposite treatment - which is
 *   the distinction an earlier version of this header got wrong by stating only the first half.
 *
 *   For `daily`, only `day_metric` `exclude` is applied here, and only to what derivation does
 *   not remove: `deriveDay` leaves an excluded metric's derived rows out, but it keeps the
 *   `provider` row, so `dayMetricNotExcluded` filters that one at read. A correction's value is
 *   already in the row; filtering it again would apply a rule twice.
 *
 *   For `sessions`, this reader must filter, because `sessions` is the INGESTED table and
 *   nothing deletes from it: `sleepNights` and `deriveDay` both drop excluded sessions at read
 *   through `applyToSessions`, and `query/sessions.ts` marks rather than filters on purpose.
 *   Counting raw rows credited somebody a 50th workout they had thrown out, and could name an
 *   excluded session as their first ever.
 * - **Thinned:** no, and it must never be. Every figure here is computed from complete rows. A
 *   record read off a downsampled series would be the largest point the downsampler happened to
 *   keep, which is a fact about a point budget rather than about a person.
 *
 * **Measured, because this milestone's own rule is to measure rather than assume.** Against the
 * real household archive - 29,676 daily rows, 440 sessions - one call costs 12-29ms: up to ten
 * `daily` reads, two `sessions` reads and one `DISTINCT local_date` scan. That is the same order
 * as M6a's 23ms and it is paid once per visit to one page, not on every page like the read M6a
 * had to move off the hot path. Nothing is cached beyond the route's ETag. If this ever measures
 * slow, the next move is an index rather than a stored column: nothing here writes.
 *
 * Measured again 2026-12-25, when every record gained its history: over the seeded demo archive (371
 * days, 124 workouts), a median of 16 to 20ms before and 15 to 16ms after, and 35 to 81ms against 39
 * to 52ms for the first call of a process. The histories cost less than the noise between runs; the
 * body grew from 4.6 KB to 27.6 KB before compression. Best weeks and months, near misses and the best
 * of this year added 1 to 2ms to a median of 24ms, both versions timed in turn in one process on a
 * busier machine, and 5 KB.
 */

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
type Tier = (typeof TIERS)[number]

/** A thousand steps per unit of E. */
const EDDINGTON_UNIT = 1000

/** The busiest step days sent beside the Eddington number: twice the number, and at most this many. */
const MAX_BUSIEST = 40

/** At most this many bars for a day record's days; more days than that are joined (barsOf). */
const MAX_DAY_BARS = 400

/** At most this many bars for a best week's weeks or a best month's months. */
const MAX_PERIOD_BARS = 120

/** The metrics a best week and month are added up for, in the order the page shows them. */
const TOTAL_METRICS = ['steps', 'distance'] as const
type TotalMetric = (typeof TOTAL_METRICS)[number]

/** Fewer days of data than a week holds make no best week or month. */
const MIN_TOTAL_DAYS = 7

/** Cumulative step totals worth marking. */
const STEP_MILLIONS = 1_000_000

/**
 * How often a session count is worth marking, per kind.
 *
 * Different numbers because the two accumulate at different rates: a household records a night
 * most nights and a workout some days, so one threshold would either bury the timeline in nights
 * or never reach a workout. Measured against the real archive to pick them - 201 workouts and 239
 * nights over the same span - which yields four workout marks and two night marks rather than
 * fifteen of one and one of the other. Proposals, not derived truths, and named here so the next
 * person argues with a number.
 */
const COUNT_EVERY = { exercise: 50, sleep: 100 } as const

export interface AllTimeSpan { from: string, to: string, days: number }

/**
 * One metric's best day, and how it got there.
 *
 * `value` and every mark are whole printed units: steps and floors as counts, energy in kcal,
 * distance in millimetres but always a whole metre (wholeUnits).
 */
export interface MetricRecord extends RecordStory<RecordMark>, RecordExtras<RecordMark> {
  metric: string
  tier: Tier
  localDate: string
  value: number
  /**
   * What the person calls the source that recorded the record day, or null.
   *
   * Null is common and honest rather than a failure: a `provider` row carries no `sourceMix` at
   * all (rollup.ts writes it null), so the two provider-tier metrics can never be attributed,
   * and a merged day assembled from several devices is not one device's record.
   */
  sourceName: string | null
  /**
   * The default name `sourceName` was built from, for the web to say in the reader's
   * language, or null - always null beside a null `sourceName`, and null when the person renamed
   * the source or its name is the provider's own. See NamedSource.defaultName.
   */
  sourceDefaultName: DefaultName | null
  /** This metric's own first day, which is not the page's - see `eddington` for why that matters. */
  from: string
  days: number
  /** Every day with a value as a bar, the record's one named. */
  bars: RecordBars
}

/**
 * One record a workout holds, and how it got there. Values are SessionRecord's: milliseconds in whole
 * seconds for `longest`, whole metres for `furthest` and `most-climb`, whole seconds for `fastest-*`.
 */
export interface SessionRecordStory extends RecordStory<WorkoutMark>, RecordExtras<WorkoutMark> {
  category: ExerciseCategory
  kind: SessionRecordKind
  sessionId: string
  localDate: string
  exerciseType: string | null
  value: number
}

/**
 * The best week or month of a metric: its days added up, in the units and the tier of its day record.
 *
 * The running week or month may hold it, and `running` then says that it is not over yet.
 */
export interface PeriodTotal extends PeriodSum {
  metric: TotalMetric
  range: 'week' | 'month'
  tier: Tier
  /** `value` over the days that have one, in whole printed units. */
  perDay: number
  running: boolean
  history: PeriodSum[]
  top: PeriodSum[]
  /** Every week or month with data as a bar. */
  bars: RecordBars
  /** The first day with data. */
  since: string
  /** How many weeks or months have data. */
  periods: number
}

/** Names an entry of `records` or of `sessionRecords`. */
export type NewestRecord =
  | { of: 'day', metric: string }
  | { of: 'session', category: ExerciseCategory, kind: SessionRecordKind }

export interface Milestone {
  kind: 'count' | 'first' | 'run'
  localDate: string
  /** A session kind for `count` and `first`, or `steps` for a million of them. */
  metric?: string
  count?: number
  days?: number
}

export interface AllTime {
  span: AllTimeSpan
  records: MetricRecord[]
  /**
   * The records a SESSION holds rather than a day: longest, furthest, fastest kilometre.
   *
   * A separate list because they are a different kind of claim - one read off `sessions` and its
   * payload attributes, one off `daily` - and because a household may support some and not
   * others. Only the records the sessions actually support appear.
   */
  sessionRecords: SessionRecordStory[]
  /** The most recent clear record, or null while no record has clearly beaten another. */
  newest: NewestRecord | null
  /**
   * `from` and `days` are the STEP history's own window, not the span's.
   *
   * In the archive this was measured against the difference is eight months: the first row is
   * from 2024-08-25 and the first step row from 2026-01-21, so E rests on 235 days of 750.
   * Presenting that as an all-time figure without saying which days it covers is the failure
   * mode the M6-0 probe warned about, and this is the first feature to meet it.
   *
   * That horizon is a fact about the data rather than a gap in derivation, checked rather than
   * assumed: the archive holds 457 step payloads reaching back to 2025-08-25, and the 149 dated
   * before 2026-01-21 are empty - median body three bytes, every one HTTP 200. Google was asked
   * and had nothing. So the window is the honest answer here, not a label over a bug.
   *
   * `nextNeeds` is how many more days of `e + 1` thousand steps make the number `e + 1`; `busiest`
   * the highest step days, highest first, twice `e` of them and at most MAX_BUSIEST.
   */
  eddington: { e: number, from: string, days: number, nextNeeds: number, busiest: number[] } | null
  milestones: Milestone[]
  /** Steps week, distance week, steps month, distance month; a metric with too few days is left out. */
  totals: PeriodTotal[]
}

interface DayRow { localDate: string, value: number }

/**
 * A day's value in the whole unit it is printed in, distance in millimetres of whole metres: two days
 * that print the same are a tie, and no step of a history reads "0 m more".
 */
const wholeUnits = (metric: string, value: number): number =>
  (metric === 'distance' ? Math.round(value / 1000) * 1000 : Math.round(value))

/**
 * `today` is the person's own day. It decides which records are still new, which year is this one, how
 * far back a near miss counts, and whether a week or month is still running.
 */
export function readAllTime(db: DbOrTx, personId: string, input: { today: string }): AllTime {
  const rowsFor = (metric: string, tier: Tier): DayRow[] => db.all<DayRow>(sql`
    SELECT local_date AS localDate, value FROM daily
     WHERE person_id = ${personId} AND metric = ${metric} AND source = ${tier}
       AND agg = 'sum' AND value IS NOT NULL
       AND ${dayMetricNotExcluded()}
     ORDER BY local_date`)

  const records: MetricRecord[] = []
  let stepDays: DayRow[] = []
  const daysOf = new Map<string, MetricDays>()
  // Read once, and only when a record day turns out to have one source: most do not, and the
  // list is the same for every metric.
  let named: Map<string, NamedSource> | undefined
  const namedById = (): Map<string, NamedSource> =>
    (named ??= new Map(namedSourcesOf(db, personId).map((source) => [source.id, source])))

  for (const metric of RECORD_METRICS) {
    // Whichever tier actually has rows, asked rather than assumed, so a household whose device
    // reports floors per source gets the merged answer without a code change here.
    //
    // **Chosen once for the metric's whole history, which is deliberately not what
    // `preferMerged` (personQuery.ts) does per row.** That function's own comment warns that "a
    // metric can gain a merged row partway through its history", and mixing the two tiers row by
    // row is right for a series: each day shows the best answer available for that day. A record
    // is one day compared against every other, so mixing would compare a reconciled figure
    // against an unreconciled one and call the larger a personal best. The cost is the case that
    // comment names: one stray merged row makes this read the merged tier alone and ignore a
    // longer provider history. Accepted, because a wrong record is worse than a short one, and
    // the record's own `from`/`days` say which history it was drawn from.
    let tier: Tier | undefined
    let rows: DayRow[] = []
    for (const candidate of TIERS) {
      const found = rowsFor(metric, candidate)
      if (found.length > 0) { tier = candidate; rows = found; break }
    }
    if (tier === undefined) continue

    if (metric === 'steps') stepDays = rows

    // One tier's rows, so the history and the bars never mix the two either.
    const marks = rows.map((row): RecordMark => ({ localDate: row.localDate, value: wholeUnits(metric, row.value) }))
    const story = storyOf(marks, { lower: false, today: input.today })
    if (story === null) continue
    daysOf.set(metric, { tier, marks })
    const best = story.history.at(-1)!
    const sole = soleSourceOn(db, personId, metric, best.localDate, namedById)
    records.push({
      metric, tier, ...best,
      from: rows[0]!.localDate, days: rows.length,
      sourceName: sole?.name ?? null,
      // Null beside an alias, for the reason the status route gives: a record carries no alias
      // for the web to check first.
      sourceDefaultName: sole !== null && sole.alias === null ? sole.defaultName : null,
      ...story,
      yearBest: yearBestOf(marks, best, { lower: false, today: input.today }),
      almost: almostOf(marks, best, input.today),
      bars: barsOf(marks.map((mark) => mark.value), marks.indexOf(best), MAX_DAY_BARS),
    })
  }

  const span = db.all<{ from: string, to: string, days: number }>(sql`
    SELECT MIN(local_date) AS "from", MAX(local_date) AS "to",
           COUNT(DISTINCT local_date) AS days
      FROM daily WHERE person_id = ${personId} AND value IS NOT NULL
       AND ${dayMetricNotExcluded()}`)[0]
    ?? { from: '', to: '', days: 0 }

  // Read once and shared: the session records and the workout counts both mean one workout per
  // event, and reading it twice would pay the whole-history merge twice.
  const workouts = keptWorkouts(db, personId)
  const sessionRecords = sessionMarksOf(sessionsForRecords(db, workouts))
    .map((marks) => sessionStoryOf(marks, input.today))

  return {
    span: { from: span.from ?? '', to: span.to ?? '', days: span.days ?? 0 },
    records,
    sessionRecords,
    newest: newestOf(records, sessionRecords),
    eddington: eddingtonFrom(stepDays),
    milestones: milestonesOf(stepDays, {
      exercise: workouts.map((workout) => workout.localDate),
      sleep: keptNightDates(db, personId),
    }),
    totals: totalsOf(daysOf, input.today),
  }
}

/** One metric's days in whole printed units, all from the tier its record comes from. */
interface MetricDays { tier: Tier, marks: RecordMark[] }

function totalsOf(daysOf: ReadonlyMap<string, MetricDays>, today: string): PeriodTotal[] {
  return (['week', 'month'] as const).flatMap((range) => TOTAL_METRICS.flatMap((metric) => {
    const days = daysOf.get(metric)
    return days === undefined || days.marks.length < MIN_TOTAL_DAYS ? [] : [totalOf(metric, range, days, today)]
  }))
}

/**
 * The best period by the same rule as a best day, each dated to its first day. What it beat and
 * whether it is new stay out: a week or month never competes for the newest record.
 */
function totalOf(metric: TotalMetric, range: 'week' | 'month', { tier, marks }: MetricDays, today: string): PeriodTotal {
  const periods = periodSumsOf(marks, range).map((sum) => ({ ...sum, localDate: sum.from }))
  const story = storyOf(periods, { lower: false, today })! // totalsOf leaves out a metric without days.
  const best = story.history.at(-1)!
  const bare = ({ from, to, value, days }: PeriodSum): PeriodSum => ({ from, to, value, days })
  return {
    metric, range, tier, ...bare(best),
    perDay: wholeUnits(metric, best.value / best.days),
    running: best.to >= today,
    history: story.history.map(bare),
    top: story.top.map(bare),
    bars: barsOf(periods.map((period) => period.value), periods.indexOf(best), MAX_PERIOD_BARS),
    since: marks[0]!.localDate,
    periods: periods.length,
  }
}

/**
 * Whether a later workout can almost be this record. Not for a distance or a climb: the same route
 * gives nearly the same one every time, which would call every lap of it a near miss.
 */
const hasNearMisses = (kind: SessionRecordKind): boolean => kind !== 'furthest' && kind !== 'most-climb'

/** One record's marks as the page reads them: the record itself, and its story without the types. */
function sessionStoryOf({ category, kind, lower, marks }: SessionMarks, today: string): SessionRecordStory {
  const rule: StoryRule = { lower, today }
  const story = storyOf(marks, rule)! // sessionMarksOf leaves out a record with no marks.
  const record = story.history.at(-1)!
  const bare = ({ localDate, value, sessionId }: SessionMark): WorkoutMark => ({ localDate, value, sessionId })
  const bareOrNull = (mark: SessionMark | null): WorkoutMark | null => (mark === null ? null : bare(mark))
  return {
    category, kind, ...record,
    ...story,
    history: story.history.map(bare),
    top: story.top.map(bare),
    before: bareOrNull(story.before),
    yearBest: bareOrNull(yearBestOf(marks, record, rule)),
    almost: hasNearMisses(kind) ? bareOrNull(almostOf(marks, record, today)) : null,
  }
}

/**
 * The latest clear record; of two set on one day the larger gain in percent, then the first of the
 * page. Only a clear one, so a run one second longer never leads the page.
 */
function newestOf(records: readonly MetricRecord[], sessionRecords: readonly SessionRecordStory[]): NewestRecord | null {
  const candidates: { name: NewestRecord, record: MetricRecord | SessionRecordStory }[] = [
    ...records.map((record) => ({ name: { of: 'day' as const, metric: record.metric }, record })),
    ...sessionRecords.map((record) => ({ name: { of: 'session' as const, category: record.category, kind: record.kind }, record })),
  ]
  let newest: (typeof candidates)[number] | null = null
  for (const candidate of candidates) {
    if (!candidate.record.clear) continue
    if (newest === null || candidate.record.localDate > newest.record.localDate
      || (candidate.record.localDate === newest.record.localDate
        && gainShareOf(candidate.record, candidate.record.before) > gainShareOf(newest.record, newest.record.before))) {
      newest = candidate
    }
  }
  return newest === null ? null : newest.name
}

/** The Eddington number over the step days, what the next one needs, and the busiest days behind it. */
function eddingtonFrom(stepDays: readonly DayRow[]): AllTime['eddington'] {
  if (stepDays.length === 0) return null
  const values = stepDays.map((day) => day.value)
  const e = eddingtonOf(values, EDDINGTON_UNIT)
  const next = e + 1
  return {
    e,
    from: stepDays[0]!.localDate,
    days: stepDays.length,
    nextNeeds: next - values.filter((value) => value >= next * EDDINGTON_UNIT).length,
    // Rounded down, so a day just short of a thousand never looks like one that counted.
    busiest: [...values].sort((a, b) => b - a).slice(0, Math.min(2 * e, MAX_BUSIEST)).map(Math.floor),
  }
}

/**
 * The name of the one source behind a record day, or null when that question has no answer.
 *
 * Null rather than a guess in three real cases: a provider row carries no mix at all, a merged
 * day assembled from two devices belongs to neither, and a source may have no row in `sources`.
 * The name is namedSourcesOf's, the same one every other surface resolves a source name through,
 * so a household that renamed its watch sees that name here too, and a known app reads the same
 * default here as it does in the status panel.
 */
function soleSourceOn(
  db: DbOrTx, personId: string, metric: string, localDate: string,
  namedById: () => ReadonlyMap<string, NamedSource>,
): NamedSource | null {
  const row = db.all<{ sourceMix: string | null }>(sql`
    SELECT source_mix AS sourceMix FROM daily
     WHERE person_id = ${personId} AND metric = ${metric} AND local_date = ${localDate}
       AND source = 'merged' AND agg = 'sum'`)[0]
  if (!row?.sourceMix) return null

  let mix: unknown
  try { mix = JSON.parse(row.sourceMix) } catch { return null }
  if (!Array.isArray(mix) || mix.length !== 1) return null

  const sourceId = (mix[0] as { source?: unknown }).source
  if (typeof sourceId !== 'string') return null

  return namedById().get(sourceId) ?? null
}

/**
 * Records per SOURCE were specified, measured and rejected on 2026-09-16; this note is here
 * because it is where the next person will come looking to add them.
 *
 * For steps the archive has four sources: 48,030 over 207 days, then 14,661, 13,963 and 8,424
 * over 29, 94 and 9 days. The top row is the record already on the page and the rest are
 * short-lived devices that never stood a chance, so the table is one real row and three that
 * read as failures. Worse, `floors` and `total_calories` have no per-source rows at all - they
 * are provider-only - so two of the five metrics would render empty.
 *
 * What the data does support is attribution, which is what `soleSourceOn` above does: naming the
 * one device behind a record day. If a household ever genuinely wants to compare two watches,
 * that is the request to design against, and it is not this.
 */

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
 * Exclusion is the merge's: a merged workout is excluded only when every copy was, because a kept
 * copy always outranks an excluded one. Excluding the watch's copy therefore leaves the phone's
 * standing as the workout, as it already did when this read raw rows. The one difference from the
 * raw read is enrichment: an excluded copy can still fill a field the kept primary stored null,
 * exactly as it does on the workout page, which is the figure a record has to agree with.
 */
function keptWorkouts(db: DbOrTx, personId: string): WorkoutSession[] {
  const raw = readSessions(db, { personId, kind: 'exercise', from: '0000-01-01', to: '9999-12-31' })
  return mergeWorkouts(raw, mergeRuleFor(db, personId))
    .filter((workout) => !workout.excluded && countsAsWorkout(workoutSummary(workout.attrs).exerciseType))
}

/**
 * Every workout in the shape sessionMarksOf reads, in the same order, each parsed once. Only a
 * category with effort distances (run and ride: readsEfforts) reads efforts off a route, so only
 * its workouts have their routes read, in chunks, through readRouteSummaries.
 */
function sessionsForRecords(db: DbOrTx, workouts: readonly WorkoutSession[]): SessionForRecords[] {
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

/**
 * The local date of every sleep session this person kept, oldest first, for the night counts.
 *
 * Raw rows less the excluded, as before: a night has its own merge (sleepMerge.ts) and nothing
 * here has asked for it yet.
 */
function keptNightDates(db: DbOrTx, personId: string): string[] {
  const excluded = new Set(
    db.all<{ targetKey: string }>(sql`
      SELECT target_key AS targetKey FROM overrides
       WHERE person_id = ${personId} AND scope = 'session' AND action = 'exclude'`)
      .map((row) => parseSessionTarget(row.targetKey)),
  )
  return db.all<{ id: string, localDate: string }>(sql`
    SELECT id, local_date AS localDate FROM sessions
     WHERE person_id = ${personId} AND kind = 'sleep'
     ORDER BY start_ms`)
    .filter((row) => !excluded.has(row.id))
    .map((row) => row.localDate)
}

function milestonesOf(
  stepDays: readonly DayRow[],
  datesByKind: Record<keyof typeof COUNT_EVERY, readonly string[]>,
): Milestone[] {
  const milestones: Milestone[] = []

  // 1. Round numbers reached, per session kind and never across them.
  for (const kind of ['exercise', 'sleep'] as const) {
    const every = COUNT_EVERY[kind]
    const dates = datesByKind[kind]
    for (let at = every; at <= dates.length; at += every) {
      milestones.push({ kind: 'count', metric: kind, count: at, localDate: dates[at - 1]! })
    }
    // 2. The first of each kind. Labelled "first recorded" by the page, never "first": both fall
    // on the day syncing started, so they say when the mirror began rather than anything about
    // the person.
    if (dates.length > 0) {
      milestones.push({ kind: 'first', metric: kind, localDate: dates[0]! })
    }
  }

  // Each millionth cumulative step.
  let cumulative = 0
  for (const day of stepDays) {
    const before = cumulative
    cumulative += day.value
    const crossed = Math.floor(cumulative / STEP_MILLIONS) - Math.floor(before / STEP_MILLIONS)
    for (let n = 1; n <= crossed; n += 1) {
      milestones.push({
        kind: 'count', metric: 'steps',
        count: (Math.floor(before / STEP_MILLIONS) + n) * STEP_MILLIONS,
        localDate: day.localDate,
      })
    }
  }

  // 3. The longest unbroken run of WORN days, dated to the day it ended.
  //
  // Over the step history, not over every row this person has, and the difference is the whole
  // milestone. Measured against the real archive: a run over any row at all answers 751 days and
  // a run over merged rows answers 732, because the provider tier files a total_calories row on
  // every single day of the span whether anybody moved or not. Both numbers are the length of
  // the archive wearing a habit's clothes. The step history answers 159, because steps exist
  // when somebody carried the device, which is the question this milestone is asking: is the
  // mirror complete, not did a server reply.
  //
  // The same rows the Eddington number reads, so the two agree about which days count.
  const run = longestRun(stepDays.map((day) => day.localDate), MIN_RUN_DAYS)
  if (run !== null) milestones.push({ kind: 'run', localDate: run.to, days: run.days })

  return milestones.sort((a, b) => a.localDate.localeCompare(b.localDate))
}
