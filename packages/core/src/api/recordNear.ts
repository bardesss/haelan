import { yearEarlierDate } from '../query/periodBounds.ts'
import type { RecordMark } from './recordHistory.ts'

/**
 * What still happens beside an all-time record that hardly moves: the best of this year, and the
 * closest a later day or workout came. Both take the person's own today, and answer one of the
 * marks they were given, so whatever else a mark carries (a workout's id) comes along.
 */
export interface RecordExtras<M extends RecordMark> { yearBest: M | null, almost: M | null }

/**
 * The best of the calendar year `today` falls in, equal values the earlier first. Null when the
 * record itself is from that year, since it would only repeat it, and when the year has no value
 * above zero: a day without a floor is not a best.
 */
export function yearBestOf<M extends RecordMark>(
  marks: readonly M[], record: M, rule: { lower: boolean, today: string },
): M | null {
  const year = rule.today.slice(0, 4)
  if (record.localDate.slice(0, 4) >= year) return null
  let best: M | null = null
  for (const mark of marks) {
    if (mark.localDate.slice(0, 4) !== year || mark.value <= 0) continue
    const gain = best === null ? 0 : rule.lower ? best.value - mark.value : mark.value - best.value
    if (best === null || gain > 0 || (gain === 0 && mark.localDate < best.localDate)) best = mark
  }
  return best
}

/**
 * The closest value to the record since it was set: within 1% of it, at most 12 months before
 * `today`, equal differences the earlier first. An equal value is a tie, not a near miss. There is
 * no direction to pass: nothing later than a record is better than it.
 */
export function almostOf<M extends RecordMark>(marks: readonly M[], record: M, today: string): M | null {
  const since = yearEarlierDate(today)
  const offBy = (mark: M): number => Math.abs(mark.value - record.value)
  let closest: M | null = null
  for (const mark of marks) {
    if (mark.localDate <= record.localDate || mark.localDate < since) continue
    const off = offBy(mark)
    // Multiplied rather than divided, so exactly 1% is decided on whole numbers.
    if (off === 0 || 100 * off > record.value) continue
    if (closest === null || off < offBy(closest)
      || (off === offBy(closest) && mark.localDate < closest.localDate)) closest = mark
  }
  return closest
}
