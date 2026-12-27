import { shiftLocalDate } from '../derive/localDay.ts'
import { ZONE_FORMULA_BASIS } from '../derive/rollup.ts'
import { NUTRIENTS } from '../api/nutrients.ts'
import type { PersonQuery } from './personQuery.ts'
import { typeTotals, VO2_METRICS, workoutListRow } from './activityPeriod.ts'
import type { TypeCount } from './activityPeriod.ts'
import { bodyLineOf } from './bodyLine.ts'
import { bodyReadingsOf } from './bodyReadings.ts'
import { readFoodDays, readFoodValues } from './foodDays.ts'
import { countedValues } from './loggedDays.ts'
import { MACRO_METRICS, macroValues, mealSeries } from './nutritionPeriod.ts'
import { daysIn, minDate, periodBounds } from './periodBounds.ts'
import type { DateSpan } from './periodBounds.ts'
import { runsThroughDay } from './periodCompare.ts'
import { blockMean } from './periodFigure.ts'
import { readPoints } from './periodRead.ts'

/**
 * A metric or the workouts over a range as one figure per calendar week or month, each the figure the
 * website's page gives for that week or month.
 */
export type Bucket = 'week' | 'month'
export interface BucketSpan extends DateSpan {
  /** The dates are not the whole week or month: the range cuts it off, or it is still running. */
  partial: boolean
}
export interface BucketPoint extends BucketSpan {
  value: number | null
  /** The dates of the span with a value that counts, out of `of`. */
  days: number
  of: number
  /** How many of `days` were an intraday average, or rest on the zone formula. Absent for none. */
  filledDays?: number
  formulaDays?: number
}
export interface WorkoutBucket extends BucketSpan { types: TypeCount[] }

export interface SeriesByInput { metric: string, agg: string, from: string, to: string, by: Bucket, source?: string, today?: string }
export interface WorkoutTotalsInput { from: string, to: string, by: Bucket, source?: string, type?: string, today?: string }

/** The weeks, Monday to Sunday, or calendar months covering a span, oldest first, each clipped to it. */
export function bucketsIn(span: DateSpan, by: Bucket): BucketSpan[] {
  const buckets: BucketSpan[] = []
  if (span.to < span.from) return buckets
  for (let day = span.from; ;) {
    const whole = periodBounds(by, day)
    // A date past 9999 has more digits and sorts before the span, so an end before its own start is one.
    const to = whole.to < day ? span.to : minDate(whole.to, span.to)
    buckets.push({ from: day, to, partial: day !== whole.from || to !== whole.to })
    if (to === span.to) return buckets
    day = shiftLocalDate(to, 1)
  }
}

/** The mean of each week's or month's values, by the pages' rule: none under 70% of its dates. */
export function bucketMeans(values: ReadonlyMap<string, number>, span: DateSpan, by: Bucket): BucketPoint[] {
  return bucketsIn(span, by).map((bucket) => {
    const { mean, days } = blockMean(values, bucket, bucket.to)
    return { ...bucket, value: mean, days, of: daysIn(bucket) }
  })
}

/** Read off a scale now and then, so a period stands at its smoothed line and not at a mean of days. */
const BODY_METRICS: ReadonlySet<string> = new Set(['weight', 'body_fat', 'lean_mass', 'body_water', 'bone_mass'])
const LATEST_METRICS: ReadonlySet<string> = new Set(VO2_METRICS)
const NUTRIENT_METRICS: ReadonlySet<string> = new Set(['nutrition', ...NUTRIENTS.map(({ metric }) => metric)])

/** The last value in each week or month, for what is measured too seldom for a mean. */
function bucketLast(values: ReadonlyMap<string, number>, span: DateSpan, by: Bucket): BucketPoint[] {
  const dates = [...values.keys()].sort()
  return bucketsIn(span, by).map((bucket) => {
    const own = dates.filter((date) => date >= bucket.from && date <= bucket.to)
    return { ...bucket, value: own.length === 0 ? null : values.get(own.at(-1)!)!, days: own.length, of: daysIn(bucket) }
  })
}

/** What the Nutrition page averages for a food or drink metric, or null for any other metric. */
function foodValuesOf(q: PersonQuery, metric: string, span: DateSpan, source?: string): ReadonlyMap<string, number> | null {
  if (metric === 'hydration') return readFoodValues(q, { metric, span, source, excluded: q.exclusionsOf(metric) })
  if (!NUTRIENT_METRICS.has(metric) && !metric.startsWith('nutrition_')) return null
  // The caller has already taken a running day off the span, so every day left is a finished one.
  const after = shiftLocalDate(span.to, 1)
  const days = readFoodDays(q, { span, today: after, source })
  const food = (name: string) => readFoodValues(q, { metric: name, span, source, excluded: days.excluded })
  const counted = (name: string) => countedValues(food(name), days.partly, after)
  if (metric === 'nutrition') return countedValues(days.kcal, days.partly, after)
  if (metric.startsWith('nutrition_')) {
    const { meals } = mealSeries(q, countedValues(days.kcal, days.partly, after), food)
    return meals.find((meal) => meal.metric === metric)!.counted
  }
  const macro = MACRO_METRICS.findIndex((name) => name === metric)
  return macro === -1 ? counted(metric) : macroValues(MACRO_METRICS.map(counted))[macro]!
}

/** The caller has checked the metric, its aggregate, the dates and the source. */
export function readSeriesBy(q: PersonQuery, o: SeriesByInput): BucketPoint[] {
  const { metric, agg, by, source, today } = o
  const end = today === undefined ? o.to : minDate(o.to, today)
  const span = { from: o.from, to: end === today && runsThroughDay(metric) ? shiftLocalDate(end, -1) : end }
  if (span.to < span.from) return []

  if (BODY_METRICS.has(metric)) {
    const line = bodyLineOf(bodyReadingsOf(q, { metric, agg, to: span.to, source }))
    return bucketLast(new Map(line.points.map((point) => [point.localDate, point.line])), span, by)
  }
  if (LATEST_METRICS.has(metric)) {
    return bucketLast(new Map(q.series({ metric, agg, ...span, source }).points.map((p) => [p.localDate, p.value])), span, by)
  }
  const food = foodValuesOf(q, metric, span, source)
  if (food !== null) return bucketMeans(food, span, by)

  const points = readPoints(q, { metric, agg, span, source })
  return bucketMeans(new Map(points.map((p) => [p.localDate, p.value])), span, by).map((bucket) => {
    const own = points.filter((p) => p.localDate >= bucket.from && p.localDate <= bucket.to)
    const filledDays = own.filter((p) => p.filled).length
    const formulaDays = own.filter((p) => p.basis === ZONE_FORMULA_BASIS).length
    return { ...bucket, ...(filledDays > 0 && { filledDays }), ...(formulaDays > 0 && { formulaDays }) }
  })
}

/**
 * The counted workouts of each week or month, per type: as recorded, without excluded ones and those
 * that are not a workout. Today's count, as on the Activity page, and leave its week and month partial.
 */
export function readWorkoutTotals(q: PersonQuery, o: WorkoutTotalsInput): WorkoutBucket[] {
  const { from, by, source, type, today } = o
  const to = today === undefined ? o.to : minDate(o.to, today)
  const rows = q.sessions({ kind: 'exercise', from, to, sourceId: source, type }).map(workoutListRow)
  return bucketsIn({ from, to }, by).map((bucket) => ({
    ...bucket,
    partial: bucket.partial || bucket.to === today,
    types: typeTotals(rows.filter((row) => row.localDate >= bucket.from && row.localDate <= bucket.to)),
  }))
}
