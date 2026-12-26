import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { createTestDatabase } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { closeDatabase, openDatabase } from '../src/db/open.ts'
import { AccountStore } from '../src/store/accounts.ts'
import { InviteStore, INVITE_TTL_MS } from '../src/store/invites.ts'
import { InvitedPeopleStore, REDEMPTION_GRACE_MS } from '../src/store/invitedPeople.ts'
import { PeopleStore } from '../src/store/people.ts'
import { RebuildStateStore } from '../src/store/rebuildState.ts'
import { SyncStateStore } from '../src/store/syncState.ts'

const NOW = 1_770_000_000_000
const LATER = NOW + INVITE_TTL_MS + 1

let test: TestDatabase
let people: PeopleStore
let invites: InviteStore
let accounts: AccountStore
let store: InvitedPeopleStore

const person = (id: string) => people.create({ id, displayName: id, timezone: 'Europe/Amsterdam', nowMs: NOW })
const inviteCount = (personId: string) =>
  test.db.get<{ n: number }>(sql`select count(*) as n from invites where person_id = ${personId}`)!.n

beforeEach(async () => {
  test = createTestDatabase()
  people = new PeopleStore(test.db)
  invites = new InviteStore(test.db)
  accounts = new AccountStore(test.db)
  store = new InvitedPeopleStore(test.db)
  person('admin')
  await accounts.create({
    id: 'a1', personId: 'admin', username: 'admin', password: 'correct horse', isAdmin: true, nowMs: NOW,
  })
  person('bob')
  person('carol')
  invites.create({ id: 'i-bob', personId: 'bob', createdByAccountId: 'a1', nowMs: NOW })
  invites.create({ id: 'i-carol', personId: 'carol', createdByAccountId: 'a1', nowMs: NOW })
})
afterEach(() => { vi.restoreAllMocks(); test.cleanup() })

/** Every table with a column that names a person, whether or not it declares a foreign key. */
function personColumns(): { table: string, column: string }[] {
  return test.db.all<{ table: string, column: string }>(sql`
    select m.name as "table", c.name as "column"
    from sqlite_master m join pragma_table_info(m.name) c
    where m.type = 'table' and c.name in ('person_id', 'person_ref')
    order by m.name`)
}

