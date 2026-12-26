import { baselinesOver } from './baseline.ts'
import { standingOf, toGlanceBaseline } from './glance.ts'
import type { GlanceStanding } from './glance.ts'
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
   * The same vital measured another way, counted on the days `values` has nothing for, against its own
   * usual. Not on the days `notOn` has: there the first was thrown out, and the count leaves the day alone.
   */
  otherwise?: { values: ReadonlyMap<string, number>, notOn: ReadonlyMap<string, unknown> }
}
export interface VitalsDay { localDate: string, outside: number, of: number }
export interface VitalsSummary { outside: number, of: number, reason: PeriodReason }
export type VitalsHigh = PeriodHigh & { of: number }

/**
 * The count for each of `dates` that has one, each vital judged against that day's own daily usual.
 * Value and band are rounded to the vital's precision first, so a day's count equals the number of
 * row dots drawn outside their band, but for a day counted by `otherwise`, which has no dot.
 */
export function vitalsDaysOf(series: readonly VitalSeries[], dates: readonly string[]): VitalsDay[] {
  const judged = series.flatMap(({ precision, values, otherwise }) => {
    const main = { precision, values, bands: baselinesOver(values, dates) }
    if (otherwise === undefined) return [main]
    // Banded on its own days only, so a day with both is counted once.
    const own = dates.filter((date) => !values.has(date) && !otherwise.notOn.has(date))
    return [main, { precision, values: otherwise.values, bands: baselinesOver(otherwise.values, own) }]
  })
  return dates.flatMap((localDate) => {
    let outside = 0
    let of = 0
    for (const { precision, values, bands } of judged) {
      const round = (x: number) => Number(x.toFixed(precision))
      const value = values.get(localDate)
      const band = toGlanceBaseline(bands.get(localDate) ?? null)
      if (value === undefined || band === null) continue
      const standing = standingOf(round(value), { ...band, low: round(band.low), high: round(band.high) }, false)
      if (standing === null) continue
      of += 1
      if (standing !== 'within') outside += 1
    }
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

/** The day with the most vitals outside, the first on a tie; null when no day had any outside. */
export function mostOutside(hero: PeriodFigure, days: readonly VitalsDay[]): VitalsHigh | null {
  const high = highOf(hero.daily)
  if (high === null || high.value === 0) return null
  const day = days.find((d) => d.localDate === high.localDate)
  return day === undefined ? null : { ...high, of: day.of }
}
