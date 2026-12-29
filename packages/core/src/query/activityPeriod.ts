// The Activity overview (M10b): a week, month, three months or year of days and workouts, every
// figure judged against periods of its own length. Computed on read from existing rows, one read
// per metric and two reads of the workouts.
import { METRICS } from '../derive/metrics.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { CARDIO_LOAD_METRIC } from '../api/cardioLoad.ts'
import { workoutDetail, workoutSummary } from '../api/workoutSummary.ts'
import type { PersonQuery } from './personQuery.ts'
import type { WorkoutSession } from './sessions.ts'
import { countsAsWorkout, hasNoType } from '../api/exerciseCategory.ts'
import type { SessionRate } from '../api/exerciseCategory.ts'
import { ACTIVE_MINUTE_METRICS, judge, standingOf } from './glance.ts'
import type { FigureDirection, GlanceStanding, Judged } from './glance.ts'
import { usualOf } from './pageFigure.ts'
import { daysIn, drawnByWeeks, earlierBlocks, minDate, periodBounds, PERIOD_RANGES } from './periodBounds.ts'
import type { DateSpan, PeriodRange } from './periodBounds.ts'
import { blockMean, highOf, PERIOD_MIN_PERIODS, windowOf } from './periodFigure.ts'
import type { PeriodChange, PeriodFigure, PeriodHeader, PeriodHigh, PeriodUsual } from './periodFigure.ts'
import { catalogueRead, orNull, periodChanges, periodHeader, readPeriodSeries, readSpan, shown, valuesFigure } from './periodRead.ts'

export interface ActivityPeriodInput { range: PeriodRange, anchor: string, today: string, source?: string }
export interface WorkoutListRow {
  id: string, sourceId: string, localDate: string, startMs: number, endMs: number
  type: string | null
  /** The workout's own title, only on one without a type, which has no other name. */
  name?: string
  durationSeconds: number | null, distanceMeters: number | null
  caloriesKcal: number | null, averageHeartRateBpm: number | null
  paceSecondsPerKm: number | null, elevationGainMeters: number | null, excluded: boolean
  /** The session's rate as its category reads it, rounded (sessions.ts's sessionRateOf). */
  rate: SessionRate | null
  /** Some figure on the row came from the phone's samples (fillFromSamples.ts's `filledFromSamples`). */
  filled: boolean
}
/** A month's counted workouts (countedWorkout), for the list's month headers on 3 months and a year. */
export interface WorkoutMonth { month: string, count: number, seconds: number }
export interface TypeCount { type: string | null, count: number, seconds: number, distanceMeters: number | null }
export interface TypeTotal extends TypeCount {
  usualCount: PeriodUsual | null, standing: GlanceStanding | null
  /** More workouts of a type than usual is the better side (TYPE_COUNT_DIRECTION). */
  judged: Judged
}
export interface Vo2Trend {
  metric: string, latest: number, latestDate: string, earlier: number | null, earlierDate: string | null
  trend: 'rising' | 'falling' | 'steady' | null
}
export interface ActivityPeriod {
  period: PeriodHeader
  /** Steps, per day. */
  hero: PeriodFigure
  /** The busiest day. */
  high: PeriodHigh | null
  previous: PeriodChange
  yearEarlier: PeriodChange
  /** The period's workouts, excluded ones and sessions that are not a workout left out. */
  workoutCount: number
  /** Active minutes (per week), distance, floors, active energy, those with days. */
  figures: PeriodFigure[]
  intensity: { light: PeriodFigure | null, moderate: PeriodFigure | null, vigorous: PeriodFigure | null }
  zoneMinutes: { fatBurn: PeriodFigure | null, cardio: PeriodFigure | null, peak: PeriodFigure | null }
  /** `hard` is the vigorous and peak zones summed a day: the card's lead, "intensief of piek". */
  heartRateZones: {
    light: PeriodFigure | null, moderate: PeriodFigure | null, vigorous: PeriodFigure | null, peak: PeriodFigure | null
    hard: PeriodFigure | null
  }
  /** The day's highest heart rate, averaged over the period's days. */
  maxHeartRate: PeriodFigure | null
  /** Newest first, every session of the period, today's, excluded ones and those that are not a workout included. */
  workouts: WorkoutListRow[]
  /** Newest first, a month each that has a counted workout. */
  workoutMonths: WorkoutMonth[]
  /** By count, descending, then type. */
  types: TypeTotal[]
  cardioLoad: PeriodFigure | null
  /**
   * The days, ascending, whose zone minutes come from the age-and-resting-rate formula rather than
   * from heart rate zones a provider recorded (daily.basis = 'zone_formula'), within the period's
   * days so far. It covers both `heartRateZones` and `cardioLoad`: the load on those days is built
   * from those minutes, so a figure that rests on the formula says so in both places.
   */
  zoneFormulaDays: string[]
  vo2max: Vo2Trend | null
  /** Total calories, active zone minutes, workout minutes, altitude gain, sedentary minutes, those with days. */
  more: PeriodFigure[]
}

