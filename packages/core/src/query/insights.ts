/**
 * What a comparison of two periods answers, and how much of a period has to be there for one.
 * periodCompare.ts does the comparing.
 *
 * The master design is explicit that an insight computed over missing days is a fabricated
 * number and that fabricated numbers are worse than a blank card. So a delta is reported only
 * when the days can stand behind it, and nulls with a reason when they cannot.
 *
 * Imports nothing: the web bundle reaches this file through baseline.ts.
 */

/** How much of a period must carry a value at all. Five days of seven clears it. */
export const INSIGHT_MIN_DAY_FRACTION = 0.7

/** How well observed a day of a continuously measured metric must be to count. */
export const INSIGHT_MIN_COVERAGE = 0.5

/** `thin-coverage`: enough days have a reading, but too many were barely observed. */
export type SuppressionReason = 'thin-days' | 'thin-coverage' | 'few-readings'

/** `unclear`: too large to call the same, and not shown to be a change. `changed`: neither way is better. */
export type CompareOutcome = 'improved' | 'worsened' | 'changed' | 'unclear' | 'same' | 'not_enough'

export type CompareBasis = 'daily-mean' | 'trend-line' | 'latest-reading'

/** An inclusive range of local dates. */
export interface DateRange {
  from: string
  to: string
}

export interface Insight {
  current: number | null
  previous: number | null
  delta: number | null
  /** What `current` and `previous` are: a mean of days, the smoothed line at each period's end, or its last reading. */
  basis: CompareBasis
  outcome: CompareOutcome
  /** The difference in units of the person's day-to-day spread; null without one, and for anything but a daily mean. */
  size: number | null
  /** Where the change of a trend line starts, when a long gap made it start again. */
  since: string | null
  /** The days that count, so not the barely observed ones; for a now-and-then figure, its readings. */
  currentDays: number
  previousDays: number
  /** How many of those days are an intraday average, not the device's own daily figure. */
  currentFilledDays: { filled: number, of: number }
  previousFilledDays: { filled: number, of: number }
  /** How many of those days were estimated from age and resting heart rate by the zone formula. */
  currentFormulaDays: { formula: number, of: number }
  previousFormulaDays: { formula: number, of: number }
  /** The length of the asked period, without the days that were left out. `previousRange` says the other's. */
  periodDays: number
  /**
   * Mean coverage over every day read that carries one, also the ones too low to count, which section 11 requires a finding to be
   * reported with. Null where none of the days could be judged on coverage at all, which is
   * not a zero: it means the question does not apply to this metric.
   */
  currentCoverage: number | null
  previousCoverage: number | null
  /** The two ranges compared, so no caller has to work out "the period before this one" again. */
  currentRange: DateRange
  previousRange: DateRange
  /** `outcome` is `not_enough`. */
  suppressed: boolean
  reason: SuppressionReason | null
  /**
   * `different`: another device is behind `current` than behind `previous`, which can look like a
   * change in the person. For a mean of days that is the one that supplied most of them; for a latest
   * reading or a trend line the one of the last reading, or of the reading on `since` where `previous`
   * starts there. `unknown`: too few days, or not that reading, say which. Absent when it is the same
   * one, and on a refusal.
   */
  device?: 'different' | 'unknown'
}
