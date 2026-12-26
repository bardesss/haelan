// The Weight overview: the smoothed weight over a period (periodBounds.ts), whether it is changing, and how that compares with the person's own earlier periods. Computed on read from
// existing rows, as Health's. It calls no change good or bad.
import type { PersonQuery } from './personQuery.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { BODY_LINE, bodyLineOf, changeOver, lineAt } from './bodyLine.ts'
import type { BodyChange, BodyLine, LinePoint } from './bodyLine.ts'
import { bodyReadingsOf } from './bodyReadings.ts'
import { usualOf } from './pageFigure.ts'
import { drawnByWeeks, earlierBlocks, minDate, nextYearDate, periodBounds, yearEarlierDate } from './periodBounds.ts'
import type { DateSpan, PeriodRange } from './periodBounds.ts'
import { PERIOD_MIN_PERIODS, windowOf } from './periodFigure.ts'
import type { PeriodHeader, PeriodWindow } from './periodFigure.ts'
import { periodHeader } from './periodRead.ts'

export interface WeightPeriodInput { range: PeriodRange, anchor: string, today: string, source?: string }
/** `fat_mass` and `rest_mass` are worked out from weight and body fat; the others are what the scale sent. */
export type BodyMetric = 'weight' | 'body_fat' | 'fat_mass' | 'rest_mass' | ScaleMass
type ScaleMass = 'lean_mass' | 'body_water' | 'bone_mass'
export interface BodyFigure extends BodyChange {
  metric: BodyMetric, unit: 'grams' | 'percent'
  /** The last reading is over 30 days before the period's last day so far. */
  stale: boolean
  /** The period's own readings, oldest first. */
  points: LinePoint[]
}
export type ChangeStanding = 'within' | 'more' | 'less' | 'other'
export interface ChangeUsual { low: number, high: number, window: PeriodWindow, periods: number, standing: ChangeStanding | null }
export interface WeightMonth { month: string, mean: number }
/** `excludedBy` is the override that excluded the whole weigh-in, `bodyFatExcludedBy` the one that excluded its body fat alone. */
export interface WeightReading { localDate: string, weight: number | null, bodyFat: number | null, excludedBy: string | null, bodyFatExcludedBy: string | null }
export interface WeightPeriod {
  period: PeriodHeader
  /**
   * Whether any weight or body fat was read up to today, whichever period or source is asked for. An
   * excluded day counts too, with a source chosen only when that source has a reading on it.
   */
  measured: boolean
  weight: BodyFigure | null
  /** The changes over earlier periods of the same length: over as many days as this one has had while it runs, whole once it is over. */
  usual: ChangeUsual | null
  /** Why there is no usual; `year` on a year and on 12 months, `partial` when the change does not start at the period's start. */
  usualReason: 'thin' | 'partial' | 'year' | null
  /**
   * The line on the day a year before the last weigh-in, the change over the same days, and on the
   * ranges drawn by the day that period's points, under last year's dates. The line and the points
   * are as a chart draws them: without a 29 February, and the line measured in this year's days.
   */
  yearAgo: { line: number | null, change: number | null, points: LinePoint[] }
  /** The last weigh-in up to the period's last day so far, also from before the period. */
  last: { localDate: string, value: number } | null
  /**
   * Body fat, fat in grams, lean mass, body water and bone mass, in that order, those with readings.
   * Without a lean mass reading in the period the rest, the weight less the fat, takes its place.
   */
  parts: BodyFigure[]
  /** Every calendar month with a weigh-in up to today, oldest first, whichever period is asked for. */
  months: (WeightMonth & { readings: number })[]
  highest: WeightMonth | null
  lowest: WeightMonth | null
  /** Newest first. A day whose weight is excluded stays listed, without figures, for a chosen source only when it was weighed on then. */
  readings: WeightReading[]
  method: { smoothingDays: number, gapDays: number, swingDays: number, minSurprises: number, minMonthReadings: number }
}

type Values = ReadonlyMap<string, number>

/** The unit a change is printed in: 0.1 kg and 0.1 point. */
const STEP = { grams: 100, percent: 0.1 } as const
/** A month of one or two weigh-ins is a swing, not a high or a low. */
const MIN_MONTH_READINGS = 3

