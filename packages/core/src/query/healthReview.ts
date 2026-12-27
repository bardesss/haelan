import { shiftLocalDateClamped } from '../derive/localDay.ts'
import { METRICS } from '../derive/metrics.ts'
import { ACTIVE_MINUTES, countedWorkoutsIn, HARD_ZONE_MINUTES, summed, TYPE_COUNT_DIRECTION, VO2_METRICS } from './activityPeriod.ts'
import { ACTIVE_MINUTE_METRICS } from './glance.ts'
import { compareComputed, readComparison, spansFor } from './periodCompare.ts'
import type { Against, Compared, Comparison, CompareReason, ComputedFigure, MetricComparison } from './periodCompare.ts'
import type { DateSpan } from './periodBounds.ts'
import { BREATHING_METRICS, dayCounts } from './periodRead.ts'
import type { DailyPoint, PersonQuery } from './personQuery.ts'
import { BEDTIME_VARIABILITY, bedtimeVariability } from './sleepPeriod.ts'

/**
 * How someone is doing: the pages' main figures over a period, each set against an earlier one by
 * the one rule for what counts as a change (periodCompare.ts). The figures are the pages' own.
 *
 * The recovery index is left out because it scores each day against the 60 days before it: it sits
 * near 50 in a good year and in a bad one. What it is made of is here. Body age gives its own change.
 */
export const REVIEW_AREAS = ['sleep', 'recovery', 'activity', 'fitness', 'body', 'vitals'] as const
export type ReviewArea = typeof REVIEW_AREAS[number]

export interface ReviewFigure {
  area: ReviewArea
  metric: string
  unit: string
  /** To the figure's own precision, weight in whole grams, and more decimals where that would misstate the difference (`printed`). */
  now: number
  before: number
  /** The difference of the two as they are given here. */
  delta: number
  /** In units of the person's day-to-day spread; null for a trend line and a latest reading. */
  size: number | null
  basis: Comparison['basis']
  /** The days or readings that count, of the period and of the one it is set against. */
  days: [now: number, before: number]
  /** How many of `days` were filled from an intraday average or estimated. Absent without any. */
  estimatedDays?: [now: number, before: number]
  /** Whether another device is behind `now` than behind `before`. Absent when it is the same one. */
  device?: 'different' | 'unknown'
  /** Where a trend line started again after a long gap, and the change with it. */
  since?: string
}

export interface ReviewGap {
  area: ReviewArea
  metric: string
  reason: Exclude<CompareReason, null>
  days: [now: number, before: number]
  /**
   * On `workouts_per_week` only: how many there were, which holds also where the days say too little
   * for a rate. Null for a period without steps or a workout, where 0 would say there were none: one
   * before the first reading, or of today alone, which is left out.
   */
  workouts?: [now: number | null, before: number | null]
}

export interface HealthReview {
  /** Up to today. */
  period: DateSpan
  against: DateSpan
  improved: ReviewFigure[]
  worsened: ReviewFigure[]
  /** Different, where neither way is better. */
  changed: ReviewFigure[]
  /** Too large to call the same, and not shown to be a change. */
  unclear: ReviewFigure[]
  same: ReviewFigure[]
  /** Read in at least one of the periods. A figure without a reading in either is in no list. */
  notEnough: ReviewGap[]
}

export interface HealthReviewInput {
  from: string
  to: string
  /** The person's own day. Days after it are left out, and so is that day for what is still adding up. */
  today: string
  against?: Against
  /** All of them when not given. */
  areas?: readonly ReviewArea[]
}

/** How a figure is printed: `days` is the number of days its value is for. */
interface Format { unit: string, precision: number, days: 1 | 7 }
interface Reviewed extends Format { compared: Compared, workouts?: ReviewGap['workouts'] }

