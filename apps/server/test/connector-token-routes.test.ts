import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { CONNECTOR_TOKEN_PREFIX } from '@haelan/core'
import type { ConnectorToken } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let h: Harness
let session: string

beforeEach(async () => {
  h = await withServer()
  await h.completeSetup()
  session = await h.signIn()
})
afterEach(async () => { await h.cleanup() })

const URL = '/api/profile/connector-tokens'
const auth = (token: string) => ({ authorization: `Bearer ${token}` })
const list = (token: string) => h.app.inject({ method: 'GET', url: URL, headers: auth(token) })
const listed = async (token: string) => (await list(token)).json<{ tokens: ConnectorToken[] }>().tokens
const mint = (token: string, body: Record<string, unknown>) =>
  h.app.inject({ method: 'POST', url: URL, headers: auth(token), payload: body })
const revoke = (token: string, id: string) =>
  h.app.inject({ method: 'DELETE', url: `${URL}/${id}`, headers: auth(token) })
/** A token of another member, made in the store: no route can make one. */
const mintFor = (accountId: string) => h.app.haelan.stores.connectorTokens.create({
  id: randomUUID(), accountId, label: 'theirs', sourceName: 'openGym', days: 90, nowMs: h.clock.nowMs,
}).token

describe('the routes behind connected apps', () => {
  it('makes a token, returns the secret once, and never returns it again', async () => {
    const created = await mint(session, { label: 'the home server', sourceName: ' openGym ', days: 30 })
    expect(created.statusCode).toBe(201)
    const { secret, token } = created.json<{ secret: string, token: ConnectorToken }>()
    expect(secret.startsWith(CONNECTOR_TOKEN_PREFIX)).toBe(true)
    expect(token).toMatchObject({
      label: 'the home server', sourceName: 'openGym', scopes: ['workouts:write'],
      expiresAtMs: h.clock.nowMs + 30 * 86_400_000,
    })

    const answer = await list(session)
    expect(answer.statusCode).toBe(200)
    expect(answer.body).not.toContain(secret)
    expect(answer.json()).toEqual({ tokens: [token] })
  })

  it('defaults to ninety days when none is asked for', async () => {
    const created = await mint(session, { label: 'no days given', sourceName: 'openGym' })
    expect(created.json<{ token: ConnectorToken }>().token.expiresAtMs).toBe(h.clock.nowMs + 90 * 86_400_000)
  })

  it('answers and lists the spelling an earlier token has', async () => {
    await mint(session, { label: 'first', sourceName: 'openGym' })
    const second = await mint(session, { label: 'second', sourceName: 'OPENGYM' })
    expect(second.json<{ token: ConnectorToken }>().token.sourceName).toBe('openGym')
    expect((await listed(session)).map((t) => t.sourceName)).toEqual(['openGym', 'openGym'])
  })

  it.each([
    ['no label', { sourceName: 'openGym' }, 'token_label_required'],
    ['an empty label', { label: '  ', sourceName: 'openGym' }, 'token_label_required'],
    ['no source name', { label: 'x' }, 'source_name_invalid'],
    ['a source name of spaces', { label: 'x', sourceName: '  ' }, 'source_name_invalid'],
    ['a source name with a colon', { label: 'x', sourceName: 'a:b' }, 'source_name_invalid'],
    ['a life that is not offered', { label: 'x', sourceName: 'openGym', days: 7 }, 'config'],
    ['days that are not a number', { label: 'x', sourceName: 'openGym', days: '30' }, 'config'],
  ])('refuses %s', async (_what, body, code) => {
    const response = await mint(session, body)
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { kind: 'config', code } })
    expect(await listed(session)).toEqual([])
  })

  it('shows and revokes the caller\'s own tokens and nobody else\'s', async () => {
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    const hers = mintFor(wilma.accountId)
    const mine = (await mint(session, { label: 'mine', sourceName: 'openGym' })).json<{ token: ConnectorToken }>().token
    expect((await listed(session)).map((t) => t.id)).toEqual([mine.id])

    expect((await revoke(session, hers.id)).statusCode).toBe(404)
    expect((await revoke(session, mine.id)).statusCode).toBe(204)
    expect(await listed(session)).toEqual([{ ...mine, revokedAtMs: h.clock.nowMs, revokedReason: 'manual' }])
    expect(h.app.haelan.stores.connectorTokens.listForAccount(wilma.accountId)).toEqual([hers])
  })
})

describe('a new password ends every connector token of the account', () => {
  it('own password change', async () => {
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    const hers = mintFor(wilma.accountId)
    await mint(session, { label: 'mine', sourceName: 'openGym' })
    const changed = await h.app.inject({
      method: 'PUT', url: '/api/profile/password', headers: auth(session),
      payload: { currentPassword: 'a good long password', newPassword: 'a different good long password' },
    })
    expect(changed.statusCode).toBe(204)
    expect(await listed(session)).toMatchObject([{ revokedAtMs: h.clock.nowMs, revokedReason: 'password_changed' }])
    expect(h.app.haelan.stores.connectorTokens.listForAccount(wilma.accountId)).toEqual([hers])
  })

  it('admin reset', async () => {
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    mintFor(wilma.accountId)
    await mint(session, { label: 'mine', sourceName: 'openGym' })
    const reset = await h.app.inject({
      method: 'POST', url: `/api/members/${wilma.accountId}/password`,
      headers: auth(session), payload: { password: 'the admin chose this one' },
    })
    expect(reset.statusCode).toBe(204)
    expect(h.app.haelan.stores.connectorTokens.listForAccount(wilma.accountId))
      .toMatchObject([{ revokedAtMs: h.clock.nowMs, revokedReason: 'password_reset' }])
    expect(await listed(session)).toMatchObject([{ revokedAtMs: null }])
  })
})