export function readWeightPeriod(q: PersonQuery, input: WeightPeriodInput): WeightPeriod {
  const { range, anchor, today, source } = input
  const bounds = periodBounds(range, anchor)
  const lastDay = minDate(today, bounds.to)
  const soFar = { from: bounds.from, to: lastDay }
  const period = periodHeader(range, bounds, today, lastDay)

  const read = (metric: 'weight' | 'body_fat' | ScaleMass, from?: string): Values => bodyReadingsOf(q, { metric, agg: 'last', to: today, source: from })
  const allWeights = read('weight', source)
  const weights = upTo(allWeights, lastDay)
  const allFat = read('body_fat', source)
  const fat = upTo(allFat, lastDay)
  // An exclusion is stored for the day, not the source, and derivation drops the day's rows, so only the samples say whose it was.
  const excludedOf = (metric: 'weight' | 'body_fat'): Map<string, string> => {
    const excluded = q.exclusionsOf(metric)
    if (source === undefined) return excluded
    const days = q.sampledDays({ metric, source, days: [...excluded.keys()] })
    return new Map([...excluded].filter(([localDate]) => days.has(localDate)))
  }
  const excludedWeights = excludedOf('weight')
  const excludedFat = excludedOf('body_fat')
  const excludedDays = [...excludedWeights.keys(), ...excludedFat.keys()]
  // A chosen source without any says nothing about the archive, so only then are the merged days looked up.
  const measured = allWeights.size > 0 || allFat.size > 0 || excludedDays.some((d) => d <= today)
    || (source !== undefined && (read('weight').size > 0 || read('body_fat').size > 0))

  const line = bodyLineOf(weights)
  const weight = figureOf('weight', 'grams', line, soFar)
  const scaleMass = (metric: ScaleMass) => figureOf(metric, 'grams', bodyLineOf(upTo(read(metric, source), lastDay)), soFar)
  const months = monthsOf(allWeights)
  const finished = months.filter((m) => m.month < today.slice(0, 7) && m.readings >= MIN_MONTH_READINGS)

  return {
    period,
    measured,
    weight,
    ...usualChange(line, weight, range, bounds, period),
    yearAgo: yearAgoOf(line, weight, range, bounds, lastDay),
    last: lastOf(weights),
    parts: withScaleMasses(partsOf(weights, fat, weight, soFar), scaleMass('lean_mass'), [scaleMass('body_water'), scaleMass('bone_mass')]),
    months,
    highest: extreme(finished, (a, b) => a > b),
    lowest: extreme(finished, (a, b) => a < b),
    readings: readingsOf(weights, fat, excludedWeights, excludedFat, soFar),
    method: {
      smoothingDays: BODY_LINE.smoothingDays, gapDays: BODY_LINE.gapDays,
      swingDays: BODY_LINE.swingDays, minSurprises: BODY_LINE.minSurprises,
      minMonthReadings: MIN_MONTH_READINGS,
    },
  }
}

/**
 * Where a change stands against the usual ones. `other` is the opposite way from every usual change,
 * where a usual reaching exactly to zero counts as one-sided; `less` is the same way but smaller.
 * A usual of exactly zero has no side to be opposite to, so any change against it is `more`.
 */
export function standingOfChange(change: number, low: number, high: number): ChangeStanding {
  if (low <= change && change <= high) return 'within'
  if (low === 0 && high === 0) return 'more'
  if ((change < 0 && low >= 0) || (change > 0 && high <= 0)) return 'other'
  if ((0 < change && change < low) || (high < change && change < 0)) return 'less'
  return 'more'
}

const upTo = (values: Values, lastDay: string): Values => new Map([...values].filter(([localDate]) => localDate <= lastDay))

/** Whether the line no longer reaches `day` from a reading on `localDate`. */
const outOfReach = (localDate: string, day: string): boolean => localDate < shiftLocalDate(day, -BODY_LINE.gapDays)

function lastOf(values: Values): { localDate: string, value: number } | null {
  const last = [...values].at(-1)
  return last === undefined ? null : { localDate: last[0], value: last[1] }
}

/** The span's points without the weights and surprises only the line's own arithmetic needs. */
function pointsIn(line: BodyLine, span: DateSpan): LinePoint[] {
  return line.points
    .filter((p) => p.localDate >= span.from && p.localDate <= span.to)
    .map(({ localDate, reading, line: value, restart }) => ({ localDate, reading, line: value, restart }))
}

function figureOf(metric: BodyMetric, unit: BodyFigure['unit'], line: BodyLine, soFar: DateSpan): BodyFigure | null {
  const change = changeOver(line, soFar, STEP[unit])
  if (change === null) return null
  return { metric, unit, ...change, stale: outOfReach(change.lastDate, soFar.to), points: pointsIn(line, soFar) }
}

function usualChange(
  line: BodyLine, weight: BodyFigure | null, range: PeriodRange, bounds: DateSpan, period: PeriodHeader,
): Pick<WeightPeriod, 'usual' | 'usualReason'> {
  if (weight === null) return { usual: null, usualReason: null }
  // One earlier year has no spread, and a quarter's change says nothing about a year's.
  if (range === 'year' || range === '12months') return { usual: null, usualReason: 'year' }
  if (weight.since !== null) return { usual: null, usualReason: 'partial' }

  const { unit, blocks } = earlierBlocks(range, bounds)
  const changes = blocks.flatMap(({ from, to }) => {
    // A running period is compared over the days it has had; a finished one with whole blocks, whatever their length.
    const end = period.partial ? minDate(to, shiftLocalDate(from, period.daysSoFar - 1)) : to
    const block = changeOver(line, { from, to: end }, STEP.grams)
    return block === null || block.change === null || block.since !== null ? [] : [block.change]
  })
  const usual = usualOf(changes, PERIOD_MIN_PERIODS[range])
  if (usual === null || usual.thin) return { usual: null, usualReason: 'thin' }

  const { low, high } = usual
  // Without a direction the change is noise or unknown, and neither may be called unusual.
  const moving = weight.change !== null && (weight.direction === 'up' || weight.direction === 'down')
  const standing = moving ? standingOfChange(weight.change!, low, high) : null
  return { usual: { low, high, window: windowOf(unit, blocks), periods: changes.length, standing }, usualReason: null }
}

