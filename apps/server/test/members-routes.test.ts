import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { INVITE_TTL_MS, USER_HORIZON_CHOICES } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

const PASSWORD = 'a good long password'

let h: Harness
let adminToken: string

beforeEach(async () => {
  h = await withServer()
  await h.completeSetup()
  adminToken = await h.signIn()
})
afterEach(async () => { await h.cleanup() })

// A function, not a const object: the token named varies per caller across these tests (admin,
// bob, an outsider), unlike v1-sources.test.ts's single fixed session.
// null stands for no session at all: every case below that wants the 401 path calls its request
// with no token rather than a bad one, the same distinction v1-isolation.test.ts draws between
// "no session" and "a session that owns something else".
const authHeader = (token: string | null) => (token === null ? {} : { authorization: `Bearer ${token}` })

const list = (token: string | null) => h.app.inject({ method: 'GET', url: '/api/members', headers: authHeader(token) })

// No timezone: the invite body carries one field now, and the person's zone comes from the
// inviting admin's own row. profile-routes.test.ts is where that inheritance is asserted.
const invite = (token: string | null, displayName: string) => h.app.inject({
  method: 'POST', url: '/api/members', headers: authHeader(token), payload: { displayName },
})

const disable = (token: string | null, accountId: string) => h.app.inject({
  method: 'POST', url: `/api/members/${accountId}/disable`, headers: authHeader(token),
})

const enable = (token: string | null, accountId: string) => h.app.inject({
  method: 'POST', url: `/api/members/${accountId}/enable`, headers: authHeader(token),
})

const resetPassword = (token: string | null, accountId: string) => h.app.inject({
  method: 'POST', url: `/api/members/${accountId}/password`, headers: authHeader(token),
  payload: { password: 'a replacement password' },
})

const revoke = (token: string | null, id: string) => h.app.inject({
  method: 'DELETE', url: `/api/members/invites/${id}`, headers: authHeader(token),
})

const inviteAgain = (token: string | null, personId: string) => h.app.inject({
  method: 'POST', url: `/api/members/people/${personId}/invite`, headers: authHeader(token),
})

const removePerson = (token: string | null, personId: string) => h.app.inject({
  method: 'DELETE', url: `/api/members/people/${personId}`, headers: authHeader(token),
})

const peek = (inviteToken: string) => h.app.inject({ method: 'GET', url: `/api/invite/${inviteToken}` })

const redeem = (inviteToken: string, username: string) => h.app.inject({
  method: 'POST', url: `/api/invite/${inviteToken}`, payload: { username, password: PASSWORD },
})

const login = (username: string, password: string) => h.app.inject({
  method: 'POST', url: '/api/auth/login', payload: { username, password },
})

describe('GET /api/members', () => {
  it('lists the person who ran setup as active', async () => {
    expect((await list(adminToken)).json().items).toEqual([
      {
        personId: 'p1', displayName: 'Robin', timezone: 'Europe/Amsterdam',
        accountId: expect.any(String), username: 'robin', isAdmin: true,
        state: 'active', inviteId: null, inviteExpiresAtMs: null,
        // Signed in, because the token this suite holds came from a real login; nothing synced
        // yet, so the floor across everything this person syncs is "never".
        lastLoginAtMs: expect.any(Number),
        sync: { oldestSuccessAtMs: null, neverSucceeded: expect.any(Number), failing: 0, due: expect.any(Number) },
      },
    ])
  })

  // An invited row has no account to have signed in, and nothing of its own to sync: both figures
  // are absent rather than filled in with a zero or a "never" that would read as a fault.
  it('leaves both figures off a row that has no account yet', async () => {
    await invite(adminToken, 'Bob')
    const bob = (await list(adminToken)).json().items
      .find((m: { displayName: string }) => m.displayName === 'Bob')
    expect(bob).toMatchObject({ state: 'invited', lastLoginAtMs: null, sync: null })
  })

  it('says until when an invited person\'s link works, the same as the invite itself did', async () => {
    const created = (await invite(adminToken, 'Bob')).json()
    const bob = (await list(adminToken)).json().items
      .find((m: { displayName: string }) => m.displayName === 'Bob')
    expect(bob).toMatchObject({ inviteId: created.inviteId, inviteExpiresAtMs: created.expiresAtMs })
  })

  // The stamp only a real sign-in writes. An account created through the store has never signed
  // in, and says so, until it does.
  it('reports when an account last signed in, and null until it has', async () => {
    await h.addPerson({ id: 'p-bob', displayName: 'Bob', username: 'bob' })
    const findBob = async () => (await list(adminToken)).json().items
      .find((m: { displayName: string }) => m.displayName === 'Bob')
    expect(await findBob()).toMatchObject({ lastLoginAtMs: null })

    await login('bob', PASSWORD)

    expect(await findBob()).toMatchObject({ lastLoginAtMs: expect.any(Number) })
  })

  // The floor, which is the whole point of the aggregate: one type synced now cannot make a
  // household look fresh while the rest of it has never run.
  it('reports the oldest success across the types a person syncs, not the newest', async () => {
    const stores = h.app.haelan.stores
    for (const type of ['steps', 'weight']) {
      stores.syncState.recordSuccess({ personId: 'p1', dataType: type, highWaterMs: 1, nowMs: 500 })
    }
    const item = (await list(adminToken)).json().items[0]
    // Every other type has still never run, so the floor is null however fresh these two are.
    expect(item.sync.oldestSuccessAtMs).toBeNull()
    expect(item.sync.neverSucceeded).toBeGreaterThan(0)
  })
})

