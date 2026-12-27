import { baselinesOver } from './baseline.ts'
import { standingOf, toGlanceBaseline } from './glance.ts'
import type { GlanceBaseline, GlanceStanding } from './glance.ts'
import { highOf } from './periodFigure.ts'
import type { PeriodFigure, PeriodHigh, PeriodReason } from './periodFigure.ts'

/**
 * The pure half of the Health page's vitals check: how many vitals are outside their usual, per day
 * and over the period.
 *
 * Outside is above or below, the better side included. A vital with no standing is not judged, so it
 * is neither outside nor part of "of".
 */

/** Fewer judged vitals than this and a day has no count: a gap, not a zero. */
export const VITALS_MIN_JUDGED = 3

export interface VitalSeries {
  precision: number, values: ReadonlyMap<string, number>
  /**
   * The same vital measured another way, against its own usual: `takenOf` says on which days it is the
   * one counted. `notOn` holds the days the first was thrown out on.
   */
  otherwise?: { values: ReadonlyMap<string, number>, notOn: ReadonlyMap<string, unknown> }
}
export interface VitalsDay { localDate: string, outside: number, of: number }
export interface VitalsSummary { outside: number, of: number, reason: PeriodReason }
export type VitalsHigh = PeriodHigh & { of: number }

/** One vital on one day: rounded to its precision, and judged against that day's own daily usual. */
export interface VitalReading {
  value: number, standing: GlanceStanding | null
  /** Taken from `otherwise`. */
  other: boolean
}

/**
 * Which of a vital's two measurements a day counts: the first when it can be judged, else the second
 * when that one can. With neither judged the day keeps the value it has, the first before the second,
 * without a verdict. A first that was thrown out is replaced by nothing.
 */
export function takenOf<T extends { standing: GlanceStanding | null }>(first: T | null, second: () => T | null, thrownOut: boolean): T | null {
  if (thrownOut || (first !== null && first.standing !== null)) return first
  const other = second()
  return first === null || (other !== null && other.standing !== null) ? other : first
}

/** The reading a day counts for a vital, null when it has none. In memory, from the series alone. */
export function vitalReadingOn({ precision, values, otherwise }: VitalSeries, localDate: string): VitalReading | null {
  const round = (x: number) => Number(x.toFixed(precision))
  const from = (series: ReadonlyMap<string, number>, other: boolean): VitalReading | null => {
    const raw = series.get(localDate)
    if (raw === undefined) return null
    const value = round(raw)
    const band = toGlanceBaseline(baselinesOver(series, [localDate]).get(localDate) ?? null)
    return { value, standing: band === null ? null : standingOf(value, { ...band, low: round(band.low), high: round(band.high) }, false), other }
  }
  const first = from(values, false)
  return otherwise === undefined ? first : takenOf(first, () => from(otherwise.values, true), otherwise.notOn.has(localDate))
}

/**
 * The count for each of `dates` that has one, each vital judged against that day's own daily usual.
 * Value and band are rounded to the vital's precision first, so a day's count equals the number of
 * row dots drawn outside their band, but for a day whose reading is not the one its row draws
 * (HealthPeriodDay.breathing).
 */
export function vitalsDaysOf(series: readonly VitalSeries[], dates: readonly string[]): VitalsDay[] {
  return dates.flatMap((localDate) => {
    const judged = series.flatMap((vital) => vitalReadingOn(vital, localDate)?.standing ?? [])
    const of = judged.length
    const outside = judged.filter((standing) => standing !== 'within').length
    return of < VITALS_MIN_JUDGED ? [] : [{ localDate, outside, of }]
  })
}

/** The period's verdict over the vitals' own standings; `reason` says why when none is judged. */
export function vitalsSummaryOf(figures: readonly { standing: GlanceStanding | null, reason: PeriodReason }[]): VitalsSummary {
  const judged = figures.filter((f) => f.standing !== null)
  const outside = judged.filter((f) => f.standing !== 'within').length
  let reason: PeriodReason = null
  if (judged.length === 0) {
    reason = (['too-few-days', 'thin-usual'] as const).find((r) => figures.some((f) => f.reason === r)) ?? 'no-data'
  }
  return { outside, of: judged.length, reason }
}

/**
 * How far a skin temperature is from the middle of its usual, at its own precision: how the pages print
 * it. Null without a usual to stand on.
 */
export function deviationOf(value: number | null, usual: GlanceBaseline | null, precision: number): number | null {
  if (value === null || usual === null || usual.thin) return null
  // Adding 0 turns a -0 into 0.
  return Number((value - usual.center).toFixed(precision)) + 0
}

/** The same for a period's average, among its vitals. Null too where the average itself is not judged. */
export function skinDeviationOf(vitals: readonly PeriodFigure[]): number | null {
  const skin = vitals.find((f) => f.metric === 'sleep_temperature')
  return skin === undefined || skin.reason !== null ? null : deviationOf(skin.value, skin.usual, skin.precision)
}

/** The day with the most vitals outside, the first on a tie; null when no day had any outside. */
export function mostOutside(hero: PeriodFigure, days: readonly VitalsDay[]): VitalsHigh | null {
  const high = highOf(hero.daily)
  if (high === null || high.value === 0) return null
  const day = days.find((d) => d.localDate === high.localDate)
  return day === undefined ? null : { ...high, of: day.of }
}