export function readHealthReview(q: PersonQuery, o: HealthReviewInput): HealthReview {
  const against = o.against ?? { kind: 'before' }
  const spans = spansFor({ ...o, against })
  const rowKeys = q.sourceRowKeys()

  const catalogue = (metric: string): Reviewed => {
    const { aggs, unit, precision } = METRICS[metric]!
    return {
      compared: readComparison(q, { metric, agg: aggs[0]!, from: o.from, to: o.to, today: o.today, against }, rowKeys),
      unit, precision: metric === 'weight' ? 0 : precision, days: 1,
    }
  }
  const computed = (figure: Omit<ComputedFigure, 'today'>, format: Format): Reviewed =>
    ({ compared: compareComputed(spans, { ...figure, today: o.today }, rowKeys), ...format })

  /**
   * The first of these with an answer, so one kind is never set against another. Without any, the
   * refusal of the first with days in both periods, else of the first with days at all.
   */
  const firstOf = (metrics: readonly string[]): Reviewed => {
    const read: Reviewed[] = []
    for (const metric of metrics) {
      const own = catalogue(metric)
      if (own.compared.comparison.outcome !== 'not_enough') return own
      read.push(own)
    }
    return read.find((own) => own.compared.comparison.days.every((days) => days > 0)) ?? read.find(measured) ?? read[0]!
  }

  const addedUp = (
    { metric, direction, per, ...format }: { metric: string, direction: ComputedFigure['direction'], per?: 'week', unit: string, precision: number },
    parts: readonly string[],
  ): Reviewed => computed({
    metric, direction, runsThroughDay: true,
    days: (span) => {
      const read = parts.map((part) => q.series({ metric: part, agg: 'sum', ...span }).points)
      return { points: read.flat(), counting: sumOfDays(read.map((points, i) => points.filter(dayCounts(parts[i]!)))) }
    },
  }, { ...format, days: per === 'week' ? 7 : 1 })

  const variability = (): Reviewed => {
    const { metric, direction, unit, precision } = BEDTIME_VARIABILITY
    let nights: DailyPoint[] = []
    const { compared, ...format } = computed({
      metric, direction, runsThroughDay: false,
      days: (span) => {
        nights = q.series({ metric: 'sleep_bedtime_minutes', agg: 'last', from: shiftLocalDateClamped(span.from, -6), to: span.to }).points
        if (nights.length === 0) return { points: [], counting: [] }
        // Not from before the first night: a chosen period can lie centuries back.
        const first = nights[0]!.localDate
        const week = bedtimeVariability(new Map(nights.map((n) => [n.localDate, n.value])), { from: first > span.from ? first : span.from, to: span.to })
        let last = 0
        const counting = [...week].map(([localDate, value]) => {
          // The last night of the week says which device it was.
          while (last + 1 < nights.length && nights[last + 1]!.localDate <= localDate) last += 1
          return { ...nights[last]!, localDate, value }
        })
        return { points: counting, counting }
      },
    }, { unit, precision, days: 1 })
    // Judged on the days with a value, but a few nights without any are nights that were read.
    return { ...format, compared: { ...compared, points: nights } }
  }

  const activity = (): Reviewed[] => {
    const steps = catalogue('steps')
    const { compared, ...format } = computed({
      metric: 'workouts_per_week', direction: TYPE_COUNT_DIRECTION, runsThroughDay: true,
      days: (span) => {
        const counting = workoutDays(steps.compared.points, countedWorkoutsIn(q, span))
        return { points: counting, counting }
      },
    }, { unit: 'count', precision: 1, days: 7 })
    // A day without a workout is told by its steps, so without enough of those the workouts say nothing either.
    const comparison = steps.compared.comparison.outcome === 'not_enough'
      ? { ...steps.compared.comparison, metric: compared.comparison.metric }
      : compared.comparison
    const count = (days: readonly DailyPoint[]) => (days.length === 0 ? null : days.reduce((sum, day) => sum + day.value, 0))
    const workouts: Reviewed = {
      ...format, compared: { ...compared, comparison }, workouts: [count(compared.sides[0]), count(compared.sides[1])],
    }
    return [steps, addedUp({ ...ACTIVE_MINUTES, metric: 'active_minutes_per_week' }, ACTIVE_MINUTE_METRICS), addedUp(HARD_ZONE_MINUTES, HARD_ZONE_MINUTES.parts), workouts]
  }

  const figures: Record<ReviewArea, () => Reviewed[]> = {
    sleep: () => [...['sleep_asleep_minutes', 'sleep_deep_minutes', 'sleep_rem_minutes', 'sleep_efficiency'].map(catalogue), variability()],
    recovery: () => ['resting_heart_rate', 'daily_hrv'].map(catalogue),
    activity,
    fitness: () => [firstOf(VO2_METRICS)],
    body: () => ['weight', 'body_fat'].map(catalogue),
    vitals: () => [firstOf(BREATHING_METRICS), ...['daily_spo2', 'sleep_temperature'].map(catalogue)],
  }

  const review: HealthReview = {
    period: spans.now, against: spans.before,
    improved: [], worsened: [], changed: [], unclear: [], same: [], notEnough: [],
  }
  for (const area of REVIEW_AREAS.filter((one) => o.areas === undefined || o.areas.includes(one))) {
    for (const figure of figures[area]().filter(measured)) {
      const { comparison } = figure.compared
      if (comparison.outcome === 'not_enough') {
        review.notEnough.push({
          area, metric: comparison.metric, reason: comparison.reason!, days: comparison.days,
          ...(figure.workouts !== undefined && { workouts: figure.workouts }),
        })
      } else {
        review[comparison.outcome].push(printed(area, comparison, figure))
      }
    }
  }
  return review
}

