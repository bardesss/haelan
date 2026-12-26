import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { shownByDefault } from '../api/statusPanel.ts'
import type { DbOrTx } from '../db/open.ts'
import { daily, sourcePanelVisibility, sourceUngrouped } from '../db/schema/index.ts'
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

  /**
   * One status panel choice for the group this source is in; null forgets every one it had.
   *
   * Hiding is written to each source. Showing is not: the panel has a line per source, so that would
   * bring back every code the phone ever had, long quiet. A group the panel shows by itself goes back
   * to that, and of one that has gone quiet only the source that reported last is shown.
   */
  setPanel(input: { personId: string, sourceId: string, visible: boolean | null, nowMs: number, today: string }): void {
    const { personId, sourceId, visible, nowMs, today } = input
    this.#assertOwned(input)
    this.#db.transaction((tx) => {
      const members = groupMembersOf(tx, personId, sourceId)
      tx.delete(sourcePanelVisibility).where(and(
        eq(sourcePanelVisibility.personId, personId),
        inArray(sourcePanelVisibility.sourceId, members),
      )).run()
      if (visible === null) return
      let chosen = members
      if (visible && members.length > 1) {
        const date = sql<string>`max(${daily.localDate})`
        const latest = tx.select({ id: daily.source, date }).from(daily)
          .where(and(eq(daily.personId, personId), inArray(daily.source, members)))
          .groupBy(daily.source).orderBy(desc(date)).limit(1).get()
        if (latest !== undefined && shownByDefault(latest.date, today)) return
        chosen = [latest?.id ?? sourceId]
      }
      tx.insert(sourcePanelVisibility)
        .values(chosen.map((id) => ({ personId, sourceId: id, visible, updatedAtMs: nowMs }))).run()
    })
  }

  #assertOwned(input: { personId: string, sourceId: string }): void {
    if (!getSource(this.#db, input.personId, input.sourceId)) {
      throw new ConfigError(`source ${input.sourceId} does not belong to this person`)
    }
  }
}
