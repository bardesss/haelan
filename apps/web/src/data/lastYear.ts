import { useMemo } from 'react'
import { useMetricGroups } from './useMetricGroups.js'
import type { MetricGroup } from './useMetricGroups.js'
import type { SeriesPoint, SeriesRange } from './useSeries.js'

/**
 * The same calendar date a year earlier, or null for a leap day, which has no partner. A null is
 * a gap on the comparison line, never a borrowed neighbour: 28 February drawn as last year's 29th
 * would put a real reading on a day it was not taken.
 */
export function yearEarlier(date: string): string | null {
  const year = Number(date.slice(0, 4)) - 1
  const monthDay = date.slice(5)
  if (monthDay === '02-29') return null
  return `${String(year).padStart(4, '0')}-${monthDay}`
}

/**
 * The range a year earlier. A leap-day end falls back to the 28th, because a range needs an end
 * even when the day it would name did not exist; the alignment above is what keeps that 28th off
 * this year's 29th.
 */
export function yearEarlierRange(range: SeriesRange): SeriesRange {
  const shift = (date: string) => yearEarlier(date) ?? `${Number(date.slice(0, 4)) - 1}-02-28`
  return { ...range, from: shift(range.from), to: shift(range.to) }
}

/** One entry per label, carrying the reading from the same date a year earlier, or null. */
export function alignYearEarlier(labels: readonly string[], points: readonly SeriesPoint[]): (number | null)[] {
  const byDate = new Map(points.map((point) => [point.localDate, point.value]))
  return labels.map((label) => {
    const earlier = yearEarlier(label)
    return earlier === null ? null : byDate.get(earlier) ?? null
  })
}

export interface LastYear {
  /** A metric's year-earlier values dense over `labels`, for its sparkline. Stable per metric
   *  across renders, since a chart disposes itself when handed a new array (chart-lifecycle). */
  alignedOf: (metric: string) => (number | null)[] | undefined
}

/**
 * The page's own metric groups, read again over the range a year earlier.
 *
 * `groups` is a module constant naming the metric and agg the page's hero strip draws, so the hook
 * order is the same on every render. Disabled rather than unmounted while the comparison is off, which keeps the hooks in one
 * order and sends nothing.
 */
export function useLastYear(
  groups: readonly MetricGroup[], range: SeriesRange, labels: readonly string[], on: boolean,
): LastYear {
  const earlier = yearEarlierRange(range)
  const lastYear = useMetricGroups(groups, earlier, on)
  const data = lastYear.queries.map((query) => query.data)
  const aligned = useMemo(() => {
    const out = new Map<string, (number | null)[]>()
    if (!on) return out
    for (const group of groups) {
      for (const metric of group.covers ?? group.metrics) {
        out.set(metric, alignYearEarlier(labels, lastYear.pointsOf(metric)))
      }
    }
    return out
    // `data` is spread so the memo follows each query's own answer; `groups` is a module constant
    // at every caller, so its length never changes and neither does this list's.
  }, [on, labels, ...data])

  return { alignedOf: (metric) => aligned.get(metric) }
}
