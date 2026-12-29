import { and, asc, countDistinct, eq, gt, gte, inArray, isNotNull, lt, lte, max, min } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { dayMetricNotExcluded, dayOverrideIdsOf, excludedDatesOf } from './dayExclusion.ts'
import { readSourceActivity } from './sourceActivity.ts'
import { readAllTime } from './allTime.ts'
import { readBodyAge } from './bodyAgeRead.ts'
import type { BodyAgeRead } from './bodyAgeRead.ts'
import type { AllTime } from './allTime.ts'
import type { SourceActivity, SourceStatus } from './sourceActivity.ts'
import { daily, metricDictionary, people, samples, sessions, overrides as overridesTable, SESSION_KINDS, sources } from '../db/schema/index.ts'
import { EXERCISE_TYPES } from '../api/enums.ts'
import { MERGED_SOURCE, PROVIDER_SOURCE, ZONE_FORMULA_BASIS } from '../derive/rollup.ts'
import type { SampleLike } from '../derive/rollup.ts'
import { metricSpec } from '../derive/metrics.ts'
import { listedNamesOf, namedSourcesOf } from '../store/sourceAliases.ts'
import { effectiveTimezone } from '../store/people.ts'
import { ConfigError } from '../errors.ts'
import { baselinesOver, baselineWindow, BASELINE_WINDOW_DAYS } from './baseline.ts'
import type { Baseline } from './baseline.ts'
import { dayCounts } from './periodRead.ts'
import type { Insight } from './insights.ts'
import { insightOf, readComparison } from './periodCompare.ts'
import type { CompareInput, MetricComparison, Spans } from './periodCompare.ts'
import { readHealthReview } from './healthReview.ts'
import type { HealthReview, HealthReviewInput } from './healthReview.ts'
import { localDateOf, localMinuteOf, MAX_RANGE_DAYS, shiftLocalDate, widenedUtcWindow } from '../derive/localDay.ts'
import { thin } from './downsample.ts'
import type { Thinned } from './downsample.ts'
import { INTRADAY_WINDOW_MAX_HOURS, INTRADAY_WINDOW_MAX_MS, readIntraday, readIntradayWindow } from './intraday.ts'
import type { IntradayResult } from './intraday.ts'
import { SampleKeys } from '../db/keys.ts'
import { applyToSamples, excludedMetrics } from '../derive/overrides.ts'
import type { OverrideLike } from '../derive/overrides.ts'
import { selectHourWinners } from '../derive/merge.ts'
import { loadPriority } from '../store/sourcePriority.ts'
import { DEFAULT_LIST } from '../derive/priority.ts'
import { isConnectorSource } from '../api/connectorWorkout.ts'
import { getSource } from '../store/sources.ts'
import { deviceSourceId } from '../api/sourceGroups.ts'
import { readSourceRowKeys, rowMembersOf } from '../store/groupDecisions.ts'
import { readExcludedNightSessions, readSleepNights } from './sleepNights.ts'
import type { Night } from './sleepNights.ts'
import { readSessions, readSession } from './sessions.ts'
import type { WorkoutSession } from './sessions.ts'
import { mergedWorkoutFor, mergeRuleFor, readMergedWorkouts } from './mergedWorkouts.ts'
import { isBare, samplesFiller } from './fillFromSamples.ts'
import { readRouteSummaries, readWorkoutCardioLoad, readWorkoutSplits, readWorkoutRoute, readWorkoutZoneBounds } from './workoutDerived.ts'
import type { CardioLoad, ZoneBounds } from '../api/cardioLoad.ts'
import type { FilledSplit } from '../api/splitHeartRate.ts'
import type { RoutePoint, RouteSummary } from './workoutDerived.ts'
import { countWithSets, readExerciseHistory, readStrengthSessions, strengthBySets, withWorkSets } from './strength.ts'
import type { ExerciseHistory, StrengthSessions, WorkoutSets } from './strength.ts'
import { bodyReadingsOf } from './bodyReadings.ts'
import { smoothsByDays, trendByDays, trendOf } from './trend.ts'
import type { TrendPoint } from './trend.ts'
import { readChanges } from './changes.ts'
import type { ChangesResult } from './changes.ts'
import { NoteStore } from '../store/notes.ts'
import type { StoredNote } from '../store/notes.ts'
import { EventStore } from '../store/events.ts'
import type { StoredEvent } from '../store/events.ts'
import { writeProjection } from './projection.ts'
import { readGlance } from './glance.ts'
import { recordMarksUpTo } from './recordMarks.ts'
import { readWorthNoting } from './worthNoting.ts'
import type { WorthNotingDay } from './worthNoting.ts'
import type { RecordMarks } from './recordMarks.ts'
import { readSeriesBy, readWorkoutTotals } from './periodBuckets.ts'
import type { BucketPoint, SeriesByInput, WorkoutBucket, WorkoutTotalsInput } from './periodBuckets.ts'
import type { Glance } from './glance.ts'
import { readGlanceCalendar } from './glanceCalendar.ts'
import type { GlanceCalendar } from './glanceCalendar.ts'
import { readNightPage } from './nightPage.ts'
import type { NightPage, NightPageInput } from './nightPage.ts'
import { readWorkoutPage } from './workoutPage.ts'
import type { WorkoutPage } from './workoutPage.ts'
import { readSleepPeriod } from './sleepPeriod.ts'
import type { SleepPeriod, SleepPeriodInput } from './sleepPeriod.ts'
import { HEART_RATE_ZONE_METRICS, readActivityPeriod } from './activityPeriod.ts'
import type { ActivityPeriod, ActivityPeriodInput } from './activityPeriod.ts'
import { readRecoveryPeriod } from './recoveryPeriod.ts'
import type { RecoveryPeriod, RecoveryPeriodInput } from './recoveryPeriod.ts'
import { readHealthPeriod } from './healthPeriod.ts'
import type { HealthPeriod, HealthPeriodInput } from './healthPeriod.ts'
import { readHealthDay } from './healthDay.ts'
import type { HealthDay, HealthDayInput } from './healthDay.ts'
import { readActivityDay } from './activityDay.ts'
import type { ActivityDay, ActivityDayInput } from './activityDay.ts'
import { readMoreOverview } from './moreOverview.ts'
import type { MoreOverview, MoreOverviewInput } from './moreOverview.ts'
import { readWeightPeriod } from './weightPeriod.ts'
import type { WeightPeriod, WeightPeriodInput } from './weightPeriod.ts'
import { readNutritionPeriod } from './nutritionPeriod.ts'
import type { NutritionPeriod, NutritionPeriodInput } from './nutritionPeriod.ts'
import { readNutritionDay } from './nutritionDay.ts'
import type { NutritionDay, NutritionDayInput } from './nutritionDay.ts'
import { hasDrinksOut, readDrinks, readFoodCounts, readFoodsOn, readLastIntakeDate, readStoredIntake } from './foodEntries.ts'
import type { LoggedDrink, LoggedFood } from './foodEntries.ts'
import type { StoredIntake } from './foodEntries.ts'
import { readHealthEvents } from './healthEvents.ts'
import type { HealthEvent } from './healthEvents.ts'
import { periodBounds, PERIOD_RANGES } from './periodBounds.ts'
import type { PeriodRange } from './periodBounds.ts'
import { ofHighest, ofHighestCounted, ofSource } from './sourceFilter.ts'
import type { SourceFilter } from './sourceFilter.ts'

export interface DailyPoint {
  localDate: string
  value: number
  /** Null where there was never a basis to measure hours: a sleep row or a provider row. */
  coverage: number | null
  source: string
  sourceMix: string | null
  /**
   * When this row was last written. Null for a row derived before M3b added the column, and for
   * any row a rebuild has not touched since. The HTTP surface's conditional requests are the
   * reason this is here: an ETag over `daily` needs the newest stamp among the rows an answer
   * drew on, and there was no reader over the column anywhere in core until now.
   */
  updatedAtMs: number | null
  /**
   * True when the daily name itself has no row for this date and the value shown is
   * DEVICE_ROLLED_EQUIVALENT's intraday mean standing in for it. A household that never syncs
   * the daily type, or a day the summary has not landed yet, gets a real number here rather than
   * a gap -- but it is not the device's own daily reading, and every consumer that shows this
   * point needs to say so rather than presenting it as one.
   */
  filled: boolean
  /**
   * What the number rests on when it is not what a device recorded: `zone_formula` for heart rate
   * zone minutes, and the cardio load built on them, estimated from age and that day's resting
   * heart rate (derive/workoutZones.ts). Null for a recorded number. Carried on every daily read,
   * not only the Activity period's, because the codebase never prints a number without its basis
   * and a series, an export or a tool answer is the number printed somewhere else.
   */
  basis: string | null
}

export interface MetricDays { firstDate: string, lastDate: string, days: number }

export interface SeriesResult {
  points: DailyPoint[]
  reduction: Thinned<DailyPoint>['reduction']
}

/**
 * The metrics an instance writes only when Google is connected, and the metric a phone's own
 * samples roll up into instead.
 *
 * The catalogue owns metric names, and it owns two families for the same reading, because Google
 * publishes a daily summary as its own data type: `daily-heart-rate-variability` lands on
 * `daily_hrv` and `daily-oxygen-saturation` on `daily_spo2`. A phone has no daily record for
 * either - Health Connect's HRV and SpO2 records are readings with a time, and the device computes
 * no summary - so its samples are filed under the intraday type and rolled up to `hrv` and `spo2`
 * by `deriveDay`. Two names, one reading, and which of them exists is a fact about how the
 * instance is connected rather than about the person.
 *
 * So a read of the daily name falls back to the device-rolled one when the daily name has no rows.
 * This is the rule the merge already applies to numbers: `mergeDay` fills an hour from a source
 * that has it, and a name nothing wrote is the same gap one level up. It is deliberately not a
 * second derivation and not a bumped version: the mean it reads was already computed, and reading
 * it changes no row.
 *
 * A day the person excluded under the daily name is not such a gap, and stays empty.
 *
 * `respiratory_rate` is not here, and that is the asymmetry worth knowing. Google summarises a
 * whole day of breathing; a phone can only summarise the night, which is what
 * `sleep-respiratory-rate-sleep-summary` rolls up to under its own name, `sleep_respiratory_rate`.
 * Mapping `respiratory_rate` onto it would answer a question about the day with a number about the
 * night, so the day's card stays empty rather than lying in the right shape. Measured on this
 * household's two instances on 2026-09-14, that card is empty on both, because the daily type has
 * never been synced on either; the companion path is not the reason.
 */
