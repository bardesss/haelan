import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { overrides, samples, sessions } from '../db/schema/index.ts'
import type { SessionKind } from '../db/schema/derived.ts'
import { workoutSummary } from '../api/workoutSummary.ts'
import { SampleKeys } from '../db/keys.ts'
import type { DeriveQueue } from './deriveQueue.ts'
import { ConfigError, OverrideChangedError } from '../errors.ts'
import { localDateOf } from '../derive/localDay.ts'
import { datesMergedWith } from './handPairs.ts'
import { sleepNeighbourDates } from '../derive/sleep.ts'
import { exerciseDatesSpanning } from '../sync/dirtyDates.ts'
import {
  dayMetricTarget, parseDayMetricTarget, parseSampleTarget, parseSessionTarget, sampleTarget, sessionTarget,
} from '../derive/targetKey.ts'
import type { OverrideScope } from '../derive/targetKey.ts'
import type { OverrideAction, OverrideLike } from '../derive/overrides.ts'

export interface PutOverrideInput {
  personId: string
  scope: OverrideScope
  targetKey: string
  action: OverrideAction
  correctedValue?: number
  reason: string
  nowMs: number
  /**
   * The override the caller believes this target holds, or null for none. Left out means
   * none, except on a day of nutrition, where it means whatever is there. Whether a workout was
   * strength training is the other answer that can be replaced, and only by naming the one it replaces.
   */
  replaces?: string | null
}

/** The one metric a day can be confirmed for: food is logged by hand, so its day can be unfinished. */
const CONFIRMABLE = 'nutrition'

/** The two scopes whose key is a session id. */
const namesSession = (scope: OverrideScope) => scope === 'session' || scope === 'session_strength'

export type StoredOverride = OverrideLike & { id: string, reason: string }

/** What a session override names, for a list that has to say which workout, night or food it was. */
export interface OverriddenSession {
  kind: SessionKind
  startMs: number
  startOffsetMinutes: number
  /** The day it is filed under, which for a night is the morning after its start. */
  localDate: string
  /** Of kind exercise only: a sauna or a train journey is not called a workout (countsAsWorkout). */
  exerciseType?: string | null
}

/** `session` is there only on an override that names a session whose session is stored for this person. */
export type ListedOverride = StoredOverride & { session?: OverriddenSession }

/**
 * Overrides are tier 1: a person's own correction is durable truth, not something a rebuild
 * regenerates. Writing one marks the days it affects so the derivation that applies it runs, and
 * removing one marks them again, which is what makes removal restore the original exactly.
 */
export class OverrideStore {
  readonly #db: DbOrTx

  readonly #queue: DeriveQueue

  constructor(db: DbOrTx, queue: DeriveQueue) {
    this.#db = db
    this.#queue = queue
  }

