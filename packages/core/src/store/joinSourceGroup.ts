import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { sourcePanelVisibility, sourcePriority, sources, sourceUngrouped } from '../db/schema/index.ts'
import { groupKeyOf } from '../api/sourceGroups.ts'

/** The ids of the sources that are now one group with this one, itself included. */
export function groupMembersOf(db: DbOrTx, personId: string, sourceId: string): string[] {
  const out = new Set(db.select({ id: sourceUngrouped.sourceId }).from(sourceUngrouped)
    .where(eq(sourceUngrouped.personId, personId)).all().map((row) => row.id))
  const rows = db.select({ id: sources.id, displayName: sources.displayName, kind: sources.kind }).from(sources)
    .where(eq(sources.personId, personId)).all()
  const self = rows.find((row) => row.id === sourceId)
  // The two exceptions groupSources makes as well.
  if (self === undefined || out.has(sourceId) || self.displayName === '') return [sourceId]
  const key = groupKeyOf(self)
  return rows.filter((row) => !out.has(row.id) && row.displayName !== '' && groupKeyOf(row) === key).map((row) => row.id)
}

/**
 * Gives a source whose row was just written what its group already has, so a phone whose Health
 * Connect code changed is not a new device to put in place and hide all over again.
 *
 * - Its place is right after the group's last source, in every stored list that holds one. Written
 *   here and not through SourcePriorityStore.put, which reads the whole history for the days a
 *   change of order touches: this source has no rows yet, so it touches none.
 * - It is hidden from the status panel when every other source is. One old source that was hidden
 *   says nothing about the phone in use, so that is not enough. That the others are shown is not
 *   taken over: a source in use is shown anyway, and would stay after it stopped.
 */
export function joinSourceGroup(tx: DbOrTx, input: { personId: string, sourceId: string, nowMs: number }): void {
  const { personId, sourceId, nowMs } = input
  const others = groupMembersOf(tx, personId, sourceId).filter((id) => id !== sourceId)
  if (others.length === 0) return

  const lasts = tx.select({ metric: sourcePriority.metric, rank: sql<number>`max(${sourcePriority.rank})` })
    .from(sourcePriority)
    .where(and(eq(sourcePriority.personId, personId), inArray(sourcePriority.sourceId, others)))
    .groupBy(sourcePriority.metric).all()
  for (const { metric, rank } of lasts) {
    tx.update(sourcePriority).set({ rank: sql`${sourcePriority.rank} + 1` })
      .where(and(eq(sourcePriority.personId, personId), eq(sourcePriority.metric, metric), gt(sourcePriority.rank, rank)))
      .run()
    tx.insert(sourcePriority).values({ personId, metric, sourceId, rank: rank + 1 }).run()
  }

  const choices = tx.select({ visible: sourcePanelVisibility.visible }).from(sourcePanelVisibility)
    .where(and(eq(sourcePanelVisibility.personId, personId), inArray(sourcePanelVisibility.sourceId, others))).all()
  if (choices.length === others.length && choices.every((choice) => !choice.visible)) {
    tx.insert(sourcePanelVisibility).values({ personId, sourceId, visible: false, updatedAtMs: nowMs }).run()
  }
}