/** Whether either period has a reading, also one that does not count. */
function measured({ compared: { points, spans } }: Reviewed): boolean {
  return points.some(({ localDate: d }) => [spans.now, spans.before].some((span) => d >= span.from && d <= span.to))
}

/** The page's sum of a day over several metrics, estimated when any part of it was. */
function sumOfDays(parts: readonly (readonly DailyPoint[])[]): DailyPoint[] {
  const byDate = new Map<string, DailyPoint[]>()
  for (const point of parts.flat()) byDate.set(point.localDate, [...(byDate.get(point.localDate) ?? []), point])
  return [...summed(parts.map((points) => new Map(points.map((p) => [p.localDate, p.value]))))].map(([localDate, value]) => {
    const own = byDate.get(localDate)!
    return { ...own[0]!, value, filled: own.some((p) => p.filled), basis: own.find((p) => p.basis !== null)?.basis ?? null }
  })
}

/**
 * Workouts a day: none on a day with steps and no workout, and nothing on one without either, which
 * says only that nothing was worn. A day's device is the one that counted its steps.
 */
function workoutDays(steps: readonly DailyPoint[], workouts: readonly { localDate: string, sourceId: string }[]): DailyPoint[] {
  const days = new Map(steps.map((p) => [p.localDate, { ...p, value: 0 }]))
  for (const { localDate, sourceId } of workouts) {
    const day = days.get(localDate)
      ?? { localDate, value: 0, coverage: null, source: sourceId, sourceMix: null, updatedAtMs: null, filled: false, basis: null }
    days.set(localDate, { ...day, value: day.value + 1 })
  }
  return [...days.values()]
}

/** Enough for any difference that could be a change. */
const MORE_DECIMALS = 3

/**
 * Rounded last: what counts as a change was decided on the exact values. Two values either side of a
 * half print a whole unit apart however close they are, so all three get more decimals for as long as
 * the printed difference is off by more than half of the real one. A 0 under `same` misleads nobody.
 */
function printed(area: ReviewArea, c: MetricComparison, { unit, precision, days }: Format): ReviewFigure {
  const to = (decimals: number) => {
    const now = rounded(c.now! * days, decimals)
    const before = rounded(c.before! * days, decimals)
    return { now, before, delta: rounded(now - before, decimals) }
  }
  const real = c.delta! * days
  const misstates = (delta: number) => Math.abs(delta - real) > Math.abs(real) / 2 && !(delta === 0 && c.outcome === 'same')
  let decimals = precision
  while (decimals < precision + MORE_DECIMALS && misstates(to(decimals).delta)) decimals += 1
  return {
    area, metric: c.metric, unit, ...to(decimals),
    size: c.size === null ? null : rounded(c.size, 1),
    basis: c.basis, days: c.days,
    ...(c.estimatedDays.some((n) => n > 0) && { estimatedDays: c.estimatedDays }),
    ...(c.device !== 'same' && { device: c.device }),
    ...(c.since !== null && { since: c.since }),
  }
}

/** As the routes round, less the minus of a -0. */
const rounded = (value: number, precision: number): number => Number(value.toFixed(precision)) + 0