function yearAgoOf(
  line: BodyLine, weight: BodyFigure | null, range: PeriodRange, bounds: DateSpan, lastDay: string,
): WeightPeriod['yearAgo'] {
  // Last year has no 29 February to start on, and its 28th belongs to the day before this period.
  const from = shiftLocalDate(yearEarlierDate(bounds.from), bounds.from.endsWith('-02-29') ? 1 : 0)
  const change = changeOver(line, { from, to: yearEarlierDate(lastDay) }, STEP.grams)
  // The chart puts last year on this year's dates, and the year after a leap year has no 29 February.
  const drawn = withoutLeapDays(line)
  const points = drawnByWeeks(range) ? [] : pointsIn(drawn, { from, to: yearEarlierDate(bounds.to) })
  return {
    // There and back turns a last weigh-in on 29 February into the 28th and leaves every other date as it is.
    line: weight === null ? null : lineAt(onNextYear(drawn), nextYearDate(yearEarlierDate(weight.lastDate))),
    change: change === null || change.since !== null ? null : change.change,
    points,
  }
}

/** The line with its values as smoothed, less any 29 February. A restart on one moves to the next point. */
function withoutLeapDays(line: BodyLine): BodyLine {
  let restart = false
  const points = line.points.flatMap((point) => {
    if (point.localDate.endsWith('-02-29')) {
      restart ||= point.restart
      return []
    }
    const kept = restart ? { ...point, restart } : point
    restart = false
    return [kept]
  })
  return { points }
}

/** The points where a chart puts them, so the days between two are this year's. */
const onNextYear = (line: BodyLine): BodyLine => ({ points: line.points.map((p) => ({ ...p, localDate: nextYearDate(p.localDate) })) })

function partsOf(weights: Values, fat: Values, weight: BodyFigure | null, soFar: DateSpan): BodyFigure[] {
  const percent = figureOf('body_fat', 'percent', bodyLineOf(fat), soFar)
  if (percent === null) return []
  if (weight === null) return [percent]

  const fatGrams = new Map([...weights].flatMap(([localDate, grams]) => {
    const share = fat.get(localDate)
    return share === undefined ? [] : [[localDate, grams * share / 100] as const]
  }))
  const restGrams = new Map([...fatGrams].map(([localDate, grams]) => [localDate, weights.get(localDate)! - grams]))
  const fatMass = figureOf('fat_mass', 'grams', bodyLineOf(fatGrams), soFar)
  const rest = figureOf('rest_mass', 'grams', bodyLineOf(restGrams), soFar)
  // Judged by the last day with both readings: an older fat figure is never set against today's weight.
  if (fatMass === null || rest === null || outOfReach(fatMass.lastDate, weight.lastDate)) return [percent]
  // Its own line covers only days with both readings; the printed parts have to add up to the weight.
  return [percent, fatMass, { ...rest, value: weight.value - fatMass.value }]
}

/** The rest is only what is known without a lean mass, so the scale's own figure replaces it. */
function withScaleMasses(parts: BodyFigure[], lean: BodyFigure | null, others: (BodyFigure | null)[]): BodyFigure[] {
  const kept = lean === null ? parts : parts.filter((part) => part.metric !== 'rest_mass')
  return [...kept, lean, ...others].filter((part) => part !== null)
}

function monthsOf(weights: Values): WeightPeriod['months'] {
  const byMonth = new Map<string, number[]>()
  for (const [localDate, value] of weights) {
    const month = localDate.slice(0, 7)
    const values = byMonth.get(month)
    if (values === undefined) byMonth.set(month, [value])
    else values.push(value)
  }
  return [...byMonth].map(([month, values]) => ({
    month, mean: values.reduce((sum, v) => sum + v, 0) / values.length, readings: values.length,
  }))
}

/** The month no other beats, the most recent on a tie. */
function extreme(months: WeightPeriod['months'], beats: (a: number, b: number) => boolean): WeightMonth | null {
  let best: WeightMonth | null = null
  for (const { month, mean } of months) if (best === null || !beats(best.mean, mean)) best = { month, mean }
  return best
}

// A day with nothing but an excluded body fat is no weigh-in, so it is not listed.
function readingsOf(weights: Values, fat: Values, excluded: ReadonlyMap<string, string>, excludedFat: ReadonlyMap<string, string>, soFar: DateSpan): WeightReading[] {
  const dates = new Set([...weights.keys(), ...fat.keys(), ...excluded.keys()])
  return [...dates]
    .filter((d) => d >= soFar.from && d <= soFar.to)
    .sort((a, b) => (a < b ? 1 : -1))
    .map((localDate) => ({
      localDate, weight: weights.get(localDate) ?? null, bodyFat: fat.get(localDate) ?? null, excludedBy: excluded.get(localDate) ?? null,
      bodyFatExcludedBy: excludedFat.get(localDate) ?? null,
    }))
}
