import { shiftLocalDate } from '../derive/localDay.ts'
import { vo2TrendOf } from './activityPeriod.ts'
import { FLAT_SPREAD_EPSILON } from './baseline.ts'
import { changeBetween, changeOver } from './bodyLine.ts'
import type { BodyLine } from './bodyLine.ts'
import { judge } from './glance.ts'
import type { FigureDirection } from './glance.ts'
import { datesIn, daysIn, minDate } from './periodBounds.ts'
import type { DateSpan } from './periodBounds.ts'
import { blockMean, blockMinDays } from './periodFigure.ts'

/**
 * When two periods of a daily figure differ. The difference has to matter: `minSize` of the person's
 * own day-to-day spread. And it has to be more than ordinary swings: `factor` times what the means of
 * two such periods differ by when nothing changes, going by how much one week differs from the next
 * over the last `swingDays` days or more.
 *
 * Measured on 2026-12-27 on made-up data. Without a change in it, 2.5 raised a false one in 1 to 4% of
 * comparisons, 2 in 5 to 10%, and 1.65, the Weight page's, in 9 to 18%. A review holds about 16
 * figures, so 10% would mean one or two false changes in each. 2.5 goes up to 7% over 90 days for a
 * figure whose days closely follow the day before. The price is missing small real changes in short
 * periods: a shift of half a spread is found in 39 to 76% of 90-day comparisons, 16 to 32% of 30-day
 * ones and 2 to 5% of 7-day ones. Most of the rest come out as `unclear`, or as `same` when the
 * difference happened to be small.
 */
export const COMPARE = { minSize: 0.3, factor: 2.5, minWeekDays: 5, swingDays: 182, minWeekPairs: 6 } as const

/** Under this many days in the two periods together, their spread says nothing. */
const MIN_SPREAD_DAYS = 4

/** How far decimals can leave a size of exactly `minSize` under it. */
const SIZE_TOLERANCE = 1e-9

/** `unclear`: too large to call the same, and not shown to be a change. `changed`: neither way is better. */
export type CompareOutcome = 'improved' | 'worsened' | 'changed' | 'unclear' | 'same' | 'not_enough'
/** Set with `not_enough` only. `thin-coverage`: enough days have a reading, but too many were barely observed. */
export type CompareReason = 'thin-days' | 'thin-coverage' | 'few-readings' | null

export interface Comparison {
  outcome: CompareOutcome
  reason: CompareReason
  basis: 'daily-mean' | 'trend-line' | 'latest-reading'
  now: number | null
  before: number | null
  delta: number | null
  /** The difference in units of the day-to-day spread; null without a spread, and for anything but a daily mean. */
  size: number | null
  /** The days that count in each period, or its readings for a now-and-then figure. Given with a refusal too. */
  days: [now: number, before: number]
  /** The first reading after a long gap, where a trend line starts again and the change with it. */
  since: string | null
}

/** Two periods that do not overlap: `before` ends ahead of `now`. */
export interface Spans { now: DateSpan, before: DateSpan }

const refusal = (basis: Comparison['basis'], reason: CompareReason, days: Comparison['days']): Comparison =>
  ({ outcome: 'not_enough', reason, basis, now: null, before: null, delta: null, size: null, days, since: null })

function moved(delta: number, direction: FigureDirection): CompareOutcome {
  const judged = judge(delta > 0 ? 'above' : 'below', direction)
  return judged === null ? 'changed' : judged === 'better' ? 'improved' : 'worsened'
}

const readingsIn = (dates: Iterable<string>, span: DateSpan): string[] =>
  [...dates].filter((d) => d >= span.from && d <= span.to)