describe('remove', () => {
  it('deletes the person and their own invites, and nobody else\'s', () => {
    expect(store.remove('bob', LATER)).toBe('removed')
    expect(people.get('bob')).toBeNull()
    expect(inviteCount('bob')).toBe(0)
    expect(people.get('carol')).not.toBeNull()
    expect(inviteCount('carol')).toBe(1)
    expect(people.get('admin')).not.toBeNull()
  })

  // The check walks foreign keys, so a table that names a person without declaring one would be
  // invisible to it, and to SQLite's own refusal as well.
  it('can see every table that names a person, because each declares its foreign key', () => {
    const columns = personColumns()
    expect(columns.length).toBeGreaterThan(20)
    for (const { table, column } of columns) {
      const keys = test.db.all<{ from: string, table: string }>(
        sql`select "from", "table" from pragma_foreign_key_list(${table})`,
      )
      expect(keys, `${table}.${column}`).toContainEqual({ from: column, table: 'people' })
    }
  })

  // One row at a time in every such table, read from the schema so that a table added later is
  // covered without an edit here. Constraints other than the person are switched off: what else a
  // row needs to be valid is not this test's subject.
  it('refuses while any table but invites holds a row for the person', () => {
    const tables = personColumns().filter(({ table }) => table !== 'invites' && table !== 'accounts')
    for (const { table, column } of tables) {
      const info = test.db.all<{ name: string, type: string, notnull: number, pk: number }>(
        sql`select name, type, "notnull", pk from pragma_table_info(${table})`,
      )
      const filled = info.filter((c) => c.name === column || c.notnull === 1 || c.pk > 0)
      const bobRef = test.db.get<{ ref: number }>(sql`select ref from people where id = 'bob'`)!.ref
      const values = filled.map((c) => (c.name === column
        ? (column === 'person_ref' ? bobRef : 'bob')
        : /int/i.test(c.type) ? 1 : 'x'))
      test.db.$client.pragma('foreign_keys = OFF')
      test.db.$client.prepare(
        `insert into "${table}" (${filled.map((c) => `"${c.name}"`).join(', ')}) values (${filled.map(() => '?').join(', ')})`,
      ).run(...values)
      test.db.$client.pragma('foreign_keys = ON')

      expect(store.remove('bob', LATER), table).toBe('has_data')
      expect(people.get('bob'), table).not.toBeNull()
      expect(inviteCount('bob'), table).toBe(1)

      test.db.$client.pragma('foreign_keys = OFF')
      test.db.$client.prepare(`delete from "${table}"`).run()
      test.db.$client.pragma('foreign_keys = ON')
    }
    // Nothing left behind by the loop above is what had been refusing.
    expect(store.remove('bob', LATER)).toBe('removed')
  })

  // The instance writes both of these for everybody in the household, account or not: a rebuild at
  // startup the first, raising the backfill horizon the second.
  describe('with the empty records the instance keeps for everybody', () => {
    const rebuilt = (personId: string, figures: { rowsWritten?: number, payloadsWithData?: number, droppedPages?: number } = {}) =>
      new RebuildStateStore(test.db).recordSuccess({
        personId, nowMs: NOW, droppedPages: 0, rowsWritten: 0, payloadsWithData: 0, drops: [], ...figures,
      })
    const count = (table: string, personId: string) =>
      test.db.$client.prepare(`select count(*) as n from ${table} where person_id = ?`).get(personId)

    beforeEach(() => {
      for (const id of ['bob', 'carol']) {
        rebuilt(id)
        new SyncStateStore(test.db).clearBackfillComplete(id, 'steps')
      }
    })

    it('removes the person and their empty records, and nobody else\'s', () => {
      expect(store.remove('bob', LATER)).toBe('removed')
      for (const table of ['rebuild_state', 'sync_state']) {
        expect(count(table, 'bob')).toEqual({ n: 0 })
        expect(count(table, 'carol')).toEqual({ n: 1 })
      }
    })

    // Read from the schema, so a column added later has to be put in the definition of empty, or
    // named here as one that says nothing, before this passes again.
    it('treats a value in any other column as a reason to refuse', () => {
      const saysNothing = ['person_id', 'data_type', 'last_attempt_at_ms', 'last_success_at_ms (rebuild_state)']
      for (const table of ['rebuild_state', 'sync_state']) {
        const columns = test.db.all<{ name: string }>(sql`select name from pragma_table_info(${table})`)
          .map((c) => c.name)
          .filter((name) => !saysNothing.includes(name) && !saysNothing.includes(`${name} (${table})`))
        expect(columns.length).toBeGreaterThan(5)
        for (const column of columns) {
          const before = test.db.$client.prepare(`select ${column} as v from ${table} where person_id = 'bob'`).get() as { v: unknown }
          const set = test.db.$client.prepare(`update ${table} set ${column} = ? where person_id = 'bob'`)
          set.run(1)
          expect(store.remove('bob', LATER), `${table}.${column}`).toBe('has_data')
          set.run(before.v)
        }
      }
      expect(store.remove('bob', LATER)).toBe('removed')
    })

    it.each([
      ['rebuilt rows', () => rebuilt('bob', { rowsWritten: 1 })],
      ['payloads with data', () => rebuilt('bob', { payloadsWithData: 1 })],
      ['dropped pages', () => rebuilt('bob', { droppedPages: 1 })],
      ['a failed rebuild', () => new RebuildStateStore(test.db).recordFailure({ personId: 'bob', nowMs: NOW, error: 'x' })],
      ['a sync success', () => new SyncStateStore(test.db)
        .recordSuccess({ personId: 'bob', dataType: 'steps', highWaterMs: 1, nowMs: NOW })],
    ])('still refuses with %s, and deletes nothing', (_name, record) => {
      record()
      expect(store.remove('bob', LATER)).toBe('has_data')
      expect(people.get('bob')).not.toBeNull()
      expect(inviteCount('bob')).toBe(1)
      expect(count('rebuild_state', 'bob')).toEqual({ n: 1 })
      expect(count('sync_state', 'bob')).toEqual({ n: 1 })
    })
  })

  it('refuses while an invite is live, and up to its last millisecond', () => {
    expect(store.remove('bob', NOW + INVITE_TTL_MS - 1)).toBe('invite_live')
    expect(store.remove('bob', NOW + INVITE_TTL_MS)).toBe('removed')
  })

  it('removes somebody whose invite was withdrawn before it expired', () => {
    invites.revoke('i-bob', NOW)
    expect(store.remove('bob', NOW)).toBe('removed')
  })

  it('refuses a person with an account, suspended or not', async () => {
    await accounts.create({
      id: 'a-bob', personId: 'bob', username: 'bob', password: 'correct horse', isAdmin: false, nowMs: NOW,
    })
    expect(store.remove('bob', LATER)).toBe('has_account')
    accounts.disable('a-bob', NOW)
    expect(store.remove('bob', LATER)).toBe('has_account')
    expect(people.get('bob')).not.toBeNull()
  })

  // The state between the claim and the account, which lasts as long as hashing the password does.
  it('refuses once an invite is redeemed, even before the account exists', () => {
    invites.claimRedemption('i-bob', NOW)
    expect(store.remove('bob', NOW + REDEMPTION_GRACE_MS - 1)).toBe('invite_redeemed')
    expect(people.get('bob')).not.toBeNull()
  })

  // A crash between the claim and the account leaves the claim behind with nobody to release it.
  it('does not let a redemption that was cut off block the person for good', () => {
    invites.claimRedemption('i-bob', NOW)
    expect(store.remove('bob', NOW + REDEMPTION_GRACE_MS)).toBe('removed')
  })

  it('answers unknown for a person who does not exist', () => {
    expect(store.remove('nobody', LATER)).toBe('unknown_person')
  })

  // A second connection tries to redeem before every statement the removal runs. All of them have
  // to find the write lock taken: a transaction that only locked at its first write would let one
  // in between the checks and the delete.
  it('lets no other connection redeem between its checks and the delete', () => {
    const other = openDatabase(test.dir)
    try {
      other.$client.pragma('busy_timeout = 0')
      const claims: string[] = []
      const prepare = test.db.$client.prepare.bind(test.db.$client)
      vi.spyOn(test.db.$client, 'prepare').mockImplementation(((source: string) => {
        try {
          new InviteStore(other).claimRedemption('i-bob', LATER)
          claims.push('claimed')
        } catch (error) { claims.push((error as { code: string }).code) }
        return prepare(source)
      }) as typeof prepare)

      expect(store.remove('bob', LATER)).toBe('removed')
      expect(claims.length).toBeGreaterThan(3)
      expect(new Set(claims)).toEqual(new Set(['SQLITE_BUSY']))
    } finally { closeDatabase(other) }
  })
})

