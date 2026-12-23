import { sourceParam } from '../controls/source.js'

/**
 * The cross-cutting pieces every page with a real range and a real control row needs, beyond its
 * own metric groups: the days its charts are drawn along, and the one download link the control row
 * offers. Extracted out of Dashboard.tsx once Recovery.tsx needed a byte
 * identical copy of the first two functions and a copy of the third differing only in which
 * metrics and agg it names: MetricCard was extracted after eleven cards had already diverged
 * across one page, so two pages sharing this unextracted is the same shape one task earlier, and
 * cheaper to fix now than after Activity and Sleep copy it a third and fourth time.
 */

/** Every calendar day from `from` to `to`, both included: the days a page's charts are drawn along. */
export function datesBetween(from: string, to: string): string[] {
  const dates: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let cursor = Date.parse(`${from}T00:00:00Z`); cursor <= end; cursor += 86_400_000) {
    dates.push(new Date(cursor).toISOString().slice(0, 10))
  }
  return dates
}

// sourceMix is nullable, and when present is JSON this app did not itself just produce
// (packages/core/src/derive/merge.ts's encodeMix writes it, but a row from an older mapping
// version or a hand edited value is just a string as far as this reads it): a malformed value
// must not take the reader down over what is, at worst, an incomplete source list. The pages read
// their sources from /source-names (usePeriodSource); this is for the demo capture (record.tsx).
export function sourcesIn(raw: string | null): string[] {
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((entry) => (entry !== null && typeof entry === 'object' ? (entry as { source?: unknown }).source : undefined))
    .filter((source): source is string => typeof source === 'string')
}

/**
 * The one download link a page's control row offers. `metrics` and `agg` stay parameters rather
 * than a folded in default: /export takes exactly one `agg` per call, the same restriction /series
 * has (requireMetricAndAgg in packages/core/src/query/personQuery.ts), and Dashboard's primary
 * totals (sum) and Recovery's three once a day readings (last) are two different answers to "which
 * numbers is a reader downloading this page most likely to mean," not two configurations of one
 * answer.
 *
 * Routes `source` through sourceParam the same as baselinePath, seriesPath and nightsPath do,
 * so the all sources sentinel is omitted rather than sent literally. This one used
 * to set it unconditionally: requireSource in packages/core/src/query/personQuery.ts knows no
 * source called 'all', so the default view's download link 400ed on every page while every chart
 * above it, built through one of those other functions, rendered fine.
 */
export function exportPathFor(
  personId: string, metrics: readonly string[], agg: string, range: { from: string, to: string, source: string },
): string {
  const params = new URLSearchParams()
  for (const metric of metrics) params.append('metric', metric)
  params.set('format', 'csv')
  params.set('agg', agg)
  params.set('from', range.from)
  params.set('to', range.to)
  const source = sourceParam(range.source)
  if (source !== undefined) params.set('source', source)
  return `/api/v1/p/${personId}/export?${params.toString()}`
}
