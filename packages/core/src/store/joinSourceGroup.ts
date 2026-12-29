import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import { isConnectorSource } from '../api/connectorWorkout.ts'
import type { DbOrTx } from '../db/open.ts'
import { sourcePanelVisibility, sourcePriority, sources } from '../db/schema/index.ts'
import { rowMembersOf } from './groupDecisions.ts'

/**
 * Gives a source whose row was just written what its group already has, so a phone whose Health
 * Connect code changed is not a new device to put in place and hide all over again.
 *
 * - Its place is right after the group's last source, in every stored list that holds one. Written
 *   here and not through SourcePriorityStore.put, which reads the whole history for the days a
 *   change of order touches: this source has no rows yet, so it touches none.
 * - A connected app gets no place. The person ranked the known app of that name before this one sent
 *   anything, and that can be above the watch. Unlisted it comes last (fallbackOrder), until the
 *   person saves an order with it.
 * - It is hidden from the status panel when every other source of the device itself is. One old source that was hidden
 *   says nothing about the phone in use, so that is not enough. That the others are shown is not
 *   taken over: a source in use is shown anyway, and would stay after it stopped.
 */
export function joinSourceGroup(tx: DbOrTx, input: { personId: string, sourceId: string, nowMs: number }): void {
  const { personId, sourceId, nowMs } = input
  const row = rowMembersOf(tx, personId, sourceId)
  const others = row.all.filter((id) => id !== sourceId)
  if (others.length === 0) return

  const lasts = isConnector(tx, sourceId) ? [] : tx.select({ metric: sourcePriority.metric, rank: sql<number>`max(${sourcePriority.rank})` })
    .from(sourcePriority)
    .where(and(eq(sourcePriority.personId, personId), inArray(sourcePriority.sourceId, others)))
    .groupBy(sourcePriority.metric).all()
  for (const { metric, rank } of lasts) {
    tx.update(sourcePriority).set({ rank: sql`${sourcePriority.rank} + 1` })
      .where(and(eq(sourcePriority.personId, personId), eq(sourcePriority.metric, metric), gt(sourcePriority.rank, rank)))
      .run()
    tx.insert(sourcePriority).values({ personId, metric, sourceId, rank: rank + 1 }).run()
  }

  const own = row.own.filter((id) => id !== sourceId)
  const choices = tx.select({ visible: sourcePanelVisibility.visible }).from(sourcePanelVisibility)
    .where(and(eq(sourcePanelVisibility.personId, personId), inArray(sourcePanelVisibility.sourceId, own))).all()
  if (own.length > 0 && choices.length === own.length && choices.every((choice) => !choice.visible)) {
    tx.insert(sourcePanelVisibility).values({ personId, sourceId, visible: false, updatedAtMs: nowMs }).run()
  }
}

function isConnector(tx: DbOrTx, sourceId: string): boolean {
  const source = tx.select({ externalId: sources.externalId }).from(sources).where(eq(sources.id, sourceId)).get()
  return source !== undefined && isConnectorSource(source.externalId)
}
