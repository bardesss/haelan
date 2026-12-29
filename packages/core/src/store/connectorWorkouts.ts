import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { dataTypeById } from '../api/catalogue.ts'
import { CONNECTOR_DATA_TYPE, connectorBody, connectorExternalId } from '../api/connectorWorkout.ts'
import type { ConnectorWorkout } from '../api/connectorWorkout.ts'
import type { SetRow } from '../api/mapConnectorWorkouts.ts'
import { mapSessions, sessionKindOf } from '../api/mapSessions.ts'
import type { SessionRow } from '../api/mapSessions.ts'
import { SampleKeys } from '../db/keys.ts'
import type { DbOrTx } from '../db/open.ts'
import { sessionSets, sessions } from '../db/schema/index.ts'
import { ConfigError } from '../errors.ts'
import { archiveForReplay } from '../sync/repeatedAnswer.ts'
import { CompanionRecords } from './companionRecords.ts'
import { datesMergedBefore } from './handPairs.ts'
import { RawArchive } from './rawArchive.ts'
import type { SourceRegistry } from './sources.ts'

/** The `requestParams.source` these workouts are archived under, as COMPANION_SOURCE is for the phone. */
const CONNECTOR_SOURCE = 'connector'

/** The catalogue entry of these workouts. */
const DATA_TYPE = dataTypeById(CONNECTOR_DATA_TYPE)!

/**
 * Stores, corrects and deletes the workouts of connected apps, so that a rebuild ends on the same.
 *
 * Made for one transaction, which the caller opens. When that rolls back after `write` returned, the
 * caller also has to call `sources.forget`, since the registry remembers a source that is gone then.
 */
export class ConnectorWorkouts {
  readonly #tx: DbOrTx
  readonly #sources: SourceRegistry
  readonly #archive: RawArchive
  readonly #records: CompanionRecords
  readonly #keys: SampleKeys

  constructor(tx: DbOrTx, sources: SourceRegistry) {
    this.#tx = tx
    this.#sources = sources
    this.#archive = new RawArchive(tx)
    this.#records = new CompanionRecords(tx)
    this.#keys = new SampleKeys(tx)
  }

