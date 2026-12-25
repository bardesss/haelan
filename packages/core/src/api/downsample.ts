import type { SampleRow } from './mapSamples.ts'

const MINUTE_MS = 60_000

/**
 * The records a minute holds readings of, so that it stays until the last of them is deleted. The
 * minute that then stays still counts the deleted record's readings: the stored aggregates do not
 * say which reading came from where.
 *
 * None at all when one of the readings has no record id. Nothing would keep that reading once the
 * records are gone, so no record may take the minute as its own. A longer record that starts before
 * and ends after the minute still takes it, as it takes a reading of another upload without an id.
 */
function recordsIn(bucket: readonly SampleRow[]): Pick<SampleRow, 'recordId' | 'otherRecordIds'> {
  const ids = new Set<string>()
  for (const { recordId } of bucket) {
    if (recordId === undefined) return {}
    ids.add(recordId)
  }
  const [recordId, ...otherRecordIds] = ids
  return otherRecordIds.length === 0 ? { recordId } : { recordId, otherRecordIds }
}

// M0 measured heart rate arriving every 2 seconds: 13.6M rows per person-year and 95 percent of
// all rows. The 2 second payload stays in raw_payloads, so this is a resolution choice in a
// cache and a later rebuild can widen it without re-fetching. See probe/findings/volume.md.
export function downsampleToMinute(rows: SampleRow[]): SampleRow[] {
  const buckets = new Map<string, SampleRow[]>()

  for (const row of rows) {
    if (row.value === null) continue
    const minuteMs = Math.floor(row.utcMs / MINUTE_MS) * MINUTE_MS
    // Grouped by source as well as minute: two devices reporting the same minute are chosen
    // between at derivation, never averaged into a number no device measured. Spec section 9.
    const key = `${row.personId} ${row.sourceId} ${row.metric} ${minuteMs}`
    const bucket = buckets.get(key)
    if (bucket) bucket.push(row)
    else buckets.set(key, [row])
  }

  const out: SampleRow[] = []
  for (const bucket of buckets.values()) {
    const first = bucket[0]
    if (!first) continue
    const values = bucket.map((r) => r.value as number)
    const minuteMs = Math.floor(first.utcMs / MINUTE_MS) * MINUTE_MS
    const base = {
      personId: first.personId,
      sourceId: first.sourceId,
      metric: first.metric,
      utcMs: minuteMs,
      tzOffsetMinutes: first.tzOffsetMinutes,
      n: bucket.length,
      rawPayloadId: first.rawPayloadId,
      ...recordsIn(bucket),
    }
    out.push(
      { ...base, agg: 'min', value: Math.min(...values) },
      { ...base, agg: 'mean', value: values.reduce((a, b) => a + b, 0) / values.length },
      { ...base, agg: 'max', value: Math.max(...values) },
      // The daily count aggregate feeds from raw and count only, and a downsampled minute has no
      // raw row left, so without this heart rate is the one metric that cannot say how many
      // readings a day held.
      { ...base, agg: 'count', value: values.length },
    )
  }

  return out
}
