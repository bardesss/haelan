import { periodBounds } from '../query/periodBounds.ts'
import type { DateSpan } from '../query/periodBounds.ts'
import type { Dated } from './recordNear.ts'

/** A week or month added up. `days` counts the days that have a value. */
export interface PeriodSum extends DateSpan { value: number, days: number }

/**
 * Days added up to Monday-to-Sunday weeks or calendar months, oldest first. A period with missing
 * days counts with what it has, because a missing day can only make a sum too low. A period
 * without any day is left out rather than sent as 0.
 */
export function periodSumsOf(days: readonly Dated[], range: 'week' | 'month'): PeriodSum[] {
  const sums = new Map<string, PeriodSum>()
  for (const day of days) {
    const { from, to } = periodBounds(range, day.localDate)
    const sum = sums.get(from) ?? { from, to, value: 0, days: 0 }
    sum.value += day.value
    sum.days += 1
    sums.set(from, sum)
  }
  return [...sums.values()].sort((a, b) => (a.from < b.from ? -1 : 1))
}
