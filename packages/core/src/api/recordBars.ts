/** Every day, week or month as a thin bar, joined with its neighbours when there are more than fit. */
export interface RecordBars {
  /** How many days, weeks or months each bar holds; the last may hold fewer. */
  size: number
  /** The highest of each bar, oldest first. */
  values: number[]
  /** Index in `values` of the bar holding the record. */
  record: number
}

/**
 * `values` in date order, joined in equal groups so that at most `max` bars are left. The highest of
 * a group stands for it, so the record, the highest of all, is always the height of its own bar.
 */
export function barsOf(values: readonly number[], recordAt: number, max: number): RecordBars {
  const size = Math.max(1, Math.ceil(values.length / max))
  const bars: number[] = []
  for (let at = 0; at < values.length; at += size) bars.push(Math.max(...values.slice(at, at + size)))
  return { size, values: bars, record: Math.floor(recordAt / size) }
}
