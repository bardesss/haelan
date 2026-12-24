import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { DELETION_CHECKED_TYPES } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import type { SampleRow } from '../api/mapSamples.ts'
import { companionRecordSamples, samples } from '../db/schema/index.ts'
import { RawArchive } from '../store/rawArchive.ts'

/** A page the archive already had, and when it came this time. */
export interface RepeatedPage { payloadId: string, atMs: number }

/**
 * Archives the repeated pages of an answer again when writing the answer changes a stored reading,
 * and answers the new id of each. Call it before the write, in its transaction, and write the rows
 * under the new ids.
 *
 * The archive keeps a repeated body once, at the time it first came. Written again it normally
 * changes nothing. When something else wrote or removed a reading in between it does, and a rebuild
 * ends where the live data did only if the archive holds the answer at this time too. All repeated
 * pages go together, since a replay maps the pages of one call as one.
 *
 * Only for the types whose deletions are checked: their readings are few, and they are the ones
 * that a phone and Google both write.
 */
export function archiveAgainIfChanged(tx: DbOrTx, input: {
  personId: string
  dataType: DataType
  repeated: readonly RepeatedPage[]
  fetchEpisodeId: string
  /** What the whole answer maps to, in the order it is written. Only called when it can matter. */
  rows: () => readonly SampleRow[]
  keys: SampleKeys
}): Map<string, string> {
  const { personId, dataType: t, repeated, fetchEpisodeId } = input
  if (repeated.length === 0 || t.target !== 'samples' || !DELETION_CHECKED_TYPES.has(t.id)) return new Map()
  if (!changesReadings(tx, input.rows(), input.keys)) return new Map()
  const archive = new RawArchive(tx)
  return new Map(repeated.map(({ payloadId, atMs }) =>
    [payloadId, archive.repeat({ personId, payloadId, fetchedAtMs: atMs, fetchEpisodeId })]))
}

/**
 * Whether writing and linking these rows leaves the stored readings or links different. Only the
 * last row of a stored reading counts: two entries at one moment overwrite each other in every
 * write, and would otherwise look like a change every hour.
 */
function changesReadings(tx: DbOrTx, rows: readonly SampleRow[], keys: SampleKeys): boolean {
  const last = new Map<string, SampleRow>()
  const spans = new Map<string, { row: SampleRow, recordId: string, first: number, last: number }>()
  for (const row of rows) {
    last.set(`${row.sourceId}\u0000${row.metric}\u0000${row.agg}\u0000${row.utcMs}`, row)
    if (row.recordId === undefined) continue
    const key = `${row.recordId}\u0000${row.metric}\u0000${row.sourceId}`
    const span = spans.get(key)
    if (span) {
      span.first = Math.min(span.first, row.utcMs)
      span.last = Math.max(span.last, row.utcMs)
    } else spans.set(key, { row, recordId: row.recordId, first: row.utcMs, last: row.utcMs })
  }

  // Prepared once per call and not per row, for the reason runJob's insert gives.
  const stored = tx.select({ value: samples.value, n: samples.n, offset: samples.tzOffsetMinutes })
    .from(samples).where(and(
      eq(samples.personRef, sql.placeholder('personRef')), eq(samples.sourceRef, sql.placeholder('sourceRef')),
      eq(samples.metricRef, sql.placeholder('metricRef')), eq(samples.utcMs, sql.placeholder('utcMs')),
      eq(samples.aggRef, sql.placeholder('aggRef')),
    )).prepare()
  for (const row of last.values()) {
    const { personRef, sourceRef, metricRef, utcMs, aggRef } = keys.sampleRefs({ ...row, rawPayloadId: null })
    const now = stored.get({ personRef, sourceRef, metricRef, utcMs, aggRef })
    if (!now || now.value !== row.value || now.n !== row.n || now.offset !== row.tzOffsetMinutes) return true
  }

  const linked = tx.select({ first: companionRecordSamples.firstUtcMs, last: companionRecordSamples.lastUtcMs })
    .from(companionRecordSamples).where(and(
      eq(companionRecordSamples.personRef, sql.placeholder('personRef')),
      eq(companionRecordSamples.recordId, sql.placeholder('recordId')),
      eq(companionRecordSamples.metricRef, sql.placeholder('metricRef')),
      eq(companionRecordSamples.sourceRef, sql.placeholder('sourceRef')),
    )).prepare()
  for (const span of spans.values()) {
    const now = linked.get({
      personRef: keys.personRef(span.row.personId), recordId: span.recordId,
      metricRef: keys.metricRef(span.row.metric), sourceRef: keys.sourceRef(span.row.sourceId),
    })
    if (!now || now.first !== span.first || now.last !== span.last) return true
  }
  return false
}
