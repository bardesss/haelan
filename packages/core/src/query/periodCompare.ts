import { shiftLocalDate } from '../derive/localDay.ts'
import { METRICS } from '../derive/metrics.ts'
import { MERGED_SOURCE, PROVIDER_SOURCE, ZONE_FORMULA_BASIS } from '../derive/rollup.ts'
import { NAP_METRICS } from '../derive/sleepMerge.ts'
import { ConfigError } from '../errors.ts'
import { VO2_METRICS, vo2TrendOf } from './activityPeriod.ts'
import { FLAT_SPREAD_EPSILON } from './baseline.ts'
import { BODY_STEP, bodyLineOf, changeBetween, changeOver } from './bodyLine.ts'
import type { BodyLine } from './bodyLine.ts'
import { ARCHIVE_START, bodyReadingsOf } from './bodyReadings.ts'
import { coverageIsMeaningful } from './coverageSignal.ts'
import { judge, sourcesOf } from './glance.ts'
import type { FigureDirection } from './glance.ts'
import type { CompareBasis, CompareOutcome, Insight, SuppressionReason } from './insights.ts'
import { datesIn, daysIn, minDate, spanBefore, yearEarlierDate } from './periodBounds.ts'
import type { DateSpan } from './periodBounds.ts'
import { blockMean, blockMinDays } from './periodFigure.ts'
import { dayCounts } from './periodRead.ts'
import { requireDate, requireRange } from './personQuery.ts'
import type { DailyPoint, PersonQuery } from './personQuery.ts'

/**
 * When two periods of a daily figure differ. The difference has to matter: `minSize` of the person's
 * own day-to-day spread. And it has to be more than ordinary swings: `factor` times what the means of
 * two such periods differ by when nothing changes. That goes by the last `swingDays` days or more: how
 * much one week differs from the next, or how far the weeks lie from the level around them when that
 * is larger, as it is for a figure that drifts.
 *
 * Measured on 2026-12-27 on made-up data, for periods next to each other. "Likeness" is how closely a day
 * follows the one before, from 0 to 1. Without a change in it, 1 to 4% of comparisons showed a false one
 * up to a likeness of 0.6. A slow swing of weeks can still show as a change: over 30 and 90 days in 5 and
 * 7% at 0.75, and in 12 and 21% at 0.9. Periods of 14 to 27 days that lie apart have too few weeks to see
 * one: 4 to 5% at 0.6, 8 to 10% at 0.75. By neighbouring weeks alone a factor of 2 gave 4 to 12% up to
 * 0.6, and 1.65, the Weight page's, 4 to 19%. The price is missing small real changes: up to 0.75, a shift
 * of half a spread is found in 29 to 75% of 90-day comparisons, 11 to 25% of 30-day ones and 1 to 5% of
 * 7-day ones. Most of the rest come out as `unclear`.
 */
export const COMPARE = { minSize: 0.3, factor: 2.5, minWeekDays: 5, swingDays: 182, minWeekPairs: 6 } as const

/** Under this many days in the two periods together, their spread says nothing. */
const MIN_SPREAD_DAYS = 4

/** How far decimals can leave a size of exactly `minSize` under it. */
const SIZE_TOLERANCE = 1e-9

export type { CompareOutcome }
/** Set with `not_enough` only. */
export type CompareReason = SuppressionReason | null

export interface Comparison {
  outcome: CompareOutcome
  reason: CompareReason
  basis: CompareBasis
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

  const swing = swingOf(values, o)
  const beyond = swing !== null && Math.abs(delta) > COMPARE.factor * swing * Math.sqrt(7 / later.days + 7 / earlier.days)
  return { ...result, outcome: beyond ? moved(delta, o.direction) : 'unclear', size }
}

function squaresIn(values: ReadonlyMap<string, number>, span: DateSpan, mean: number): number {
  return datesIn(span).reduce((sum, d) => {
    const value = values.get(d)
    return value === undefined ? sum : sum + (value - mean) ** 2
  }, 0)
}

/** How far one week's mean ordinarily lies from the person's level: by neighbouring weeks, or by a slower swing when that is larger. */
function swingOf(values: ReadonlyMap<string, number>, { now, before }: Spans): number | null {
  const from = minDate(before.from, shiftLocalDate(now.to, 1 - COMPARE.swingDays))
  const neighbours = weekSwingOf(values, { from, to: now.to })
  if (neighbours === null) return null
  // No stretch reaches over the change being asked about. The days between two periods that lie apart
  // are left out: a change among them would count as a swing.
  const slow = slowSwingOf(values, [now, before, { from, to: shiftLocalDate(before.from, -1) }])
  return Math.max(neighbours, slow ?? 0)
}

