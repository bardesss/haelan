import { periodBounds } from '../query/periodBounds.ts'
import type { DateSpan } from '../query/periodBounds.ts'
import type { RecordMark } from './recordHistory.ts'

/** A week or month added up. `days` counts the days that have a value. */
export interface PeriodSum extends DateSpan { value: number, days: number }

/**
 * Days added up to Monday-to-Sunday weeks or calendar months, oldest first. A period with missing
 * days counts with what it has, because a missing day can only make a sum too low. A period
 * without any day is left out rather than sent as 0.
 */
export function periodSumsOf(days: readonly RecordMark[], range: 'week' | 'month'): PeriodSum[] {
  const sums = new Map<string, PeriodSum>()
  let sum: PeriodSum | undefined
  for (const day of days) {
    // Days mostly arrive in order, so the period of the day before usually holds this one too, and
    // its bounds are worked out once instead of for each of its days.
    if (sum === undefined || day.localDate < sum.from || day.localDate > sum.to) {
      const { from, to } = periodBounds(range, day.localDate)
      sum = sums.get(from) ?? { from, to, value: 0, days: 0 }
      sums.set(from, sum)
    }
    sum.value += day.value
    sum.days += 1
  }
  return [...sums.values()].sort((a, b) => (a.from < b.from ? -1 : 1))
}