describe('inviteAgain', () => {
  const again = (personId: string, id: string, nowMs: number) =>
    store.inviteAgain({ id, personId, createdByAccountId: 'a1', nowMs })

  it('makes a new live invite for the same person', () => {
    const result = again('bob', 'i-new', LATER)
    if (typeof result === 'string') throw new Error(result)
    expect(result.invite).toEqual({
      id: 'i-new', personId: 'bob', createdAtMs: LATER, expiresAtMs: LATER + INVITE_TTL_MS,
    })
    expect(invites.findByToken(result.token, LATER)).toEqual(result.invite)
  })

  it('withdraws an invite that is still live, so one person never has two', () => {
    const first = again('bob', 'i-2', NOW + 1)
    const second = again('bob', 'i-3', NOW + 2)
    if (typeof first === 'string' || typeof second === 'string') throw new Error('refused')
    expect(invites.findByToken(first.token, NOW + 2)).toBeNull()
    expect(invites.listPending(NOW + 2).filter((i) => i.personId === 'bob').map((i) => i.id)).toEqual(['i-3'])
    // And only this person's.
    expect(invites.listPending(NOW + 2).map((i) => i.personId).sort()).toEqual(['bob', 'carol'])
  })

  // Releasing the claim late must not bring the old link back beside the new one.
  it('replaces an invite whose redemption was cut off, for good', () => {
    const old = again('bob', 'i-old', NOW)
    if (typeof old === 'string') throw new Error(old)
    invites.claimRedemption('i-old', NOW)
    const nowMs = NOW + REDEMPTION_GRACE_MS
    expect(again('bob', 'i-new', nowMs)).toMatchObject({ invite: { id: 'i-new' } })
    invites.releaseRedemption('i-old')
    expect(invites.findByToken(old.token, nowMs)).toBeNull()
  })

  it('refuses an account, a redeemed invite and an unknown person', async () => {
    invites.claimRedemption('i-carol', NOW)
    expect(again('carol', 'x1', NOW)).toBe('invite_redeemed')
    expect(again('admin', 'x2', NOW)).toBe('has_account')
    expect(again('nobody', 'x3', NOW)).toBe('unknown_person')
    expect(inviteCount('carol')).toBe(1)
  })
})