const ZONE_METRICS = ['active_zone_minutes_fat_burn', 'active_zone_minutes_cardio', 'active_zone_minutes_peak'] as const
export const HEART_RATE_ZONE_METRICS = [
  'time_in_heart_rate_zone_light_minutes', 'time_in_heart_rate_zone_moderate_minutes',
  'time_in_heart_rate_zone_vigorous_minutes', 'time_in_heart_rate_zone_peak_minutes',
] as const
/** The three activity levels added up, for a week. */
export const ACTIVE_MINUTES = {
  metric: 'active_minutes',
  unit: METRICS.active_minutes_light!.unit, precision: METRICS.active_minutes_light!.precision, direction: METRICS.active_minutes_light!.direction, per: 'week',
} as const
/** The two highest heart rate zones added up, a day. */
export const HARD_ZONE_MINUTES = {
  metric: 'hard_zone_minutes', parts: [HEART_RATE_ZONE_METRICS[2], HEART_RATE_ZONE_METRICS[3]],
  unit: METRICS[HEART_RATE_ZONE_METRICS[2]]!.unit, precision: METRICS[HEART_RATE_ZONE_METRICS[2]]!.precision, direction: 'up',
} as const
export const MAX_HEART_RATE_METRIC = 'max_heart_rate'
/** A type's count judged: more of it than usual reads as the better side. */
export const TYPE_COUNT_DIRECTION: FigureDirection = 'up'
/** In order of preference: the daily summary, the generic reading, the one a run records. */
export const VO2_METRICS = ['daily_vo2_max', 'vo2_max', 'run_vo2_max'] as const
const VO2_EARLIER_DAYS = 90
const VO2_TREND_STEP = 1

/** The per-day sum of several series, on the days at least one of them has a value (activeMinutesFigure's sum). */
export function summed(parts: readonly ReadonlyMap<string, number>[]): Map<string, number> {
  const sums = new Map<string, number>()
  for (const values of parts) for (const [date, v] of values) sums.set(date, (sums.get(date) ?? 0) + v)
  return sums
}

const within = (date: string, span: DateSpan) => date >= span.from && date <= span.to

export function workoutListRow(w: WorkoutSession): WorkoutListRow {
  const summary = workoutSummary(w.attrs)
  const detail = workoutDetail(w.attrs)
  return {
    id: w.id, sourceId: w.sourceId, localDate: w.localDate, startMs: w.startMs, endMs: w.endMs,
    type: summary.exerciseType,
    ...(hasNoType(summary.exerciseType) && detail.displayName !== null && { name: detail.displayName }),
    durationSeconds: detail.activeDurationSeconds ?? (w.endMs - w.startMs) / 1000,
    distanceMeters: summary.distanceMeters, caloriesKcal: summary.caloriesKcal, averageHeartRateBpm: summary.averageHeartRateBpm,
    paceSecondsPerKm: summary.paceSecondsPerKm, elevationGainMeters: summary.elevationGainMeters,
    excluded: w.excluded, rate: w.rate,
    filled: typeof w.attrs === 'object' && w.attrs !== null && (w.attrs as { filledFromSamples?: unknown }).filledFromSamples === true,
  }
}

/** Whether a listed session is in the counts: not excluded, and a workout at all. */
const countedWorkout = (w: { type: string | null, excluded: boolean }) => !w.excluded && countsAsWorkout(w.type)

/**
 * The counted workouts a month each, newest first, from rows already newest first: the route runs it
 * again on the rounded rows, so a header's time is the sum of the times its rows print.
 */
export function workoutMonths(rows: readonly WorkoutListRow[]): WorkoutMonth[] {
  const months = new Map<string, WorkoutMonth>()
  for (const w of rows) {
    if (!countedWorkout(w)) continue
    const month = w.localDate.slice(0, 7)
    const own = months.get(month) ?? { month, count: 0, seconds: 0 }
    months.set(month, { month, count: own.count + 1, seconds: own.seconds + (w.durationSeconds ?? 0) })
  }
  return [...months.values()].sort((a, b) => (a.month < b.month ? 1 : -1))
}

/**
 * The ranges whose listed workouts are filled from their samples (fillFromSamples.ts): up to a
 * month's or 30 days', a few dozen rows at most. The longer ranges list every workout of the period,
 * and an all-Android household's are every one bare, each some eight reads on the event loop, so
 * those lists stay as recorded; the week and month tabs show the same rows filled.
 */