// Spec section 7 asks this of every route this file registers, not just GET: unauthorized with no
// session, forbidden for a signed in non-admin. Before this table, only GET carried both cases -
// the whole authorization claim rested on one shared `guard` array literal in members.ts and
// nothing here would have failed if a future edit dropped it from one of the other four.
describe('every route requires a session and an admin', () => {
  let outsiderToken: string

  beforeEach(async () => {
    await h.addPerson({ id: 'p-outsider', displayName: 'Outsider', username: 'outsider' })
    outsiderToken = await h.signIn('outsider', PASSWORD)
  })

  const cases: { name: string, send: (token: string | null) => ReturnType<typeof list> }[] = [
    { name: 'GET /api/members', send: (token) => list(token) },
    { name: 'POST /api/members', send: (token) => invite(token, 'Someone') },
    // Both ids are made up: the guard runs as a preHandler, ahead of any lookup the handler itself
    // does, so a request that never gets past the guard cannot tell an unknown id from a real one.
    { name: 'POST /api/members/:accountId/disable', send: (token) => disable(token, 'a-nonexistent') },
    { name: 'POST /api/members/:accountId/enable', send: (token) => enable(token, 'a-nonexistent') },
    { name: 'POST /api/members/:accountId/password', send: (token) => resetPassword(token, 'a-nonexistent') },
    { name: 'DELETE /api/members/invites/:id', send: (token) => revoke(token, 'invite-nonexistent') },
    { name: 'POST /api/members/people/:personId/invite', send: (token) => inviteAgain(token, 'p-nonexistent') },
    { name: 'DELETE /api/members/people/:personId', send: (token) => removePerson(token, 'p-nonexistent') },
  ]

  it.each(cases)('$name answers unauthorized with no session', async ({ send }) => {
    const response = await send(null)
    expect(response.statusCode).toBe(401)
    expect(response.json().error.kind).toBe('unauthorized')
  })

  it.each(cases)('$name answers forbidden for a non-admin session', async ({ send }) => {
    const response = await send(outsiderToken)
    expect(response.statusCode).toBe(403)
    expect(response.json().error.kind).toBe('forbidden')
  })
})

describe('POST /api/members', () => {
  it('creates the person and returns the token exactly once', async () => {
    const created = (await invite(adminToken, 'Bob')).json()
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // The list never carries it back.
    expect(JSON.stringify((await list(adminToken)).json())).not.toContain(created.token)
  })

  it('shows the new person as invited', async () => {
    await invite(adminToken, 'Bob')
    const bob = (await list(adminToken)).json().items.find((m: { displayName: string }) => m.displayName === 'Bob')
    expect(bob).toMatchObject({ accountId: null, username: null, state: 'invited', isAdmin: false })
  })

  // The timezone the invited person lands in, and the fact that the body no longer carries one,
  // are profile-routes.test.ts's subject. What used to be here was a test that an unknown
  // timezone was refused; there is no longer a field to send one in.

  it('refuses an empty or whitespace-only displayName', async () => {
    const empty = await invite(adminToken, '')
    expect(empty.statusCode).toBe(400)
    expect(empty.json().error.kind).toBe('config')

    const blank = await invite(adminToken, '   ')
    expect(blank.statusCode).toBe(400)
    expect(blank.json().error.kind).toBe('config')
  })
})

