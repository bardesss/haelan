import { and, between, eq, gte, sql } from 'drizzle-orm'
import type { SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { companionDeletions, companionRecordSamples, samples, sessions } from '../db/schema/index.ts'
import { recordIdsOf } from '../api/mapSamples.ts'
import type { SampleRow } from '../api/mapSamples.ts'
import { dataTypeById } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import { sessionKindOf } from '../api/mapSessions.ts'
import { localDateOf } from '../derive/localDay.ts'
import { datesMergedWith } from './handPairs.ts'
import { RawArchive } from './rawArchive.ts'

export interface DeletedRows { rowsDeleted: number, localDates: string[] }

/** One tombstone: which record of which type was deleted, and when. */
export interface Deletion { recordId: string, dataType: string, deletedAtMs: number }

const DELETION = {
  recordId: companionDeletions.recordId, dataType: companionDeletions.dataType, deletedAtMs: companionDeletions.deletedAtMs,
}

/** Whether a column is one of the ids bound as the JSON array `ids`: one statement for any number of them. */
const isOneOf = (column: SQLWrapper) => sql`${column} in (select value from json_each(${sql.placeholder('ids')}))`

// Metrics whose one record is a series of readings: a heart-rate record is chunked across
// uploads, so its link has to widen to hold every chunk. Every other companion record is one
// reading, and an upload of it says where the whole record now is.
export const SERIES_METRICS: ReadonlySet<string> = new Set(['heart_rate'])

/**
 * Deleting what a companion record produced, and remembering that it was deleted. A named Google
 * entry is a record too, under its name: the sync links it and lifts its tombstone as ingest does.
 *
 * Links, not a samples column: `samples` holds millions of heart-rate rows and a text column there
 * would cost every one of them. A link is one row per (record, metric, source) with the utc range
 * the record produced, and a delete removes that source's rows of that metric inside the range.
 * Links are tier 2 and are rebuilt from the archive.
 *
 * Tombstones are tier 1. The archive still holds the payload a deleted record arrived in, so a
 * rebuild brings it back until it reaches the deletion's own time and deletes it again. It takes the
 * tombstones out of the table first (`takeDeletions`), because a record counts as deleted only from
 * then on, and puts them back exactly as they were at the end (`setDeletions`). The archive row a
 * record came back in names the deletion it ended, so a rebuild repeats that one too. Where among the
 * archived answers a deletion belongs is noted on the last row of that moment (`noteDeletion`).
 * A tombstone means "gone until it is written again": Health Connect gives a record written with
 * a clientRecordId the same id every time, so an app restoring a deleted entry re-sends that id,
 * and ingest `lift`s the tombstone instead of refusing the record. A deletion gets no row of its own
 * in raw_payloads (plan Decisions): the cursors route reads every archive row as a window.
 */
export class CompanionRecords {
  readonly #db: DbOrTx
  #linking: ReturnType<typeof prepareLinking> | undefined
  #lifting: ReturnType<typeof prepareLifting> | undefined
  #deleting: ReturnType<typeof prepareDeleting> | undefined
  #removing: ReturnType<typeof prepareRemoving> | undefined

  /**
   * An instance prepares each statement once, at its first use, and holds it. better-sqlite3 keeps
   * every prepared statement until the connection closes, so a caller with many calls to make, as a
   * rebuild has, makes them on one instance.
   */
  constructor(db: DbOrTx) { this.#db = db }

  /**
   * One link per (record, metric, source) of the rows that carry a recordId. A series record
   * arrives in several uploads (a heart-rate record is chunked), so its stored range only ever
   * widens. A one-reading record's upload replaces its range: a weight moved from Monday to
   * Friday at the source would otherwise cover Wednesday, and keep a deleted record's row there.
   *
   * The move also takes the record's old row with it, unless a live link of the same series
   * still covers it: nothing else ever would, and a later delete of the record only reaches
   * where it is now. Only when the old link is a single instant. A wider one of a one-reading
   * metric was widened before 2.24.0, and a row inside it may belong to a record with no link.
   * An unnamed point at the old instant is the same row and goes too. No phone sends one now, and
   * Google names the points of the types it matters for; the next sync of that day would write it
   * again.
   * Replay runs the same moves and deletions in the same order, so live and rebuild agree.
   */
  link(personId: string, rows: readonly SampleRow[], keys: SampleKeys): DeletedRows {
    const spans = new Map<string, {
      recordId: string, metric: string, metricRef: number, sourceRef: number, first: number, last: number,
    }>()
    for (const row of rows) {
      for (const recordId of recordIdsOf(row)) {
        const metricRef = keys.metricRef(row.metric)
        const sourceRef = keys.sourceRef(row.sourceId)
        const key = `${recordId}\u0000${metricRef}\u0000${sourceRef}`
        const span = spans.get(key)
        if (span) {
          span.first = Math.min(span.first, row.utcMs)
          span.last = Math.max(span.last, row.utcMs)
        } else {
          spans.set(key, { recordId, metric: row.metric, metricRef, sourceRef, first: row.utcMs, last: row.utcMs })
        }
      }
    }
    if (spans.size === 0) return { rowsDeleted: 0, localDates: [] }
    const personRef = keys.personRef(personId)
    const { widening, replacing, stored } = this.#linking ??= prepareLinking(this.#db)
    const left: { sourceRef: number, metricRef: number, at: number }[] = []
    for (const span of spans.values()) {
      const series = SERIES_METRICS.has(span.metric)
      const params = { recordId: span.recordId, sourceRef: span.sourceRef, metricRef: span.metricRef }
      if (!series) {
        const old = stored.get({ ...params, personRef })
        if (old && old.first === old.last && (old.first < span.first || old.first > span.last)) {
          left.push({ sourceRef: span.sourceRef, metricRef: span.metricRef, at: old.first })
        }
      }
      const statement = series ? widening : replacing
      statement.run({ ...params, personRef, first: span.first, last: span.last })
    }
    // After every link of the upload is written: two records swapping instants in one upload
    // each cover the other's old row, and neither may take it.
    const dates = new Set<string>()
    let rowsDeleted = 0
    if (left.length > 0) {
      const remove = this.#uncoveredRemover(personId, personRef)
      for (const old of left) rowsDeleted += remove(old, old.at, old.at, dates)
    }
    return { rowsDeleted, localDates: [...dates].sort() }
  }

  /**
   * Forgets the tombstones of records that were written again, and answers what they were. The
   * archive row of that write keeps them (`archiveForReplay`): a rebuild has to know that the record
   * was gone for a while, or it takes the return for a move.
   */
  lift(personId: string, recordIds: readonly string[]): Deletion[] {
    if (recordIds.length === 0) return []
    this.#lifting ??= prepareLifting(this.#db)
    return this.#lifting.all({ personId, ids: JSON.stringify(recordIds) })
  }

  deleteRecords(
    input: { personId: string, dataType: DataType, recordIds: readonly string[], nowMs: number },
    keys: SampleKeys,
  ): DeletedRows {
    new RawArchive(this.#db).noteDeletion(input.personId, input.nowMs, input.recordIds)
    return this.applyDeletions(input.personId, input.recordIds.map((recordId) => ({
      recordId, dataType: input.dataType.id, deletedAtMs: input.nowMs,
    })), keys)
  }

  /**
   * Deletes records that were deleted together, each tombstone at its own time. All tombstones are
   * written before anything is removed, so two deleted records never keep each other's row.
   */
  applyDeletions(personId: string, deletions: readonly Deletion[], keys: SampleKeys): DeletedRows {
    this.#insertTombstones(personId, deletions)
    const byType = new Map<string, string[]>()
    for (const { dataType, recordId } of deletions) {
      const ids = byType.get(dataType)
      if (ids) ids.push(recordId)
      else byType.set(dataType, [recordId])
    }
    let rowsDeleted = 0
    const localDates = new Set<string>()
    for (const [dataTypeId, recordIds] of byType) {
      const dataType = dataTypeById(dataTypeId)
      if (!dataType) continue
      const removed = this.#remove(personId, dataType, recordIds, keys)
      rowsDeleted += removed.rowsDeleted
      for (const date of removed.localDates) localDates.add(date)
    }
    return { rowsDeleted, localDates: [...localDates].sort() }
  }

  /** Empties the person's tombstones and answers what they were. Only for a rebuild, which puts them back. */
  takeDeletions(personId: string): Deletion[] {
    return this.#db.delete(companionDeletions).where(eq(companionDeletions.personId, personId)).returning(DELETION).all()
  }

  /** Makes the person's tombstones exactly these. Removes no rows. */
  setDeletions(personId: string, deletions: readonly Deletion[]): void {
    this.#db.delete(companionDeletions).where(eq(companionDeletions.personId, personId)).run()
    this.#insertTombstones(personId, deletions)
  }

  #insertTombstones(personId: string, deletions: readonly Deletion[]): void {
    const { tombstone } = this.#deleting ??= prepareDeleting(this.#db)
    for (const deletion of deletions) tombstone.run({ ...deletion, personId })
  }

  #remove(personId: string, dataType: DataType, recordIds: readonly string[], keys: SampleKeys): DeletedRows {
    const statements = this.#deleting ??= prepareDeleting(this.#db)
    const dates = new Set<string>()
    const ids = JSON.stringify(recordIds)
    let rowsDeleted = 0
    if (dataType.target === 'samples') {
      const personRef = keys.personRef(personId)
      const remove = this.#uncoveredRemover(personId, personRef)
      for (const link of statements.links.all({ personRef, ids })) {
        rowsDeleted += remove(link, link.firstUtcMs, link.lastUtcMs, dates)
      }
      statements.dropLinks.run({ personRef, ids })
    } else if (dataType.target === 'sessions') {
      // Scoped to the type's own kind: an external id names a record of one type, and a night and a
      // workout that happened to share one must not take each other with them.
      const which = { personId, kind: sessionKindOf(dataType), ids }
      for (const row of statements.sessionDates.all(which)) {
        dates.add(row.localDate)
        // Asked while the session is still there: its workout can count on another day from now on.
        if (which.kind === 'exercise') for (const date of datesMergedWith(this.#db, personId, row.localDate)) dates.add(date)
      }
      // Segments, routes and sets go by cascade (runRebuild.ts deletes sessions the same way).
      rowsDeleted += statements.dropSessions.run(which).changes
    }
    return { rowsDeleted, localDates: [...dates].sort() }
  }

  /**
   * Removes one series' rows inside [first, last] that no live link of the series covers, adds
   * their local dates to `dates` and answers how many went. The returned function remembers the
   * longest link of a series, so it is only for the ranges of one call.
   */
  #uncoveredRemover(personId: string, personRef: number) {
    // A row another record of the same source and metric also covers is kept, as long as that
    // record is not itself tombstoned: an app that re-writes an entry as delete A, insert B on
    // the same key would otherwise lose B to A's delete, live and again on every rebuild. A
    // record being deleted is tombstoned before this runs, so its own links never count, and a
    // record that moved has its link at the new range already. The live links are read once
    // per removed range and subtracted here rather than tested per row in SQL: a correlated
    // test per row scanned every link for every heart-rate minute.
    const { readRows, deleteRows, longest, covering } = this.#removing ??= prepareRemoving(this.#db)
    const spans = new Map<string, number>()
    return (
      series: { sourceRef: number, metricRef: number }, first: number, last: number, dates: Set<string>,
    ): number => {
      const key = { personRef, sourceRef: series.sourceRef, metricRef: series.metricRef }
      const seriesKey = `${key.sourceRef}:${key.metricRef}`
      let span = spans.get(seriesKey)
      if (span === undefined) {
        span = longest.get(key)?.span ?? 0
        spans.set(seriesKey, span)
      }
      const live = covering.all({ ...key, personId, from: first - span, first, last })
      let rowsDeleted = 0
      for (const part of uncovered(first, last, live)) {
        const range = { ...key, ...part }
        for (const row of readRows.all(range)) dates.add(localDateOf(row.utcMs, row.offset))
        rowsDeleted += deleteRows.run(range).changes
      }
      return rowsDeleted
    }
  }
}

/** The statements of `link`. */
function prepareLinking(db: DbOrTx) {
  const upsert = (widen: boolean) => db.insert(companionRecordSamples).values({
    personRef: sql.placeholder('personRef'),
    recordId: sql.placeholder('recordId'),
    sourceRef: sql.placeholder('sourceRef'),
    metricRef: sql.placeholder('metricRef'),
    firstUtcMs: sql.placeholder('first'),
    lastUtcMs: sql.placeholder('last'),
  } as unknown as typeof companionRecordSamples.$inferInsert).onConflictDoUpdate({
    target: [
      companionRecordSamples.personRef, companionRecordSamples.recordId,
      companionRecordSamples.metricRef, companionRecordSamples.sourceRef,
    ],
    set: widen
      ? {
          firstUtcMs: sql`min(${companionRecordSamples.firstUtcMs}, excluded.first_utc_ms)`,
          lastUtcMs: sql`max(${companionRecordSamples.lastUtcMs}, excluded.last_utc_ms)`,
        }
      : {
          firstUtcMs: sql`excluded.first_utc_ms`,
          lastUtcMs: sql`excluded.last_utc_ms`,
        },
  }).prepare()
  const stored = db.select({
    first: companionRecordSamples.firstUtcMs, last: companionRecordSamples.lastUtcMs,
  }).from(companionRecordSamples).where(and(
    eq(companionRecordSamples.personRef, sql.placeholder('personRef')),
    eq(companionRecordSamples.recordId, sql.placeholder('recordId')),
    eq(companionRecordSamples.metricRef, sql.placeholder('metricRef')),
    eq(companionRecordSamples.sourceRef, sql.placeholder('sourceRef')),
  )).prepare()
  return { widening: upsert(true), replacing: upsert(false), stored }
}

/** The statement of `lift`. */
function prepareLifting(db: DbOrTx) {
  return db.delete(companionDeletions).where(and(
    eq(companionDeletions.personId, sql.placeholder('personId')), isOneOf(companionDeletions.recordId),
  )).returning(DELETION).prepare()
}

/** The statements that write a tombstone and find what its record left. */
function prepareDeleting(db: DbOrTx) {
  const tombstone = db.insert(companionDeletions).values({
    personId: sql.placeholder('personId'),
    dataType: sql.placeholder('dataType'),
    recordId: sql.placeholder('recordId'),
    deletedAtMs: sql.placeholder('deletedAtMs'),
  } as unknown as typeof companionDeletions.$inferInsert).onConflictDoNothing().prepare()
  const ofRecords = and(
    eq(companionRecordSamples.personRef, sql.placeholder('personRef')), isOneOf(companionRecordSamples.recordId),
  )
  const ofSessions = and(
    eq(sessions.personId, sql.placeholder('personId')), eq(sessions.kind, sql.placeholder('kind')),
    isOneOf(sessions.externalId),
  )
  return {
    tombstone,
    links: db.select().from(companionRecordSamples).where(ofRecords).prepare(),
    dropLinks: db.delete(companionRecordSamples).where(ofRecords).prepare(),
    sessionDates: db.select({ localDate: sessions.localDate }).from(sessions).where(ofSessions).prepare(),
    dropSessions: db.delete(sessions).where(ofSessions).prepare(),
  }
}

/** The statements that take a range of a series, less what live links cover. */
function prepareRemoving(db: DbOrTx) {
  const inRange = and(
    eq(samples.personRef, sql.placeholder('personRef')),
    eq(samples.sourceRef, sql.placeholder('sourceRef')),
    eq(samples.metricRef, sql.placeholder('metricRef')),
    between(samples.utcMs, sql.placeholder('first'), sql.placeholder('last')),
  )
  const readRows = db.select({ utcMs: samples.utcMs, offset: samples.tzOffsetMinutes })
    .from(samples).where(inRange).prepare()
  const deleteRows = db.delete(samples).where(inRange).prepare()
  // The longest link of a series bounds how early an overlapping link can start, so the
  // overlap read is a short range on companion_record_samples_series, not every earlier link.
  const longest = db.select({
    span: sql<number | null>`max(${companionRecordSamples.lastUtcMs} - ${companionRecordSamples.firstUtcMs})`,
  }).from(companionRecordSamples).where(and(
    eq(companionRecordSamples.personRef, sql.placeholder('personRef')),
    eq(companionRecordSamples.sourceRef, sql.placeholder('sourceRef')),
    eq(companionRecordSamples.metricRef, sql.placeholder('metricRef')),
  )).prepare()
  const covering = db.select({
    first: companionRecordSamples.firstUtcMs, last: companionRecordSamples.lastUtcMs,
  }).from(companionRecordSamples).where(and(
    eq(companionRecordSamples.personRef, sql.placeholder('personRef')),
    eq(companionRecordSamples.sourceRef, sql.placeholder('sourceRef')),
    eq(companionRecordSamples.metricRef, sql.placeholder('metricRef')),
    between(companionRecordSamples.firstUtcMs, sql.placeholder('from'), sql.placeholder('last')),
    gte(companionRecordSamples.lastUtcMs, sql.placeholder('first')),
    sql`not exists (select 1 from companion_deletions d
      where d.person_id = ${sql.placeholder('personId')} and d.record_id = ${companionRecordSamples.recordId})`,
  )).prepare()
  return { readRows, deleteRows, longest, covering }
}

/**
 * What is left of [first, last] once every covered range is taken out, as closed ranges. Sample
 * times are whole milliseconds, so a range ends one before a covered one starts.
 */
export function uncovered(
  first: number, last: number, covered: readonly { first: number, last: number }[],
): { first: number, last: number }[] {
  const parts: { first: number, last: number }[] = []
  let from = first
  for (const c of [...covered].sort((a, b) => a.first - b.first)) {
    if (from > last) break
    if (c.last < from) continue
    if (c.first > from) parts.push({ first: from, last: Math.min(c.first - 1, last) })
    from = Math.max(from, c.last + 1)
  }
  if (from <= last) parts.push({ first: from, last })
  return parts
}
