import type { PersonQuery } from './personQuery.ts'

/** Before any archive, so a line never depends on the range it is asked for. */
export const ARCHIVE_START = '0001-01-01'

/**
 * The readings behind the smoothed line of weight, or of a figure the scale gives with it, by day:
 * from the first day of the archive up to `to`. The Weight page and `trend` both read weight and body
 * fat here, so the two draw one line.
 *
 * An excluded day is dropped here as well as by derivation, so a day not derived again yet is already
 * right. A figure read off a weigh-in that is not believed is not believed either.
 */
export function bodyReadingsOf(
  q: PersonQuery, input: { metric: string, agg: string, to: string, source?: string },
): Map<string, number> {
  const excluded = new Set(['weight', input.metric].flatMap((metric) => [...q.exclusionsOf(metric).keys()]))
  return new Map(
    q.series({ metric: input.metric, agg: input.agg, from: ARCHIVE_START, to: input.to, source: input.source }).points
      .filter((point) => !excluded.has(point.localDate))
      .map((point) => [point.localDate, point.value]),
  )
}
