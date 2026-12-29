import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { deriveQueue, sessions } from '../db/schema/index.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { datesMergedWith } from './handPairs.ts'

export interface QueueEntry { personId: string, localDate: string }

/**
 * Which person-days need recomputing. Written by anything that invalidates a day: sync as it
 * commits a window, an override as it is added or removed, and a derivation_version bump, which
 * is what a rebuild is. Drained by runDerive.
 */
export class DeriveQueue {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) {
    this.#db = db
  }

  /**
   * `tx` lets a caller enrol the mark in a transaction it already opened, so a window's rows
   * and the fact that its day is dirty commit or roll back together. A day marked for rows that
   * were rolled back would derive from data that is not there.
   *
   * The days tied to this one by a workout merged by hand, or by one with copies on either side of
   * midnight, go with it: which of them the workout counts on can change with either.
   */
  markDirty(input: QueueEntry & { nowMs: number }, tx: DbOrTx = this.#db): void {
    for (const localDate of [input.localDate, ...datesMergedWith(tx, input.personId, input.localDate)]) {
      tx.insert(deriveQueue).values({
        personId: input.personId, localDate, queuedAtMs: input.nowMs,
      }).onConflictDoNothing().run()
    }
  }

  markRange(input: { personId: string, fromLocalDate: string, toLocalDate: string, nowMs: number }): void {
    for (const localDate of datesBetween(input.fromLocalDate, input.toLocalDate)) {
      this.markDirty({ personId: input.personId, localDate, nowMs: input.nowMs })
    }
  }

  /**
   * Every day this person has a workout on. For a change that reaches only what a workout's zones
   * are computed from: a birthday moves the formula's maximum heart rate, so the days that carry
   * workouts need deriving again and a day with only sleep does not. Distinct, because two workouts
   * on one day are one dirty day.
   */
  markExerciseDays(input: { personId: string, nowMs: number }): void {
    const days = this.#db.selectDistinct({ localDate: sessions.localDate }).from(sessions)
      .where(and(eq(sessions.personId, input.personId), eq(sessions.kind, 'exercise')))
      .all()
    for (const { localDate } of days) {
      this.markDirty({ personId: input.personId, localDate, nowMs: input.nowMs })
    }
  }

  /**
   * Oldest first, and it does not remove what it hands back. A day stays queued until `clear`
   * says its rows are committed, so a crash mid-derive costs a repeat rather than a day that
   * silently never derived.
   *
   * `personIds` narrows the claim, which is how the sync runner's quarantine reaches the drain.
   * Filtering here rather than after the fact matters: a batch discarded in the caller would
   * report nothing derived and stall the drain loop while other people still had work queued.
   * Omitted means every person, which is what the rebuild and the tests want.
   */
  claim(limit: number, personIds?: readonly string[]): QueueEntry[] {
    if (personIds !== undefined && personIds.length === 0) return []
    return this.#db.select({ personId: deriveQueue.personId, localDate: deriveQueue.localDate })
      .from(deriveQueue)
      .where(personIds === undefined ? undefined : inArray(deriveQueue.personId, [...personIds]))
      .orderBy(asc(deriveQueue.queuedAtMs), asc(deriveQueue.personId), asc(deriveQueue.localDate))
      .limit(limit)
      .all()
  }

  /**
   * `tx` for the same reason `markDirty` takes one: runDerive clears inside the transaction that
   * wrote the day's rows, so a crash between the two cannot leave a day that looks derived and
   * is not.
   */
  clear(entries: ReadonlyArray<QueueEntry>, tx: DbOrTx = this.#db): void {
    for (const entry of entries) {
      tx.delete(deriveQueue)
        .where(and(eq(deriveQueue.personId, entry.personId), eq(deriveQueue.localDate, entry.localDate)))
        .run()
    }
  }

  /**
   * Sends a day that failed to derive to the back of the queue. `claim` is oldest first, so a day
   * that always throws would otherwise sit at the front of every batch and starve the days behind
   * it. It stays queued, because its rows were not written.
   */
  recordFailure(entry: QueueEntry, nowMs: number): number {
    const row = this.#db.update(deriveQueue)
      .set({ queuedAtMs: nowMs, failures: sql`${deriveQueue.failures} + 1` })
      .where(and(eq(deriveQueue.personId, entry.personId), eq(deriveQueue.localDate, entry.localDate)))
      .returning({ failures: deriveQueue.failures })
      .get()
    return row?.failures ?? 0
  }

  /**
   * Whether one day is still waiting to be derived.
   *
   * Written for the override write routes, which report whether the correction they saved has
   * actually been applied. "The drain did not throw" cannot answer that: `claim` takes the
   * oldest days first, so a day marked now sorts behind any backlog a backfill or a version bump
   * left queued, and a drain that ran perfectly can still have stopped short of it. Asking the
   * queue is the only answer that cannot be wrong in the direction that matters, which is
   * calling a stale number a corrected one.
   */
  has(entry: QueueEntry): boolean {
    const row = this.#db.select({ localDate: deriveQueue.localDate }).from(deriveQueue)
      .where(and(eq(deriveQueue.personId, entry.personId), eq(deriveQueue.localDate, entry.localDate)))
      .get()
    return row !== undefined
  }

  size(): number {
    const row = this.#db.select({ n: sql<number>`count(*)` }).from(deriveQueue).get()
    return row?.n ?? 0
  }
}

// The stepping itself lives in localDay.ts, which is the module that owns day arithmetic.
function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let date = from; date <= to; date = shiftLocalDate(date, 1)) out.push(date)
  return out
}