const DEVICE_ROLLED_EQUIVALENT: Readonly<Record<string, { metric: string, agg: string }>> = {
  daily_hrv: { metric: 'hrv', agg: 'mean' },
  daily_spo2: { metric: 'spo2', agg: 'mean' },
}

/** The figures that are nothing but a day's workouts counted (derive/exercise.ts). */
const WORKOUT_FIGURES: ReadonlySet<string> = new Set(['workout_count', 'workout_minutes'])

/**
 * The metrics that count as "this day has something to show" for the dashboard's day navigation
 * (`daysWithData`, `nearestDayWithData`): the glance's own day figures, plus the intraday heart
 * rate trace. A night counts through its derived `sleep_asleep_minutes` row, already in this
 * list, rather than through the raw sleep session: derivation has already dropped a session an
 * override excluded and a nap-only night `assembleNights` turned into no night at all, so the
 * daily row is the only place those two are already accounted for.
 */
export const GLANCE_DAY_METRICS: readonly string[] = [
  'steps', 'sleep_asleep_minutes', 'resting_heart_rate', 'daily_hrv',
  'active_minutes_light', 'active_minutes_moderate', 'active_minutes_vigorous', 'heart_rate',
]

/**
 * Everything a surface asks of the store, bound to one person at construction.
 *
 * Master design section 11 requires the binding to live here rather than in the callers, because
 * a tool that forgets a WHERE clause must not be able to leak another member's data. There is
 * deliberately no unbound variant and no optional person parameter: the guarantee is that you
 * cannot express the question without saying whose data it is about.
 *
 * Every method validates its own arguments and throws rather than returning an emptiness. The
 * direct consumers are an HTTP query string and a language model's tool arguments, and a query
 * that quietly returns nothing becomes an agent saying there is no data for that period, which
 * is a false statement about somebody's health record made with total confidence.
 */
export class PersonQuery {
  readonly #db: DbOrTx

  readonly #personId: string

  constructor(db: DbOrTx, personId: string) {
    this.#db = db
    this.#personId = personId
  }

