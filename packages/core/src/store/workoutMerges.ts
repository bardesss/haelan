import { randomUUID } from 'node:crypto'
import { and, between, eq } from 'drizzle-orm'
import { countsAsWorkout } from '../api/exerciseCategory.ts'
import { workoutDetail, workoutSummary } from '../api/workoutSummary.ts'
import type { DbOrTx } from '../db/open.ts'
import { sessions, workoutMerges } from '../db/schema/index.ts'
import { exerciseTypeOf } from '../derive/exercise.ts'
import { shiftLocalDateClamped } from '../derive/localDay.ts'
import { splitWorkouts } from '../derive/workoutSessions.ts'
import { ConfigError } from '../errors.ts'
import { mergedWorkoutFor, mergeRuleFor, readMergedWorkouts } from '../query/mergedWorkouts.ts'
import { readSession } from '../query/sessions.ts'
import type { WorkoutSession } from '../query/sessions.ts'
import type { DeriveQueue } from './deriveQueue.ts'
import { datesMergedWith, handMergedOn, overlapRatioOf, readHandPairs } from './handPairs.ts'

/** A merge that was made or undone, with the days whose figures it changes, sorted. */
export interface WorkoutMerge { id: string, localDates: string[] }

export type MergeCandidate = Pick<
  WorkoutSession, 'id' | 'sourceId' | 'sources' | 'startMs' | 'startOffsetMinutes' | 'endMs' | 'endOffsetMinutes' | 'localDate'
> & { exerciseType: string | null, name: string | null }

const typeOf = (workout: WorkoutSession) => workoutSummary(workout.attrs).exerciseType
const counts = (workout: WorkoutSession) => workout.kind === 'exercise' && !workout.excluded && countsAsWorkout(typeOf(workout))

/**
 * The workouts a person made one by hand. Tier 1, like an override: their own decision, which a rebuild
 * leaves alone. Nothing about the workouts themselves is stored; every read joins them
 * (derive/handMerge.ts), so taking the row away is all it takes to have the two back.
 */
export class WorkoutMergeStore {
  readonly #db: DbOrTx

  readonly #queue: DeriveQueue

  constructor(db: DbOrTx, queue: DeriveQueue) {
    this.#db = db
    this.#queue = queue
  }