  /**
   * A day of nutrition holds one override at a time, and a new one takes the place of the last:
   * excluded and complete are two answers to the same question. So are the two answers to whether a
   * workout was strength training, where a caller has to say which it `replaces`. On every other target a second
   * override is refused with an OverrideChangedError, and so is a caller on any target that says
   * what it `replaces` when something else is stored by now. Nothing is written then.
   */
  put(input: PutOverrideInput): string {
    validate(input)
    const id = randomUUID()
    this.#db.transaction((tx) => {
      this.#dropReplaced(tx, input)
      tx.insert(overrides).values({
        id,
        personId: input.personId,
        scope: input.scope,
        targetKey: input.targetKey,
        action: input.action,
        correctedValue: input.correctedValue ?? null,
        reason: input.reason,
        createdAtMs: input.nowMs,
      }).run()
      this.#markAffected(tx, input.personId, input.scope, input.targetKey, input.nowMs)
    })
    return id
  }

  #dropReplaced(tx: DbOrTx, input: PutOverrideInput): void {
    const isReplaceable = input.scope === 'session_strength' ? input.replaces !== undefined
      : input.scope === 'day_metric' && parseDayMetricTarget(input.targetKey).metric === CONFIRMABLE
    // Compared parsed, because a key is stored as it was sent: other spacing or field order is
    // the same day under a text the unique index does not recognise.
    const target = canonicalKey(input.scope, input.targetKey)
    const held = tx.select({ id: overrides.id, targetKey: overrides.targetKey }).from(overrides)
      .where(and(eq(overrides.personId, input.personId), eq(overrides.scope, input.scope))).all()
      .filter((row) => canonicalKey(input.scope, row.targetKey) === target)
    // Inside the write's own transaction, so nothing can be stored between this and the insert.
    // One id cannot stand for a day held twice under two spellings, so that is refused as well.
    const isOther = input.replaces !== undefined && (held.length > 1 || (held[0]?.id ?? null) !== input.replaces)
    if (isOther || (!isReplaceable && held.length > 0)) {
      throw new OverrideChangedError('the override stored here is not the one this would replace')
    }
    if (!isReplaceable) return
    for (const row of held) tx.delete(overrides).where(eq(overrides.id, row.id)).run()
  }

  remove(input: { personId: string, id: string, nowMs: number }): void {
    this.#db.transaction((tx) => {
      // Scoped by personId as well as id: an id is not a secret, and master design section 15
      // is that an account sees and touches only its own data. Without this, holding another
      // person's override id would delete their override and requeue their day.
      const owned = and(eq(overrides.id, input.id), eq(overrides.personId, input.personId))
      const row = tx.select().from(overrides).where(owned).get()
      if (!row) return
      tx.delete(overrides).where(owned).run()
      // Read before delete, and mark after: the day has to be recomputed without the override,
      // and the row is the only place its target was recorded.
      this.#markAffected(tx, row.personId, row.scope, row.targetKey, input.nowMs)
    })
  }

  /**
   * One override, scoped by person as well as id for the reason remove's own WHERE is: an id is
   * not a secret, and a caller that could read somebody else's row by holding one would learn
   * which day it names and why it was written. Null covers both "no such override" and "not
   * yours", which are the same answer to anyone who is not its owner.
   */
  get(personId: string, id: string): StoredOverride | null {
    const row = this.#db.select().from(overrides)
      .where(and(eq(overrides.id, id), eq(overrides.personId, personId))).get()
    return row === undefined ? null : toStored(row)
  }

  listFor(personId: string): StoredOverride[] {
    return this.#db.select().from(overrides).where(eq(overrides.personId, personId)).all().map(toStored)
  }

  /** listFor with each session named. Apart from it, because the derivation reads listFor and needs none of this. */
  listNamed(personId: string): ListedOverride[] {
    return this.listFor(personId).map((item) => {
      if (!namesSession(item.scope)) return item
      try {
        const session = this.#sessionOf(personId, item.targetKey)
        return session === undefined ? item : { ...item, session }
      } catch {
        // A key or attrs that cannot be read leaves its own row unnamed, not the whole list unanswered.
        return item
      }
    })
  }

  #sessionOf(personId: string, targetKey: string): OverriddenSession | undefined {
    // By person as well as id: an override can be written for any id, and somebody else's session is
    // answered as one that is not there.
    const row = this.#db.select().from(sessions)
      .where(and(eq(sessions.id, parseSessionTarget(targetKey)), eq(sessions.personId, personId))).get()
    if (row === undefined) return undefined
    const { kind, startMs, startOffsetMinutes, localDate } = row
    return {
      kind, startMs, startOffsetMinutes, localDate,
      ...(kind === 'exercise' ? { exerciseType: workoutSummary(JSON.parse(row.attrs)).exerciseType } : {}),
    }
  }

  /**
   * Which local day a target falls on, or null when nothing names one yet.
   *
   * The same answer `#markAffected` marks the queue with, exposed because a caller that writes an
   * override has to say which day it touched and then ask whether that day is still queued. A
   * second copy of this resolution in the route would be a day reported that could disagree with
   * the day marked, which is the one disagreement nobody would notice.
   */
  affectedLocalDate(input: { personId: string, scope: OverrideScope, targetKey: string }): string | null {
    return this.#localDateOf(this.#db, input.personId, input.scope, input.targetKey)
  }

  /**
   * Every local day a write to this target re-derives, sorted and without repeats: the target's own
   * day, the nights either side of a sleep session, the days tied to a workout by a merge by hand or by a
   * copy across midnight, and the workout days a heart rate reading feeds. Empty when nothing names a day yet. The same list `#markAffected` marks, for the reason
   * `affectedLocalDate` gives.
   */
  affectedLocalDates(input: { personId: string, scope: OverrideScope, targetKey: string }): string[] {
    return this.#affectedDates(this.#db, input.personId, input.scope, input.targetKey)
  }

  #markAffected(tx: DbOrTx, personId: string, scope: OverrideScope, targetKey: string, nowMs: number): void {
    // Nothing to mark is an ordinary answer: an override can be written before a backfill has
    // reached the day it targets, and the sync that writes those rows marks the day itself.
    for (const localDate of this.#affectedDates(tx, personId, scope, targetKey)) {
      this.#queue.markDirty({ personId, localDate, nowMs }, tx)
    }
  }

  #affectedDates(tx: DbOrTx, personId: string, scope: OverrideScope, targetKey: string): string[] {
    // Read by the body age alone, which is worked out on read: nothing stored changes with it.
    if (scope === 'session_strength') return []
    const localDate = this.#localDateOf(tx, personId, scope, targetKey)
    if (localDate === null) return []
    const dates = new Set<string>([localDate])
    // An excluded or restored sleep piece changes the chain it was in, which can reach the night
    // on either side.
    if (scope === 'session') {
      const kind = tx.select({ kind: sessions.kind }).from(sessions)
        .where(and(eq(sessions.id, parseSessionTarget(targetKey)), eq(sessions.personId, personId))).get()?.kind
      if (kind === 'sleep') {
        for (const date of sleepNeighbourDates([localDate])) dates.add(date)
      } else if (kind === 'exercise') {
        for (const date of datesMergedWith(tx, personId, localDate)) dates.add(date)
      }
    }
    // A workout is filed on the date it ends, so a heart rate reading before midnight belongs to
    // a workout on the next date, and workoutZones reads that reading.
    if (scope === 'sample') {
      const target = parseSampleTarget(targetKey)
      if (target.metric === 'heart_rate') {
        for (const date of exerciseDatesSpanning(tx, { personId, utcMs: [target.utcMs] })) dates.add(date)
      }
    }
    return [...dates].sort()
  }

  #localDateOf(tx: DbOrTx, personId: string, scope: OverrideScope, targetKey: string): string | null {
    if (scope === 'day_metric') return parseDayMetricTarget(targetKey).localDate

    if (namesSession(scope)) {
      const target = parseSessionTarget(targetKey)
      const row = tx.select({ localDate: sessions.localDate }).from(sessions)
        .where(and(eq(sessions.id, target), eq(sessions.personId, personId))).get()
      return row?.localDate ?? null
    }

    const target = parseSampleTarget(targetKey)
    // Bound to the write's own transaction handle, so the refs it resolves cannot outlive it.
    const keys = new SampleKeys(tx)
    // The IfKnown pair, because "nothing to mark" is an ordinary answer here and the caller above
    // already says why: an override can be written before a backfill has reached the day it
    // targets, and then neither the source nor the metric need exist yet. Resolving them strictly
    // would turn that into a thrown write, and `metricRef` would additionally leave a dictionary
    // row behind for a metric this instance may never sample.
    const personRef = keys.personRefIfKnown(personId)
    const sourceRef = keys.sourceRefIfKnown(target.source)
    const metricRef = keys.metricRefIfKnown(target.metric)
    if (personRef === undefined || sourceRef === undefined || metricRef === undefined) return null

    // The row's own offset, never the person's current timezone: the offset in force at that
    // instant is what decides which local day the reading belongs to.
    const row = tx.select({ tzOffsetMinutes: samples.tzOffsetMinutes }).from(samples).where(and(
      eq(samples.personRef, personRef),
      eq(samples.sourceRef, sourceRef),
      eq(samples.metricRef, metricRef),
      eq(samples.utcMs, target.utcMs),
    )).get()
    return row ? localDateOf(target.utcMs, row.tzOffsetMinutes) : null
  }
}

