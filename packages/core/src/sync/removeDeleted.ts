import { and, between, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import type { SQL, SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { SampleKeys } from '../db/keys.ts'
import { companionDeletions, companionRecordSamples, credentials, rawPayloads, samples, sessions, sources } from '../db/schema/index.ts'
import type { DataType } from '../api/catalogue.ts'
import { mapWindowSamples } from '../api/mapSamples.ts'
import type { SampleRow } from '../api/mapSamples.ts'
import { sessionKindOf } from '../api/mapSessions.ts'
import { pointIdOf } from '../api/pointName.ts'
import type { PointAnswer } from '../api/client.ts'
import { COMPANION_SOURCE, RawArchive } from '../store/rawArchive.ts'
import { CompanionRecords } from '../store/companionRecords.ts'
import { localDateOf } from '../derive/localDay.ts'
import { sleepNeighbourDates } from '../derive/sleep.ts'
import { namesIn } from './runJob.ts'
import type { JobDeps, SeenInRun } from './runJob.ts'

/** More entries of one type confirmed gone in one run than this, and none of them is removed. */
export const MAX_REMOVED = 25
/** More missing entries than this, and nothing is asked: that many at once is not a person tidying up. */
export const MAX_QUESTIONS = 100
/** How many entries of a source are tried until one is found that Google still has. */
export const MAX_CONTROLS = 3

// Under SQLite's 999 bound-parameter cap once the person and a few fixed values ride along.
const NAME_CHUNK = 500
// A window's bounds are in the person's zone and an entry's day is read in its own. No two zones
// are further apart than 26 hours.
const ZONE_SPREAD_MS = 26 * 3_600_000

export interface RemoveDeletedInput {
  personId: string
  dataType: DataType
  /** What the run that just fetched this type saw. */
  seen: SeenInRun
  deps: JobDeps
  shouldStop?: () => boolean
}

export interface RemoveDeletedResult {
  removed: number
  /** More looked deleted at once than a run may remove, so nothing was. */
  heldBack: boolean
}

/**
 * Removes the entries that were deleted in Google Health since they were fetched.
 *
 * Google's list has no mark for a deleted entry, so an entry missing from a complete list is only a
 * reason to ask for it by name. Google has to say it does not exist, and has to hand over another
 * entry of the same source both before and after, or a Google that answers "not found" to every
 * question would empty a week. Any other answer to any question removes nothing of this type in this
 * run, and so does a throw. The next sync asks again.
 */
export async function removeDeleted(input: RemoveDeletedInput): Promise<RemoveDeletedResult> {
  const { personId, dataType: t, seen, deps } = input
  const nothing: RemoveDeletedResult = { removed: 0, heldBack: false }
  const holdBack = (reason: string): RemoveDeletedResult => {
    console.error(`sync: held back ${t.id} removals for ${personId}: ${reason}`)
    return { removed: 0, heldBack: true }
  }

  const connectedAtMs = connectedSince(deps.db, personId)
  if (connectedAtMs === null) return nothing
  const missing = missingEntries(deps.db, { personId, dataType: t, seen, connectedAtMs })
  if (missing.size === 0) return nothing
  if (missing.size > MAX_QUESTIONS) return holdBack(`${missing.size} entries are missing at once`)

  // A server that is stopping gets no answer, which ends the step like any other unclear one.
  const ask = async (name: string): Promise<PointAnswer> =>
    input.shouldStop?.() === true ? 'unclear' : deps.client.askDataPoint({ personId, dataType: t, name })

  const controls = new Map<string, string>()
  const origins = new Map([...missing.values()].flat().map((origin) => [origin.key, origin]))
  for (const origin of origins.values()) {
    for (const name of controlCandidates(deps.db, { personId, dataType: t, seen, missing, origin })) {
      const answer = await ask(name)
      if (answer === 'unclear') return nothing
      if (answer === 'gone') continue
      controls.set(origin.key, name)
      break
    }
  }

  const gone: string[] = []
  for (const [name, from] of missing) {
    if (!from.every((origin) => controls.has(origin.key))) continue
    const answer = await ask(name)
    if (answer === 'unclear') return nothing
    if (answer === 'gone') gone.push(name)
    if (gone.length > MAX_REMOVED) {
      return holdBack(`more than ${MAX_REMOVED} of ${missing.size} missing entries are gone`)
    }
  }
  if (gone.length === 0) return nothing

  const vouching = new Set(gone.flatMap((name) => missing.get(name)!.map((origin) => controls.get(origin.key)!)))
  for (const name of vouching) {
    if (await ask(name) !== 'present') return nothing
  }

  return deps.db.transaction((tx) => {
    // The questions took time, and the phone, a reconnect or a disconnect can have come between.
    if (connectedSince(tx, personId) !== connectedAtMs) return nothing
    const still = missingEntries(tx, { personId, dataType: t, seen, connectedAtMs })
    const recordIds = gone.filter((name) => still.has(name))
    if (recordIds.length === 0) return nothing
    const nowMs = deps.now()
    const { localDates } = new CompanionRecords(tx).deleteRecords(
      { personId, dataType: t, recordIds, nowMs }, new SampleKeys(tx),
    )
    // A night that goes changes which chain its neighbours join.
    const dirty = new Set([...localDates, ...(t.id === 'sleep' ? sleepNeighbourDates(localDates) : [])])
    for (const localDate of dirty) deps.deriveQueue?.markDirty({ personId, localDate, nowMs }, tx)
    return { removed: recordIds.length, heldBack: false }
  })
}

/** When the person last connected to Google, or null when they are not connected now. */
function connectedSince(db: DbOrTx, personId: string): number | null {
  const row = db.select({ obtainedAtMs: credentials.obtainedAtMs, revokedAtMs: credentials.revokedAtMs })
    .from(credentials).where(eq(credentials.personId, personId)).get()
  return row === undefined || row.revokedAtMs !== null ? null : row.obtainedAtMs
}

/**
 * Where an entry comes from, which a control has to share: the source, and the Google user its name
 * is under. A person who connected another account can hold entries of both under one source, and
 * an entry of the one account says nothing about how Google answers for the other.
 */
interface Origin { key: string, sourceId: string, namePrefix: string }

const originOf = (name: string, sourceId: string): Origin => {
  const namePrefix = name.slice(0, name.lastIndexOf('/') + 1)
  return { key: `${sourceId} ${namePrefix}`, sourceId, namePrefix }
}

/**
 * The entries Google may have deleted, by name, with every origin their rows have. Only these are
 * asked for, and the removal checks again that they still qualify.
 *
 * A removal takes every row of a name, so one row that does not qualify keeps the whole name.
 */
function missingEntries(db: DbOrTx, input: {
  personId: string, dataType: DataType, seen: SeenInRun, connectedAtMs: number,
}): Map<string, Origin[]> {
  const { personId, dataType: t, seen } = input
  const found = new Map<string, Origin[]>()
  const windows = seen.completeWindows
  if (windows.length === 0) return found

  const inFetchedDays = storedEntries(db, personId, t, (column) => between(
    column.atMs,
    Math.min(...windows.map((w) => w.startMs)) - ZONE_SPREAD_MS,
    Math.max(...windows.map((w) => w.endMs)) + ZONE_SPREAD_MS,
  ))
  const names = new Set(inFetchedDays.map((row) => row.name)
    .filter((name) => !seen.names.has(name) && pointIdOf(name, t.id) !== null))

  const wroteReading = readingWriters(db, personId, t)
  const phoneLetGo = phoneLetGoOf(db, personId, t, input.connectedAtMs)
  const qualifies = (row: StoredEntry): boolean =>
    row.oneInstant
    && listedCompletely(row, t, seen)
    && (isPhoneUpload(row.requestParams)
      ? phoneLetGo(row)
      : isFromConnection(row.fetchedAtMs, input.connectedAtMs) && wroteReading(row))

  const kept = new Set<string>()
  for (const row of storedByName(db, personId, t, [...names])) {
    if (!qualifies(row)) kept.add(row.name)
    const origins = found.get(row.name) ?? []
    found.set(row.name, [...origins, originOf(row.name, row.sourceId)])
  }
  for (const name of kept) found.delete(name)
  return found
}

/** Whether the entry's own time, read as Google's filter for the type reads it, is on a day that arrived complete. */
function listedCompletely(row: StoredEntry, t: DataType, seen: SeenInRun): boolean {
  switch (t.filterMember) {
    case 'interval.civil_start_time': {
      const localDate = localDateOf(row.atMs, row.offsetMinutes)
      return seen.completeWindows.some((w) => w.localDate === localDate)
    }
    case 'interval.end_time':
    case 'sample_time.physical_time':
      return seen.completeWindows.some((w) => row.atMs >= w.startMs && row.atMs < w.endMs)
    default:
      return false
  }
}

/**
 * Later than, not at: the time is from before the request, so an equal one may be an answer for the
 * account before.
 */
function isFromConnection(fetchedAtMs: number | null, connectedAtMs: number): boolean {
  return fetchedAtMs !== null && fetchedAtMs > connectedAtMs
}

function isPhoneUpload(requestParams: string | null): boolean {
  if (requestParams === null) return false
  return (JSON.parse(requestParams) as { source?: unknown } | null)?.source === COMPANION_SOURCE
}

/**
 * Whether a reading was last written by an entry linked to it. Two entries of one source at one
 * instant share a stored reading. When the other one has a name, its own link keeps the reading.
 * When it has none, nothing would, and removing the missing entry would take the reading of one
 * that still exists.
 */
function readingWriters(db: DbOrTx, personId: string, t: DataType): (row: StoredEntry) => boolean {
  if (t.target !== 'samples') return () => true
  const archive = new RawArchive(db)
  const namesOf = new Map<string, Set<string>>()
  return (row) => {
    if (row.rawPayloadId === null) return false
    let names = namesOf.get(row.rawPayloadId)
    if (names === undefined) {
      names = new Set(namesIn([{ body: archive.getBody(personId, row.rawPayloadId) }]))
      namesOf.set(row.rawPayloadId, names)
    }
    if (names.has(row.name)) return true
    return storedEntries(db, personId, t, (column) => and(
      eq(column.sourceId, row.sourceId), eq(column.atMs, row.atMs),
    )).some((other) => names.has(other.name))
  }
}

/**
 * Whether a reading the phone wrote last is one the phone no longer has there, so that only Google
 * can still have it. The entry's link kept the reading when the phone deleted or moved its record,
 * and nothing else would ever take it out.
 *
 * Every point of that upload at the reading has to carry the id of a record the person's phone has
 * since deleted, or has since moved to another time under the same source. A record of another
 * upload at the same moment needs no look here: its own link keeps the reading. A point without a
 * name has no link, so one in any archived answer or upload of those days keeps the entry.
 *
 * The time of an upload says nothing about Google, so the connection is checked on Google's own
 * answers: one fetched since the person connected has to have listed the entry.
 */
function phoneLetGoOf(
  db: DbOrTx, personId: string, t: DataType, connectedAtMs: number,
): (row: StoredEntry) => boolean {
  // A session has a row of its own for each name, so no phone record shares one with Google's.
  if (t.target !== 'samples') return () => false
  const archive = new RawArchive(db)
  const pointsAt = (body: string, row: StoredEntry): SampleRow[] =>
    mapWindowSamples({
      dataType: t, personId, resolveSource: () => row.sourceId, pages: [{ body, rawPayloadId: '' }],
    }).filter((point) => point.utcMs === row.atMs)
  const isDeleted = (recordId: string | undefined): boolean =>
    recordId !== undefined && db.select({ recordId: companionDeletions.recordId }).from(companionDeletions).where(and(
      eq(companionDeletions.personId, personId), eq(companionDeletions.recordId, recordId),
      eq(companionDeletions.dataType, t.id),
    )).get() !== undefined
  // Its link says where a record is now. One under another source says nothing about this reading,
  // and one that spans time may still cover it.
  const hasMoved = (recordId: string | undefined, row: StoredEntry): boolean => {
    if (recordId === undefined) return false
    const links = storedEntries(db, personId, t, (column) => and(
      eq(column.name, recordId), eq(column.sourceId, row.sourceId),
    ))
    return links.length > 0 && links.every((link) => link.oneInstant && link.atMs !== row.atMs)
  }
  return (row) => {
    if (row.rawPayloadId === null) return false
    const written = pointsAt(archive.getBody(personId, row.rawPayloadId), row)
    if (written.length === 0 || !written.every((point) => isDeleted(point.recordId) || hasMoved(point.recordId, row))) return false

    let listedByGoogle = false
    for (const payload of db.select({
      id: rawPayloads.id, fetchedAtMs: rawPayloads.fetchedAtMs, requestParams: rawPayloads.requestParams,
    }).from(rawPayloads).where(and(
      eq(rawPayloads.personId, personId), eq(rawPayloads.dataType, t.id), eq(rawPayloads.httpStatus, 200),
      lte(rawPayloads.windowStartMs, row.atMs + ZONE_SPREAD_MS), gte(rawPayloads.windowEndMs, row.atMs - ZONE_SPREAD_MS),
    )).all()) {
      const body = archive.getBody(personId, payload.id)
      if (pointsAt(body, row).some((point) => point.recordId === undefined)) return false
      listedByGoogle ||= !isPhoneUpload(payload.requestParams) && isFromConnection(payload.fetchedAtMs, connectedAtMs)
        && namesIn([{ body }]).includes(row.name)
    }
    return listedByGoogle
  }
}

/** Entries of the origin that are not missing: those this run listed first, then the newest. */
function controlCandidates(db: DbOrTx, input: {
  personId: string, dataType: DataType, seen: SeenInRun, missing: ReadonlyMap<string, unknown>, origin: Origin,
}): string[] {
  const { personId, dataType: t, seen, missing, origin } = input
  const usable = (rows: StoredEntry[]) => rows
    .filter((row) => pointIdOf(row.name, t.id) !== null && !missing.has(row.name)
      && originOf(row.name, row.sourceId).key === origin.key)
    .sort((a, b) => b.atMs - a.atMs)
    .map((row) => row.name)
  const listed = usable(storedByName(db, personId, t, [...seen.names]))
  if (listed.length >= MAX_CONTROLS) return listed.slice(0, MAX_CONTROLS)
  const newest = usable(storedEntries(db, personId, t, (column) => and(
    eq(column.sourceId, origin.sourceId),
    // Not LIKE, which ignores case and gives some characters a meaning.
    sql`substr(${column.name}, 1, ${origin.namePrefix.length}) = ${origin.namePrefix}`,
  ), missing.size + listed.length + MAX_CONTROLS))
  return [...new Set([...listed, ...newest])].slice(0, MAX_CONTROLS)
}

interface StoredEntry {
  name: string
  sourceId: string
  /** The instant Google's filter for the type looks at: a start, a sample's own time, or a night's end. */
  atMs: number
  /** The entry's own offset at its start. */
  offsetMinutes: number
  /** False for a link that spans time, whose removal would reach past one reading. */
  oneInstant: boolean
  /** The archived answer the row was last written from. All three are null when there is none. */
  rawPayloadId: string | null
  fetchedAtMs: number | null
  requestParams: string | null
}

interface EntryColumns { name: SQLWrapper, sourceId: SQLWrapper, atMs: SQLWrapper }

function storedByName(db: DbOrTx, personId: string, t: DataType, names: readonly string[]): StoredEntry[] {
  const rows: StoredEntry[] = []
  for (let i = 0; i < names.length; i += NAME_CHUNK) {
    rows.push(...storedEntries(db, personId, t, (column) =>
      inArray(column.name, names.slice(i, i + NAME_CHUNK))))
  }
  return rows
}

/**
 * One person's stored entries of one checked type, newest first. Readings are found through their
 * links, never by scanning `samples`.
 */
function storedEntries(
  db: DbOrTx, personId: string, t: DataType, where: (column: EntryColumns) => SQL | undefined, limit = -1,
): StoredEntry[] {
  const payload = {
    rawPayloadId: rawPayloads.id, fetchedAtMs: rawPayloads.fetchedAtMs, requestParams: rawPayloads.requestParams,
  }
  if (t.target === 'sessions') {
    const atMs = t.filterMember === 'interval.end_time' ? sessions.endMs : sessions.startMs
    return db.select({
      name: sessions.externalId, sourceId: sessions.sourceId, atMs, offsetMinutes: sessions.startOffsetMinutes, ...payload,
    }).from(sessions)
      .leftJoin(rawPayloads, eq(rawPayloads.id, sessions.rawPayloadId))
      .where(and(
        eq(sessions.personId, personId), eq(sessions.kind, sessionKindOf(t)),
        where({ name: sessions.externalId, sourceId: sessions.sourceId, atMs }),
      ))
      .orderBy(desc(atMs)).limit(limit).all()
      .map((row) => ({ ...row, oneInstant: true }))
  }

  const keys = new SampleKeys(db)
  const metricRef = keys.metricRefIfKnown(t.metric)
  if (metricRef === undefined) return []
  const link = companionRecordSamples
  return db.select({
    name: link.recordId, sourceId: sources.id, atMs: link.firstUtcMs, lastMs: link.lastUtcMs,
    offsetMinutes: samples.tzOffsetMinutes, ...payload,
  }).from(link)
    .innerJoin(sources, and(eq(sources.ref, link.sourceRef), eq(sources.personId, personId)))
    .leftJoin(samples, and(
      eq(samples.personRef, link.personRef), eq(samples.sourceRef, link.sourceRef),
      eq(samples.metricRef, link.metricRef), eq(samples.utcMs, link.firstUtcMs),
    ))
    .leftJoin(rawPayloads, eq(rawPayloads.ref, samples.rawPayloadRef))
    .where(and(
      eq(link.personRef, keys.personRef(personId)), eq(link.metricRef, metricRef),
      // Names the person's sources outright, so a search by time can use the index of a series.
      inArray(link.sourceRef, db.select({ ref: sources.ref }).from(sources).where(eq(sources.personId, personId))),
      where({ name: link.recordId, sourceId: sources.id, atMs: link.firstUtcMs }),
    ))
    .orderBy(desc(link.firstUtcMs)).limit(limit).all()
    .flatMap(({ lastMs, offsetMinutes, ...row }) => {
      const oneInstant = lastMs === row.atMs
      // A link whose reading is not there has nothing to remove.
      if (offsetMinutes === null && oneInstant) return []
      return [{ ...row, offsetMinutes: offsetMinutes ?? 0, oneInstant }]
    })
}
