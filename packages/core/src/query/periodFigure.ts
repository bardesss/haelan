import type { Baseline } from './baseline.ts'
import { INSIGHT_MIN_DAY_FRACTION } from './insights.ts'
import { judge, standingOf, toGlanceBaseline } from './glance.ts'
import type { FigureDirection, GlanceBaseline, GlanceStanding, Judged } from './glance.ts'
import { usualOf } from './pageFigure.ts'
import { datesIn, daysIn, drawnByWeeks, earlierBlocks, isRolling, minDate, periodBounds, weeksIn } from './periodBounds.ts'
import type { DateSpan, PeriodRange } from './periodBounds.ts'

/**
 * The pure half of a period read on the overview pages: one figure for a week, month, three months or
 * year, or for the days back from one, judged against periods of its own length.
 *
 * The usual is made of period means, not of single days. A month's mean varies far less than a
 * night does, so a band drawn from nights would call an ordinary month unusual whenever it is
 * compared with the spread of single days. A year has no earlier years to speak of, so it is judged
 * against the previous year's four quarters, and twelve months against the four 90 days before them.
 *
 * `countsOf` runs twice: once here on full precision, and once more in the route after the points
 * are rounded for the wire, so the counts printed always agree with the dots the page draws.
 */

export interface PeriodWindow { unit: 'week' | 'month' | 'quarter' | 'year' | '7days' | '30days' | '90days', count: number, from: string, to: string }
export interface PeriodUsual extends GlanceBaseline { window: PeriodWindow, periods: number }
export interface DayCounts { within: number, above: number, below: number, unjudged: number }
export interface PeriodStripPoint {
  from: string, to: string
  value: number | null
  band: GlanceBaseline | null
  standing: GlanceStanding | null
  judged: Judged
  days: number
  /** How many of `days` rest on the intraday average rather than the device's own daily summary (the
   *  series read's `filled`): 1 on such a day, the count on a week with an average. Absent for none. */
  filledDays?: number
}
export type PeriodReason = 'no-data' | 'too-few-days' | 'thin-usual' | null
export interface PeriodFigure {
  metric: string, unit: string, precision: number, direction: FigureDirection
  /**
   * What the value and usual are an average of: a day, a week (seven days' worth), or the whole
   * period (the period's days' worth, a count the page prints as its total, "3 naps, 1 - 5 a month").
   */
  per: 'day' | 'week' | 'period'
  value: number | null
  total: number | null
  days: number
  usual: PeriodUsual | null
  /**
   * An additive figure's usual for its total: each earlier block's sum scaled to the period's length,
   * over the blocks the usual itself counts, so it is thin exactly when `usual` is. Null otherwise,
   * and null for a finished period with under 70% of its days carrying a value.
   */
  usualTotal: PeriodUsual | null
  /**
   * `total` against `usualTotal`, left unjudged while the period runs (a total so far is not a whole
   * period's) and when under 70% of its days carry a value (a sum shrinks with every day missing).
   */
  totalStanding: GlanceStanding | null
  totalJudged: Judged
  standing: GlanceStanding | null
  judged: Judged
  reason: PeriodReason
  counts: DayCounts
  daily: PeriodStripPoint[]
  weekly: PeriodStripPoint[] | null
}
export interface PeriodHigh { localDate: string, value: number, good: boolean }
export interface PeriodChange { from: string, to: string, value: number | null, delta: number | null }
export interface PeriodHeader { range: PeriodRange, from: string, to: string, today: string, periodDays: number, daysSoFar: number, partial: boolean }

export const PERIOD_MIN_PERIODS: Record<PeriodRange, number> = {
  week: 8, month: 8, '3months': 3, year: 3, '7days': 8, '30days': 8, '90days': 3, '12months': 3,
}
export const PERIOD_MIN_DAYS = 3

export interface PeriodFigureInput {
  metric: string, unit: string, precision: number, direction: FigureDirection
  range: PeriodRange, anchor: string
  lastDay: string
  values: ReadonlyMap<string, number>
  dailyBands: ReadonlyMap<string, Baseline | null>
  /** The dates of `values` filled from the intraday average; none for a figure that has no such days. */
  filled?: ReadonlySet<string>
  per?: 'day' | 'week' | 'period'
  additive: boolean
  /** False for a figure drawn without a strip: a year's 53 weeks each take a usual of their own to judge. */
  weekly?: boolean
}