describe('disable and enable', () => {
  let bobAccountId: string
  let bobToken: string

  beforeEach(async () => {
    // Redeem an invite (task 4 builds redemption); here, create the account through the store
    // directly, the way the brief for this task says to.
    const bob = await h.addPerson({ id: 'p-bob', displayName: 'Bob', username: 'bob' })
    bobAccountId = bob.accountId
    bobToken = await h.signIn('bob', PASSWORD)
  })

  it('signs the disabled member out immediately', async () => {
    const beforeDisable = await h.app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(bobToken) })
    expect(beforeDisable.statusCode).toBe(200)

    const disableResponse = await disable(adminToken, bobAccountId)
    expect(disableResponse.statusCode).toBe(200)
    expect(disableResponse.json()).toEqual({ state: 'disabled' })

    const afterDisable = await h.app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(bobToken) })
    expect(afterDisable.statusCode).toBe(401)
  })

  it('refuses to disable the caller\'s own account', async () => {
    const response = await disable(adminToken, 'a1')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('lets a disabled member back in after enable', async () => {
    await disable(adminToken, bobAccountId)
    const enableResponse = await enable(adminToken, bobAccountId)
    expect(enableResponse.statusCode).toBe(200)
    expect(enableResponse.json()).toEqual({ state: 'active' })
    expect((await login('bob', PASSWORD)).statusCode).toBe(200)
  })
})

describe('DELETE /api/members/invites/:id', () => {
  it('revokes an unredeemed invite so its token stops working', async () => {
    const created = (await invite(adminToken, 'Carol')).json()
    const revokeResponse = await revoke(adminToken, created.inviteId)
    expect(revokeResponse.statusCode).toBe(204)

    // The redemption route this token would otherwise reach is a later task's, so the token
    // itself can't be checked here. What proves revoke() actually ran, rather than the handler
    // just answering 204, is that the row now reads as an expired invite rather than the still
    // pending one: no account and no pending invite is exactly what the 'expired' state means.
    const carol = (await list(adminToken)).json().items.find((m: { personId: string }) => m.personId === created.personId)
    expect(carol).toEqual({
      personId: created.personId, displayName: 'Carol', timezone: 'Europe/Amsterdam',
      accountId: null, username: null, isAdmin: false, state: 'expired', inviteId: null, inviteExpiresAtMs: null,
      // Both activity figures absent, like every row with no account behind it.
      lastLoginAtMs: null, sync: null,
    })

    // A second revoke of the same id finds nothing pending to revoke.
    expect((await revoke(adminToken, created.inviteId)).statusCode).toBe(404)
  })

  it('refuses an unknown invite id', async () => {
    const response = await revoke(adminToken, 'no-such-invite')
    expect(response.statusCode).toBe(404)
    expect(response.json().error.kind).toBe('not_found')
  })
})