/** The mean of each whole week, counted back from the span's end and newest first; null for a week with too few days. */
function weekMeansOf(values: ReadonlyMap<string, number>, span: DateSpan): (number | null)[] {
  const dates = datesIn(span).reverse()
  return Array.from({ length: Math.floor(dates.length / 7) }, (_, i) => {
    const week = dates.slice(7 * i, 7 * i + 7).flatMap((d) => { const v = values.get(d); return v === undefined ? [] : [v] })
    return week.length < COMPARE.minWeekDays ? null : week.reduce((sum, v) => sum + v, 0) / week.length
  })
}

/**
 * How far the weeks lie from the mean of their own stretch. Where a figure drifts, neighbouring weeks
 * are alike and say too little about how far it goes.
 */
function slowSwingOf(values: ReadonlyMap<string, number>, stretches: DateSpan[]): number | null {
  let squares = 0
  let freedom = 0
  for (const stretch of stretches) {
    const means = weekMeansOf(values, stretch).filter((m) => m !== null)
    if (means.length < 2) continue
    const middle = means.reduce((sum, m) => sum + m, 0) / means.length
    squares += means.reduce((sum, m) => sum + (m - middle) ** 2, 0)
    freedom += means.length - 1
  }
  return freedom < COMPARE.minWeekPairs ? null : Math.sqrt(squares / freedom)
}

