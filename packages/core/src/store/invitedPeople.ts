import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { accounts, invites, people, rebuildState, syncState } from '../db/schema/index.ts'
import { InviteStore } from './invites.ts'
import type { PendingInvite } from './invites.ts'

/**
 * How long a redeemed invite without an account still counts as a redemption in progress. Hashing
 * a password takes well under a second, so five minutes is far past any that is still running.
 */
export const REDEMPTION_GRACE_MS = 300_000

/**
 * The two records the instance writes for everybody in `people`, account or not, and what each
 * looks like while it says nothing: a rebuild at startup leaves the first, raising the backfill
 * horizon the second. Every column that could hold a finding is named, so a row with a sync
 * success, a position, an error or a count in it is not empty and still blocks a removal. The
 * exceptions are the rebuild's last_attempt_at_ms and last_success_at_ms: a rebuild that found
 * nothing sets both, so all they say here is when it ran.
 */
const EMPTY_REBUILD_STATE = and(
  eq(rebuildState.rowsWritten, 0), eq(rebuildState.payloadsWithData, 0), eq(rebuildState.droppedPages, 0),
  eq(rebuildState.consecutiveFailures, 0), isNull(rebuildState.lastErrorAtMs), isNull(rebuildState.lastError),
)
const EMPTY_SYNC_STATE = and(
  isNull(syncState.highWaterMs), isNull(syncState.backfillCursorMs), isNull(syncState.backfillCompleteAtMs),
  isNull(syncState.lastSuccessAtMs), isNull(syncState.lastErrorAtMs), isNull(syncState.lastError),
  eq(syncState.consecutiveFailures, 0),
)

/** Why a person can be neither invited again nor removed. */
export type InvitedPersonRefusal = 'unknown_person' | 'has_account' | 'invite_redeemed'

export type RemoveInvitedPersonResult = 'removed' | InvitedPersonRefusal | 'invite_live' | 'has_data'

/**
 * What can still be done with a person who was invited and never became an account: invite them
 * again, or take them away.
 *
 * Both run in one immediate transaction, checks included. Immediate rather than the default
 * because the default takes the write lock only at the first write, which would leave a gap after
 * the checks in which another connection could redeem the invite they had just looked at.
 */
export class InvitedPeopleStore {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  /**
   * A new invite for the person who is already there. Every earlier invite of theirs is withdrawn
   * first, a live one included: its token was shown once and may be lost, which is a reason to
   * ask for a new link, and leaving it alive would mean two working links for one person.
   */
  inviteAgain(input: { id: string, personId: string, createdByAccountId: string, nowMs: number }):
    { invite: PendingInvite, token: string } | InvitedPersonRefusal {
    return this.#db.transaction((tx) => {
      const refusal = refusalFor(tx, input.personId, input.nowMs)
      if (refusal) return refusal
      tx.update(invites).set({ revokedAtMs: input.nowMs })
        .where(and(eq(invites.personId, input.personId), isNull(invites.revokedAtMs))).run()
      return new InviteStore(tx).create(input)
    }, { behavior: 'immediate' })
  }

  /**
   * Deletes the person, their invites, and the empty records the instance keeps for everybody
   * (above), and nothing else, ever. Any other row that refers to them is a refusal rather than
   * something to clean up along the way: this is a way to undo an invitation, not a way to delete
   * somebody's health data.
   */
  remove(personId: string, nowMs: number): RemoveInvitedPersonResult {
    return this.#db.transaction((tx) => {
      const refusal = refusalFor(tx, personId, nowMs)
      if (refusal) return refusal
      const live = tx.select({ id: invites.id }).from(invites).where(and(
        eq(invites.personId, personId), isNull(invites.redeemedAtMs), isNull(invites.revokedAtMs),
        gt(invites.expiresAtMs, nowMs),
      )).get()
      if (live) return 'invite_live'
      if (hasStoredRows(tx, personId)) return 'has_data'
      tx.delete(rebuildState).where(and(eq(rebuildState.personId, personId), EMPTY_REBUILD_STATE)).run()
      tx.delete(syncState).where(and(eq(syncState.personId, personId), EMPTY_SYNC_STATE)).run()
      tx.delete(invites).where(eq(invites.personId, personId)).run()
      tx.delete(people).where(eq(people.id, personId)).run()
      return 'removed'
    }, { behavior: 'immediate' })
  }
}

function refusalFor(tx: DbOrTx, personId: string, nowMs: number): InvitedPersonRefusal | null {
  if (!tx.select({ id: people.id }).from(people).where(eq(people.id, personId)).get()) return 'unknown_person'
  if (tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.personId, personId)).get()) return 'has_account'
  // Redeemed with no account yet is a redemption in progress: the route claims the invite before
  // it hashes the password and writes the account after. A redemption that fails gives the claim
  // back, but one cut off by a crash cannot, so an old claim no longer counts. Without that limit
  // the person could never be invited again or removed.
  const redeemed = tx.select({ id: invites.id }).from(invites)
    .where(and(eq(invites.personId, personId), gt(invites.redeemedAtMs, nowMs - REDEMPTION_GRACE_MS))).get()
  return redeemed ? 'invite_redeemed' : null
}

/**
 * Whether any table but `invites` holds a row for this person, empty records aside. The tables come from the foreign
 * keys the database itself declares, not from a list kept here, so one added by a later migration
 * is checked without anybody having to remember this function.
 */
function hasStoredRows(tx: DbOrTx, personId: string): boolean {
  // `to` is null when a foreign key names no column, which means the primary key.
  const references = tx.all<{ table: string, from: string, to: string }>(sql`
    select m.name as "table", k."from" as "from", coalesce(k."to", 'id') as "to"
    from sqlite_master m join pragma_foreign_key_list(m.name) k
    where m.type = 'table' and k."table" = 'people' and m.name <> 'invites'`)
  return references.some(({ table, from, to }) => {
    const empty = table === 'rebuild_state' ? EMPTY_REBUILD_STATE
      : table === 'sync_state' ? EMPTY_SYNC_STATE : undefined
    return tx.get(sql`
      select 1 from ${sql.identifier(table)}
      where ${sql.identifier(from)} = (select ${sql.identifier(to)} from people where id = ${personId})
      ${empty ? sql`and not (${empty})` : sql``}
      limit 1`) !== undefined
  })
}