// Somebody whose invite ran out or was withdrawn: invited again, or taken off the list.
describe('a person whose invite is no longer live', () => {
  let bob: { personId: string, inviteId: string, token: string, expiresAtMs: number }

  const rowOf = async (personId: string) => (await list(adminToken)).json().items
    .find((m: { personId: string }) => m.personId === personId)

  // Withdrawn rather than expired unless a test says otherwise: moving the clock a week on would
  // end the admin's own session as well.
  beforeEach(async () => {
    bob = (await invite(adminToken, 'Bob')).json()
    await revoke(adminToken, bob.inviteId)
  })

  describe('POST /api/members/people/:personId/invite', () => {
    it('answers what POST /api/members answers, for the same person', async () => {
      h.clock.nowMs += 1000
      const response = await inviteAgain(adminToken, bob.personId)
      expect(response.statusCode).toBe(200)
      const again = response.json()
      expect(again).toEqual({
        personId: bob.personId, inviteId: expect.any(String),
        token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expiresAtMs: h.clock.nowMs + INVITE_TTL_MS,
      })
      expect(again.inviteId).not.toBe(bob.inviteId)

      const items = (await list(adminToken)).json().items
      expect(items.filter((m: { displayName: string }) => m.displayName === 'Bob')).toEqual([
        expect.objectContaining({ personId: bob.personId, state: 'invited', inviteId: again.inviteId }),
      ])
    })

    it('leaves the old token dead and makes the new one usable', async () => {
      const again = (await inviteAgain(adminToken, bob.personId)).json()
      expect((await peek(bob.token)).statusCode).toBe(404)
      expect((await redeem(bob.token, 'bob')).statusCode).toBe(404)
      const redeemed = await redeem(again.token, 'bob')
      expect(redeemed.statusCode).toBe(201)
      expect(redeemed.json()).toEqual({ personId: bob.personId, username: 'bob' })
      expect(await rowOf(bob.personId)).toMatchObject({ state: 'active' })
    })

    it('replaces an invite that is still live', async () => {
      const second = (await inviteAgain(adminToken, bob.personId)).json()
      const third = (await inviteAgain(adminToken, bob.personId)).json()
      expect((await peek(second.token)).statusCode).toBe(404)
      expect((await peek(third.token)).statusCode).toBe(200)
    })

    it('works for an invite that expired', async () => {
      h.clock.nowMs += INVITE_TTL_MS + 1
      const freshAdmin = await h.signIn()
      const response = await inviteAgain(freshAdmin, bob.personId)
      expect(response.statusCode).toBe(200)
      expect((await peek(response.json().token)).statusCode).toBe(200)
    })
  })

  describe('DELETE /api/members/people/:personId', () => {
    it('takes the person off the list and leaves everybody else', async () => {
      const carol = (await invite(adminToken, 'Carol')).json()
      const response = await removePerson(adminToken, bob.personId)
      expect(response.statusCode).toBe(204)
      expect(response.body).toBe('')
      expect((await list(adminToken)).json().items.map((m: { personId: string }) => m.personId).sort())
        .toEqual(['p1', carol.personId].sort())
      expect((await peek(carol.token)).statusCode).toBe(200)
      // A second removal finds nobody.
      expect((await removePerson(adminToken, bob.personId)).statusCode).toBe(404)
    })

    it('refuses while an invite is live, until it is withdrawn', async () => {
      const again = (await inviteAgain(adminToken, bob.personId)).json()
      const response = await removePerson(adminToken, bob.personId)
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toMatchObject({ kind: 'conflict', code: 'invite_live' })
      expect((await peek(again.token)).statusCode).toBe(200)

      await revoke(adminToken, again.inviteId)
      expect((await removePerson(adminToken, bob.personId)).statusCode).toBe(204)
    })

    // Through the real route, because the rows it leaves behind for an invited person are the point.
    it('still removes somebody after the backfill horizon was raised', async () => {
      const raised = await h.app.inject({
        method: 'PUT', url: '/api/settings/backfill-horizon', headers: authHeader(adminToken),
        payload: { days: Math.max(...USER_HORIZON_CHOICES) },
      })
      expect(raised.statusCode).toBe(200)
      const rows = h.app.haelan.instance.db.$client
        .prepare('select count(*) as n from sync_state where person_id = ?').get(bob.personId) as { n: number }
      expect(rows.n).toBeGreaterThan(0)
      expect((await removePerson(adminToken, bob.personId)).statusCode).toBe(204)
    })

    it('refuses a person with anything stored, and keeps it', async () => {
      h.app.haelan.instance.notes.put({
        personId: bob.personId, localDate: '2026-02-01', body: 'kept', nowMs: h.clock.nowMs,
      })
      const response = await removePerson(adminToken, bob.personId)
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toMatchObject({ kind: 'conflict', code: 'person_has_data' })
      expect(await rowOf(bob.personId)).toMatchObject({ state: 'expired' })
    })
  })

  const both = [
    { name: 'inviting again', send: (personId: string) => inviteAgain(adminToken, personId) },
    { name: 'removing', send: (personId: string) => removePerson(adminToken, personId) },
  ]

  it.each(both)('$name refuses a person with an account, suspended or not', async ({ send }) => {
    const { personId, accountId } = await h.addPerson({ id: 'p-dave', displayName: 'Dave', username: 'dave' })
    const active = await send(personId)
    expect(active.statusCode).toBe(409)
    expect(active.json().error).toMatchObject({ kind: 'conflict', code: 'has_account' })

    await disable(adminToken, accountId)
    const suspended = await send(personId)
    expect(suspended.statusCode).toBe(409)
    expect(suspended.json().error.code).toBe('has_account')
    expect(await rowOf(personId)).toMatchObject({ state: 'disabled', inviteId: null })
  })

  it.each(both)('$name refuses the caller', async ({ send }) => {
    const response = await send('p1')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
    expect(await rowOf('p1')).toMatchObject({ state: 'active' })
  })

  it.each(both)('$name refuses an unknown id', async ({ send }) => {
    const response = await send('no-such-person')
    expect(response.statusCode).toBe(404)
    expect(response.json().error).toMatchObject({ kind: 'not_found', code: 'no_such_person' })
  })

  // Redeeming claims the invite, then hashes the password, then writes the account. The request
  // is held at the hash here, which is the one moment the person has neither a live invite nor an
  // account and so looks exactly like somebody who may be removed.
  it.each(both)('$name loses to an invite being redeemed at that moment', async ({ send }) => {
    const again = (await inviteAgain(adminToken, bob.personId)).json()
    const { accounts } = h.app.haelan.stores
    const create = accounts.create.bind(accounts)
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    let reached = () => {}
    const claimed = new Promise<void>((resolve) => { reached = resolve })
    const spy = vi.spyOn(accounts, 'create').mockImplementation(async (input) => {
      reached()
      await held
      return create(input)
    })
    try {
      // then(), because inject does not send until something waits for it.
      const redeeming = redeem(again.token, 'bob').then((response) => response)
      await claimed
      const response = await send(bob.personId)
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toMatchObject({ kind: 'conflict', code: 'invite_redeemed' })
      release()
      expect((await redeeming).statusCode).toBe(201)
    } finally { release(); spy.mockRestore() }
    expect(await rowOf(bob.personId)).toMatchObject({ state: 'active', username: 'bob' })
  })
})