/** How far one week's mean lies from the level, judged by how much neighbouring weeks differ. Null with too few pairs of them. */
function weekSwingOf(values: ReadonlyMap<string, number>, span: DateSpan): number | null {
  const means = weekMeansOf(values, span)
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

/** What a period is set against: the one right before it, the same dates a year earlier, or one the caller chose. */
export type Against = { kind: 'before' } | { kind: 'year_earlier' } | { kind: 'chosen', from: string, to: string }

export interface MetricComparison extends Comparison {
  metric: string
  /** Of `days`, how many are an intraday average or estimated by the zone formula rather than measured. */
  estimatedDays: [now: number, before: number]
  /**
   * Whether one device is behind both figures: another one can look like a change in the person. That
   * is the device of most days for a mean of days, and of the reading itself for a latest reading or a
   * trend line, where `before` stands on the reading on `since` when that is set. `unknown` when
   * either side names none. One device is one row of the Sources page.
   */
  device: 'same' | 'different' | 'unknown'
}

export interface CompareInput {
  metric: string
  agg: string
  from: string
  to: string
  against?: Against
  source?: string
  /** The person's own day. Days after it are left out, and so is that day for a metric that is still adding up. */
  today?: string
}

/**
 * Whether the figure for a day is only complete once the day is over, which makes today's an undercount:
 * what adds up over it, and a count such as workouts. A night is over by morning, but a nap can still come.
 */
export const runsThroughDay = (metric: string): boolean =>
  ['sum', 'count'].includes(METRICS[metric]?.aggs[0] ?? '') && (!metric.startsWith('sleep_') || NAP_METRICS.has(metric))

/**
 * The two periods a question is about. Days after `today` go first, so a month still running is set
 * against as many days before it. Leaving out today itself is not done here: it differs per metric,
 * and all of them are compared with the same earlier dates.
 */
export function spansFor(o: { from: string, to: string, today?: string, against: Against }): Spans {
  requireRange(o.from, o.to)
  if (o.today !== undefined) {
    requireDate('today', o.today)
    if (o.from > o.today) throw new ConfigError(`the period starts after today: from '${o.from}', today '${o.today}'`)
  }
  const now = { from: o.from, to: o.today === undefined ? o.to : minDate(o.to, o.today) }
  const before = earlierSpan(now, o.against)
  // Said in terms of what was passed: a caller cannot look for a date worked out here in its own request.
  if (before.from < ARCHIVE_START) {
    const which = {
      before: 'the period of equal length immediately before it',
      year_earlier: 'the same period a year earlier',
      chosen: 'the chosen period',
    }[o.against.kind]
    throw new ConfigError(
      `from '${o.from}' to '${o.to}' spans ${daysIn(o)} days, and ${which}, which is what this compares against, `
      + 'starts before year 0001',
    )
  }
  if (before.to >= now.from) {
    const asked = `'${o.from}' to '${o.to}'`
    throw new ConfigError(o.against.kind === 'chosen'
      ? `the period to compare with has to end before the asked one starts: '${before.from}' to '${before.to}' against ${asked}. `
        + 'To compare with a later period, swap the two'
      : `a year earlier overlaps a period longer than a year, ${asked}: ask at most a year, or give a period of your own`)
  }
  return { now, before }
}

function earlierSpan(now: DateSpan, against: Against): DateSpan {
  switch (against.kind) {
    case 'before': return spanBefore(now)
    case 'year_earlier': return { from: yearEarlierDate(now.from), to: yearEarlierDate(now.to) }
    case 'chosen': {
      const { from, to } = against
      requireDate('the start of the period to compare with', from)
      requireDate('the end of the period to compare with', to)
      if (from > to) throw new ConfigError(`the period to compare with starts on '${from}', after its end '${to}'`)
      return { from, to }
    }
  }
}

/** Read off a scale now and then, so compared on the smoothed line. */
export const BODY_METRICS: ReadonlySet<string> = new Set(['weight', 'body_fat', 'lean_mass', 'body_water', 'bone_mass'])
const LATEST_METRICS: ReadonlySet<string> = new Set(VO2_METRICS)

const pointsIn = (points: readonly DailyPoint[], span: DateSpan): DailyPoint[] =>
  points.filter((p) => p.localDate >= span.from && p.localDate <= span.to)

const valuesOf = (points: readonly DailyPoint[]): Map<string, number> => new Map(points.map((p) => [p.localDate, p.value]))

/** A comparison with the days behind it. */
export interface Compared {
  comparison: MetricComparison
  spans: Spans
  /** Every day read, from the start of the swings on, also those that do not count. */
  points: DailyPoint[]
  /** The days of each period that count, the later one first. */
  sides: readonly [DailyPoint[], DailyPoint[]]
}

/** The two periods less today where that day is `running`, and the days to read for them and their swings. */
function countedSpans(asked: Spans, running: boolean): { spans: Spans, read: DateSpan } {
  const lastDay = running ? shiftLocalDate(asked.now.to, -1) : asked.now.to
  // A period of today alone keeps its date and has no day that counts.
  const now = lastDay < asked.now.from ? asked.now : { from: asked.now.from, to: lastDay }
  const from = minDate(asked.before.from, shiftLocalDate(now.to, 1 - COMPARE.swingDays))
  return { spans: { now, before: asked.before }, read: { from, to: lastDay } }
}

/** Of the days that count, how many are an intraday average or estimated by the zone formula. */
function estimatedDaysOf(sides: Compared['sides']): MetricComparison['estimatedDays'] {
  const estimated = (side: readonly DailyPoint[]): number => side.filter((p) => p.filled || p.basis === ZONE_FORMULA_BASIS).length
  return [estimated(sides[0]), estimated(sides[1])]
}

/** A figure with a value a day that is worked out from other reads. */
export interface ComputedFigure {
  metric: string
  direction: FigureDirection
  /** As the function of that name says for a metric. */
  runsThroughDay: boolean
  today?: string
  /** Its days over `span`: `counting` are those with a value, carrying the source and the marks of what it rests on. */
  days: (span: DateSpan) => { points: DailyPoint[], counting: DailyPoint[] }
}

/** `readComparison` for a computed figure, over the periods `spansFor` gave. */
export function compareComputed(asked: Spans, o: ComputedFigure, rowKeys: ReadonlyMap<string, string>): Compared {
  const { spans, read } = countedSpans(asked, o.runsThroughDay && o.today === asked.now.to)
  const { points, counting } = o.days(read)
  const sides = [pointsIn(counting, spans.now), pointsIn(counting, spans.before)] as const
  const judged = judgeDays(spans, points, counting, o.direction)
  return {
    comparison: { ...judged, metric: o.metric, estimatedDays: estimatedDaysOf(sides), device: deviceOf(...daysBehind(judged, sides), rowKeys) },
    spans, points, sides,
  }
}

const judgeDays = (spans: Spans, points: readonly DailyPoint[], counting: readonly DailyPoint[], direction: FigureDirection): Comparison =>
  judgeDaily({ ...spans, values: valuesOf(counting), read: new Set(points.map((p) => p.localDate)), direction })

/**
 * One metric over two periods, for PersonQuery.compare and comparePeriods. `points` is every day read
 * from the start of the swings on, also the barely observed ones, without the days left out. The
 * caller has checked the metric, its aggregate and the source. `rowKeys` are read when not given.
 */
export function readComparison(q: PersonQuery, o: CompareInput, rowKeys?: ReadonlyMap<string, string>): Compared {
  const { metric, agg, source, today } = o
  const asked = spansFor({ from: o.from, to: o.to, today, against: o.against ?? { kind: 'before' } })
  const { spans, read } = countedSpans(asked, today === asked.now.to && runsThroughDay(metric))
  const { points } = q.series({ metric, agg, ...read, source })
  const { counting, judged } = judgeMetric(q, o, spans, points, read.to)

  const sides = [pointsIn(counting, spans.now), pointsIn(counting, spans.before)] as const
  return {
    comparison: {
      ...judged, metric,
      estimatedDays: estimatedDaysOf(sides),
      // Neither the merged days nor Google's own summary is a device, so there the days have to say.
      device: source === undefined || source === MERGED_SOURCE || source === PROVIDER_SOURCE
        ? deviceOf(...daysBehind(judged, sides), rowKeys ?? q.sourceRowKeys())
        : 'same',
    },
    spans, points, sides,
  }
}

/** The metric's own rule, and the days of `points` it counted. */
function judgeMetric(
  q: PersonQuery, o: CompareInput, spans: Spans, points: DailyPoint[], lastDay: string,
): { counting: DailyPoint[], judged: Comparison } {
  const { metric, agg, source } = o
  const { unit, direction } = METRICS[metric]!
  if (BODY_METRICS.has(metric)) {
    const readings = bodyReadingsOf(q, { metric, agg, to: lastDay, source })
    return {
      counting: points.filter((p) => readings.has(p.localDate)),
      judged: judgeBody({ ...spans, line: bodyLineOf(readings), step: BODY_STEP[unit as keyof typeof BODY_STEP] }),
    }
  }
  if (LATEST_METRICS.has(metric)) {
    return { counting: points, judged: judgeLatest({ ...spans, values: valuesOf(points), direction }) }
  }
  const counting = points.filter(dayCounts(metric))
  return { counting, judged: judgeDays(spans, points, counting, direction) }
}

/** The days whose device counts: all of them for a mean, else the one reading `now` and `before` each stand on. */
function daysBehind(judged: Comparison, sides: Compared['sides']): Compared['sides'] {
  if (judged.basis === 'daily-mean') return sides
  const [later, earlier] = sides
  // A line that started again is compared with where it did so, in the later period.
  return [later.slice(-1), judged.since === null ? earlier.slice(-1) : later.filter((p) => p.localDate === judged.since)]
}

/** Whether the device behind most of these days is one and the same on both sides. */
function deviceOf(
  now: readonly DailyPoint[], before: readonly DailyPoint[], rowKeys: ReadonlyMap<string, string>,
): MetricComparison['device'] {
  const later = mainDevicesOf(now, rowKeys)
  const earlier = mainDevicesOf(before, rowKeys)
  if (later === null || earlier === null) return 'unknown'
  return later.some((device) => earlier.includes(device)) ? 'same' : 'different'
}

/**
 * The device that won the most days, more than one when they won equally many. A day is won by the
 * first source in its mix, which has the most hours. A source no longer in the table is a device of
 * its own. Null unless over half the days name a source: Google's own daily summary does not.
 */
function mainDevicesOf(points: readonly DailyPoint[], rowKeys: ReadonlyMap<string, string>): string[] | null {
  const days = new Map<string, number>()
  let named = 0
  for (const point of points) {
    const source = sourcesOf(point)[0]
    if (source === undefined) continue
    named += 1
    const device = rowKeys.get(source) ?? source
    days.set(device, (days.get(device) ?? 0) + 1)
  }
  if (named * 2 <= points.length) return null
  const most = Math.max(...days.values())
  return [...days].filter(([, count]) => count === most).map(([device]) => device)
}

/** `readComparison` in the shape comparePeriods has always answered. */
export function insightOf({ comparison: c, spans, points, sides }: Compared, today?: string): Insight {
  // Coverage is a fraction of the day's hours, so for a once-a-day metric it says nothing about quality.
  const coverage = (span: DateSpan): number | null => (coverageIsMeaningful(c.metric) ? meanCoverageOf(pointsIn(points, span)) : null)
  // Only a period of today alone still ends today for such a metric, and that day was left out.
  const nothingLeft = runsThroughDay(c.metric) && spans.now.to === today
  return {
    current: c.now, previous: c.before, delta: c.delta,
    basis: c.basis, outcome: c.outcome, size: c.size, since: c.since,
    currentDays: c.days[0], previousDays: c.days[1],
    currentFilledDays: filledOf(sides[0]), previousFilledDays: filledOf(sides[1]),
    currentFormulaDays: formulaOf(sides[0]), previousFormulaDays: formulaOf(sides[1]),
    periodDays: nothingLeft ? 0 : daysIn(spans.now),
    currentCoverage: coverage(spans.now), previousCoverage: coverage(spans.before),
    currentRange: spans.now, previousRange: spans.before,
    suppressed: c.outcome === 'not_enough', reason: c.reason,
    ...(c.device !== 'same' && c.outcome !== 'not_enough' && { device: c.device }),
  }
}

const filledOf = (days: readonly DailyPoint[]) => ({ filled: days.filter((p) => p.filled).length, of: days.length })
const formulaOf = (days: readonly DailyPoint[]) => ({ formula: days.filter((p) => p.basis === ZONE_FORMULA_BASIS).length, of: days.length })

/** Over the days that carry one: a null was never measured in hours, which is not a zero. */
function meanCoverageOf(points: readonly DailyPoint[]): number | null {
  const measured = points.flatMap((p) => (p.coverage === null ? [] : [p.coverage]))
  return measured.length === 0 ? null : measured.reduce((sum, c) => sum + c, 0) / measured.length
}