  /**
   * Writes each workout in the place of what its app sent before under the same id. `changed` counts
   * the ones that were not stored like this already, and `localDates` are the days to derive again:
   * where those workouts are now, and where a moved one was.
   *
   * Throws on a workout the mapper cannot read, so that the transaction takes the whole batch back.
   * Otherwise it would be archived and counted without ever being shown.
   */
  write(input: {
    personId: string, sourceName: string, workouts: readonly ConnectorWorkout[], nowMs: number
  }): { changed: number, localDates: string[] } {
    const localDates = new Set<string>()
    let changed = 0
    try {
      for (const workout of input.workouts) {
        if (this.#writeOne(input, workout, localDates)) changed++
      }
    } catch (error) {
      // An earlier workout of the batch can have created the source, which is about to be rolled back.
      this.#sources.forget(input.personId)
      throw error
    }
    return { changed, localDates: [...localDates].sort() }
  }

  /** Deletes a workout until its app sends it again. Writes nothing when it is not stored. */
  remove(input: {
    personId: string, sourceName: string, workoutId: string, nowMs: number
  }): { deleted: boolean, localDates: string[] } {
    const { personId, nowMs } = input
    const recordId = connectorExternalId(input.sourceName, input.workoutId)
    const stored = this.#tx.select({ id: sessions.id }).from(sessions).where(and(
      eq(sessions.personId, personId), eq(sessions.kind, sessionKindOf(DATA_TYPE)), eq(sessions.externalId, recordId),
    )).get()
    if (!stored) return { deleted: false, localDates: [] }
    const { localDates } = this.#records.deleteRecords(
      { personId, dataType: DATA_TYPE, recordIds: [recordId], nowMs }, this.#keys,
    )
    return { deleted: true, localDates }
  }

  /** Answers whether anything was written. */
  #writeOne(
    input: { personId: string, sourceName: string, nowMs: number }, workout: ConnectorWorkout, localDates: Set<string>,
  ): boolean {
    const { personId, nowMs } = input
    const externalId = connectorExternalId(input.sourceName, workout.id)
    const body = connectorBody(input.sourceName, workout)
    // The mapper the rebuild uses, on the body it will read.
    const { sessions: [session], sets } = mapSessions({
      dataType: DATA_TYPE, personId, body, rawPayloadId: 'pending',
      resolveSource: (dataSource) => this.#sources.resolve(personId, dataSource, nowMs, this.#tx),
    })
    if (!session) throw new ConfigError(`workout '${workout.id}' cannot be read, its start and end need a time with an offset`)

    const lifted = this.#records.lift(personId, [externalId])
    // One per workout: a rebuild takes the rows of one episode for one answer.
    const fetchEpisodeId = randomUUID()
    const put = this.#archive.put({
      personId,
      dataType: DATA_TYPE.id,
      requestParams: { source: CONNECTOR_SOURCE, dataType: DATA_TYPE.id, dataSource: externalId },
      fetchEpisodeId,
      windowStartMs: session.startMs,
      windowEndMs: session.endMs,
      fetchedAtMs: nowMs,
      httpStatus: 200,
      body,
      // With the workout as its data source, this compares with the last version of this workout only.
      deduplicate: 'latest',
    })
    if (put.deduplicated && lifted.length === 0) return false

    const rawPayloadId = archiveForReplay(this.#tx, {
      personId, dataType: DATA_TYPE, fetchEpisodeId, lifted, keys: this.#keys, payloadIds: [put.id],
      repeated: put.deduplicated ? [{ payloadId: put.id, atMs: nowMs }] : [], rows: () => [],
    })[0]!
    for (const date of datesMergedBefore(this.#tx, session)) localDates.add(date)
    const previous = this.#upsert({ ...session, rawPayloadId })
    if (previous !== undefined) localDates.add(previous)
    localDates.add(session.localDate)
    replaceSessionSets(this.#tx, [session.id], sets)
    return true
  }

  /** Answers the day the workout was on, if it was stored. */
  #upsert(row: SessionRow): string | undefined {
    const previous = this.#tx.select({ localDate: sessions.localDate }).from(sessions).where(eq(sessions.id, row.id)).get()
    this.#tx.insert(sessions).values(row).onConflictDoUpdate({
      target: [sessions.personId, sessions.sourceId, sessions.kind, sessions.externalId],
      set: {
        startMs: row.startMs,
        startOffsetMinutes: row.startOffsetMinutes,
        endMs: row.endMs,
        endOffsetMinutes: row.endOffsetMinutes,
        localDate: row.localDate,
        attrs: row.attrs,
        rawPayloadId: row.rawPayloadId,
      },
    }).run()
    return previous?.localDate
  }
}

/**
 * The statements of `replaceSessionSets`, once per transaction handle. better-sqlite3 keeps every
 * prepared statement until the connection closes, and a rebuild calls this for each archived workout.
 */
const setStatements = new WeakMap<DbOrTx, ReturnType<typeof prepareSets>>()

function prepareSets(tx: DbOrTx) {
  return {
    drop: tx.delete(sessionSets).where(eq(sessionSets.sessionId, sql.placeholder('sessionId'))).prepare(),
    insert: tx.insert(sessionSets).values({
      sessionId: sql.placeholder('sessionId'),
      ordinal: sql.placeholder('ordinal'),
      exerciseOrdinal: sql.placeholder('exerciseOrdinal'),
      exerciseName: sql.placeholder('exerciseName'),
      exerciseExternalId: sql.placeholder('exerciseExternalId'),
      muscles: sql.placeholder('muscles'),
      exerciseNote: sql.placeholder('exerciseNote'),
      setNumber: sql.placeholder('setNumber'),
      side: sql.placeholder('side'),
      kind: sql.placeholder('kind'),
      kg: sql.placeholder('kg'),
      reps: sql.placeholder('reps'),
      seconds: sql.placeholder('seconds'),
      rpe: sql.placeholder('rpe'),
      rir: sql.placeholder('rir'),
    } as unknown as typeof sessionSets.$inferInsert).prepare(),
  }
}

/**
 * Makes `sets` the only sets of these sessions. Replaced and not merged, so a correction leaves none
 * of the old ones. The live write and the replay both use it.
 */
export function replaceSessionSets(tx: DbOrTx, sessionIds: readonly string[], sets: readonly SetRow[]): void {
  let statements = setStatements.get(tx)
  if (!statements) setStatements.set(tx, statements = prepareSets(tx))
  for (const sessionId of sessionIds) statements.drop.run({ sessionId })
  for (const set of sets) statements.insert.run({ ...set })
}