export const FILLED_RANGES: ReadonlySet<PeriodRange> = new Set(PERIOD_RANGES.filter((range) => !drawnByWeeks(range)))

/** The counted workouts of a span as recorded, one for each event however many sources have it. */
export function countedWorkoutsIn(q: PersonQuery, span: DateSpan, source?: string): { localDate: string, sourceId: string, type: string | null }[] {
  return q.sessions({ kind: 'exercise', ...span, sourceId: source })
    .map((w) => ({ localDate: w.localDate, sourceId: w.sourceId, type: workoutSummary(w.attrs).exerciseType, excluded: w.excluded }))
    .filter(countedWorkout)
}

const byType = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1)

/** The counted workouts per type, the most frequent first. */
export function typeTotals(rows: readonly WorkoutListRow[]): TypeCount[] {
  const groups = new Map<string | null, WorkoutListRow[]>()
  for (const w of rows) if (countedWorkout(w)) groups.set(w.type, [...(groups.get(w.type) ?? []), w])
  return [...groups].map(([type, own]) => {
    const distances = own.flatMap((w) => (w.distanceMeters === null ? [] : [w.distanceMeters]))
    return {
      type, count: own.length,
      seconds: own.reduce((s, w) => s + (w.durationSeconds ?? 0), 0),
      distanceMeters: distances.length === 0 ? null : distances.reduce((s, d) => s + d, 0),
    }
  }).sort((a, b) => b.count - a.count || byType(a.type, b.type))
}

/**
 * The usual count of each type, over the earlier blocks the person has daily data in. A block before
 * the history began is not a block without workouts, so it is left out rather than counted as zero.
 */
function typesOf(
  counted: readonly WorkoutListRow[], earlierTypes: readonly { localDate: string, type: string | null }[],
  range: PeriodRange, bounds: DateSpan, steps: ReadonlyMap<string, number>, partial: boolean,
): TypeTotal[] {
  const { unit, blocks } = earlierBlocks(range, bounds)
  const observed = blocks.filter((b) => blockMean(steps, b, b.to).mean !== null)
  const window = windowOf(unit, blocks)
  return typeTotals(counted).map((total): TypeTotal => {
    // Each block's count scaled to the period's length, the rate the figures compare per day: a year
    // is judged against the previous year's quarters, and a 31-day month against months of 28 to 31.
    const counts = observed.map((b) =>
      earlierTypes.filter((w) => w.type === total.type && within(w.localDate, b)).length * daysIn(bounds) / daysIn(b))
    const usual = usualOf(counts, PERIOD_MIN_PERIODS[range])
    const usualCount = usual === null ? null : { ...usual, window, periods: counts.length }
    // A running period's count so far is not judged against a whole period's usual.
    const standing = standingOf(total.count, usualCount, partial)
    return { ...total, usualCount, standing, judged: judge(standing, TYPE_COUNT_DIRECTION) }
  })
}

/** The VO2 max trend from the latest reading and the one about three months before it; the route recomputes it from the rounded pair. */
export function vo2TrendOf(latest: number, earlier: number | null): Vo2Trend['trend'] {
  // Rounded to the tenth the readings carry, so 31.3 to 32.3 is a rise of one, not of 0.9999999999999964.
  const diff = earlier === null ? null : Math.round((latest - earlier) * 10) / 10
  return diff === null ? null : diff >= VO2_TREND_STEP ? 'rising' : diff <= -VO2_TREND_STEP ? 'falling' : 'steady'
}

function vo2Of(q: PersonQuery, span: DateSpan, lastDay: string, source: string | undefined): Vo2Trend | null {
  for (const metric of VO2_METRICS) {
    const { points } = q.series({ metric, agg: 'last', from: span.from, to: lastDay, source })
    const last = points[points.length - 1]
    if (last === undefined) continue
    const cutoff = shiftLocalDate(last.localDate, -VO2_EARLIER_DAYS)
    const before = points.filter((p) => p.localDate <= cutoff)
    const earlier = before[before.length - 1] ?? null
    return {
      metric, latest: last.value, latestDate: last.localDate,
      earlier: earlier?.value ?? null, earlierDate: earlier?.localDate ?? null, trend: vo2TrendOf(last.value, earlier?.value ?? null),
    }
  }
  return null
}

