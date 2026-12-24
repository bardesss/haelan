import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { CompanionRecords } from '../store/companionRecords.ts'
import type { Deletion } from '../store/companionRecords.ts'

/** One answer the replay writes: when it was asked for, and the deletions it ended. */
export interface ReplayedAnswer { fetchedAtMs: number, ended: readonly Deletion[] }

/** The index of the first answer fetched after `atMs`, in answers that are ordered on that time. */
function firstAfter(answers: readonly ReplayedAnswer[], atMs: number): number {
  let [low, high] = [0, answers.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (answers[middle]!.fetchedAtMs > atMs) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * Repeats a person's deletions during a replay, each at its own time between the archived answers.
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
  /** How many rows the deletions took out: rows the replay did produce. */
  rowsDeleted = 0

  constructor(tx: DbOrTx, personId: string, answers: readonly ReplayedAnswer[], keys: SampleKeys) {
    this.#records = new CompanionRecords(tx)
    this.#personId = personId
    this.#keys = keys
    this.#answers = answers
    this.#tombstones = this.#records.takeDeletions(personId)
    const all = [
      ...this.#tombstones.map((deletion) => ({ deletion, end: answers.length })),
      ...answers.flatMap(({ ended }, end) => ended.map((deletion) => ({ deletion, end }))),
    ].sort((a, b) => a.deletion.deletedAtMs - b.deletion.deletedAtMs)
    for (const { deletion, end } of all) {
      // An answer carries the time it was asked for, so a deletion it ended can be from after that.
      const at = Math.min(firstAfter(answers, deletion.deletedAtMs), end)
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
    this.#records.lift(this.#personId, this.#answers[index]!.ended.map((d) => d.recordId))
  }

  /** Whether a deletion of this type is applied after the answer at `from` and before the one at `to`. */
  takesBetween(from: number, to: number, dataType: string): boolean {
    return this.#takesAt.get(dataType)?.some((at) => at > from && at <= to) ?? false
  }

  /** Applies what is left, and leaves the table with the tombstones it had. */
  finish(): void {
    this.#applyDue(this.#answers.length)
    // A tombstone in the table was never lifted, so what it names is deleted now. The times say
    // otherwise only when the clock went back, and then a record written "later" would stay.
    this.#apply(this.#tombstones)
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
    this.rowsDeleted += this.#records.applyDeletions(this.#personId, deletions, this.#keys).rowsDeleted
  }
}