/** A figure with a value a day. `values` holds the days that count, `read` every day with a reading, also a barely observed one. */
export function judgeDaily(o: Spans & {
  /** From the earlier period's start or `swingDays` up to the later one's end, whichever is first. */
  values: ReadonlyMap<string, number>
  read: ReadonlySet<string>
  direction: FigureDirection
}): Comparison {
  const { now, before, values } = o
  const later = blockMean(values, now, now.to)
  const earlier = blockMean(values, before, before.to)
  const days: Comparison['days'] = [later.days, earlier.days]
  if (later.mean === null || earlier.mean === null) {
    const thinDays = (span: DateSpan, mean: number | null): boolean =>
      mean === null && readingsIn(o.read, span).length < blockMinDays(daysIn(span))
    const thin = thinDays(now, later.mean) || thinDays(before, earlier.mean)
    return refusal('daily-mean', thin ? 'thin-days' : 'thin-coverage', days)
  }

  const delta = later.mean - earlier.mean
  const result = { reason: null, basis: 'daily-mean', now: later.mean, before: earlier.mean, delta, days, since: null } as const
  const count = later.days + earlier.days
  if (count < MIN_SPREAD_DAYS) return { ...result, outcome: 'unclear', size: null }

  const spread = Math.sqrt((squaresIn(values, now, later.mean) + squaresIn(values, before, earlier.mean)) / (count - 2))
  // A figure that never varied has no swings to weigh a difference against.
  if (spread < FLAT_SPREAD_EPSILON) {
    return { ...result, outcome: Math.abs(delta) < FLAT_SPREAD_EPSILON ? 'same' : 'unclear', size: null }
  }
  const size = delta / spread
  if (Math.abs(size) < COMPARE.minSize - SIZE_TOLERANCE) return { ...result, outcome: 'same', size }

  const swing = weekSwingOf(values, { from: minDate(before.from, shiftLocalDate(now.to, 1 - COMPARE.swingDays)), to: now.to })
  const beyond = swing !== null && Math.abs(delta) > COMPARE.factor * swing * Math.sqrt(7 / later.days + 7 / earlier.days)
  return { ...result, outcome: beyond ? moved(delta, o.direction) : 'unclear', size }
}

function squaresIn(values: ReadonlyMap<string, number>, span: DateSpan, mean: number): number {
  return datesIn(span).reduce((sum, d) => {
    const value = values.get(d)
    return value === undefined ? sum : sum + (value - mean) ** 2
  }, 0)
}

/** How much one week's mean differs from another's, from neighbouring weeks: whole ones, counted back from the span's end. */
function weekSwingOf(values: ReadonlyMap<string, number>, span: DateSpan): number | null {
  const dates = datesIn(span).reverse()
  const means = Array.from({ length: Math.floor(dates.length / 7) }, (_, i) => {
    const week = dates.slice(7 * i, 7 * i + 7).flatMap((d) => { const v = values.get(d); return v === undefined ? [] : [v] })
    return week.length < COMPARE.minWeekDays ? null : week.reduce((sum, v) => sum + v, 0) / week.length
  })
  const squares = means.slice(1).flatMap((mean, i) => {
    const next = means[i]!
    return mean === null || next === null ? [] : [(next - mean) ** 2]
  })
  if (squares.length < COMPARE.minWeekPairs) return null
  // Two means that swing alike differ by twice the variance of one.
  return Math.sqrt(squares.reduce((sum, s) => sum + s, 0) / squares.length / 2)
}

/** Weight and what a scale adds to it, on the smoothed line. Never better or worse. `step` is the printed unit, of BODY_STEP. */
export function judgeBody(o: Spans & { line: BodyLine, step: number }): Comparison {
  const { now, before, line, step } = o
  const dates = line.points.map((p) => p.localDate)
  const days: Comparison['days'] = [readingsIn(dates, now).length, readingsIn(dates, before).length]
  if (days[0] === 0 || days[1] === 0) return refusal('trend-line', 'few-readings', days)

  // Periods apart ask as many readings of the later one as the Weight page does. Where the two adjoin
  // the answer is that page's own, so they never print different numbers.
  const own = changeOver(line, now, step)
  const adjoining = shiftLocalDate(before.to, 1) === now.from
  const found = own === null || own.change === null || adjoining ? own : changeBetween(line, before.to, now.to, step)
  if (found === null || found.change === null) {
    return { ...refusal('trend-line', 'few-readings', days), since: found?.since ?? null }
  }
  return {
    outcome: found.direction === null ? 'unclear' : found.direction === 'steady' ? 'same' : 'changed',
    reason: null, basis: 'trend-line',
    now: found.value, before: found.value - found.change, delta: found.change, size: null, days, since: found.since,
  }
}

/** VO2 max: the last reading of each period, by the Activity page's rule for its trend. */
export function judgeLatest(o: Spans & { values: ReadonlyMap<string, number>, direction: FigureDirection }): Comparison {
  const later = readingsIn(o.values.keys(), o.now).sort()
  const earlier = readingsIn(o.values.keys(), o.before).sort()
  const days: Comparison['days'] = [later.length, earlier.length]
  if (later.length === 0 || earlier.length === 0) return refusal('latest-reading', 'few-readings', days)

  const now = o.values.get(later.at(-1)!)!
  const before = o.values.get(earlier.at(-1)!)!
  const delta = now - before
  const outcome = vo2TrendOf(now, before) === 'steady' ? 'same' : moved(delta, o.direction)
  return { outcome, reason: null, basis: 'latest-reading', now, before, delta, size: null, days, since: null }
}