export function readActivityPeriod(q: PersonQuery, input: ActivityPeriodInput): ActivityPeriod {
  const { range, anchor, source, today } = input
  const bounds = periodBounds(range, anchor)
  // Today is still running: no figure is judged on a partial day, as the glance's rule goes.
  const yesterday = shiftLocalDate(today, -1)
  const lastDay = minDate(yesterday, bounds.to)
  const span = readSpan(range, bounds)
  const base = { range, anchor, bounds, span, lastDay, source }
  const read = (metric: string) => catalogueRead(q, { ...base, metric, agg: 'sum' })
  const figure = (metric: string) => read(metric).figure

  // Figures over per-day sums of series already read, banded in memory as `baselines` would.
  const sumFigure = (metric: string, o: { unit: string, precision: number, direction: FigureDirection, per?: 'day' | 'week' }, values: Map<string, number>) =>
    valuesFigure({ metric, ...o, range, anchor, bounds, lastDay, values, additive: true })

  const steps = read('steps')
  const hero = steps.figure
  const levels = ACTIVE_MINUTE_METRICS.map(read)
  const activeMinutes = sumFigure(ACTIVE_MINUTES.metric, ACTIVE_MINUTES, summed(levels.map((l) => l.series.values)))
  const zones = ZONE_METRICS.map(read)
  const zoneTotal = sumFigure('active_zone_minutes', { unit: 'minutes', precision: 0, direction: 'up' }, summed(zones.map((z) => z.series.values)))
  const [hrLight, hrModerate, hrVigorous, hrPeak] = HEART_RATE_ZONE_METRICS.map(read)
  const hard = sumFigure(HARD_ZONE_MINUTES.metric, HARD_ZONE_MINUTES, summed([hrVigorous!.series.values, hrPeak!.series.values]))
  // Each day's highest heart rate: neither side of it is better, so it is judged without a direction.
  const maxHr = readPeriodSeries(q, { ...base, metric: 'heart_rate', agg: 'max' })
  const maxHeartRate = valuesFigure({
    metric: MAX_HEART_RATE_METRIC, unit: 'bpm', precision: METRICS.heart_rate!.precision, direction: 'neutral',
    range, anchor, bounds, lastDay, values: maxHr.values, dailyBands: maxHr.bands, additive: false,
  })
  const period = periodHeader(range, bounds, today, lastDay)

  // Today's workouts are listed, though no figure counts today.
  const listTo = minDate(today, bounds.to)
  // Read as recorded: every total below (the count, each type's time and distance) is a sum, and an
  // estimate never enters a sum, as it never sets a record. Only the listed rows are filled, and
  // only on a range short enough to afford it (FILLED_RANGES).
  const recorded = q.sessions({ kind: 'exercise', from: bounds.from, to: listTo, sourceId: source })
  const byNewest = (a: WorkoutListRow, b: WorkoutListRow) => b.startMs - a.startMs
  const counted = recorded.map(workoutListRow).filter(countedWorkout)
  const listed = FILLED_RANGES.has(range) ? q.fillWorkouts(recorded, { sourceId: source }) : recorded
  const workouts = listed.map(workoutListRow).sort(byNewest)
  const { blocks } = earlierBlocks(range, bounds)
  const earlierTypes = countedWorkoutsIn(q, { from: blocks[0]!.from, to: shiftLocalDate(bounds.from, -1) }, source)

  return {
    period,
    hero,
    high: highOf(hero.daily),
    ...periodChanges(steps.series.values, range, anchor, bounds, hero.value, lastDay),
    workoutCount: counted.length,
    figures: [activeMinutes, figure('distance'), figure('floors'), figure('active_energy')].filter(shown),
    intensity: { light: orNull(levels[0]!.figure), moderate: orNull(levels[1]!.figure), vigorous: orNull(levels[2]!.figure) },
    zoneMinutes: { fatBurn: orNull(zones[0]!.figure), cardio: orNull(zones[1]!.figure), peak: orNull(zones[2]!.figure) },
    heartRateZones: {
      light: orNull(hrLight!.figure), moderate: orNull(hrModerate!.figure), vigorous: orNull(hrVigorous!.figure), peak: orNull(hrPeak!.figure),
      hard: orNull(hard),
    },
    maxHeartRate: orNull(maxHeartRate),
    workouts,
    workoutMonths: workoutMonths(workouts),
    types: typesOf(counted, earlierTypes, range, bounds, steps.series.values, period.partial),
    cardioLoad: orNull(figure(CARDIO_LOAD_METRIC)),
    // The first day of a running period has no finished day yet, and the reader refuses an empty range.
    zoneFormulaDays: lastDay < bounds.from ? [] : q.zoneFormulaDays({ from: bounds.from, to: lastDay, source }),
    vo2max: vo2Of(q, span, lastDay, source),
    more: [
      figure('total_calories'), zoneTotal, figure('workout_minutes'), figure('altitude_gain'), figure('sedentary_minutes'),
    ].filter(shown),
  }
}
