import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { CompanionRecords } from '../store/companionRecords.ts'
import type { Deletion } from '../store/companionRecords.ts'
import { placesOfDeletion } from './answerOrder.ts'
import type { ArchiveOrder } from './answerOrder.ts'

/**
 * One answer the replay writes: its type, when it was asked for, the deletions it ended, and the
 * records it names, which takes reading it.
 */
export interface ReplayedAnswer {
  dataType: string
  fetchedAtMs: number
  /** The step in which it was written. See archiveOrder. */
  writtenAt: number
  ended: readonly Deletion[]
  names: () => ReadonlySet<string>
  /** Whether an upgrade noted it from the live data (LiveReadings). */
  ofUpgrade: boolean
}

/** The index of the first answer that was written after `step`. */
function firstAfter(answers: readonly ReplayedAnswer[], step: number): number {
  let [low, high] = [0, answers.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (answers[middle]!.writtenAt > step) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * Answers where each deletion goes: before the answer at which index, at most `end`. For a deletion
 * that was ended, `end` is the answer that ended it.
 */
function placer(answers: readonly ReplayedAnswer[], deletedAt: ArchiveOrder['deletedAt'], nowMs: number) {
  // A deletion without a step is from before the upgrade, and what that noted came after all of those.
  const firstNoted = answers.findIndex((answer) => answer.ofUpgrade)
  const beforeUpgrade = firstNoted === -1 ? answers : answers.slice(0, firstNoted)
  const placesOf = placesOfDeletion(beforeUpgrade.map((answer) => answer.fetchedAtMs), nowMs)
  return (deletion: Deletion, end: number): number => {
    const { dataType, recordId, deletedAtMs } = deletion
    // Several only when a record was deleted twice at the same time, which takes a clock that was set back.
    const noted = deletedAt(deletion).map((step) => ({ index: firstAfter(answers, step), unlikely: false }))
      .filter(({ index }) => index <= end)
    const places = noted.length > 0 ? noted : placesOf(deletedAtMs, Math.min(end, beforeUpgrade.length))
    const last = places.at(-1)!.index
    // An answer that names the record ends its deletion, so it cannot lie between that deletion and
    // `end`. Reading answers is only for a time that fits in more than one place.
    let from = last
    while (from > places[0]!.index) {
      const before = answers[from - 1]!
      if (before.dataType === dataType && before.names().has(recordId)) break
      from--
    }
    // Of the places left the first one takes the least of what other answers brought.
    const possible = places.filter(({ index }) => index >= from)
    return (possible.find(({ unlikely }) => !unlikely) ?? possible[0]!).index
  }
}

/**
 * Repeats a person's deletions during a replay, each at its own place between the archived answers.
 *
 * Whether a deletion takes a reading depends on what was there at that moment: a record that still
 * stood on the same reading keeps it, and something written later is not the deleted record's. So
 * the tombstones leave the table when the replay starts and each comes back through the ordinary
 * delete. A deletion at the same time as an answer comes after it: a sync asks first, and removes
 * what it found missing in the same run.
 *
 * A record that was deleted and came back has no tombstone any more. The archive row it came back in
 * names the deletion, which is repeated as well and ends just before that row. Rows from before that
 * was noted name none, and there a rebuild cannot tell that the record was ever gone.
 *
 * The caller's transaction is what gives a failed rebuild its tombstones back.
 */
export class DeletionReplay {
  readonly #records: CompanionRecords
  readonly #personId: string
  readonly #keys: SampleKeys
  readonly #tombstones: readonly Deletion[]
  readonly #answers: readonly ReplayedAnswer[]
  /** What is applied before the answer at each index, oldest first. The index after the last is the end. */
  readonly #due = new Map<number, Deletion[]>()
  /** The indexes in #due by the type of what is deleted there. */
  readonly #takesAt = new Map<string, number[]>()
  /** What counts as deleted at this point of the replay, by record. */
  readonly #deleted = new Map<string, Set<Deletion>>()
  /** How many rows the deletions took out: rows the replay did produce. */
  rowsDeleted = 0

  constructor(tx: DbOrTx, input: {
    personId: string, answers: readonly ReplayedAnswer[], deletedAt: ArchiveOrder['deletedAt'], keys: SampleKeys, nowMs: number,
  }) {
    const { personId, answers, deletedAt, keys, nowMs } = input
    this.#records = new CompanionRecords(tx)
    this.#personId = personId
    this.#keys = keys
    this.#answers = answers
    this.#tombstones = this.#records.takeDeletions(personId)
    const all = [
      ...this.#tombstones.map((deletion) => ({ deletion, end: answers.length })),
      ...answers.flatMap(({ ended }, end) => ended.map((deletion) => ({ deletion, end }))),
    ].sort((a, b) => a.deletion.deletedAtMs - b.deletion.deletedAtMs)
    const placeOf = placer(answers, deletedAt, nowMs)
    for (const { deletion, end } of all) {
      const at = placeOf(deletion, end)
      const due = this.#due.get(at)
      if (due) due.push(deletion)
      else this.#due.set(at, [deletion])
      const takes = this.#takesAt.get(deletion.dataType)
      if (takes) takes.push(at)
      else this.#takesAt.set(deletion.dataType, [at])
    }
  }

  /** Brings the table to where it was when the answer at `index` was written. */
  before(index: number): void {
    this.#applyDue(index)
    const ended = this.#answers[index]!.ended.map((d) => d.recordId)
    this.#records.lift(this.#personId, ended)
    // A record can have been deleted more than once, and only this deletion is over.
    for (const deletion of this.#answers[index]!.ended) this.#deleted.get(deletion.recordId)?.delete(deletion)
  }

  /**
   * Call it after an answer that named these records was written. Live, such an answer ends the
   * deletion of a record, and is noted when it does. So a record that counts as deleted here was not
   * deleted yet: the server clock was elsewhere when it was, and the deletion is repeated now.
   */
  after(recordIds: Iterable<string>): void {
    if (this.#deleted.size === 0) return
    const early = new Set<Deletion>()
    for (const id of recordIds) {
      for (const deletion of this.#deleted.get(id) ?? []) early.add(deletion)
    }
    this.#apply([...early])
  }

  /** Whether a deletion of this type is applied after the answer at `from` and before the one at `to`. */
  takesBetween(from: number, to: number, dataType: string): boolean {
    return this.#takesAt.get(dataType)?.some((at) => at > from && at <= to) ?? false
  }

  /** Applies what is left, and leaves the table with the tombstones it had. */
  finish(): void {
    this.#applyDue(this.#answers.length)
    this.#records.setDeletions(this.#personId, this.#tombstones)
  }

  /** Those of one moment go together, so that none of their records keeps the reading of another. */
  #applyDue(index: number): void {
    const due = this.#due.get(index) ?? []
    for (let i = 0; i < due.length;) {
      let end = i + 1
      while (end < due.length && due[end]!.deletedAtMs === due[i]!.deletedAtMs) end++
      this.#apply(due.slice(i, end))
      i = end
    }
  }

  #apply(deletions: readonly Deletion[]): void {
    if (deletions.length === 0) return
    for (const deletion of deletions) {
      const same = this.#deleted.get(deletion.recordId)
      if (same) same.add(deletion)
      else this.#deleted.set(deletion.recordId, new Set([deletion]))
    }
    this.rowsDeleted += this.#records.applyDeletions(this.#personId, deletions, this.#keys).rowsDeleted
  }
}