  /**
   * What a workout can be merged with: the other workouts from the day before to the day after, the
   * nearest first, by the time between the two and then by when they start.
   */
  candidates(personId: string, sessionId: string): MergeCandidate[] {
    const workout = this.#workout(this.#db, personId, sessionId)
    if (workout === null) return []
    const canMerge = this.#canMerge(this.#db, personId, workout)
    if (!canMerge(workout)) return []
    const gap = (other: WorkoutSession) => Math.max(0, other.startMs - workout.endMs, workout.startMs - other.endMs)
    const apart = (other: WorkoutSession) => Math.abs(other.startMs - workout.startMs)
    return readMergedWorkouts(this.#db, { personId, ...around(workout), rule: mergeRuleFor(this.#db, personId) })
      .filter((other) => other.id !== workout.id && canMerge(other))
      .sort((a, b) => gap(a) - gap(b) || apart(a) - apart(b))
      .map((other) => ({
        id: other.id, sourceId: other.sourceId, sources: other.sources,
        startMs: other.startMs, startOffsetMinutes: other.startOffsetMinutes,
        endMs: other.endMs, endOffsetMinutes: other.endOffsetMinutes,
        localDate: other.localDate, exerciseType: typeOf(other), name: workoutDetail(other.attrs).displayName,
      }))
  }

  /**
   * Makes the workouts of these two sessions one. Either can be several copies already; the merge
   * names the best ranked copy of each. Refused with a ConfigError for what `candidates` does not list.
   */
  put(input: { personId: string, sessionId: string, withSessionId: string, nowMs: number }): WorkoutMerge {
    const { personId } = input
    return this.#db.transaction((tx) => {
      const workout = this.#workout(tx, personId, input.sessionId)
      const other = this.#workout(tx, personId, input.withSessionId)
      if (workout === null || other === null) throw new ConfigError('there is no such workout')
      if (workout.id === other.id) throw new ConfigError('these are one workout already')
      const canMerge = this.#canMerge(tx, personId, workout)
      if (!canMerge(workout) || !canMerge(other)) throw new ConfigError('only a workout that counts can be merged')
      const { from, to } = around(workout)
      if (other.localDate < from || other.localDate > to) throw new ConfigError('these workouts are more than a day apart')

      const { id } = tx.insert(workoutMerges).values({
        id: randomUUID(), personId, ...inOrder(this.#nameOf(tx, workout.id), this.#nameOf(tx, other.id)), createdAtMs: input.nowMs,
      }).returning({ id: workoutMerges.id }).get()
      return { id, localDates: this.#mark(tx, personId, [workout.localDate, other.localDate], input.nowMs) }
    })
  }

  /** Undoes a merge, or answers null when this person has none by that id. */
  remove(input: { personId: string, id: string, nowMs: number }): WorkoutMerge | null {
    const { personId, id } = input
    return this.#db.transaction((tx) => {
      const pair = readHandPairs(tx, personId).find((one) => one.id === id)
      // Before the delete, while the days still hang together.
      const localDates = pair === undefined ? [] : this.#mark(tx, personId, [pair.aDate, pair.bDate], input.nowMs)
      const { changes } = tx.delete(workoutMerges).where(and(eq(workoutMerges.id, id), eq(workoutMerges.personId, personId))).run()
      return changes === 0 ? null : { id, localDates }
    })
  }

  /**
   * The merge that undoing takes away from a workout: the newest of those that hold it together, or
   * null. One whose two workouts became one recording by their times since is not among them.
   */
  latestOf(personId: string, workout: { id: string, localDate: string }): string | null {
    const pairs = readHandPairs(this.#db, personId)
    const { groups } = handMergedOn(this.#db, {
      personId, localDate: workout.localDate, pairs, rule: mergeRuleFor(this.#db, personId),
    })
    const group = groups.find(({ members }) => members.some(({ id }) => id === workout.id))
    if (group === undefined) return null
    const partOf = (id: string) => group.parts.findIndex((part) => part.some((member) => member.id === id))
    return pairs.filter(({ a, b }) => partOf(a) !== -1 && partOf(b) !== -1 && partOf(a) !== partOf(b)).at(-1)?.id ?? null
  }

  #workout(db: DbOrTx, personId: string, sessionId: string): WorkoutSession | null {
    const session = readSession(db, { personId, sessionId })
    return session?.kind === 'exercise' ? mergedWorkoutFor(db, { personId, session, rule: mergeRuleFor(db, personId) }) : null
  }

  /**
   * Whether a merge would join a workout near this one, this one included. The unnamed copy of a sauna
   * the person excluded is listed as a workout, but it groups with the sauna, where a merge does nothing.
   */
  #canMerge(db: DbOrTx, personId: string, near: WorkoutSession): (workout: WorkoutSession) => boolean {
    // A day wider than what is offered, for a sauna on the other side of midnight.
    const { from, to } = around(near)
    const recorded = db.select().from(sessions).where(and(
      eq(sessions.personId, personId), eq(sessions.kind, 'exercise'),
      between(sessions.localDate, shiftLocalDateClamped(from, -1), shiftLocalDateClamped(to, 1)),
    )).all().map((row) => ({ ...row, exerciseType: exerciseTypeOf(row.attrs) }))
    const joins = new Set(splitWorkouts(recorded, overlapRatioOf(db)).workouts.map(({ id }) => id))
    return (workout) => counts(workout) && joins.has(workout.id)
  }

  #nameOf(tx: DbOrTx, sessionId: string): WorkoutName {
    return tx.select({ sourceId: sessions.sourceId, externalId: sessions.externalId })
      .from(sessions).where(eq(sessions.id, sessionId)).get()!
  }

  #mark(tx: DbOrTx, personId: string, dates: readonly string[], nowMs: number): string[] {
    const localDates = [...new Set(dates.flatMap((date) => [date, ...datesMergedWith(tx, personId, date)]))].sort()
    for (const localDate of localDates) this.#queue.markDirty({ personId, localDate, nowMs }, tx)
    return localDates
  }
}

const around = ({ localDate }: WorkoutSession) => ({
  from: shiftLocalDateClamped(localDate, -1), to: shiftLocalDateClamped(localDate, 1),
})

interface WorkoutName { sourceId: string, externalId: string }

/** The two ends of a merge as the table holds them, which is the same whichever was named first. */
export function inOrder(a: WorkoutName, b: WorkoutName) {
  const [first, second] = a.sourceId < b.sourceId || (a.sourceId === b.sourceId && a.externalId < b.externalId) ? [a, b] : [b, a]
  return {
    firstSourceId: first.sourceId, firstExternalId: first.externalId,
    secondSourceId: second.sourceId, secondExternalId: second.externalId,
  }
}
