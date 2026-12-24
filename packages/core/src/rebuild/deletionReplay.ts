import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { CompanionRecords } from '../store/companionRecords.ts'
import type { Deletion } from '../store/companionRecords.ts'
import { placesOfDeletion } from './answerOrder.ts'

/**
 * One answer the replay writes: its type, when it was asked for, the deletions it ended, and the
 * records it names, which takes reading it.
 */
export interface ReplayedAnswer {
  dataType: string
  fetchedAtMs: number
  ended: readonly Deletion[]
  names: () => ReadonlySet<string>
}

/** The index of the first answer fetched after `atMs`, in times that never go back. */
function firstAfter(times: readonly number[], atMs: number): number {
  let [low, high] = [0, times.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (times[middle]! > atMs) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * Answers where each deletion goes: before the answer at which index, at most `end`. Only the
 * answers of the deletion's own type say where it was.
 */
function placer(answers: readonly ReplayedAnswer[], nowMs: number) {
  const types = new Map<string, {
    indexes: number[], times: number[], places?: ReturnType<typeof placesOfDeletion>,
  }>()
  for (const [index, { dataType, fetchedAtMs }] of answers.entries()) {
    const type = types.get(dataType)
    if (type) {
      type.indexes.push(index)
      type.times.push(fetchedAtMs)
    } else types.set(dataType, { indexes: [index], times: [fetchedAtMs] })
  }
  for (const type of types.values()) {
    if ([...type.times, nowMs].some((time, i) => time < (type.times[i - 1] ?? time))) type.places = placesOfDeletion(type.times, nowMs)
  }
  return ({ dataType, recordId, deletedAtMs }: Deletion, end: number): number => {
    const type = types.get(dataType)
    if (!type) return end
    const last = end === answers.length ? type.times.length : type.indexes.indexOf(end)
    // An answer carries the time it was asked for, so a deletion it ended can be from after that.
    if (!type.places) return type.indexes[Math.min(firstAfter(type.times, deletedAtMs), last)] ?? answers.length
    const places = type.places(deletedAtMs, last)
    // An answer that names the record ends its deletion, so it cannot lie between that deletion and
    // `end`. Of the places left the first one takes the least of what other answers brought.
    let place = places.at(-1)!
    for (let i = place - 1; i >= places[0]!; i--) {
      if (answers[type.indexes[i]!]!.names().has(recordId)) break
      if (places.includes(i)) place = i
    }
    return type.indexes[place] ?? answers.length
  }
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

  constructor(tx: DbOrTx, personId: string, answers: readonly ReplayedAnswer[], keys: SampleKeys, nowMs: number) {
    this.#records = new CompanionRecords(tx)
    this.#personId = personId
    this.#keys = keys
    this.#answers = answers
    this.#tombstones = this.#records.takeDeletions(personId)
    const all = [
      ...this.#tombstones.map((deletion) => ({ deletion, end: answers.length })),
      ...answers.flatMap(({ ended }, end) => ended.map((deletion) => ({ deletion, end }))),
    ].sort((a, b) => a.deletion.deletedAtMs - b.deletion.deletedAtMs)
    const placeOf = placer(answers, nowMs)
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