  /**
   * The daily rows for a metric over an inclusive range, oldest first.
   *
   * With no `source`, this answers what happened that day: the merged row where we reconciled
   * one, and the provider row where Google already had. Both mean the day rather than one
   * device, which is what `daily.source`'s own column comment says they differ only in who
   * reconciled. Passing a source id reads that device instead, which is what keeps a merge
   * inspectable against the rows underneath it, and passing `merged` still means only the rows
   * we merged ourselves.
   */
  series(input: {
    metric: string
    agg: string
    from: string
    to: string
    source?: string
    points?: number
  }): SeriesResult {
    requireMetricAndAgg(input.metric, input.agg)
    requireRange(input.from, input.to)
    requireOptionalPositiveInteger('points', input.points)
    requireSource(this.#db, this.#personId, input.source, DERIVED_SOURCES)

    const source = input.source
    // One reader for both names, because one rule has to pick the row on both sides. The rolled
    // name is a fallback for the days the requested name is silent about, and a day both names
    // hold a row for is still one answer, not two to weigh. Read raw, the fallback was a last-wins
    // Map over a query ordered by localDate alone: that is the prefix of `daily_natural`, so SQLite
    // answered it in rowid order and the tie between a merged row and a provider row on one date
    // fell to whichever arrival was written last, while every other day of the series said merged.
    // Narrowed to a source there is nothing to choose, which is why this branches on `source` too.
    const pointsFrom = (metric: string, agg: string): DailyPoint[] => {
      const rows = this.#rowsOf(metric, agg, input.from, input.to, this.#filterOf(source, input.metric))
      return source === undefined ? preferMerged(rows) : rows
    }

    const ofName = pointsFrom(input.metric, input.agg)

    // Per day, not per series: a person can have the daily name for the days Google was connected
    // and the rolled up name for the days the phone covered, and a rule that fired only on an
    // entirely empty series would answer a range like that with the Google half alone. See
    // DEVICE_ROLLED_EQUIVALENT above for why the two names exist and why this is not a derivation.
    const rolled = DEVICE_ROLLED_EQUIVALENT[input.metric]
    const rolledByDate = rolled === undefined
      ? new Map<string, DailyPoint>()
      : new Map(pointsFrom(rolled.metric, rolled.agg).map((point) => [point.localDate, point]))
    // A day the person excluded is not a gap to fill: the exclusion is why the name is silent.
    if (rolledByDate.size > 0) {
      const { metric, from, to } = input
      for (const localDate of excludedDatesOf(this.#db, { personId: this.#personId, metric, from, to })) rolledByDate.delete(localDate)
    }
    const result = withFilledDays(ofName, rolledByDate)

    if (input.points === undefined) return { points: result, reduction: null }

    // Daily rows are evenly spaced by construction, one per local date, so the index is the
    // correct x to thin on. Parsing each localDate back into an instant would buy nothing and
    // add a timezone question this series does not have.
    const indexed = result.map((point, index) => ({ index, point }))
    const thinned = thin(indexed, input.points, {
      method: 'lttb',
      x: (entry) => entry.index,
      y: (entry) => entry.point.value,
    })
    return { points: thinned.points.map((entry) => entry.point), reduction: thinned.reduction }
  }

  /** A metric as one figure per calendar week or month, each as the website's page gives it (periodBuckets.ts). */
  seriesBy(input: SeriesByInput): BucketPoint[] {
    requireMetricAndAgg(input.metric, input.agg)
    requireSource(this.#db, this.#personId, input.source, DERIVED_SOURCES)
    requireRunningRange(input)
    return readSeriesBy(this, input)
  }

  /** The counted workouts per type, for each calendar week or month (periodBuckets.ts). */
  workoutTotals(input: WorkoutTotalsInput): WorkoutBucket[] {
    requireRunningRange(input)
    return readWorkoutTotals(this, input)
  }

  /** The last day with a daily figure, or null without any. */
  newestDay(): string | null {
    return this.#db.select({ day: max(daily.localDate) }).from(daily)
      .where(and(eq(daily.personId, this.#personId), isNotNull(daily.value))).get()?.day ?? null
  }

  /**
   * The metrics `series` has an answer for without a source, each with its first and last day and how
   * many days it has. A day counts once, however many aggregates or readers it has a row from.
   */
  metricDays(): Map<string, MetricDays> {
    const rows = this.#db.select({
      metric: daily.metric, firstDate: min(daily.localDate), lastDate: max(daily.localDate), days: countDistinct(daily.localDate),
    }).from(daily).where(and(
      eq(daily.personId, this.#personId),
      inArray(daily.source, [MERGED_SOURCE, PROVIDER_SOURCE]),
      isNotNull(daily.value),
      dayMetricNotExcluded(),
    )).groupBy(daily.metric).all()
    const found = new Map(rows.map(({ metric, firstDate, lastDate, days }) => [metric, { firstDate: firstDate!, lastDate: lastDate!, days }]))
    // The days another name stands in for are series()'s to pick, exclusions included.
    for (const [metric, rolled] of Object.entries(DEVICE_ROLLED_EQUIVALENT)) {
      const spans = [found.get(metric), found.get(rolled.metric)].filter((own) => own !== undefined)
      if (spans.length === 0) continue
      const { points } = this.series({
        metric, agg: metricSpec(metric)!.aggs[0]!,
        from: spans.map((own) => own.firstDate).sort()[0]!, to: spans.map((own) => own.lastDate).sort().at(-1)!,
      })
      if (points.length > 0) found.set(metric, { firstDate: points[0]!.localDate, lastDate: points.at(-1)!.localDate, days: points.length })
    }
    return found
  }

  /**
   * The local dates, ascending, whose heart rate zone minutes were derived from the formula
   * (`daily.basis = 'zone_formula'`) for the source, over an inclusive range.
   *
   * With no `source` this reads the merged rows: the derive writes a formula day only where Google
   * has no zone rows of its own, so such a day never has a provider row to prefer. A source id
   * reads that device's rows, and the validation is series()'s.
   */
  zoneFormulaDays(input: { from: string, to: string, source?: string }): string[] {
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, DERIVED_SOURCES)
    const filter = this.#filterOf(input.source, HEART_RATE_ZONE_METRICS[0])
    const rows = this.#db.selectDistinct({ localDate: daily.localDate, source: daily.source, basis: daily.basis }).from(daily).where(and(
      eq(daily.personId, this.#personId),
      inArray(daily.metric, HEART_RATE_ZONE_METRICS),
      ofSource(daily.source, filter ?? MERGED_SOURCE),
      // A device needs the other rows as well, to know which of its sources a day is from.
      typeof filter === 'object' ? undefined : eq(daily.basis, ZONE_FORMULA_BASIS),
      gte(daily.localDate, input.from),
      lte(daily.localDate, input.to),
    )).orderBy(asc(daily.localDate)).all()
    const read = typeof filter === 'object' ? this.#ofDevice(rows, filter) : rows
    return [...new Set(read.filter((row) => row.basis === ZONE_FORMULA_BASIS).map((row) => row.localDate))]
  }

  /**
   * Whether each of this person's sources is still reporting, judged against its own cadence.
   *
   * Takes no range, unlike every other reader here: staleness is a question about the whole
   * history, and a range would make "has this stopped" mean "did it report inside the window the
   * reader happens to be looking at", which is a different and much less useful question.
   */
  /**
   * Every figure the all-time page shows, in one call.
   *
   * No range: these are the questions the range on screen cannot answer, which is the whole reason
   * M6 exists. `today` is the person's own day, and only says which records are still new. One call rather than four because they are one page, and
   * four round trips for one screen is four chances to render it half built.
   */
  allTime(input: { today: string }): AllTime {
    requireDate('today', input.today)
    return readAllTime(this.#db, this.#personId, input)
  }

  /** The values behind every record, up to and with the day `to`: see recordMarksUpTo. */
  recordMarks(input: { to: string, workouts: boolean }): RecordMarks[] {
    requireDate('to', input.to)
    return recordMarksUpTo(this.#db, this.#personId, input)
  }

  /**
   * The glance's worth noting items for each day of an inclusive range, oldest first, only the days
   * that have any. Each day costs its own read of the whole record history, so a caller bounds the range.
   */
  worthNoting(input: { from: string, to: string }): WorthNotingDay[] {
    requireRange(input.from, input.to)
    // The glance's own test for a day with a workout, over the range in one read.
    const withWorkout = new Set(this.sessions({ kind: 'exercise', ...input })
      .filter((workout) => !workout.excluded).map((workout) => workout.localDate))
    const days: WorthNotingDay[] = []
    for (let day = input.from; day <= input.to; day = shiftLocalDate(day, 1)) {
      const items = readWorthNoting(this, { day, hasWorkout: withWorkout.has(day) })
      if (items.length > 0) days.push({ localDate: day, items })
    }
    return days
  }

  /** Body age over this person's whole archive up to `today`: see readBodyAge. */
  bodyAge(input: { today: string }): BodyAgeRead {
    requireDate('today', input.today)
    return readBodyAge(this.#db, this.#personId, input)
  }

  sourceActivity(input: { today: string }): SourceActivity[] {
    requireDate('today', input.today)
    return readSourceActivity(this.#db, this.#personId, input)
  }

  /**
   * The glance (M9a): last night, today's recovery and today so far in one call, for the web
   * dashboard and the native app alike. `today` and `nowMs` are the caller's, because the person's
   * zone and the clock live above this layer; `nameOf` resolves a source id to the name the person
   * gave it, defaulting to the id.
   *
   * `day` (M9c: day navigation) asks for a finished day instead of today: it must be strictly
   * before `today`, and `dayEndMs` - the last millisecond of that local day, which the caller
   * computes with `localMidnightMs` since core has no timezone of its own - is then required, and
   * the whole glance is built as if `nowMs` were `dayEndMs`.
   */
  glance(input: {
    today: string
    nowMs: number
    nameOf?: (sourceId: string) => string
    day?: string
    dayEndMs?: number
  }): Glance {
    requireDate('today', input.today)
    requireFiniteNumber('nowMs', input.nowMs)
    if (input.day !== undefined) {
      requireDate('day', input.day)
      if (input.day >= input.today) {
        throw new ConfigError(`day '${input.day}' must be before today '${input.today}'`)
      }
      if (input.dayEndMs === undefined) {
        throw new ConfigError('dayEndMs is required when day is given')
      }
      requireFiniteNumber('dayEndMs', input.dayEndMs)
    } else if (input.dayEndMs !== undefined) {
      throw new ConfigError('dayEndMs was given without day')
    }
    return readGlance(this, {
      today: input.today,
      nowMs: input.nowMs,
      nameOf: input.nameOf ?? ((id) => id),
      day: input.day,
      dayEndMs: input.dayEndMs,
    })
  }

  /**
   * The night page (M10a): one night filed under `localDate`, every figure judged against its usual
   * range, or null when no night is filed there. A night after today cannot have been slept yet, so
   * asking for one is a malformed question rather than an empty answer.
   */
  nightPage(input: NightPageInput): NightPage | null {
    requireDate('localDate', input.localDate)
    requireDate('today', input.today)
    if (input.localDate > input.today) throw new ConfigError(`localDate '${input.localDate}' is after today '${input.today}'`)
    return readNightPage(this, input)
  }

  /**
   * The Sleep overview (M10b): a week, month, three months or year of nights around `anchor`, each
   * figure judged against periods of its own length. A period that starts after today has no nights
   * to show, so asking for one is refused rather than answered empty.
   */
  sleepPeriod(input: SleepPeriodInput): SleepPeriod {
    this.#requirePeriod(input)
    return readSleepPeriod(this, input)
  }

  /**
   * The Activity overview (M10b): a week, month, three months or year of days and workouts around
   * `anchor`, refused on the same grounds as `sleepPeriod`.
   */
  activityPeriod(input: ActivityPeriodInput): ActivityPeriod {
    this.#requirePeriod(input)
    return readActivityPeriod(this, input)
  }

  /**
   * The Recovery overview: a week, month, three months or year of the recovery index, its figures
   * and the HRV stretch around `anchor`, refused on the same grounds as `sleepPeriod`. The source
   * narrows the figure rows; the index is always scored from merged rows.
   */
  recoveryPeriod(input: RecoveryPeriodInput): RecoveryPeriod {
    this.#requirePeriod(input)
    return readRecoveryPeriod(this, input)
  }

  /**
   * The Health overview: how many of five vitals are outside their usual around `anchor`, refused
   * on the same grounds as `sleepPeriod`. The source narrows every read, the count included.
   */
  healthPeriod(input: HealthPeriodInput): HealthPeriod {
    this.#requirePeriod(input)
    return readHealthPeriod(this, input)
  }

  /** One day of the Health page: its vitals and their count, and the newest events and hand readings up to it. */
  healthDay(input: HealthDayInput): HealthDay {
    requireDate('localDate', input.localDate)
    requireDate('today', input.today)
    if (input.localDate > input.today) throw new ConfigError(`localDate '${input.localDate}' is after today '${input.today}'`)
    return readHealthDay(this, input)
  }

  /** One day's distance, active energy and zone minutes, today included, which `activityPeriod` leaves out. */
  activityDay(input: ActivityDayInput): ActivityDay {
    requireDate('localDate', input.localDate)
    requireDate('today', input.today)
    if (input.localDate > input.today) throw new ConfigError(`localDate '${input.localDate}' is after today '${input.today}'`)
    return readActivityDay(this, input)
  }

  /** One number for each page behind the app's More page, each as that page itself shows it. */
  moreOverview(input: MoreOverviewInput): MoreOverview {
    requireDate('today', input.today)
    return readMoreOverview(this, input)
  }

  /**
   * The Weight overview: the smoothed weight around `anchor`, its change against the person's own
   * earlier changes, and what the weight is made of, refused on the same grounds as `sleepPeriod`.
   * The source narrows every read.
   */
  weightPeriod(input: WeightPeriodInput): WeightPeriod {
    this.#requirePeriod(input)
    return readWeightPeriod(this, input)
  }

  /**
   * The Nutrition overview: what was eaten and drunk around `anchor`, over the days that count, refused
   * on the same grounds as `sleepPeriod`. The source narrows every read. It names no food.
   */
  nutritionPeriod(input: NutritionPeriodInput): NutritionPeriod {
    this.#requirePeriod(input)
    return readNutritionPeriod(this, input)
  }

  /** One day's foods by meal, with the state and calories its row in `nutritionPeriod` has. */
  nutritionDay(input: NutritionDayInput): NutritionDay {
    requireDate('localDate', input.localDate)
    requireDate('today', input.today)
    requireSource(this.#db, this.#personId, input.source, [])
    if (input.localDate > input.today) throw new ConfigError(`localDate '${input.localDate}' is after today '${input.today}'`)
    return readNutritionDay(this, input)
  }

  /** The local dates this person excluded a metric for, each with the id of the override that did. */
  exclusionsOf(metric: string): Map<string, string> {
    requireMetric(metric)
    return dayOverrideIdsOf(this.#db, { personId: this.#personId, metric, action: 'exclude' })
  }

  /** The local dates this person said a metric was complete for, each with the id of the override that did. */
  confirmationsOf(metric: string): Map<string, string> {
    requireMetric(metric)
    return dayOverrideIdsOf(this.#db, { personId: this.#personId, metric, action: 'confirm' })
  }

  /** The foods of one day, in the order they were logged, from the source that day is counted from; those thrown out by themselves are marked. */
  foodsOn(input: { localDate: string, source?: string }): LoggedFood[] {
    requireDate('localDate', input.localDate)
    requireSource(this.#db, this.#personId, input.source, [])
    return readFoodsOn(this.#db, { personId: this.#personId, localDate: input.localDate, source: this.#filterOf(input.source, 'nutrition') })
  }

  /** The drinks of one day that count towards it, in the order they were drunk; those thrown out by themselves are marked. */
  drinksOn(input: { localDate: string, source?: string }): LoggedDrink[] {
    requireDate('localDate', input.localDate)
    requireSource(this.#db, this.#personId, input.source, [])
    const { localDate, source } = input
    return readDrinks(this.#db, { personId: this.#personId, from: localDate, to: localDate, source: this.#filterOf(source, 'hydration') }).get(localDate) ?? []
  }

  /** The days whose every drink was thrown out by itself, oldest first. */
  daysWithoutTheirDrinks(input: { from: string, to: string, source?: string }): string[] {
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, [])
    if (!hasDrinksOut(this.#db, this.#personId)) return []
    return [...readDrinks(this.#db, { personId: this.#personId, ...input, source: this.#filterOf(input.source, 'hydration') })]
      .filter(([, drinks]) => drinks.every((drink) => drink.excludedBy !== null)).map(([localDate]) => localDate)
  }

  /** How many foods that count each day has, from the source that day is counted from: 0 where all were thrown out. A day without any is absent. */
  foodCounts(input: { from: string, to: string, source?: string }): Map<string, number> {
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, [])
    return readFoodCounts(this.#db, { personId: this.#personId, ...input, source: this.#filterOf(input.source, 'nutrition') })
  }

  /** The last day up to `to` with a food or a drink on it, from any source unless one is asked for. */
  lastIntakeDate(input: { to: string, source?: string }): string | null {
    requireDate('to', input.to)
    requireSource(this.#db, this.#personId, input.source, [])
    return readLastIntakeDate(this.#db, { personId: this.#personId, ...input, source: this.#filterOf(input.source) })
  }

  /** Whether any food and any drink is stored, and whether the phone app sent some of it. */
  storedIntake(): StoredIntake {
    return readStoredIntake(this.#db, this.#personId)
  }

  /**
   * Those of `days` on which one source has a sample of a metric that the person did not throw out by
   * itself. For the days a `day_metric` exclusion names: derivation keeps no daily row on them, so
   * the samples alone say which source they came from.
   *
   * One read over the span of `days` rather than one per day: drizzle prepares a statement per call.
   */
  sampledDays(input: { metric: string, source: string, days: readonly string[] }): Set<string> {
    requireMetric(input.metric)
    requireSource(this.#db, this.#personId, input.source, [])
    if (input.days.length === 0) return new Set()
    const asked = [...input.days].sort()
    const keys = new SampleKeys(this.#db)
    const personRef = keys.personRefIfKnown(this.#personId)
    const metricRef = keys.metricRefIfKnown(input.metric)
    const sourceRefs = [this.#filterOf(input.source)!].flat().flatMap((id) => keys.sourceRefIfKnown(id) ?? [])
    if (personRef === undefined || metricRef === undefined || sourceRefs.length === 0) return new Set()
    const rows = this.#db.select().from(samples).where(and(
      eq(samples.personRef, personRef), inArray(samples.sourceRef, sourceRefs), eq(samples.metricRef, metricRef), isNotNull(samples.value),
      gte(samples.utcMs, widenedUtcWindow(asked[0]!).start), lte(samples.utcMs, widenedUtcWindow(asked.at(-1)!).end),
    )).all().map((row) => keys.sampleText(row))
    const sampled = new Set(applyToSamples(rows, this.#sampleOverrides()).map((row) => localDateOf(row.utcMs, row.tzOffsetMinutes)))
    return new Set(asked.filter((localDate) => sampled.has(localDate)))
  }

  /** The person's corrections and exclusions of single samples, read the way derivation's readWindow reads them. */
  #sampleOverrides(): OverrideLike[] {
    return this.#db.select().from(overridesTable)
      .where(and(eq(overridesTable.personId, this.#personId), eq(overridesTable.scope, 'sample'))).all()
      .map((row) => ({ scope: row.scope, targetKey: row.targetKey, action: row.action, correctedValue: row.correctedValue ?? null }))
  }

  #requirePeriod(input: { range: PeriodRange, anchor: string, today: string, source?: string }): void {
    if (!PERIOD_RANGES.includes(input.range)) throw new ConfigError(`range must be one of ${PERIOD_RANGES.join(', ')}, got '${input.range}'`)
    requireDate('anchor', input.anchor)
    requireDate('today', input.today)
    // A device id only: nights and workouts are read per device, and the page's merge is the absent source.
    requireSource(this.#db, this.#personId, input.source, [])
    const { from } = periodBounds(input.range, input.anchor)
    if (from > input.today) throw new ConfigError(`the ${input.range} of '${input.anchor}' starts after today '${input.today}'`)
  }

  /**
   * The workout page (M10a): one workout, every figure judged against the earlier sessions of its
   * type, or null for an id naming no workout (a night's id included), the answer `sessionById`
   * gives and for the same reason.
   */
  workoutPage(input: { sessionId: string, today: string, nowMs: number, nameOf?: (id: string) => string }): WorkoutPage | null {
    // The session id is refused by sessionById, which readWorkoutPage starts from.
    requireDate('today', input.today)
    requireFiniteNumber('nowMs', input.nowMs)
    return readWorkoutPage(this, { sessionId: input.sessionId, today: input.today, nowMs: input.nowMs, nameOf: input.nameOf ?? ((id) => id) })
  }

  /**
   * The calendar (M9c): a month of days with data, each with its sleep and steps verdicts, for
   * the dashboard's calendar picker. `today` decides both which days of the current month are
   * shown (never a future one) and whether the month's own last day counts as partial for steps;
   * see `readGlanceCalendarRaw` for the reads and `judgeCalendarDay` for the verdicts.
   */
  glanceCalendar(input: { month: string, today: string }): GlanceCalendar {
    return readGlanceCalendar(this, input)
  }

  /**
   * The person's own baseline for a metric as of a date.
   *
   * The window ends the day BEFORE `on`, so a reading is never part of the baseline it is
   * judged against. Including it pulls the centre toward itself and biases its own z score
   * toward zero, and the bias is largest exactly when history is shortest.
   */
  baseline(input: {
    metric: string
    agg: string
    on: string
    windowDays?: number
    source?: string
  }): Baseline | null {
    requireMetricAndAgg(input.metric, input.agg)
    requireDate('on', input.on)
    return this.baselines({ ...input, from: input.on, to: input.on }).get(input.on) ?? null
  }

  /**
   * Every day's own baseline from `from` through `to`, each exactly what `baseline({ on })` answers
   * for that day, from one read of the rows under all their windows rather than one read a day.
   * `baseline` itself is this over a single day, so the two cannot come to disagree about a window,
   * the coverage rule or the arithmetic. The dashboard's strips (a week, each dot judged against its
   * own day's usual) and the calendar (a month) are why it exists.
   */
  baselines(input: {
    metric: string
    agg: string
    from: string
    to: string
    windowDays?: number
    source?: string
  }): Map<string, Baseline | null> {
    requireMetricAndAgg(input.metric, input.agg)
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, DERIVED_SOURCES)

    const windowDays = input.windowDays ?? BASELINE_WINDOW_DAYS
    requirePositiveInteger('windowDays', windowDays)
    // Refused here, before baselineWindow shifts the date: a window past the calendar made
    // shiftLocalDate throw an opaque RangeError that surfaced as a 500.
    if (windowDays > MAX_RANGE_DAYS) {
      throw new ConfigError(`windowDays must be at most ${MAX_RANGE_DAYS} days, got ${windowDays}`)
    }
    const { points } = this.series({
      metric: input.metric, agg: input.agg,
      from: baselineWindow(input.from, windowDays).from, to: baselineWindow(input.to, windowDays).to, source: input.source,
    })

    // A barely observed day is a systematic undercount, not a low reading, and sixty of them
    // build a centre a properly worn day then scores a large z against. So the days are dropped,
    // not the answer, as comparing two periods does before it asks whether enough of them are left.
    // Oldest first, as series returns them, so each window sums in the same order a read of that
    // window alone would.
    const values = new Map(points
      .filter(dayCounts(input.metric))
      .map((point) => [point.localDate, point.value]))

    const days: string[] = []
    for (let day = input.from; day <= input.to; day = shiftLocalDate(day, 1)) days.push(day)
    return baselinesOver(values, days, windowDays)
  }

  /**
   * A period against an earlier one, by the rule core has for what counts as a change
   * (periodCompare.ts). `spans` are the dates actually compared. `rowKeys` are this person's
   * `sourceRowKeys`, for a caller that compares many figures and reads them once.
   */
  compare(input: CompareInput, rowKeys?: ReadonlyMap<string, string>): MetricComparison & { spans: Spans } {
    const { comparison, spans } = this.#comparisonOf(input, rowKeys)
    return { ...comparison, spans }
  }

  /** `compare`, in the shape the HTTP surface and the tools answer. */
  comparePeriods(input: CompareInput): Insight {
    return insightOf(this.#comparisonOf(input), input.today)
  }

  /**
   * How someone is doing over a period: the main figures of the pages against an earlier period,
   * sorted by what became of them (healthReview.ts).
   */
  healthReview(input: HealthReviewInput): HealthReview {
    return readHealthReview(this, input)
  }

  /** Which row of the Sources page each source is in, so that one device counts as one. For core's own readers. */
  sourceRowKeys(): Map<string, string> {
    return readSourceRowKeys(this.#db, this.#personId)
  }

  #comparisonOf(input: CompareInput, rowKeys?: ReadonlyMap<string, string>): ReturnType<typeof readComparison> {
    requireMetricAndAgg(input.metric, input.agg)
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, DERIVED_SOURCES)
    return readComparison(this, input, rowKeys)
  }

  /**
   * One day of per-minute samples for a metric, pivoted onto one row per minute per source and
   * thinned for a chart. See `readIntraday` for why source is never chosen for the caller.
   */
  intraday(input: {
    metric: string
    localDate: string
    points?: number | 'all'
    sourceId?: string
  }): IntradayResult {
    requireMetric(input.metric)
    requireDate('localDate', input.localDate)
    if (input.points !== 'all') requireOptionalPositiveInteger('points', input.points)
    requireSource(this.#db, this.#personId, input.sourceId, [])
    return this.#ofFirstWithReadings(input, (sourceId) => readIntraday(this.#db, {
      personId: this.#personId,
      metric: input.metric,
      localDate: input.localDate,
      points: input.points,
      sourceId,
    }))
  }

  /**
   * Per-minute samples over an arbitrary UTC span, thinned against that span.
   *
   * The budget is the reason this is separate from `intraday`: a workout is minutes long inside a
   * day that is 1,440, and a day-wide budget spends almost none of itself on it.
   *
   * Bounded at 48 hours, which is this surface's only span limit and has to be: `intraday` is
   * bounded by construction at one local day, while the reader underneath this one selects every
   * sample row in the span into JS before pivoting, and a year of heart rate is about 1.5 million
   * of them. `startMs: 0` is a perfectly plausible thing for a language model to send.
   */
  intradayWindow(input: {
    metric: string
    startMs: number
    endMs: number
    points?: number | 'all'
    sourceId?: string
  }): IntradayResult {
    requireMetric(input.metric)
    requireFiniteNumber('startMs', input.startMs)
    requireFiniteNumber('endMs', input.endMs)
    // Before the span cap, never after. A reversed window is not a wide one, and a cap tested
    // first would answer `startMs` after `endMs` with a complaint about a limit it does not
    // exceed - sending whoever read it to shorten a window that was never too long.
    if (input.startMs > input.endMs) {
      throw new ConfigError(`startMs ${input.startMs} is after endMs ${input.endMs}`)
    }
    if (input.endMs - input.startMs > INTRADAY_WINDOW_MAX_MS) {
      throw new ConfigError(
        `the window must be at most ${INTRADAY_WINDOW_MAX_HOURS} hours, got ${
          Math.round((input.endMs - input.startMs) / 3_600_000)} hours. Use series or intraday for `
        + 'a longer span, which read derived rows rather than every sample in it.',
      )
    }
    if (input.points !== 'all') requireOptionalPositiveInteger('points', input.points)
    requireSource(this.#db, this.#personId, input.sourceId, [])
    return this.#ofFirstWithReadings(input, (sourceId) => readIntradayWindow(this.#db, {
      personId: this.#personId,
      metric: input.metric,
      startMs: input.startMs,
      endMs: input.endMs,
      points: input.points,
      sourceId,
    }))
  }

  /** A device's readings are those of its highest source that has any in the span. */
  #ofFirstWithReadings(
    input: { metric: string, sourceId?: string }, read: (sourceId: string | undefined) => IntradayResult,
  ): IntradayResult {
    const filter = this.#filterOf(input.sourceId, input.metric)
    if (typeof filter !== 'object') return read(filter)
    let last: IntradayResult | undefined
    for (const sourceId of filter) {
      last = read(sourceId)
      if (last.points.length > 0) return last
    }
    return last!
  }

  /**
   * What a validated `source` narrows a read to. A device becomes its sources, highest first in the
   * order that holds for `metric`: a figure then takes each day from the first one that has it. A
   * device of one source is that source. What counts workouts takes the order of the workouts
   * themselves, as the list and the merged figures do.
   */
  #filterOf(source: string | undefined, metric = DEFAULT_LIST): SourceFilter {
    const device = source === undefined ? null : deviceSourceId(source)
    if (device === null) return source
    const { all } = rowMembersOf(this.#db, this.#personId, device)
    if (all.length === 1) return all[0]
    return this.#ranked(all, WORKOUT_FIGURES.has(metric) ? 'exercise' : metric)
  }

  #ranked(sourceIds: readonly string[], metric: string): string[] {
    const priority = loadPriority(this.#db, this.#personId)
    return [...sourceIds].sort((a, b) => priority.rank(metric, a) - priority.rank(metric, b))
  }

  /**
   * The daily rows of a device, each day from the highest of its sources that has one. Zone minutes and a
   * load worked out by the formula come from the workouts of the day (derive/workoutZones.ts), so a
   * day with only those takes the order of the workouts.
   */
  #ofDevice<T extends { localDate: string, source: string, basis: string | null }>(rows: readonly T[], ranked: readonly string[]): T[] {
    const highest = (some: readonly T[], order: readonly string[]) => ofHighest(some, order, (row) => row.source, (row) => row.localDate)
    if (!rows.some((row) => row.basis === ZONE_FORMULA_BASIS)) return highest(rows, ranked)
    const recorded = new Set(rows.filter((row) => row.basis !== ZONE_FORMULA_BASIS).map((row) => row.localDate))
    return [
      ...highest(rows.filter((row) => recorded.has(row.localDate)), ranked),
      ...highest(rows.filter((row) => !recorded.has(row.localDate)), this.#ranked(ranked, 'exercise')),
    ]
      .sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0))
  }

  /**
   * Steps counted up to one minute of the local day, per local date, for the glance's pace.
   *
   * The minute is today's last step reading, read under its own offset, and every earlier date -
   * today included - is cut at the same local minute. `today` is returned separately from `sums`
   * because the glance's pace compares itself against its own moment, not against `daily.steps`,
   * which lags until the derivation queue drains: comparing today's *derived* total (as of
   * whenever it last ran) against a band cut at the *sample* cutoff mixes two different instants
   * and can call an ordinary lag "behind" (review round 1, finding 2).
   *
   * Each date's rows go through the overrides derivation applies, filtered to the two sample
   * aggregates a daily sum actually feeds from (rollUpDay's FEEDS.sum: 'raw' and 'sum' - a mean or
   * a max row must not be added into a step count), and through selectHourWinners, so the count is
   * the daily total's own arithmetic stopped early: a phone and a watch in one hour are counted
   * once, by the person's priority. One range read for the whole window (drizzle prepares per
   * .run(), and sixty per-day reads were the rebuild's OOM).
   */
  stepsUpToMinute(input: { today: string, from: string, to: string }): { atMs: number, minuteOfDay: number, today: number, sums: Map<string, number> } | null {
    const keys = new SampleKeys(this.#db)
    const personRef = keys.personRefIfKnown(this.#personId)
    const metricRef = keys.metricRefIfKnown('steps')
    if (personRef === undefined || metricRef === undefined) return null
    const rows = this.#db.select().from(samples).where(and(
      eq(samples.personRef, personRef), eq(samples.metricRef, metricRef),
      gte(samples.utcMs, widenedUtcWindow(input.from).start), lte(samples.utcMs, widenedUtcWindow(input.today).end),
    )).all().map((row) => keys.sampleText(row))
    // 'raw' and 'sum' only: the same two sample aggregates rollUpDay's own FEEDS.sum reads for the
    // daily total (derive/rollup.ts), so a source that also reports a min/mean/max row for steps
    // cannot double count here what the daily total never counted from it either.
    const kept = applyToSamples(rows, this.#sampleOverrides()).filter((r) => r.agg === 'raw' || r.agg === 'sum')
    const byDate = new Map<string, SampleLike[]>()
    for (const row of kept) {
      const date = localDateOf(row.utcMs, row.tzOffsetMinutes)
      const list = byDate.get(date)
      if (list) list.push(row)
      else byDate.set(date, [row])
    }
    const last = (byDate.get(input.today) ?? []).reduce<SampleLike | null>((best, r) => (best === null || r.utcMs > best.utcMs ? r : best), null)
    if (last === null) return null
    const minuteOfDay = localMinuteOf(last.utcMs, last.tzOffsetMinutes)
    const priority = loadPriority(this.#db, this.#personId)
    const sumAt = (dayRows: SampleLike[]): number => {
      const early = dayRows.filter((r) => localMinuteOf(r.utcMs, r.tzOffsetMinutes) <= minuteOfDay)
      return selectHourWinners(early, priority).winning.reduce((s, r) => s + (r.value ?? 0), 0)
    }
    const sums = new Map<string, number>()
    for (const [date, dayRows] of byDate) {
      if (date < input.from || date > input.to) continue
      sums.set(date, sumAt(dayRows))
    }
    return { atMs: last.utcMs, minuteOfDay, today: sumAt(byDate.get(input.today)!), sums }
  }

  /**
   * The local dates in `[from, to]` that have anything for the dashboard to show: a `daily` row
   * for one of `GLANCE_DAY_METRICS`. Sorted.
   *
   * One query, never a per-day loop: drizzle prepares a statement per `.run()`, and a loop over
   * the days in a range was the rebuild's own OOM before it was hoisted out (see
   * `drizzle-prepares-per-run`). Sessions are deliberately not consulted here: a raw sleep session
   * can be excluded by a session-scope override, or be a nap-only night `assembleNights` turns
   * into no night at all, and either way derivation has already resolved that into whether
   * `sleep_asleep_minutes` (in `GLANCE_DAY_METRICS`) got written - reading the session directly
   * would land navigation on a day the dashboard shows nothing for.
   */
  daysWithData(input: { from: string, to: string }): string[] {
    requireRange(input.from, input.to)
    const dailyDates = this.#db.selectDistinct({ localDate: daily.localDate }).from(daily).where(and(
      eq(daily.personId, this.#personId),
      gte(daily.localDate, input.from),
      lte(daily.localDate, input.to),
      inArray(daily.metric, GLANCE_DAY_METRICS as readonly string[]),
    )).all().map((row) => row.localDate)
    return [...new Set(dailyDates)].sort()
  }

  /**
   * The local date an instant was recorded on, read under the offset stored with the sample or
   * session that begins at it, or null when no row of this person's does. For the phone's history
   * start, which is the earliest row an upload carried: formatting that instant in whatever zone
   * the reader is in now would move it a day when they are abroad, and the row already says which
   * day it was.
   *
   * Both lookups stay on an index: samples through `samples_person_metric_time`, one probe per
   * metric in the dictionary, and sessions through the person's own rows.
   */
  recordedDateOf(input: { utcMs: number }): string | null {
    requireFiniteNumber('utcMs', input.utcMs)
    const personRef = new SampleKeys(this.#db).personRefIfKnown(this.#personId)
    const sample = personRef === undefined ? undefined : this.#db.select({ offset: samples.tzOffsetMinutes }).from(samples).where(and(
      eq(samples.personRef, personRef),
      inArray(samples.metricRef, this.#db.select({ ref: metricDictionary.ref }).from(metricDictionary)),
      eq(samples.utcMs, input.utcMs),
    )).limit(1).get()
    if (sample !== undefined) return localDateOf(input.utcMs, sample.offset)
    const session = this.#db.select({ offset: sessions.startOffsetMinutes }).from(sessions).where(and(
      eq(sessions.personId, this.#personId),
      eq(sessions.startMs, input.utcMs),
    )).limit(1).get()
    return session === undefined ? null : localDateOf(input.utcMs, session.offset)
  }

  /**
   * The nearest local date with data (same definition as `daysWithData`) strictly before or after
   * `on`, or null when there is none. `until`, when given, is the far edge of the search: a day
   * beyond it does not count as found, which is what lets a caller page day by day without ever
   * landing past a range it was told to stay inside.
   *
   * One query, like `daysWithData` and for the same reason sessions are absent from it, bounded by
   * `on` and `until` in the WHERE clause rather than filtered afterwards, so a day beyond `until`
   * is never fetched only to be discarded.
   */
  nearestDayWithData(input: { on: string, direction: 'before' | 'after', until?: string }): string | null {
    requireDate('on', input.on)
    if (input.until !== undefined) requireDate('until', input.until)

    const isBefore = input.direction === 'before'
    const bound = this.#db.select({ bound: isBefore ? max(daily.localDate) : min(daily.localDate) })
      .from(daily).where(and(
        eq(daily.personId, this.#personId),
        inArray(daily.metric, GLANCE_DAY_METRICS as readonly string[]),
        isBefore ? lt(daily.localDate, input.on) : gt(daily.localDate, input.on),
        input.until === undefined ? undefined : (isBefore ? gte(daily.localDate, input.until) : lte(daily.localDate, input.until)),
      )).get()?.bound ?? null
    return bound
  }

  /**
   * The metrics this person excluded on one local date, sorted. Derivation leaves an excluded
   * metric's derived rows out (`applyToDay`) and readers hide its provider row, so a day like that
   * shows no value and nothing else on this class can say why: this is the one reader that can.
   */
  excludedDayMetrics(input: { localDate: string }): string[] {
    requireDate('localDate', input.localDate)
    const overrides: OverrideLike[] = this.#db.select().from(overridesTable)
      .where(and(eq(overridesTable.personId, this.#personId), eq(overridesTable.scope, 'day_metric'))).all()
      .map((row) => ({ scope: row.scope, targetKey: row.targetKey, action: row.action, correctedValue: row.correctedValue ?? null }))
    return [...excludedMetrics(overrides, input.localDate)].sort()
  }

  /**
   * The excluded sleep sessions filed under `localDate` that would have been part of its night.
   * See `readExcludedNightSessions` for why an excluded nap is not among them.
   */
  excludedNightSessions(input: { localDate: string, sourceId?: string }): string[] {
    requireDate('localDate', input.localDate)
    requireSource(this.#db, this.#personId, input.sourceId, [])
    return readExcludedNightSessions(this.#db, { personId: this.#personId, localDate: input.localDate, sourceId: this.#filterOf(input.sourceId) })
  }

  /** The person's sleep nights in a local date range. See `readSleepNights` for the grouping. */
  sleepNights(input: {
    from: string
    to: string
    sourceId?: string
  }): Night[] {
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.sourceId, [])
    const filter = this.#filterOf(input.sourceId)
    const nights = readSleepNights(this.#db, {
      personId: this.#personId,
      from: input.from,
      to: input.to,
      sourceId: filter,
    })
    return typeof filter === 'object' ? ofHighest(nights, filter, (night) => night.sourceId, (night) => night.localDate) : nights
  }

  /**
   * Sessions of one kind in a local date range. See `readSessions` for why kind is load bearing.
   *
   * `type` and `last` exist for one question an agent asks constantly and the list form answers
   * badly: the last run. Both are validated here rather than in the reader, because this is the
   * boundary an HTTP query string and a model's tool arguments arrive at.
   *
   * `distinct` leaves out an excluded copy that is listed beside the kept workout it is of, for a read
   * that counts workouts or steps through them. `last` does so by itself.
   *
   * `fill` is for a read that displays its rows: a merged workout still waiting for Google's copy is
   * then filled from its own samples (fillFromSamples.ts). A history or baseline read leaves it out,
   * so an estimate never enters a usual, a comparison or a record. A read of one named source fills
   * as fillWorkouts does for one. `nowMs` is the reading clock a filled row's promise of Google's
   * figures is measured against; without it nothing is promised.
   */
  sessions(input: {
    kind: 'sleep' | 'exercise'
    from: string
    to: string
    sourceId?: string
    type?: string
    last?: number
    distinct?: boolean
    fill?: boolean
    nowMs?: number
  }): WorkoutSession[] {
    requireSessionKind(input.kind)
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.sourceId, [])
    requireExerciseType(input.type)
    // A sleep row has no exercise type to match, so this combination answers an empty list for
    // every range and every household - and an agent reads an empty list as "you did not run in
    // August" rather than as "that question is malformed". Refused for the same reason a metric
    // typo is: the only two callers are an HTTP query string and a model's tool arguments, and
    // neither of them can tell a true empty answer from a question that could never be answered.
    if (input.kind === 'sleep' && input.type !== undefined) {
      throw new ConfigError(`kind 'sleep' has no exercise type to filter on, so '${input.type}' would match nothing. Use kind 'exercise' to filter by type.`)
    }
    requireOptionalPositiveInteger('last', input.last)
    // Exercise with no source named is the one read that merges: one workout per event, whichever
    // sources recorded it (mergedWorkouts.ts). Naming a source is asking for that device's own
    // rows, so it keeps the raw answer it always had, and sleep keeps its own nightly merge. Only what
    // the person merged by hand is one there too, and only for that and for whether a row is excluded
    // with another copy are the other sources looked at (readNarrowed).
    // A device merges over its own sources, and then lists those of the source each day is counted from.
    const filter = this.#filterOf(input.sourceId, input.kind === 'exercise' ? 'exercise' : DEFAULT_LIST)
    if (input.kind === 'exercise') {
      const own = typeof filter === 'string'
      const workouts = readMergedWorkouts(this.#db, {
        personId: this.#personId,
        from: input.from,
        to: input.to,
        type: input.type,
        last: input.last,
        distinct: input.distinct,
        rule: mergeRuleFor(this.#db, this.#personId),
        sourceId: filter,
        fill: input.fill === true && !own,
        nowMs: input.nowMs,
      })
      return input.fill === true && own ? this.fillWorkouts(workouts, { nowMs: input.nowMs, sourceId: input.sourceId }) : workouts
    }
    const raw = readSessions(this.#db, {
      personId: this.#personId,
      kind: input.kind,
      from: input.from,
      to: input.to,
      sourceId: filter,
      last: typeof filter === 'object' ? undefined : input.last,
    })
    if (typeof filter === 'object') {
      const nights = ofHighestCounted(raw, filter, (one) => one.sourceId, (one) => one.localDate, (one) => !one.excluded)
      return input.last === undefined ? nights : nights.slice(-input.last)
    }
    return raw
  }

  /**
   * One session by id, or null. Named sessionById rather than session because it sits one line
   * from sessions() and the singular would misread at a glance.
   *
   * No requireSource call: the session's own row names its source, and a caller who has the id
   * is not choosing between devices. No requireSessionKind either; see readSession.
   *
   * An exercise session answers as the merged workout it belongs to, the same object the list
   * answers for it, even when the id names an alternate (mergedWorkoutFor says why old links need
   * that). cardioLoad, workoutSplits and workoutRoute below all start here, so each of them reads
   * the merged workout too rather than one copy of it.
   *
   * `fill` as on `sessions`: the workout page's subject and the by-id route pass it; the readers
   * below do not.
   */
  sessionById(input: { sessionId: string, fill?: boolean, nowMs?: number }): WorkoutSession | null {
    if (input.sessionId.trim() === '') throw new ConfigError('sessionId is required')
    const session = readSession(this.#db, { personId: this.#personId, sessionId: input.sessionId })
    if (session === null || session.kind !== 'exercise') return session
    return mergedWorkoutFor(this.#db, {
      personId: this.#personId, session, rule: mergeRuleFor(this.#db, this.#personId), fill: input.fill ?? false, nowMs: input.nowMs,
    })
  }

  /**
   * Workouts the caller already holds, filled from their samples as a displaying read fills them
   * (fillFromSamples.ts), the grant and each source read once for the lot. For a list read unfilled
   * and then narrowed: the list route fills only the page it answers, and the workout page's day
   * reads its workouts with the subject among them, where filling the list before dropping the
   * subject would fill the subject a second time.
   *
   * With `sourceId`, the rows are that source's own, unmerged: a phone copy whose Google copy has
   * merged is bare in its own row but not as a workout, and is left as recorded. Only a row whose
   * merged workout is bare too is filled, at the cost of one merged read over the rows' dates.
   */
  fillWorkouts(rows: readonly WorkoutSession[], input: { nowMs?: number, sourceId?: string } = {}): WorkoutSession[] {
    const fill = samplesFiller(this.#db, { personId: this.#personId, nowMs: input.nowMs })
    if (input.sourceId === undefined) return rows.map(fill)
    const dates = rows.filter(isBare).map((r) => r.localDate).sort()
    if (dates.length === 0) return [...rows]
    const bare = new Set(readMergedWorkouts(this.#db, {
      personId: this.#personId,
      from: shiftLocalDate(dates[0]!, -1),
      to: shiftLocalDate(dates[dates.length - 1]!, 1),
      rule: mergeRuleFor(this.#db, this.#personId),
    }).filter(isBare).flatMap((w) => [w.id, ...w.alternateIds]))
    return rows.map((r) => (bare.has(r.id) ? fill(r) : r))
  }

  /**
   * One workout's cardio load, Haelan's own number rather than Google's.
   *
   * Null for a session id naming nothing, which is the same answer `sessionById` gives and for the
   * same reason: this reader cannot tell an unknown id from somebody else's, and must not.
   *
   * Or for a `session` the caller already read: the by-id route passes the workout it filled, so
   * the Edwards load beside a workout still waiting for Google's copy reads the same filled zones
   * the workout does, without reading and filling it a second time.
   */
  cardioLoad(input: { sessionId: string } | { session: WorkoutSession }): CardioLoad | null {
    const session = 'session' in input ? input.session : this.sessionById(input)
    if (session === null) return null
    return readWorkoutCardioLoad(this.#db, { personId: this.#personId, session })
  }

  /**
   * A workout's heart rate zone bounds from the provider's ceilings for its day, the same basis
   * the Banister load's maximum comes from. Null for an id naming nothing, as cardioLoad answers.
   */
  workoutZoneBounds(input: { sessionId: string }): ZoneBounds | null {
    const session = this.sessionById(input)
    if (session === null) return null
    return readWorkoutZoneBounds(this.#db, { personId: this.#personId, session })
  }

  /**
   * A workout's automatic splits and recorded laps, heart rate filled in from the session's own
   * trace where the provider left it null. Null for a session id naming nothing, the same answer
   * `cardioLoad` gives and for the same reason: this reader cannot tell an unknown id from
   * somebody else's, and must not.
   */
  workoutSplits(input: { sessionId: string }): { autoSplits: FilledSplit[], laps: FilledSplit[] } | null {
    const session = this.sessionById(input)
    if (session === null) return null
    return readWorkoutSplits(this.#db, { personId: this.#personId, session })
  }

  /**
   * A workout's GPS route, oldest point first. Empty, not null, for a session that carries no
   * route - it exists and simply has nothing to draw, the same distinction workoutSplits draws
   * between "no session" and "a session with nothing filled in". Null is reserved for the one
   * case sessionById already reserves it for: an id naming nothing this person owns.
   *
   * A detail-route reader only, following workoutSplits' own comment on why a per row fill
   * belongs there and never on the list - and a route is the strongest case of that rule in the
   * codebase, since every recorded point of a run is far more than a handful of splits. Route
   * points never reach an MCP tool response by default; that boundary lives in the tool
   * catalogue, not here.
   */
  workoutRoute(input: { sessionId: string }): RoutePoint[] | null {
    const session = this.sessionById(input)
    if (session === null) return null
    return readWorkoutRoute(this.#db, { session })
  }

  /**
   * Many workouts' routes reduced to signatures and, when asked, fastest efforts, keyed by session
   * id, read in bounded chunks (readRouteSummaries), with workoutRoute's rule for a merged workout.
   * For the workout page's same-route match and its fastest-effort bests, which compare against
   * every workout of a type and must neither read them one at a time nor hold them all at once.
   *
   * The sessions must be ones this query answered (sessions, sessionById): `session_routes` is
   * keyed on the session id alone, so the person scope is the read that produced them, the same
   * footing readWorkoutRoute stands on. Server-side only; a signature never reaches a payload.
   */
  workoutRouteSummaries(input: { sessions: readonly WorkoutSession[], efforts: boolean }): Map<string, RouteSummary> {
    return readRouteSummaries(this.#db, input.sessions, { efforts: input.efforts, signatures: true })
  }

  /**
   * The sets a connected app logged for a workout, whichever of its copies the id names. Null for an
   * id naming nothing, as `cardioLoad` answers, and for a workout without sets. Or for a `session` the
   * caller already read, as there.
   */
  workoutSets(input: { sessionId: string } | { session: WorkoutSession }): WorkoutSets | null {
    const session = 'session' in input ? input.session : this.sessionById(input)
    if (session === null) return null
    return readStrengthSessions(this.#db, [session]).sessions[0]?.sets ?? null
  }

  /** Whether this workout, read by this query, has a set that is not a warm-up, counted for the body age or not. */
  hasWorkSets(session: WorkoutSession): boolean {
    return withWorkSets(this.#db, [session]).has(session.id)
  }

  /** Whether this workout, read by this query, is strength training for the body age by its sets alone. */
  strengthBySets(session: WorkoutSession): boolean {
    return strengthBySets(this.#db, [session]).has(session.id)
  }

  /**
   * The workouts with sets of a period, oldest first and the excluded ones marked, as `sessions` lists
   * them. `last` keeps the newest, and `total` counts them all.
   */
  strengthSessions(input: { from: string, to: string, last?: number }): StrengthSessions {
    requireOptionalPositiveInteger('last', input.last)
    return readStrengthSessions(this.#db, this.sessions({ kind: 'exercise', from: input.from, to: input.to }), input.last)
  }

  /**
   * One exercise over time, oldest first, without the excluded workouts. Named by part of its name, or
   * by an `exerciseId` of an earlier answer. A name that fits several gives those as `matches` and no
   * history, since two exercises in one history would compare weights that do not compare.
   *
   * Names and matches come from the workouts of the period alone.
   */
  exerciseHistory(input: { exercise?: string, exerciseId?: string, from: string, to: string, last?: number }): ExerciseHistory {
    const { exercise, exerciseId, from, to } = input
    if ((exercise === undefined) === (exerciseId === undefined)) {
      throw new ConfigError('give either exercise, a part of its name, or exerciseId')
    }
    if ((exercise ?? exerciseId)!.trim() === '') {
      throw new ConfigError(`${exercise === undefined ? 'exerciseId' : 'exercise'} must not be empty`)
    }
    requireOptionalPositiveInteger('last', input.last)
    const which = exercise === undefined ? { exerciseId: exerciseId! } : { exercise }
    return readExerciseHistory(this.#db, this.sessions({ kind: 'exercise', from, to }), which, input.last)
  }

  /** How many workouts of a period count and have sets. */
  strengthCount(input: { from: string, to: string }): number {
    return countWithSets(this.#db, this.sessions({ kind: 'exercise', from: input.from, to: input.to }))
  }

  /**
   * A smoothed line over the daily series. Days with no row are absent from the input to
   * `trendOf` rather than zero, the same treatment `series` already gives a day with no data.
   *
   * Weight and body fat are read from the first day of the archive, as the Weight page reads them, so
   * a day's figure does not depend on `from`. Every other metric starts its line at `from`.
   */
  trend(input: {
    metric: string
    agg: string
    from: string
    to: string
    source?: string
  }): TrendPoint[] {
    requireMetricAndAgg(input.metric, input.agg)
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, DERIVED_SOURCES)

    if (smoothsByDays(input.metric)) return trendByDays(bodyReadingsOf(this, input), input)

    const { points } = this.series({
      metric: input.metric, agg: input.agg, from: input.from, to: input.to, source: input.source,
    })
    const byDate = new Map(points.map((point) => [point.localDate, point.value]))

    const days = daysBetween(input.from, input.to)
    const withGaps = Array.from({ length: days }, (_, i) => {
      const localDate = shiftLocalDate(input.from, i)
      return { localDate, value: byDate.get(localDate) ?? null }
    })

    return trendOf(withGaps)
  }

  /**
   * The (localDate, metric) pairs whose derived rows moved after `since`. See readChanges for
   * why the pairs are distinct rather than one per row, why a rebuild's whole-history answer is
   * correct rather than a bug, and why provider rows are in scope.
   */
  changes(input: {
    since: number
    limit?: number
    cursor?: string
  }): ChangesResult {
    requireFiniteNumber('since', input.since)
    if (input.limit !== undefined) requirePositiveInteger('limit', input.limit)
    return readChanges(this.#db, {
      personId: this.#personId,
      since: input.since,
      limit: input.limit,
      cursor: input.cursor,
    })
  }

  /**
   * The person's notes in a local date range, oldest first, optionally narrowed to those
   * containing a piece of text.
   *
   * Here rather than on NoteStore because of who calls it. NoteStore.listFor takes a person id as
   * a plain argument, so a tool body holding the store could name anybody in the household; this
   * class is the one place that binding is allowed to live, which is the same reason changes.ts
   * keeps its own reader unexported.
   *
   * `contains` is matched in memory rather than as a SQL LIKE. Notes are few and hand written,
   * the comparison is case insensitive on both sides, and a LIKE would need its own escaping for
   * the percent signs and underscores a person can perfectly well type into a note.
   */
  notes(input: {
    from: string
    to: string
    contains?: string
  }): StoredNote[] {
    requireRange(input.from, input.to)
    const rows = new NoteStore(this.#db).listFor(this.#personId, input.from, input.to)
    if (input.contains === undefined || input.contains === '') return rows
    const needle = input.contains.toLowerCase()
    return rows.filter((note) => note.body.toLowerCase().includes(needle))
  }

  /** The person's typed events in a local date range. Bound here for the reason `notes` gives. */
  events(input: {
    from: string
    to: string
  }): StoredEvent[] {
    requireRange(input.from, input.to)
    return new EventStore(this.#db).listFor(this.#personId, input.from, input.to)
  }

  /**
   * The person's ECG results and irregular rhythm alerts in a local date range, newest local
   * day first. Not `events`, which are typed by hand. See `readHealthEvents` for why no other kind
   * can be asked for.
   */
  healthEvents(input: {
    from: string
    to: string
    source?: string
  }): HealthEvent[] {
    requireRange(input.from, input.to)
    requireSource(this.#db, this.#personId, input.source, [])
    return readHealthEvents(this.#db, { personId: this.#personId, from: input.from, to: input.to, sourceId: this.#filterOf(input.source) })
  }

  /** The zone the person's days are read in now: the phone's while it is followed, else home. */
  effectiveTimezone(): string {
    const person = this.#db.select({
      timezone: people.timezone, currentTimezone: people.currentTimezone, followPhoneZone: people.followPhoneZone,
    }).from(people).where(eq(people.id, this.#personId)).get()
    if (person === undefined) throw new ConfigError(`no person named '${this.#personId}'`)
    return effectiveTimezone(person)
  }

  /**
   * The bound person themselves: their id, display name, timezone, and the sources that have
   * reported for them. What `describe_person` answers, and the first call the M4a-2 tool surface
   * expects — source ids from here are what every other tool's `source` argument accepts.
   *
   * A missing person row is not an emptiness this throws past: construction binds `#personId`
   * once, and a session that outlives the account it was issued for is a bug elsewhere, not a
   * question this method can answer by degrading to nulls.
   *
   * `sources[].name` is namedSourcesOf's, the alias-then-default-then-display-name-then-id choice
   * every other surface makes, rather than a second copy of it living here. English, since an
   * agent has no reader's language to localise a known app's default into.
   */
  describe(input: { today?: string } = {}): DescribedPerson {
    const person = this.#db.select({
      id: people.id, displayName: people.displayName, timezone: people.timezone,
    }).from(people).where(eq(people.id, this.#personId)).get()
    if (person === undefined) throw new ConfigError(`no person named '${this.#personId}'`)

    // The shared read rather than a join of its own, because a known app's default name depends
    // on the person's other sources and a second copy of that rule here would drift from it.
    const rows = namedSourcesOf(this.#db, this.#personId, person.timezone)

    const names = listedNamesOf(rows)

    // Only when asked. The staleness read scans this person's daily rows, and describe() is the
    // cheap "who am I bound to" call every agent session opens with.
    const activity = input.today === undefined
      ? new Map<string, SourceActivity>()
      : new Map(readSourceActivity(this.#db, this.#personId, { today: input.today })
        .map((a) => [a.sourceId, a]))

    return {
      id: person.id,
      displayName: person.displayName,
      timezone: person.timezone,
      sources: rows.map((row) => ({
        id: row.id,
        name: names.get(row.id)!,
        kind: row.kind,
        connectedApp: row.connector,
        // null for a source with no daily rows as well as for a call that asked for none: an
        // agent is told "not known" rather than handed a guess either way.
        lastReportedDate: activity.get(row.id)?.lastReportedDate ?? null,
        status: activity.get(row.id)?.status ?? null,
      })),
    }
  }

  /**
   * Writes a projection of *this* person to `destPath`, for `sql_query` to run against.
   *
   * A method on the bound query rather than a free function taking a person id, for the same
   * reason every reader on this class is: `#personId` is a true private field, so there is no
   * expression a caller can write that produces another member's projection. The alternative -
   * handing `sql_query` the data directory and letting it open the database itself - would have
   * put the binding back in the caller's hands, which is the one thing this class exists to
   * prevent.
   */
  writeProjection(destPath: string): void {
    writeProjection(this.#db, this.#personId, destPath)
  }

  /**
   * The `daily` rows behind one metric and aggregate, in date order, for this person.
   *
   * A method rather than a statement inside `series`, because the fallback there has to ask the
   * same question twice with two different names, and two copies of a WHERE clause is how the
   * second one comes to disagree with the first about a source or a null value.
   *
   * A row with no value is not a measurement, and letting one through would put a hole in every
   * mean computed downstream. Nothing writes one today; this is the guard for later.
   *
   * Override actions honoured: `day_metric` `exclude`, filtered here for provider rows, which
   * derivation keeps; the derived rows of an excluded metric are already absent. `sample` and
   * `session` overrides (exclude and correct) were applied when the day was derived, so they are
   * not re-applied here.
   */
  #rowsOf(metric: string, agg: string, from: string, to: string, source: SourceFilter): DailyPoint[] {
    const rows = this.#db.select({
      localDate: daily.localDate,
      value: daily.value,
      coverage: daily.coverage,
      source: daily.source,
      sourceMix: daily.sourceMix,
      updatedAtMs: daily.updatedAtMs,
      basis: daily.basis,
    }).from(daily).where(and(
      eq(daily.personId, this.#personId),
      eq(daily.metric, metric),
      eq(daily.agg, agg),
      source === undefined
        ? inArray(daily.source, [MERGED_SOURCE, PROVIDER_SOURCE])
        : ofSource(daily.source, source),
      gte(daily.localDate, from),
      lte(daily.localDate, to),
      isNotNull(daily.value),
      dayMetricNotExcluded(),
    )).orderBy(asc(daily.localDate)).all() as Omit<DailyPoint, 'filled'>[]
    // Every row read here is the requested name's own: merged, provider, or a specific device,
    // never DEVICE_ROLLED_EQUIVALENT's stand-in. Only withFilledDays marks a row filled.
    const read = typeof source === 'object' ? this.#ofDevice(rows, source) : rows
    return read.map((row) => ({ ...row, filled: false }))
  }
}

/**
 * A series with the days only another name has, filled in from it and sorted back into order.
 *
 * A date the requested name already answers is never replaced: that name is the more specific
 * statement about the day, and a fallback that overwrote it would answer a question about what a
 * device computed with a number we computed ourselves. `rolledByDate` is read for the dates the
 * requested name is silent about and for nothing else, and every row keeps its own `source`, so
 * which name a day came from stays visible in the answer rather than being flattened by the fill.
 *
 * A row pulled in from `rolledByDate` is marked `filled: true` before it goes in. Its `source`
 * still says `merged` or `provider`, same as a genuine daily row, so `filled` is the only signal
 * that survives to tell a reader, an export or a language model that this number is the day's
 * intraday mean rather than the daily name's own measurement.
 */
function withFilledDays(
  points: readonly DailyPoint[],
  rolledByDate: ReadonlyMap<string, DailyPoint>,
): DailyPoint[] {
  if (rolledByDate.size === 0) return [...points]
  const answered = new Set(points.map((point) => point.localDate))
  const filled = [...points]
  for (const [localDate, point] of rolledByDate) {
    // `points` is already in range and ordered; `rolledByDate` was read over the same range, so
    // this adds no date the caller did not ask for.
    if (!answered.has(localDate)) filled.push({ ...point, filled: true })
  }
  return filled.sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0))
}

export interface DescribedPerson {
  id: string
  displayName: string
  timezone: string
  sources: {
    id: string
    name: string
    kind: 'device' | 'app' | 'manual'
    /** Whether it sends its data through the API for connected apps, rather than Google or the phone. */
    connectedApp: boolean
    /**
     * Both null unless `describe` was given a `today` to judge against. An agent reading a thin
     * series has no other way to learn that the device behind it stopped reporting, but the
     * staleness read costs a scan of this person's daily rows, so the caller asks for it.
     */
    lastReportedDate: string | null
    status: SourceStatus | null
  }[]
}

/**
 * One row per day, preferring the one we reconciled. Per row rather than per series, because a
 * single stray merged row must not hide an entire provider series, and a metric can gain a
 * merged row partway through its history the day a second device starts reporting it.
 */
function preferMerged(rows: readonly DailyPoint[]): DailyPoint[] {
  const byDate = new Map<string, DailyPoint>()
  for (const row of rows) {
    if (!byDate.has(row.localDate) || row.source === MERGED_SOURCE) byDate.set(row.localDate, row)
  }
  // Map iteration follows insertion, and the rows arrived ordered, so this stays oldest first.
  return [...byDate.values()]
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * The column holds ISO dates and every comparison against it is a string comparison, so an
 * unpadded '2026-8-1' does not just sort oddly, it silently excludes the whole month.
 */
export function requireDate(label: string, value: string): void {
  if (!ISO_DATE.test(value)) {
    throw new ConfigError(`${label} must be a YYYY-MM-DD local date, got '${value}'`)
  }
  // The shape alone accepts a thirteenth month and a thirtieth of February, and those diverge
  // rather than fail together: series compares them as strings and finds nothing, while the two
  // methods that step dates hand them to Date.parse and throw from three frames down. Round
  // tripping through the calendar is what refuses a date that cannot exist while keeping a real
  // leap day, and it makes all three methods refuse the same input the same way.
  const onCalendar = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(onCalendar.getTime()) || onCalendar.toISOString().slice(0, 10) !== value) {
    throw new ConfigError(`${label} is not a date on the calendar, got '${value}'`)
  }
}

export function requireRange(from: string, to: string): void {
  requireDate('from', from)
  requireDate('to', to)
  if (from > to) throw new ConfigError(`from '${from}' is after to '${to}'`)
}

/**
 * windowDays: 0 used to compute a `from` after `to` and throw a ConfigError naming the two dates
 * instead of the argument that was actually wrong. Reaching zero or negative days back is not a
 * range problem, it is this argument, so this is what the message has to name.
 */
function requirePositiveInteger(label: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new ConfigError(`${label} must be a positive integer, got ${value}`)
  }
}

/**
 * Separate from `requirePositiveInteger` because every caller of this one is optional, and that
 * function would refuse the absence as well as the mistake.
 *
 * `points` is where this was first needed: the HTTP surface validates it in `optionalPositiveInt`,
 * which is why an unvalidated tool caller went unnoticed. Left unvalidated, `points: NaN` reaches
 * `Math.max(2, NaN)` inside the downsampler, and `thinBand` then answers two points with a
 * `reduction` claiming `to: 2` - a confident wrong answer about somebody's health record, which is
 * the exact failure this class's rule about throwing rather than returning an emptiness exists to
 * prevent. `last` reaches this the same way, from a language model's tool arguments where "3" and
 * 3 are both plausible and only one is a number: a non-integer silently slicing nothing would
 * answer an empty list, the same emptiness this class exists not to return.
 */
function requireOptionalPositiveInteger(label: string, value: number | undefined): void {
  if (value === undefined) return
  requirePositiveInteger(label, value)
}

/**
 * `since` reaches PersonQuery from an HTTP query string and a language model's tool arguments,
 * neither of which the type system protects: a value that failed to parse to a number arrives
 * here as NaN rather than being caught on the way in.
 */
function requireFiniteNumber(label: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new ConfigError(`${label} must be a number, got ${value}`)
  }
}

/** The catalogue decides which aggregates a metric has. Summing heart rate is not an answer. */
function requireMetricAndAgg(metric: string, agg: string): void {
  const spec = metricSpec(metric)
  if (spec === undefined) throw new ConfigError(`no metric named '${metric}'`)
  if (!(spec.aggs as readonly string[]).includes(agg)) {
    throw new ConfigError(`metric '${metric}' has no '${agg}' aggregate, only ${spec.aggs.join(', ')}`)
  }
}

/**
 * `intraday` has no aggregate to validate against, since it reads samples directly rather than a
 * `daily` row, but the metric itself still needs the same refusal `requireMetricAndAgg` gives
 * every other reader: a typo left unvalidated answers with an empty result, indistinguishable
 * from "this person has no data".
 */
function requireMetric(metric: string): void {
  if (metricSpec(metric) === undefined) throw new ConfigError(`no metric named '${metric}'`)
}

/** A range read up to the person's own day, which may not lie before the range. */
function requireRunningRange({ from, to, today }: { from: string, to: string, today?: string }): void {
  requireRange(from, to)
  if (today === undefined) return
  requireDate('today', today)
  if (from > today) throw new ConfigError(`the period starts after today: from '${from}', today '${today}'`)
}

/**
 * The two `daily.source` values that are not a source id at all. See rollup.ts for what each
 * means and why they are kept apart from one another.
 */
const DERIVED_SOURCES: readonly string[] = [MERGED_SOURCE, PROVIDER_SOURCE]

/**
 * The same refusal `requireMetric` gives a metric, for the one parameter that was still answering
 * a typo with an empty result: every read that takes a source narrowed to it with an equality
 * test, so an id nobody has matched no row and came back as 200 with nothing, indistinguishable
 * from "this person has no data" for the range asked for.
 *
 * Validated against `sources`, the registry of what this person actually has, rather than against
 * the distinct values present in the table being read: a device that reported nothing on the days
 * asked for is a real source with an empty answer, and refusing it would turn a true empty result
 * into an error. `alsoAllowed` carries the `daily` backed reads' two extra values, which name a
 * merge rather than a device and so appear in no registry.
 *
 * The listing is the person's own source ids, which a caller holding a PersonQuery is already
 * bound to by construction, so it discloses nothing the same caller cannot read from `/sources`.
 */
function requireSource(
  db: DbOrTx, personId: string, source: string | undefined, alsoAllowed: readonly string[],
): void {
  if (source === undefined) return
  // Ordered, so two identical requests cannot produce two different messages.
  const registered = db.select({ id: sources.id }).from(sources)
    .where(eq(sources.personId, personId)).orderBy(asc(sources.id)).all().map((row) => row.id)
  const known = [...registered, ...alsoAllowed]
  const device = deviceSourceId(source)
  if (device === null ? known.includes(source) : registered.includes(device)) return
  throw new ConfigError(known.length === 0
    ? `no source named '${source}', and this person has no sources at all`
    : `no source named '${source}', only ${known.join(', ')}`)
}

/**
 * `sessions({ kind })` is typed as `'sleep' | 'exercise'`, but the type system only protects a
 * caller written in TypeScript. The two real consumers, an HTTP query string and a language
 * model's tool arguments, sit outside it, so a value the type forbids still has to be refused at
 * runtime rather than read as a kind that matches no row and called an empty answer.
 */
function requireSessionKind(kind: string): void {
  if (!(SESSION_KINDS as readonly string[]).includes(kind)) {
    throw new ConfigError(`kind must be one of ${SESSION_KINDS.join(', ')}, got '${kind}'`)
  }
}

/**
 * The provider's own vocabulary, not ours. A filter on a value Google never emits would answer
 * an empty list, which reads as "you have not run this month" rather than "that is not a word".
 */
function requireExerciseType(type: string | undefined): void {
  if (type === undefined) return
  if (!EXERCISE_TYPES.includes(type)) {
    throw new ConfigError(`no exercise type named '${type}'`)
  }
}

const DAY_MS = 86_400_000

/**
 * Inclusive, so a range from a date to itself is one day. Local dates carry no zone, so
 * parsing them as UTC midnights is exact and a daylight saving change never moves a date.
 */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
}
