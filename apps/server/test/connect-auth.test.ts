import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONNECTOR_TOKEN_PREFIX, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

const ACCOUNT = 'a1'
const DAY = 86_400_000
const WORKOUT = { id: 'w1', startedAt: '2026-01-31T18:30:00+01:00', endedAt: '2026-01-31T19:15:00+01:00' }

let h: Harness
beforeEach(async () => {
  h = await withServer()
  await h.connectPerson()
})
afterEach(async () => { await h.cleanup() })

const auth = (secret: string | null): Record<string, string> => (secret === null ? {} : { authorization: `Bearer ${secret}` })
const tokens = () => h.app.haelan.stores.connectorTokens
const mint = (accountId = ACCOUNT) => {
  const { token, secret } = tokens().create({
    id: randomUUID(), accountId, label: 'the home server', sourceName: 'openGym', days: 30, nowMs: h.clock.nowMs,
  })
  return { id: token.id, secret }
}
const lastUsed = (id: string) => tokens().listForAccount(ACCOUNT).find((token) => token.id === id)!.lastUsedAtMs

const send = (secret: string | null) =>
  h.app.inject({ method: 'POST', url: '/api/connect/v1/workouts', headers: auth(secret), payload: { workouts: [WORKOUT] } })
const remove = (secret: string | null) =>
  h.app.inject({ method: 'DELETE', url: '/api/connect/v1/workouts/w1', headers: auth(secret) })
const me = (secret: string | null) => h.app.inject({ method: 'GET', url: '/api/connect/v1/me', headers: auth(secret) })
const everyRoute = async (secret: string | null) => [await send(secret), await remove(secret), await me(secret)]

const REFUSED = { error: { kind: 'unauthorized', code: 'no_connector_token', message: expect.any(String) } }

describe('a connector token opens the connect routes only', () => {
  it('opens all three', async () => {
    const { secret } = mint()
    expect((await everyRoute(secret)).map((response) => response.statusCode)).toEqual([200, 200, 200])
  })

  it.each([
    ['GET', '/api/v1/p/p1/sessions'], ['POST', '/api/v1/p/p1/workout-merges'],
    ['GET', '/api/v1/p/p1/sessions/s1/merge-candidates'], ['GET', '/api/v1/p/p1/source-priority'], ['POST', '/api/v1/p/p1/ingest/weight'],
    ['GET', '/api/settings/maintenance'], ['GET', '/api/profile/mcp-tokens'], ['GET', '/api/profile/connector-tokens'],
    ['GET', '/api/auth/me'], ['POST', '/mcp'],
  ] as const)('is refused with 401 on %s %s', async (method, url) => {
    // Else /mcp answers 404 to everybody, which would say nothing about this token.
    h.mintMcpToken()
    const response = await h.app.inject({
      method, url, headers: auth(mint().secret), ...(method === 'POST' ? { payload: {} } : {}),
    })
    expect(response.statusCode).toBe(401)
  })
})

describe('nothing else opens the connect routes', () => {
  it.each([
    ['no credential', async () => null],
    ['a session id', async () => h.signIn()],
    ['an MCP token', async () => h.mintMcpToken().secret],
    ['a token that was never made', async () => `${CONNECTOR_TOKEN_PREFIX}${'A'.repeat(43)}`],
  ])('refuses %s', async (_what, credential) => {
    const secret = await credential()
    mint()
    for (const response of await everyRoute(secret)) {
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual(REFUSED)
    }
  })

  it('refuses the session cookie of a signed-in member', async () => {
    const session = await h.signIn()
    const response = await h.app.inject({ method: 'GET', url: '/api/connect/v1/me', cookies: { haelan_session: session } })
    expect(response.statusCode).toBe(401)
  })

  it('answers the same 401 for every reason, and before any token exists', async () => {
    const before = await everyRoute(null)
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    const suspended = mint(wilma.accountId), revoked = mint(), expired = mint()
    h.app.haelan.stores.accounts.disable(wilma.accountId, h.clock.nowMs)
    tokens().revoke({ id: revoked.id, accountId: ACCOUNT, nowMs: h.clock.nowMs })
    const answers = [...before, ...await everyRoute(suspended.secret), ...await everyRoute(revoked.secret)]
    h.clock.nowMs += 30 * DAY
    answers.push(...await everyRoute(expired.secret))

    expect(answers).toHaveLength(12)
    for (const answer of answers) {
      expect(answer.statusCode).toBe(401)
      expect(answer.body).toBe(before[0]!.body)
      expect(answer.headers['www-authenticate']).toBe(before[0]!.headers['www-authenticate'])
      expect(answer.headers['www-authenticate']).toMatch(/^Bearer /)
    }
    expect(h.app.haelan.instance.db.select().from(schema.sessions).all()).toEqual([])
  })

  it('refuses before it reads the body', async () => {
    const response = await h.app.inject({ method: 'POST', url: '/api/connect/v1/workouts', payload: 'not json at all' })
    expect(response.statusCode).toBe(401)
  })

  it('takes a token again when its account is no longer suspended', async () => {
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    const { secret } = mint(wilma.accountId)
    h.app.haelan.stores.accounts.disable(wilma.accountId, h.clock.nowMs)
    expect((await me(secret)).statusCode).toBe(401)
    h.app.haelan.stores.accounts.enable(wilma.accountId)
    expect((await me(secret)).statusCode).toBe(200)
  })
})

describe('the scope of a token', () => {
  it('is needed to write, and not to ask what the token is', async () => {
    const { id, secret } = mint()
    h.app.haelan.instance.db.update(schema.connectorTokens).set({ scopes: [] }).run()
    for (const response of [await send(secret), await remove(secret)]) {
      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ error: { kind: 'forbidden', code: 'missing_scope', message: expect.stringContaining('workouts:write') } })
    }
    const answer = await me(secret)
    expect(answer.statusCode).toBe(200)
    expect(answer.json()).toEqual({
      label: 'the home server', sourceName: 'openGym', scopes: [],
      expiresAt: new Date(h.clock.nowMs + 30 * DAY).toISOString(),
    })
    expect(answer.body).not.toContain(id)
  })
})

describe('when a token was last used', () => {
  it('is written at most once a minute', async () => {
    const { id, secret } = mint()
    const first = h.clock.nowMs
    await me(secret)
    h.clock.nowMs += 59_999
    await me(secret)
    expect(lastUsed(id)).toBe(first)
    h.clock.nowMs += 1
    await me(secret)
    expect(lastUsed(id)).toBe(first + 60_000)
  })

  it('does not fail the request when it cannot be written', async () => {
    const { secret } = mint()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(tokens(), 'touch').mockImplementation(() => { throw new Error('busy') })
    const answer = await me(secret)
    const lines = JSON.stringify(logged.mock.calls)
    vi.restoreAllMocks()
    expect(answer.statusCode).toBe(200)
    expect(lines).toContain('last used')
    expect(lines).not.toContain(secret)
  })
})
