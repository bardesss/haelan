import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { DELETION_CHECKED_TYPES } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import { recordIdsOf } from '../api/mapSamples.ts'
import type { SampleRow } from '../api/mapSamples.ts'
import { companionRecordSamples, samples } from '../db/schema/index.ts'
import type { Deletion } from '../store/companionRecords.ts'
import { RawArchive } from '../store/rawArchive.ts'

/** A page the archive already had, and when it came this time. */
export interface RepeatedPage { payloadId: string, atMs: number }

/**
 * Makes sure the archive holds what a rebuild needs to repeat the write of an answer, and answers
 * the id each page has to be written under, in the order of `payloadIds`. Call it before the write,
 * in its transaction.
 *
 * The archive keeps a repeated body once, at the time it first came. Written again it normally
 * changes nothing. When something else wrote or removed a reading in between it does, and a rebuild
 * ends where the live data did only if the archive holds the answer at this time too. All repeated
 * pages go together, since a replay maps the pages of one call as one.
 *
 * Every change counts for the types whose deletions are checked: their readings are few, and they
 * are the ones a phone and Google both write. For another type an upload of the phone counts only
 * when it puts back something that is gone, which takes a deletion. A phone sends the last day of a
 * type again every two hours, so a value it and Google disagree on would archive a day of heart rate
 * each time. A Google answer of such a type is not looked at.
 *
 * An answer that brought deleted records back is archived again for every type, sessions included,
 * because the deletions it ended are noted on its first row. Without them a rebuild takes the return
 * of a record for a move, and keeps what it left under another source.
 */
export function archiveForReplay(tx: DbOrTx, input: {
  personId: string
  dataType: DataType
  fromPhone: boolean
  payloadIds: readonly string[]
  /** Those of `payloadIds` the archive already had. */
  repeated: readonly RepeatedPage[]
  fetchEpisodeId: string
  /** What CompanionRecords.lift answered for this write. */
  lifted: readonly Deletion[]
  /** What the whole answer maps to, in the order it is written. Only called when it can matter. */
  rows: () => readonly SampleRow[]
  keys: SampleKeys
}): string[] {
  const { personId, dataType: t, repeated, fetchEpisodeId, lifted } = input
  const archive = new RawArchive(tx)
  const everyChange = DELETION_CHECKED_TYPES.has(t.id)
  const comparable = t.target === 'samples' && (everyChange || input.fromPhone)
  const again = repeated.length > 0
    && (lifted.length > 0 || (comparable && changesReadings(tx, input.rows(), input.keys, everyChange)))
  const newIds = new Map(again
    ? repeated.map(({ payloadId, atMs }) =>
        [payloadId, archive.repeat({ personId, payloadId, fetchedAtMs: atMs, fetchEpisodeId })])
    : [])
  const ids = input.payloadIds.map((id) => newIds.get(id) ?? id)
  if (lifted.length > 0) archive.noteLifted(personId, ids[0]!, lifted)
  return ids
}

/**
 * Whether writing and linking these rows leaves the stored readings or links different, or with
 * `everyChange` false, whether it adds a reading or a link that is not there. Only the last row of a
 * stored reading counts: two entries at one moment overwrite each other in every write, and would
 * otherwise look like a change every hour.
 */
function changesReadings(
  tx: DbOrTx, rows: readonly SampleRow[], keys: SampleKeys, everyChange: boolean,
): boolean {
  const last = new Map<string, SampleRow>()
  const spans = new Map<string, { row: SampleRow, recordId: string, first: number, last: number }>()
  for (const row of rows) {
    last.set(`${row.sourceId}\u0000${row.metric}\u0000${row.agg}\u0000${row.utcMs}`, row)
    for (const recordId of recordIdsOf(row)) {
      const key = `${recordId}\u0000${row.metric}\u0000${row.sourceId}`
      const span = spans.get(key)
      if (span) {
        span.first = Math.min(span.first, row.utcMs)
        span.last = Math.max(span.last, row.utcMs)
      } else spans.set(key, { row, recordId, first: row.utcMs, last: row.utcMs })
    }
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
    if (!now) return true
    if (everyChange && (now.value !== row.value || now.n !== row.n || now.offset !== row.tzOffsetMinutes)) return true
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
    if (!now) return true
    // A link of heart rate holds every part of its record, so one part is mostly narrower.
    if (everyChange ? now.first !== span.first || now.last !== span.last
      : now.first > span.first || now.last < span.last) return true
  }
  return false
}
