import { bodyLineOf } from './bodyLine.ts'
import type { DateSpan } from './periodBounds.ts'

/**
 * The trend of a daily series, computed rather than stored, for the reason M2d recorded about
 * baselines: a smoothed line over a series is a reading of the series, and storing it means a second
 * thing to rebuild whenever the series changes.
 *
 * Weight and body fat take the Weight page's line (bodyLine.ts), which smooths by the days between
 * readings, so the two never quote a different figure for one day. Every other metric takes `trendOf`.
 */

export interface TrendPoint {
  localDate: string
  value: number
}

/**
 * Below this many contributing readings a smoothed line is not a trend, it is the readings
 * themselves with extra steps. Three is the floor a two point line cannot claim a direction from,
 * matching the reasoning `baselineOf`'s thin flag already applies to a short history.
 */
export const TREND_MIN_POINTS = 3

// A week-ish span: short enough that a real change shows up within days, long enough that one
// noisy reading cannot swing the line back and forth. alpha = 2 / (span + 1) is the standard
// conversion from a span in periods to an exponential smoothing constant.
const SPAN_DAYS = 7
const ALPHA = 2 / (SPAN_DAYS + 1)

/**
 * An exponentially weighted moving average over a daily series, seeded by the first reading so
 * the smoothed line starts exactly where the data does rather than drifting in from an assumed
 * prior. Needs no window centred on the future, which is what makes the most recent point real
 * rather than provisional.
 *
 * A day with no reading is skipped rather than treated as zero, and is absent from the output
 * rather than appearing with an invented value: the day itself carried no measurement, and a
 * trend line has nothing to draw there.
 */
export function trendOf(points: readonly { localDate: string, value: number | null }[]): TrendPoint[] {
  const readings = points.filter(
    (point): point is { localDate: string, value: number } => point.value !== null,
  )
  if (readings.length < TREND_MIN_POINTS) return []

  const out: TrendPoint[] = []
  let smoothed = readings[0]!.value
  out.push({ localDate: readings[0]!.localDate, value: smoothed })
  for (let i = 1; i < readings.length; i += 1) {
    smoothed = ALPHA * readings[i]!.value + (1 - ALPHA) * smoothed
    out.push({ localDate: readings[i]!.localDate, value: smoothed })
  }
  return out
}

const SMOOTHED_BY_DAYS: ReadonlySet<string> = new Set(['weight', 'body_fat'])

export const smoothsByDays = (metric: string): boolean => SMOOTHED_BY_DAYS.has(metric)

/**
 * The part inside `span` of the line through every reading in `values`. With no minimum of readings,
 * as on the page: the line already holds the earlier ones, so a single day in a range is still smoothed.
 */
export function trendByDays(values: ReadonlyMap<string, number>, span: DateSpan): TrendPoint[] {
  return bodyLineOf(values).points
    .filter((point) => point.localDate >= span.from && point.localDate <= span.to)
    .map((point) => ({ localDate: point.localDate, value: point.line }))
}

/** The days in range the trend rests on: for weight and body fat not the ones it left out as excluded. */
export function daysBehindTrend<Day extends { localDate: string }>(
  metric: string, days: readonly Day[], trend: readonly TrendPoint[],
): readonly Day[] {
  if (!smoothsByDays(metric)) return days
  const smoothed = new Set(trend.map((point) => point.localDate))
  return days.filter((day) => smoothed.has(day.localDate))
}