/** The fewest of `days` dates that need a value before blockMean gives a mean: 70%. */
export const blockMinDays = (days: number): number => Math.ceil(days * INSIGHT_MIN_DAY_FRACTION)

/** The mean of the values in a span up to lastDay, or none under blockMinDays of its dates. */
export function blockMean(values: ReadonlyMap<string, number>, span: DateSpan, lastDay: string): { mean: number | null, days: number } {
  const to = minDate(span.to, lastDay)
  if (to < span.from) return { mean: null, days: 0 }
  const dates = datesIn({ from: span.from, to })
  const present = dates.flatMap((d) => { const v = values.get(d); return v === undefined ? [] : [v] })
  if (present.length === 0 || present.length < blockMinDays(dates.length)) return { mean: null, days: present.length }
  return { mean: present.reduce((s, v) => s + v, 0) / present.length, days: present.length }
}

/** The earlier blocks a usual was drawn from, as the page names them. */
export function windowOf(unit: PeriodWindow['unit'], blocks: readonly DateSpan[]): PeriodWindow {
  return { unit, count: blocks.length, from: blocks[0]!.from, to: blocks[blocks.length - 1]!.to }
}

export function periodUsual(values: ReadonlyMap<string, number>, range: PeriodRange, bounds: DateSpan, scale: number): PeriodUsual | null {
  const { unit, blocks } = earlierBlocks(range, bounds)
  // Earlier blocks are all finished, so nothing bounds them from above.
  const means = blocks.flatMap((b) => {
    const { mean } = blockMean(values, b, b.to)
    return mean === null ? [] : [mean * scale]
  })
  const usual = usualOf(means, PERIOD_MIN_PERIODS[range])
  if (usual === null) return null
  return { ...usual, window: windowOf(unit, blocks), periods: means.length }
}

/**
 * The usual of an additive figure's total: every earlier block the usual counts (70% of its days
 * with a value), its sum scaled to the period's length, as a workout type's count is scaled, so a
 * 31-day month is judged against months of 28 to 31 at the same rate. Thin by the usual's own rule.
 */
export function periodTotalUsual(values: ReadonlyMap<string, number>, range: PeriodRange, bounds: DateSpan): PeriodUsual | null {
  const { unit, blocks } = earlierBlocks(range, bounds)
  const sums = blocks.flatMap((b) => {
    const { mean, days } = blockMean(values, b, b.to)
    return mean === null ? [] : [mean * days * daysIn(bounds) / daysIn(b)]
  })
  const usual = usualOf(sums, PERIOD_MIN_PERIODS[range])
  if (usual === null) return null
  return { ...usual, window: windowOf(unit, blocks), periods: sums.length }
}

export function countsOf(daily: readonly PeriodStripPoint[]): DayCounts {
  const counts: DayCounts = { within: 0, above: 0, below: 0, unjudged: 0 }
  for (const p of daily) {
    if (p.value === null) continue
    if (p.standing === null) counts.unjudged += 1
    else counts[p.standing] += 1
  }
  return counts
}

export function highOf(daily: readonly PeriodStripPoint[]): PeriodHigh | null {
  let best: PeriodStripPoint | null = null
  for (const p of daily) if (p.value !== null && (best === null || p.value > best.value!)) best = p
  return best === null ? null : { localDate: best.from, value: best.value!, good: best.judged === 'better' }
}

/** The lowest day, in highOf's shape: the earliest on a tie, `good` when that day was judged better. */
export function lowOf(daily: readonly PeriodStripPoint[]): PeriodHigh | null {
  let worst: PeriodStripPoint | null = null
  for (const p of daily) if (p.value !== null && (worst === null || p.value < worst.value!)) worst = p
  return worst === null ? null : { localDate: worst.from, value: worst.value!, good: worst.judged === 'better' }
}

export function changeOf(
  values: ReadonlyMap<string, number>, span: DateSpan, current: number | null, lastDay: string, scale: number,
): PeriodChange {
  const { mean } = blockMean(values, span, lastDay)
  const value = mean === null ? null : mean * scale
  return { from: span.from, to: span.to, value, delta: current !== null && value !== null ? current - value : null }
}

const NONE_FILLED: ReadonlySet<string> = new Set()

