import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { CompanionRecords } from '../store/companionRecords.ts'
import type { Deletion } from '../store/companionRecords.ts'
import type { ArchivedPayload } from '../store/rawArchive.ts'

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
 * was noted name none, and there a rebuild cannot tell that the record was ever gone. `ended` holds
 * those deletions by the id of the row that names them.
 *
 * The caller's transaction is what gives a failed rebuild its tombstones back.
 */
export class DeletionReplay {
  readonly #records: CompanionRecords
  readonly #personId: string
  readonly #keys: SampleKeys
  readonly #tombstones: readonly Deletion[]
  readonly #ended: ReadonlyMap<string, readonly Deletion[]>
  /** Oldest first. */
  #waiting: Deletion[]
  /** How many rows the deletions took out: rows the replay did produce. */
  rowsDeleted = 0

  constructor(tx: DbOrTx, personId: string, ended: ReadonlyMap<string, readonly Deletion[]>, keys: SampleKeys) {
    this.#records = new CompanionRecords(tx)
    this.#personId = personId
    this.#keys = keys
    this.#ended = ended
    this.#tombstones = this.#records.takeDeletions(personId)
    this.#waiting = [...this.#tombstones, ...[...ended.values()].flat()]
      .sort((a, b) => a.deletedAtMs - b.deletedAtMs)
  }

  /** Applies every waiting deletion from before an answer fetched at `atMs`. */
  until(atMs: number): void {
    let due = 0
    while (due < this.#waiting.length && this.#waiting[due]!.deletedAtMs < atMs) due++
    if (due === 0) return
    const now = this.#waiting.slice(0, due)
    this.#waiting = this.#waiting.slice(due)
    for (let i = 0; i < now.length;) {
      let end = i + 1
      while (end < now.length && now[end]!.deletedAtMs === now[i]!.deletedAtMs) end++
      this.#apply(now.slice(i, end))
      i = end
    }
  }

  /** Brings the table to where it was when the answer in `pages` was written. */
  before(pages: readonly ArchivedPayload[]): void {
    this.until(pages[0]!.fetchedAtMs)
    const ended = pages.flatMap((page) => this.#ended.get(page.id) ?? [])
    if (ended.length === 0) return
    // An answer carries the time it was asked for, so a deletion it ended can be from after that.
    const same = (a: Deletion) => (b: Deletion) => a.recordId === b.recordId && a.deletedAtMs === b.deletedAtMs
    const late = this.#waiting.filter((d) => ended.some(same(d)))
    this.#waiting = this.#waiting.filter((d) => !late.includes(d))
    this.#apply(late)
    this.#records.lift(this.#personId, ended.map((d) => d.recordId))
  }

  /** Applies what is left, and leaves the table with the tombstones it had. */
  finish(): void {
    this.until(Infinity)
    // A tombstone in the table was never lifted, so what it names is deleted now. The times say
    // otherwise only when the clock went back, and then a record written "later" would stay.
    this.#apply(this.#tombstones)
    this.#records.setDeletions(this.#personId, this.#tombstones)
  }

  #apply(deletions: readonly Deletion[]): void {
    if (deletions.length === 0) return
    this.rowsDeleted += this.#records.applyDeletions(this.#personId, deletions, this.#keys).rowsDeleted
  }
}