// One shape for both readers: a field added to the row and not to one of two copies of this
// would be a field the derivation sees from listFor and not from get.
function toStored(row: typeof overrides.$inferSelect): StoredOverride {
  return {
    id: row.id,
    scope: row.scope,
    targetKey: row.targetKey,
    action: row.action,
    correctedValue: row.correctedValue ?? null,
    reason: row.reason,
  }
}

/** A key as the builders in targetKey.ts write it, however it was spelled. */
function canonicalKey(scope: OverrideScope, key: string): string {
  if (scope === 'sample') return sampleTarget(parseSampleTarget(key))
  return namesSession(scope) ? sessionTarget(parseSessionTarget(key)) : dayMetricTarget(parseDayMetricTarget(key))
}

function validate(input: PutOverrideInput): void {
  // Parsing is the validation: each parser throws a ConfigError when the key is not the shape
  // its scope promises, which is how a key built by hand fails at write time rather than at
  // derivation time, where it would look like a day with no override at all.
  if (input.scope === 'sample') parseSampleTarget(input.targetKey)
  else if (namesSession(input.scope)) parseSessionTarget(input.targetKey)
  else parseDayMetricTarget(input.targetKey)

  if (input.action === 'confirm') {
    if (input.scope !== 'session_strength' && (input.scope !== 'day_metric' || parseDayMetricTarget(input.targetKey).metric !== CONFIRMABLE)) {
      throw new ConfigError(`a confirming override can only name a day of ${CONFIRMABLE} or a session_strength`)
    }
    if (input.correctedValue !== undefined) {
      throw new ConfigError('a confirming override cannot carry a corrected value')
    }
  }
  if (input.action === 'correct' && input.scope !== 'sample') {
    throw new ConfigError(
      `a ${input.scope} override cannot correct a figure: a corrected figure at `
      + 'that scope names none of the values derived from it, and nothing per source to be inspected against',
    )
  }
  if (input.action === 'correct' && input.correctedValue === undefined) {
    throw new ConfigError('a correcting override needs a corrected value')
  }
  if (input.action === 'exclude' && input.correctedValue !== undefined) {
    throw new ConfigError('an excluding override cannot carry a corrected value')
  }
}