export function periodFigureOf(input: PeriodFigureInput): PeriodFigure {
  const { range, values, lastDay, direction } = input
  const per = input.per ?? 'day'
  const filled = input.filled ?? NONE_FILLED
  const bounds = periodBounds(range, input.anchor)
  // A per-period figure is scaled to the whole period, running or not, so a running month's usual
  // and value are a whole month's worth; it is judged only once the month is over.
  const scale = per === 'week' ? 7 : per === 'period' ? daysIn(bounds) : 1
  // A week point is a week's worth: a per-period figure's week is its own period of a week.
  const weekScale = per === 'day' ? 1 : 7
  const end = minDate(bounds.to, lastDay)
  const running = end < bounds.to
  const dates = end < bounds.from ? [] : datesIn({ from: bounds.from, to: end })

  const present = dates.flatMap((d) => { const v = values.get(d); return v === undefined ? [] : [v] })
  const sum = present.reduce((s, v) => s + v, 0)
  const days = present.length
  const value = days === 0 ? null : (sum / days) * scale
  const usual = periodUsual(values, range, bounds, scale)
  const total = input.additive && days > 0 ? sum : null
  // A total is a sum, so it shrinks with every missing day: a finished period with under 70% of its
  // days carrying a value, the rule each earlier block in usualTotal was held to, has no usual for its
  // total, and the page falls back to the average's verdict. A running one keeps it for "so far".
  const covered = blockMean(values, bounds, lastDay).mean !== null
  const usualTotal = input.additive && (covered || running) ? periodTotalUsual(values, range, bounds) : null
  const totalStanding = standingOf(total, usualTotal, running)

  let standing: GlanceStanding | null = null
  let reason: PeriodReason
  // No data at all is named as such, even while the period runs; too few days is for a start with something in it.
  if (days === 0) reason = 'no-data'
  // A rolling window is never at its start: the days it lacks are missing, whether or not it still runs.
  else if ((running || isRolling(range)) && days < PERIOD_MIN_DAYS) reason = 'too-few-days'
  else {
    // A per-period figure is not judged while its period runs: its pace would be judged, and the
    // page prints the count so far, so a verdict could not agree with the number beside it.
    standing = standingOf(value, usual, per === 'period' && running)
    reason = usual === null || usual.thin ? 'thin-usual' : null
  }

  const point = (span: DateSpan, v: number | null, band: GlanceBaseline | null, n: number): PeriodStripPoint => {
    const st = standingOf(v, band, false)
    // Left off a point without a filled day, and off one without a value: there is nothing to qualify.
    const filledDays = v === null || filled.size === 0 ? 0 : datesIn(span).filter((d) => filled.has(d)).length
    return {
      from: span.from, to: span.to, value: v, band, standing: st, judged: judge(st, direction), days: n,
      ...(filledDays > 0 && { filledDays }),
    }
  }

  // A day point is that day's own value against that day's own band, never scaled: a per-week
  // figure's day dot reading seven times its minutes would misstate the day.
  const daily = dates.map((date) => {
    const v = values.get(date)
    return point({ from: date, to: date }, v ?? null, toGlanceBaseline(input.dailyBands.get(date) ?? null), v === undefined ? 0 : 1)
  })

  let weekly: PeriodStripPoint[] | null = null
  if (input.weekly !== false && drawnByWeeks(range)) {
    weekly = dates.length === 0 ? [] : weeksIn({ from: bounds.from, to: end }, range).map((week) => {
      const { mean, days: n } = blockMean(values, week, lastDay)
      // The full week holding the point, clipped or not, so earlierBlocks gives the twelve weeks before it.
      const own = isRolling(range)
        ? periodUsual(values, '7days', periodBounds('7days', week.to), weekScale)
        : periodUsual(values, 'week', periodBounds('week', week.from), weekScale)
      const band: GlanceBaseline | null = own === null ? null : { center: own.center, low: own.low, high: own.high, thin: own.thin }
      return point(week, mean === null ? null : mean * weekScale, band, n)
    })
  }

  return {
    metric: input.metric, unit: input.unit, precision: input.precision, direction, per,
    value, total, days, usual, usualTotal, totalStanding, totalJudged: judge(totalStanding, direction), standing,
    judged: judge(standing, direction), reason, counts: countsOf(daily), daily, weekly,
  }
}
