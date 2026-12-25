import { createHash, randomUUID } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { and, asc, desc, eq, gt, inArray, lt, lte, sql } from 'drizzle-orm'
import type { SQL, SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { credentials, rawPayloads } from '../db/schema/index.ts'
import { ConfigError, TransientError } from '../errors.ts'
import type { Deletion } from './companionRecords.ts'

export interface PutInput {
  personId: string
  dataType: string
  requestParams: Record<string, unknown>
  windowStartMs: number
  windowEndMs: number
  fetchedAtMs: number
  httpStatus: number
  body: string
  /**
   * Which fetch call this page came from. One listDataPoints call passes the same value for
   * every page it paginates through; a caller that has no such notion leaves it out and the row
   * stores null, which is what every row archived before this existed looks like.
   */
  fetchEpisodeId?: string
  /**
   * 'any' (the default) stores a body once per window. 'latest' deduplicates only onto the
   * newest row of the same person, data type and requestParams `source` and `dataSource`, and
   * otherwise archives the body as a row of its own. For a companion upload carrying record ids,
   * where a later upload can move a record and an identical one can move it back: replay
   * applies each row once, at its own place in the order they were stored, so a move back
   * deduplicated onto an older row would never be replayed. An identical re-send of the newest body
   * still deduplicates.
   * When it changes a reading all the same, because Google or a deletion came between, the caller
   * stores it with `repeat`.
   *
   * 'window' is the same rule for a Google list page: a 200 deduplicates only onto the newest 200
   * row of the same person, data type, both window bounds and requestParams `pageToken`, so an
   * answer that returns to an earlier state is replayed and an unchanged re-fetch still stores
   * nothing, unless writing it changes a reading (see `repeat`). A row fetched at or before the
   * person's current connection to Google does not count: it may be another account's, so the first
   * answer after a reconnect gets a row of its own, and its fetch time says the entries in it were
   * listed again. A non-200 is deduplicated as under 'any'.
   */
  deduplicate?: 'any' | 'latest' | 'window'
}

/**
 * `deduplicated` means the row at `id` was there already and holds this body. That is checked by
 * reading it: an answer deduplicated onto a damaged row would be lost.
 */
export interface PutResult { id: string, deduplicated: boolean }

/**
 * The `requestParams.source` a companion upload is archived under, and the one value
 * `listForSource` is asked for in practice.
 *
 * Spelled once because two routes have to agree on it and nothing would make them: the ingest
 * route writes it, the cursors route filters on it, and a typo in either would look like a person
 * whose phone has never synced - the cursors route would answer null for every type and the app
 * would re-send its whole history on every sync, silently and forever. A Google fetch carries a
 * `filter` instead of a `source`, which is what makes this key the phone's own marker.
 */
export const COMPANION_SOURCE = 'companion'

/**
 * The deletions the write of an archived answer ended, as `noteLifted` stored them under
 * `requestParams.lifted`. Empty for every other row. Nothing else reads that key.
 */
export function liftedBy(requestParams: string): Deletion[] {
  // Nearly every row has none, and a rebuild asks this of every row.
  if (!requestParams.includes('"lifted"')) return []
  try {
    const { lifted } = JSON.parse(requestParams) as { lifted?: unknown }
    return Array.isArray(lifted) ? lifted as Deletion[] : []
  } catch {
    return []
  }
}

/**
 * Whether a row is an upload of the phone, 1 or 0, for many rows at once: `requestParams` itself can be
 * long, see noteDeletion. Null when that cannot be read.
 */
export const FROM_PHONE = sql<number | null>`case when ${rawPayloads.requestParams} is null then 0
  when json_valid(${rawPayloads.requestParams})
    then coalesce(json_extract(${rawPayloads.requestParams}, '$.source') = ${sql.raw(`'${COMPANION_SOURCE}'`)}, 0) end`

/**
 * The ref of a row about to be stored: its rowid, which SQLite makes one more than the highest. The
 * trigger would set the same, but in an update, and `samples` has a foreign key to `ref` and no index
 * on it. SQLite then reads all of `samples` for each row: 100 ms with two million readings.
 */
const NEXT_REF = sql<number>`(select coalesce(max(rowid), 0) + 1 from ${rawPayloads})`

/** A deletion as an archived row notes it: when it was, and whether it took this record. */
export interface NotedDeletion { atMs: number, has: (recordId: string) => boolean }

/**
 * Stands for a record in a note, since a name of Google is ten times as long and a request can delete a
 * thousand. It only has to tell apart deletions that have the same time. The marks of a note are one
 * string, which SQLite reads much faster than a list when many notes are on one row.
 */
const markOf = (recordId: string) => createHash('sha256').update(recordId).digest('base64url').slice(0, 6)
const EACH_MARK = /.{6}/g

/**
 * The deletions that came after a row was stored and before the next one was, first to last
 * (`requestParams.deletedAfter`). See RawArchive.noteDeletion.
 */
export function deletedAfter(requestParams: string): NotedDeletion[] {
  if (!requestParams.includes('"deletedAfter"')) return []
  try {
    const { deletedAfter: notes } = JSON.parse(requestParams) as { deletedAfter?: unknown }
    if (!Array.isArray(notes)) return []
    return (notes as { at: number, records: string }[]).map(({ at, records }) => {
      const marks = new Set(records.match(EACH_MARK))
      return { atMs: at, has: (recordId) => marks.has(markOf(recordId)) }
    })
  } catch {
    return []
  }
}

/** See RawArchive.repeat. */
interface RepeatInput {
  personId: string
  payloadId: string
  fetchedAtMs: number
  fetchEpisodeId: string
  /** What the page was asked with this time. As the copied row has it when left out. */
  pageToken?: string | null
}

/** What a row that repeats another one holds itself. See RawArchive.repeat. */
const NO_POINTS = '{"dataPoints":[]}'

/**
 * The id of the archived row that holds the answer of the row `id`: its own, or for a row that
 * `repeat` stored the one it names under `requestParams.repeats`.
 */
export function answerRowOf({ id, requestParams }: { id: string, requestParams: string }): string {
  // As in liftedBy: nearly every row has none.
  if (!requestParams.includes('"repeats"')) return id
  try {
    const { repeats } = JSON.parse(requestParams) as { repeats?: unknown }
    return typeof repeats === 'string' ? repeats : id
  } catch {
    return id
  }
}

/** The first and the last index of points that follow each other in an answer. */
export type PointRange = [first: number, last: number]

/** Points of one archived page. See RawArchive.repeatPoints. */
export interface PickedPage { payloadId: string, points: readonly PointRange[] }

/** Which points of its answer a row repeats that an upgrade stored, undefined for any other row: all of them. */
export function repeatedPoints(requestParams: string): PointRange[] | undefined {
  if (!requestParams.includes('"points"')) return undefined
  try {
    const { points } = JSON.parse(requestParams) as { points?: unknown }
    return Array.isArray(points) ? points as PointRange[] : undefined
  } catch {
    return undefined
  }
}

/** An answer with only these of its points. */
export function pickPoints(body: string, ranges: readonly PointRange[]): string {
  const answer = JSON.parse(body) as { dataPoints: unknown[] }
  return JSON.stringify({ ...answer, dataPoints: ranges.flatMap(([first, last]) => answer.dataPoints.slice(first, last + 1)) })
}

export interface ArchivedPayload {
  id: string
  dataType: string
  /** JSON, as stored. A rollup response carries `range`, a list response carries `filter`. */
  requestParams: string
  windowStartMs: number
  windowEndMs: number
  fetchedAtMs: number
  /** Null on any row archived before the column existed. See splitIntoEpisodes in replay.ts. */
  fetchEpisodeId: string | null
  /** Counts up with every row stored, whatever the server clock said at the time. */
  ref: number
}

/** The answered fetches archived under one `source`. See listForSource for why json_valid comes first. */
const answeredFrom = (source: string | SQLWrapper) => and(
  eq(rawPayloads.httpStatus, 200),
  sql`json_valid(${rawPayloads.requestParams}) AND json_extract(${rawPayloads.requestParams}, '$.source') = ${source}`,
)

const dataSourceOf = sql<string | null>`json_extract(${rawPayloads.requestParams}, '$.dataSource')`

// RawArchive.lastFetchedByDataSource's statement, outside the class only so its prepared type
// can be named for the field that caches it.
function prepareLastFetchedByDataSource(db: DbOrTx) {
  return db.select({
    dataSource: dataSourceOf,
    lastFetchedAtMs: sql<number>`max(${rawPayloads.fetchedAtMs})`,
  }).from(rawPayloads)
    .where(and(
      eq(rawPayloads.personId, sql.placeholder('personId')),
      answeredFrom(sql.placeholder('source')),
    ))
    .groupBy(sql`1`)
    .prepare()
}

const stringParam = (input: PutInput, key: string): string | null => {
  const value = input.requestParams[key]
  return typeof value === 'string' ? value : null
}

/** What put needs of the newest row it compares an answer with. */
const LATEST = {
  id: rawPayloads.id, ref: rawPayloads.ref, bodyHash: rawPayloads.bodyHash, requestParams: rawPayloads.requestParams,
  windowStartMs: rawPayloads.windowStartMs, windowEndMs: rawPayloads.windowEndMs, fetchedAtMs: rawPayloads.fetchedAtMs,
}

export class RawArchive {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  put(input: PutInput): PutResult {
    const id = randomUUID()
    const body = Buffer.from(input.body, 'utf8')
    const contentHash = createHash('sha256').update(body).digest('hex')
    let bodyHash = contentHash
    if (input.deduplicate === 'latest' || (input.deduplicate === 'window' && input.httpStatus === 200)) {
      const latest = input.deduplicate === 'latest' ? this.#latestOfSource(input) : this.#latestOfWindow(input)
      if (latest && this.#contentHashOf(latest) === contentHash
        && latest.windowStartMs === input.windowStartMs && latest.windowEndMs === input.windowEndMs
        && this.#holds(answerRowOf(latest), body)) {
        return { id: latest.id, deduplicated: true }
      }
      // Nothing outside put reads body_hash, so a row that must not be deduplicated onto an
      // older one carries its own id beside the hash: the unique index never matches it.
      bodyHash = `${contentHash}:${id}`
    }

    // Insert first and let the unique constraint decide, rather than select-then-insert: two
    // processes racing on the same new body (WAL mode lets the MCP server, the CLI and a sync
    // share the file) could both pass a prior select and then have the second insert throw. The
    // trailing re-fetch window means this path is hot, so a lost race must resolve to dedup, not
    // a crash.
    const row = {
      id,
      ref: NEXT_REF,
      personId: input.personId,
      dataType: input.dataType,
      requestParams: JSON.stringify(input.requestParams),
      fetchEpisodeId: input.fetchEpisodeId ?? null,
      windowStartMs: input.windowStartMs,
      windowEndMs: input.windowEndMs,
      fetchedAtMs: input.fetchedAtMs,
      httpStatus: input.httpStatus,
      bodyGzip: gzipSync(body),
      bodyHash,
      bodyBytes: body.length,
    }
    const result = this.#db.insert(rawPayloads).values(row).onConflictDoNothing({
      // fetchEpisodeId is deliberately absent from this target. Every episode has an id of its
      // own, so keying on it would end deduplication outright and archive the unchanged trailing
      // window again on every run. A conflicting body therefore keeps the episode that first
      // archived it, which is the right answer: the second call would have mapped the same
      // points to the same values, so the stored row already stands in for both.
      target: [
        rawPayloads.personId, rawPayloads.dataType, rawPayloads.bodyHash,
        rawPayloads.windowStartMs, rawPayloads.windowEndMs,
      ],
    }).run()

    if (result.changes > 0) return { id, deduplicated: false }

    const existing = this.#db.select({ id: rawPayloads.id }).from(rawPayloads).where(and(
      eq(rawPayloads.personId, input.personId),
      eq(rawPayloads.dataType, input.dataType),
      eq(rawPayloads.bodyHash, bodyHash),
      eq(rawPayloads.windowStartMs, input.windowStartMs),
      eq(rawPayloads.windowEndMs, input.windowEndMs),
    )).get()
    if (!existing) throw new TransientError('insert conflicted but no existing row found')
    if (this.#holds(existing.id, body)) return { id: existing.id, deduplicated: true }

    // Its body is damaged, and nobody would ever read this answer there. It is stored whole beside it,
    // unless an earlier call did so already.
    const whole = this.#db.select({ id: rawPayloads.id }).from(rawPayloads).where(and(
      eq(rawPayloads.personId, input.personId),
      eq(rawPayloads.dataType, input.dataType),
      gt(rawPayloads.bodyHash, `${contentHash}:`), lt(rawPayloads.bodyHash, `${contentHash};`),
      eq(rawPayloads.windowStartMs, input.windowStartMs),
      eq(rawPayloads.windowEndMs, input.windowEndMs),
    )).all().find((other) => this.#holds(other.id, body))
    if (whole) return { id: whole.id, deduplicated: true }
    this.#db.insert(rawPayloads).values({ ...row, bodyHash: `${contentHash}:${id}` }).run()
    return { id, deduplicated: false }
  }

  /** Whether a row can still be read and holds exactly this body. */
  #holds(id: string, body: Buffer): boolean {
    const row = this.#db.select({ bodyGzip: rawPayloads.bodyGzip }).from(rawPayloads).where(eq(rawPayloads.id, id)).get()
    if (!row) return false
    try {
      return gunzipSync(row.bodyGzip).equals(body)
    } catch {
      return false
    }
  }

  /**
   * Stores that the answer of one archived row came again, as a row of its own at `fetchedAtMs`, and
   * answers its id. For a repeated answer that changed a stored reading: a replay applies each row
   * once, at its own time, so this time needs one too. See archiveForReplay.
   *
   * The row names the one with the body and holds an answer without points itself, since a day of
   * heart rate would otherwise be stored again each time. `getBody` looks the body up. A version from
   * before this reads a quiet window, and never deduplicates onto it.
   */
  repeat(input: RepeatInput): string {
    return this.#repeat(input)
  }

  /**
   * Stores that some points of an answer still held when an upgrade read the live data, one row for each
   * of its pages, and answers their ids. See LiveReadings. A replay writes only those points, and every
   * other reader has the whole answer. Nobody was asked, so each row keeps the time its page was fetched:
   * whoever asks when the phone was last there, or for which account Google answered, reads that.
   */
  repeatPoints(personId: string, pages: readonly PickedPage[]): string[] {
    const fetchEpisodeId = randomUUID()
    return pages.map(({ payloadId, points }) => this.#repeat({ personId, payloadId, fetchEpisodeId }, points))
  }

  #repeat(input: Omit<RepeatInput, 'fetchedAtMs'> & { fetchedAtMs?: number }, points?: readonly PointRange[]): string {
    const row = this.#db.select().from(rawPayloads)
      .where(and(eq(rawPayloads.id, input.payloadId), eq(rawPayloads.personId, input.personId))).get()
    if (!row) throw new ConfigError(`raw payload ${input.payloadId} not found for person ${input.personId}`)
    const id = randomUUID()
    const { ref: _, ...answer } = row
    // Those deletions ended at the row that is copied, and the others came after that one.
    const { lifted: __, deletedAfter: ___, points: ____, ...requestParams } =
      JSON.parse(row.requestParams) as Record<string, unknown>
    this.#db.insert(rawPayloads).values({
      ...answer, id, fetchEpisodeId: input.fetchEpisodeId, fetchedAtMs: input.fetchedAtMs ?? row.fetchedAtMs,
      ref: NEXT_REF,
      // Never the id of another repeat, so one lookup always finds the body.
      requestParams: JSON.stringify({
        ...requestParams, ...(input.pageToken === undefined ? {} : { pageToken: input.pageToken }),
        repeats: answerRowOf(row), ...(points ? { points } : {}),
      }),
      bodyGzip: gzipSync(Buffer.from(NO_POINTS, 'utf8')),
      bodyBytes: Buffer.byteLength(NO_POINTS, 'utf8'),
      // As put does for a row that must not be deduplicated onto an older one.
      bodyHash: `${createHash('sha256').update(NO_POINTS).digest('hex')}:${id}`,
    }).run()
    return id
  }

  /**
   * Whether the newest answer for the window of `payloadId` that was asked with this page token is the
   * answer it holds. A replay that looks for a page the archive did not store again takes the newest
   * one, so only then does it find this one.
   */
  isNewestAnswer(personId: string, payloadId: string, pageToken: string | null): boolean {
    const row = this.#db.select().from(rawPayloads)
      .where(and(eq(rawPayloads.id, payloadId), eq(rawPayloads.personId, personId))).get()
    if (!row) return false
    const newest = this.#latestMatching(row, and(
      eq(rawPayloads.windowStartMs, row.windowStartMs), eq(rawPayloads.windowEndMs, row.windowEndMs),
      sql`json_valid(${rawPayloads.requestParams}) AND json_extract(${rawPayloads.requestParams}, '$.pageToken')
        IS ${pageToken}`,
    ))
    return newest !== undefined && answerRowOf(newest) === answerRowOf(row)
  }

  /** The hash of the answer a row holds, or undefined when it repeats a row that is gone. */
  #contentHashOf(row: { id: string, requestParams: string, bodyHash: string }): string | undefined {
    const holder = answerRowOf(row)
    const bodyHash = holder === row.id ? row.bodyHash
      : this.#db.select({ bodyHash: rawPayloads.bodyHash }).from(rawPayloads).where(eq(rawPayloads.id, holder)).get()?.bodyHash
    return bodyHash?.split(':')[0]
  }

  /**
   * Notes that this deletion comes after everything archived so far, on the last row that a rebuild
   * reads. Its time alone does not say so: the clock can be corrected, and an answer carries the time it
   * was asked for. Without a row there is nothing yet that a deletion could come after.
   */
  noteDeletion(personId: string, deletedAtMs: number, recordIds: readonly string[]): void {
    // Starts at the person's own last row, which an index of only that person's rows gives. From the end
    // of the archive it would read every later row of the others first.
    const last = this.#db.select({ id: rawPayloads.id }).from(rawPayloads).where(and(
      sql`${rawPayloads}.rowid <= (select max(rowid) from ${rawPayloads} where ${rawPayloads.personId} = ${personId})`,
      sql`+${rawPayloads.personId} = ${personId}`, eq(rawPayloads.httpStatus, 200),
    )).orderBy(sql`${rawPayloads}.rowid desc`).limit(1).get()
    if (!last) return
    const note = JSON.stringify({ at: deletedAtMs, records: recordIds.map(markOf).join('') })
    this.#db.update(rawPayloads).set({
      requestParams: sql`json_set(${rawPayloads.requestParams}, '$.deletedAfter', json_insert(
        case json_type(${rawPayloads.requestParams}, '$.deletedAfter') when 'array'
          then json_extract(${rawPayloads.requestParams}, '$.deletedAfter') else '[]' end, '$[#]', json(${note})))`,
    }).where(and(eq(rawPayloads.id, last.id), sql`json_valid(${rawPayloads.requestParams})`)).run()
  }

  /** Notes on an archived row which deletions its write ended. See liftedBy. */
  noteLifted(personId: string, id: string, lifted: readonly Deletion[]): void {
    this.#db.update(rawPayloads)
      .set({ requestParams: sql`json_set(${rawPayloads.requestParams}, '$.lifted', json(${JSON.stringify(lifted)}))` })
      .where(and(eq(rawPayloads.id, id), eq(rawPayloads.personId, personId))).run()
  }

  /**
   * The row stored last among `input`'s person, data type, source and data source.
   *
   * No index has these in the order they were stored, and sorting every upload of a type for each new
   * one gets slow. So the index on the fetch time finds the latest by that time first. Only a row that
   * was stored after it can be the answer instead, which happens once the clock went back.
   */
  #latestOfSource(input: PutInput) {
    const sameSource = sql`json_valid(${rawPayloads.requestParams})
      AND json_extract(${rawPayloads.requestParams}, '$.source') IS ${stringParam(input, 'source')}
      AND json_extract(${rawPayloads.requestParams}, '$.dataSource') IS ${stringParam(input, 'dataSource')}`
    const byTime = this.#matching(input, sameSource)
      .orderBy(desc(rawPayloads.fetchedAtMs), desc(rawPayloads.id)).limit(1).get()
    if (!byTime) return undefined

    // What was stored later has no later fetch time, or it would have been found. So it is among the
    // rows stored since and among those of the type up to that time. The shorter of the two is read:
    // the first is long for a type that seldom comes, the second for one that comes all the time.
    const newest = this.#db.select({ ref: sql<number>`max(${rawPayloads.ref})` }).from(rawPayloads).get()!.ref
    const since = newest - byTime.ref
    if (since === 0) return byTime
    const ofType = and(
      eq(rawPayloads.personId, input.personId), eq(rawPayloads.dataType, input.dataType),
      lte(rawPayloads.fetchedAtMs, byTime.fetchedAtMs),
    )
    const upToThen = this.#db.select({ n: sql<number>`count(*)` })
      .from(this.#db.select({ one: sql`1`.as('one') }).from(rawPayloads).where(ofType).limit(since).as('older')).get()!.n
    // The unary plus keeps SQLite on the index that belongs to the choice.
    const storedLater = this.#db.select(LATEST).from(rawPayloads).where(and(
      upToThen < since
        ? and(ofType, sql`+${rawPayloads.ref} > ${byTime.ref}`)
        : and(
            gt(rawPayloads.ref, byTime.ref),
            sql`+${rawPayloads.personId} = ${input.personId}`,
            sql`+${rawPayloads.dataType} = ${input.dataType}`,
            sql`+${rawPayloads.fetchedAtMs} <= ${byTime.fetchedAtMs}`,
          ),
      eq(rawPayloads.httpStatus, 200),
      sameSource,
    )).orderBy(upToThen < since ? sql`+${rawPayloads.ref} desc` : desc(rawPayloads.ref)).limit(1).get()
    return storedLater ?? byTime
  }

  /**
   * The row stored last among `input`'s person, data type, window and page token, of
   * those fetched since the person last connected. No credentials row leaves nothing out.
   */
  #latestOfWindow(input: PutInput) {
    return this.#latestMatching(input, and(
      eq(rawPayloads.windowStartMs, input.windowStartMs),
      eq(rawPayloads.windowEndMs, input.windowEndMs),
      sql`json_valid(${rawPayloads.requestParams})
        AND json_extract(${rawPayloads.requestParams}, '$.pageToken') IS ${stringParam(input, 'pageToken')}`,
      sql`not exists (select 1 from ${credentials} where ${credentials.personId} = ${input.personId}
        and ${credentials.obtainedAtMs} >= ${rawPayloads.fetchedAtMs})`,
    ))
  }

  /** The one stored last. Sorts what matches, so only for a `narrowing` to one window. */
  #latestMatching(input: Pick<PutInput, 'personId' | 'dataType'>, narrowing: SQL | undefined) {
    return this.#matching(input, narrowing).orderBy(sql`+${rawPayloads.ref} desc`).limit(1).get()
  }

  #matching(input: Pick<PutInput, 'personId' | 'dataType'>, narrowing: SQL | undefined) {
    return this.#db.select(LATEST).from(rawPayloads).where(and(
      eq(rawPayloads.personId, input.personId),
      eq(rawPayloads.dataType, input.dataType),
      eq(rawPayloads.httpStatus, 200),
      narrowing,
    ))
  }

  /**
   * Every payload of one person's that a replay can map, oldest fetch first. The replay puts them in
   * the order they were stored itself, since a clock can be set back: see inReplayOrder.
   *
   * Non-200 responses are excluded. The archive keeps them because a 429 body is evidence about
   * a sync, but there are no data points inside one to map.
   *
   * Ordered on fetch time rather than on window bounds, because a later body must land after the one
   * it corrects. Window bounds usually agree, which
   * is why they were the sort key first, but they are derived from the person's local day, so a
   * timezone that moves westward gives the same date earlier bounds than it had before. A window
   * first sort then puts the correction ahead of the reading it corrects and the replay lands the
   * stale one last.
   *
   * The id breaks a tie so two rows identical on fetch time still come back in a fixed order,
   * which is what lets a rebuild be deterministic.
   */
  listFor(personId: string): ArchivedPayload[] {
    return this.#db.select({
      id: rawPayloads.id,
      dataType: rawPayloads.dataType,
      requestParams: rawPayloads.requestParams,
      windowStartMs: rawPayloads.windowStartMs,
      windowEndMs: rawPayloads.windowEndMs,
      fetchedAtMs: rawPayloads.fetchedAtMs,
      fetchEpisodeId: rawPayloads.fetchEpisodeId,
      ref: rawPayloads.ref,
    }).from(rawPayloads)
      .where(and(eq(rawPayloads.personId, personId), eq(rawPayloads.httpStatus, 200)))
      .orderBy(asc(rawPayloads.fetchedAtMs), asc(rawPayloads.id))
      .all()
  }

  /**
   * The same list narrowed to the rows one caller archived, by the `source` key they wrote.
   *
   * A companion upload is one person's own phone pushing readings, and it is archived under
   * `{ source: COMPANION_SOURCE }`; a Google fetch carries a filter instead. Two callers care, and
   * they care from opposite ends: `/companion/cursors` wants only the phone's rows, and nothing
   * else in the codebase reads a source out of this column at all.
   *
   * In SQL rather than in the caller, and that is the whole point of the method. `requestParams`
   * is the archive's shape, so the predicate that reads it belongs beside the writer that defines
   * it, and a caller left to narrow the list itself would have to parse every row it did not want
   * first: a person's archive is every fetch ever taken, and the cursors route runs once an hour
   * per open dashboard.
   *
   * `json_extract` rather than a pattern match on the text. The column is written by
   * `JSON.stringify`, so it holds no whitespace to depend on today - and the key's position in
   * the object is not something a reader should have to know.
   *
   * `json_valid` guards it, and that guard is the reason this is not simply `json_extract` in a
   * comparison: the function *raises* `malformed JSON` rather than answering null, so one
   * unreadable row would fail the statement and turn a dashboard page load into a 500. A row that
   * cannot be classified is left out of the answer instead, which is the decision the caller used
   * to make by hand (`catch { continue }`) when this narrowing lived there. Every row this class
   * writes is valid JSON, so the guard is a guard and not a case.
   */
  listForSource(personId: string, source: string): ArchivedPayload[] {
    return this.#db.select({
      id: rawPayloads.id,
      dataType: rawPayloads.dataType,
      requestParams: rawPayloads.requestParams,
      windowStartMs: rawPayloads.windowStartMs,
      windowEndMs: rawPayloads.windowEndMs,
      fetchedAtMs: rawPayloads.fetchedAtMs,
      fetchEpisodeId: rawPayloads.fetchEpisodeId,
      ref: rawPayloads.ref,
    }).from(rawPayloads)
      .where(and(eq(rawPayloads.personId, personId), answeredFrom(source)))
      .orderBy(asc(rawPayloads.fetchedAtMs), asc(rawPayloads.id))
      .all()
  }

  /** Whether any of `dataSources` has a fetch of one data type archived under `source`. Stops at the first. */
  hasFetchFrom(input: { personId: string, dataType: string, source: string, dataSources: readonly string[] }): boolean {
    return this.#db.select({ id: rawPayloads.id }).from(rawPayloads).where(and(
      eq(rawPayloads.personId, input.personId),
      eq(rawPayloads.dataType, input.dataType),
      answeredFrom(input.source),
      inArray(dataSourceOf, [...input.dataSources]),
    )).limit(1).get() !== undefined
  }

  /**
   * The newest fetch per `requestParams.dataSource`, among one person's rows archived under
   * `source` - for the status panel, which needs to know when the phone last uploaded and which
   * of the person's sources its uploads resolved to (ingest writes the resolved source id there).
   *
   * One aggregate query, because GET /api/status asks this every three seconds for as long as a
   * sync runs, and the loop it replaced walked listForSource's whole answer and JSON.parse'd every
   * row: a phone that has synced for a year is tens of thousands of rows, all read to produce a
   * handful of ids and one timestamp. SQLite does the grouping over the same predicate
   * listForSource uses (the json_valid guard and the 200-only narrowing included, for the reasons
   * given there), and hands back one row per data source.
   *
   * A row with no dataSource groups under null rather than being dropped: it is still an upload,
   * and its fetch time still counts towards "when did the phone last sync". A caller that wants
   * only the ids filters the nulls itself.
   *
   * The statement is prepared once, on first use, and kept for the instance's life. A drizzle
   * query built inside the method would compile and prepare a fresh better-sqlite3 statement on
   * every call (see the samples insert in rebuild/replay.ts for what that cost at scale); a
   * three-second poll is nowhere near that scale, but it is also no reason to pay it. Lazily
   * rather than in the constructor, because most RawArchive instances - one per ingest
   * transaction - never ask this.
   */
  lastFetchedByDataSource(personId: string, source: string): Array<{ dataSource: string | null, lastFetchedAtMs: number }> {
    this.#lastFetchedByDataSource ??= prepareLastFetchedByDataSource(this.#db)
    return this.#lastFetchedByDataSource.all({ personId, source })
  }

  #lastFetchedByDataSource: ReturnType<typeof prepareLastFetchedByDataSource> | undefined

  // The person is part of the lookup rather than checked after it, so a caller cannot forget.
  // Every surface in section 11 reads through this, and there is no sharing mechanism in v1.
  // The one place that reads a body, so a repeated answer is whole for every reader.
  getBody(personId: string, id: string): string {
    const find = (rowId: string) => {
      const row = this.#db.select({ id: rawPayloads.id, requestParams: rawPayloads.requestParams, bodyGzip: rawPayloads.bodyGzip })
        .from(rawPayloads).where(and(eq(rawPayloads.id, rowId), eq(rawPayloads.personId, personId))).get()
      if (!row) throw new ConfigError(`raw payload ${rowId} not found for person ${personId}`)
      return row
    }
    const row = find(id)
    const holder = answerRowOf(row)
    return gunzipSync((holder === id ? row : find(holder)).bodyGzip).toString('utf8')
  }
}
