import { and, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { sourcePanelVisibility, sourceUngrouped } from '../db/schema/index.ts'
import { ConfigError } from '../errors.ts'
import { groupMembersOf } from './joinSourceGroup.ts'
import { getSource } from './sources.ts'

/**
 * What a person decided about the groups of their sources. Which sources are one group is worked
 * out from their names (api/sourceGroups.ts); stored are only the ones taken out of theirs.
 *
 * Taking a source out or putting it back changes no order, no choice, no name and no figure, so
 * nothing here enqueues a derive.
 */
export class SourceGroupStore {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  takenOut(personId: string): Set<string> {
    return new Set(this.#db.select({ id: sourceUngrouped.sourceId }).from(sourceUngrouped)
      .where(eq(sourceUngrouped.personId, personId)).all().map((row) => row.id))
  }

  takeOut(input: { personId: string, sourceId: string, nowMs: number }): void {
    this.#assertOwned(input)
    this.#db.insert(sourceUngrouped)
      .values({ personId: input.personId, sourceId: input.sourceId, updatedAtMs: input.nowMs })
      .onConflictDoNothing().run()
  }

  putBack(input: { personId: string, sourceId: string }): void {
    this.#db.delete(sourceUngrouped).where(and(
      eq(sourceUngrouped.personId, input.personId),
      eq(sourceUngrouped.sourceId, input.sourceId),
    )).run()
  }

  /** One status panel choice for every source of the group this one is in; null forgets them all. */
  setPanel(input: { personId: string, sourceId: string, visible: boolean | null, nowMs: number }): void {
    const { personId, sourceId, visible, nowMs } = input
    this.#assertOwned(input)
    this.#db.transaction((tx) => {
      const members = groupMembersOf(tx, personId, sourceId)
      tx.delete(sourcePanelVisibility).where(and(
        eq(sourcePanelVisibility.personId, personId),
        inArray(sourcePanelVisibility.sourceId, members),
      )).run()
      if (visible === null) return
      tx.insert(sourcePanelVisibility)
        .values(members.map((id) => ({ personId, sourceId: id, visible, updatedAtMs: nowMs }))).run()
    })
  }

  #assertOwned(input: { personId: string, sourceId: string }): void {
    if (!getSource(this.#db, input.personId, input.sourceId)) {
      throw new ConfigError(`source ${input.sourceId} does not belong to this person`)
    }
  }
}
