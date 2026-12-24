import { useMemo } from 'react'
import { formatLocalDate, formatLocalDateRange } from '../format.js'

/**
 * What a reader is told a chart's point is: its day, or a week's first and last day, as the app
 * writes dates. One text for the tooltip, the table, a mark and a phone's control. The dates a chart
 * looks things up by stay `YYYY-MM-DD`.
 */
export const pointName = (point: { date: string, to?: string }, language: string): string =>
  (point.to === undefined || point.to === point.date ? formatLocalDate(point.date, language) : formatLocalDateRange(point.date, point.to, language))

/** The words for points that are not single days, for a chart that gets its points as `labels`. */
export interface PointNames {
  words: readonly string[]
  /** What the points are, for the table's first column; dates where it is left out. */
  column?: 'week' | 'month'
}

export const weekNames = (weeks: readonly { from: string, to: string }[], language: string): PointNames =>
  ({ column: 'week', words: weeks.map(({ from, to }) => pointName({ date: from, to }, language)) })

/** One text per label. Memoised, since a chart's build may depend on it. */
export function usePointWords(labels: readonly string[], names: PointNames | undefined, language: string): readonly string[] {
  return useMemo(() => names?.words ?? labels.map((date) => pointName({ date }, language)), [labels, names, language])
}
