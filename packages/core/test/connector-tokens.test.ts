import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  ConfigError, ConnectorTokenStore, CONNECTOR_TOKEN_PREFIX, McpTokenStore, SourceGroupStore, SourceRegistry,
  connectorDataSource, connectorExternalId, connectorTokenUsable, createTestDatabase, schema, seedPerson,
} from '../src/index.ts'
import type { TestDatabase } from '../src/index.ts'

const NOW = 1_770_000_000_000
const DAY = 86_400_000

let test: TestDatabase
let tokens: ConnectorTokenStore

const addAccount = (personId: string) => {
  seedPerson(test.db, personId)
  test.db.insert(schema.accounts).values({
    id: `acct-${personId}`, personId, username: personId,
    passwordHash: 'x', isAdmin: false, failedAttempts: 0, lockedUntilMs: null,
    createdAtMs: NOW, disabledAtMs: null,
  }).run()
}

beforeEach(() => {
  test = createTestDatabase()
  addAccount('alice')
  addAccount('bob')
  tokens = new ConnectorTokenStore(test.db)
})
afterEach(() => test.cleanup())

type Input = Parameters<ConnectorTokenStore['create']>[0]
const mint = (over: Partial<Input> = {}) => tokens.create({
  id: 't1', accountId: 'acct-alice', label: 'the home server', sourceName: 'openGym', days: 90, nowMs: NOW, ...over,
})

const refusal = (act: () => unknown): unknown => {
  try {
    act()
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError)
    return (error as ConfigError).code
  }
  throw new Error('nothing was refused')
}

describe('ConnectorTokenStore', () => {
  it('returns the secret once and stores only its digest', () => {
    const { secret, token } = mint()
    expect(secret.startsWith(CONNECTOR_TOKEN_PREFIX)).toBe(true)
    expect(token).toEqual({
      id: 't1', accountId: 'acct-alice', label: 'the home server', sourceName: 'openGym', scopes: ['workouts:write'],
      createdAtMs: NOW, expiresAtMs: NOW + 90 * DAY, lastUsedAtMs: null, revokedAtMs: null, revokedReason: null,
    })

    const row = test.db.select().from(schema.connectorTokens).where(eq(schema.connectorTokens.id, 't1')).get()!
    expect(JSON.stringify(row)).not.toContain(secret)
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    // Neither the hash nor the secret is part of what a list answers.
    expect(tokens.listForAccount('acct-alice')).toEqual([token])
  })

  it('stores the scopes as JSON text', () => {
    mint()
    expect(test.db.$client.prepare('select scopes from connector_tokens').get()).toEqual({ scopes: '["workouts:write"]' })
  })

  it('matches a presented secret and refuses one that was never issued', () => {
    const { secret, token } = mint()
    expect(tokens.match(secret)).toEqual(token)
    expect(tokens.match(`${CONNECTOR_TOKEN_PREFIX}not-a-real-token`)).toBeNull()
  })

  it('shares no secret with the MCP tokens', () => {
    const mcp = new McpTokenStore(test.db)
    const { secret } = mint()
    const { secret: mcpSecret } = mcp.create({ id: 'm1', accountId: 'acct-alice', label: 'laptop', days: 90, nowMs: NOW })
    expect(mcp.match(secret)).toBeNull()
    expect(tokens.match(mcpSecret)).toBeNull()
  })

  it('refuses a token with no label', () => {
    expect(refusal(() => mint({ label: '   ' }))).toBe('token_label_required')
  })

  it('refuses a life that is not one of the three offered', () => {
    expect(() => mint({ days: 7 })).toThrow(ConfigError)
  })

  it.each([
    ['empty', ''], ['only spaces', '   '], ['41 characters', 'a'.repeat(41)], ['a colon', 'a:b'],
    ['a line break', 'a\nb'], ['a slash', 'a/b'],
    ['a mark with no letter before it', '\u0301a'], ['a mark after a space', 'a \u0301b'],
    ['a letter with 40 marks', `x${'\u0301'.repeat(40)}`],
  ])('refuses a source name that is %s', (_what, sourceName) => {
    expect(refusal(() => mint({ sourceName }))).toBe('source_name_invalid')
    expect(tokens.listForAccount('acct-alice')).toEqual([])
  })

  it.each([
    ['a'.repeat(40), 'a'.repeat(40)],
    // Trimmed before it is measured.
    [`  ${'a'.repeat(40)} `, 'a'.repeat(40)],
    ['My gym_app-2.0', 'My gym_app-2.0'],
    ['Krachthonk Zoë', 'Krachthonk Zoë'],
    ['Krachthonk Zoe\u0308', 'Krachthonk Zo\u00eb'],
    ['हिन्दी', 'हिन्दी'],
    // Longer than 40 only as it was typed.
    ['e\u0308'.repeat(40), '\u00eb'.repeat(40)],
  ])('accepts the source name "%s", as storing a workout does', (sourceName, stored) => {
    const { token } = mint({ sourceName })
    expect(token.sourceName).toBe(stored)
    expect(connectorExternalId(token.sourceName, 'w1')).toBe(`connector:${stored.toLowerCase()}:w1`)
  })

  it('answers only the fields it names, so a later private column stays out of the list', () => {
    const { token, secret } = mint()
    // What a read answers once the schema has such a column.
    const row = { ...test.db.select().from(schema.connectorTokens).get()!, laterSecret: 'private' }
    const withColumn = { select: () => ({ from: () => ({ where: () => ({ get: () => row }) }) }) }
    expect(new ConnectorTokenStore(withColumn as unknown as TestDatabase['db']).match(secret)).toEqual(token)
  })

  it('calls an expired token unusable without deleting it', () => {
    const { token } = mint({ days: 30 })
    expect(connectorTokenUsable(token, NOW + 30 * DAY - 1)).toBe(true)
    expect(connectorTokenUsable(token, NOW + 30 * DAY)).toBe(false)
  })

  it('revokes as a stamp, scoped to the owning account, and only once', () => {
    mint()
    expect(tokens.revoke({ id: 't1', accountId: 'acct-bob', nowMs: NOW + 1 })).toBe(false)
    expect(tokens.revoke({ id: 't1', accountId: 'acct-alice', nowMs: NOW + 1 })).toBe(true)
    expect(tokens.revoke({ id: 't1', accountId: 'acct-alice', nowMs: NOW + 999 })).toBe(false)

    const [row] = tokens.listForAccount('acct-alice')
    expect(row).toMatchObject({ revokedAtMs: NOW + 1, revokedReason: 'manual' })
    expect(connectorTokenUsable(row!, NOW + 2)).toBe(false)
  })

  it('revokes every live token of one account, and leaves an earlier reason standing', () => {
    mint({ id: 't1' })
    mint({ id: 't2' })
    mint({ id: 't3', accountId: 'acct-bob' })
    tokens.revoke({ id: 't1', accountId: 'acct-alice', nowMs: NOW + 1 })
    expect(tokens.revokeAllForAccount('acct-alice', NOW + 2, 'password_reset')).toBe(1)

    const byId = (id: string) => tokens.listForAccount('acct-alice').find((t) => t.id === id)
    expect(byId('t1')).toMatchObject({ revokedAtMs: NOW + 1, revokedReason: 'manual' })
    expect(byId('t2')).toMatchObject({ revokedAtMs: NOW + 2, revokedReason: 'password_reset' })
    expect(tokens.listForAccount('acct-bob')).toMatchObject([{ id: 't3', revokedAtMs: null, revokedReason: null }])
  })

  it('moves lastUsedAtMs on touch and leaves expiry alone', () => {
    const { token } = mint()
    tokens.touch('t1', NOW + 5)
    expect(tokens.listForAccount('acct-alice')).toEqual([{ ...token, lastUsedAtMs: NOW + 5 }])
  })
})

// The spelling is part of the archived body, so another one would store every workout again.
describe('the spelling of a source name', () => {
  const storeSource = (personId: string, sourceName: string) =>
    new SourceRegistry(test.db).resolve(personId, connectorDataSource(sourceName), NOW)

  it('is taken from the source the person already has, not from the name they gave it', () => {
    const sourceId = storeSource('alice', 'OpenGym')
    test.db.insert(schema.sourceAliases).values({ sourceId, personId: 'alice', alias: 'Kettlebells', updatedAtMs: NOW }).run()
    // An earlier token in yet another spelling, so the source is seen to win from it.
    test.db.insert(schema.connectorTokens).values({
      id: 't0', accountId: 'acct-alice', label: 'old', sourceName: 'OPENGYM', scopes: ['workouts:write'],
      tokenHash: 'h', createdAtMs: NOW - 1, expiresAtMs: NOW + DAY,
    }).run()

    expect(mint({ sourceName: ' opengym ' }).token.sourceName).toBe('OpenGym')
    expect(tokens.listForAccount('acct-alice').map((t) => t.sourceName)).toEqual(['OPENGYM', 'OpenGym'])
  })

  it('is taken from an earlier token when nothing was sent yet, a used one that was revoked too', () => {
    mint({ id: 't1', sourceName: 'OpenGym' })
    tokens.touch('t1', NOW)
    tokens.revoke({ id: 't1', accountId: 'acct-alice', nowMs: NOW + 1 })
    expect(mint({ id: 't2', sourceName: 'OPENGYM' }).token.sourceName).toBe('OpenGym')
    expect(tokens.listForAccount('acct-alice').map((t) => t.sourceName)).toEqual(['OpenGym', 'OpenGym'])
  })

  it('is taken from an earlier token that works, though it was never used', () => {
    mint({ id: 't1', sourceName: 'OpenGym', days: 30 })
    expect(mint({ id: 't2', sourceName: 'OPENGYM', nowMs: NOW + 30 * DAY - 1 }).token.sourceName).toBe('OpenGym')
  })

  // Somebody who mistyped the name takes the token back and makes another.
  it.each([
    ['revoked', () => { tokens.revoke({ id: 't1', accountId: 'acct-alice', nowMs: NOW + 1 }) }, NOW + 2],
    ['expired', () => {}, NOW + 30 * DAY],
  ])('is not taken from a token that was never used once it is %s', (_what, end, nowMs) => {
    mint({ id: 't1', sourceName: 'opemGYM', days: 30 })
    end()
    expect(mint({ id: 't2', sourceName: 'OpemGym', nowMs }).token.sourceName).toBe('OpemGym')
    // The token that works is the one to follow then, not the older one.
    expect(mint({ id: 't3', sourceName: 'opemgym', nowMs }).token.sourceName).toBe('OpemGym')
  })

  describe('when the typed name is one the person gave', () => {
    const rename = (sourceId: string, name: string, personId = 'alice') =>
      new SourceGroupStore(test.db).setName({ personId, sourceId, name, nowMs: NOW })

    it.each(['My gym', ' my GYM '])('is that of the app they gave it to, for "%s"', (typed) => {
      rename(storeSource('alice', 'openGym'), 'My gym')
      expect(mint({ sourceName: typed }).token.sourceName).toBe('openGym')
    })

    it('is the typed one when an app is really called that', () => {
      rename(storeSource('alice', 'openGym'), 'My gym')
      storeSource('alice', 'my gym')
      expect(mint({ sourceName: 'My gym' }).token.sourceName).toBe('my gym')
    })

    it('is the typed one when two apps have that name', () => {
      const [first, second] = [storeSource('alice', 'openGym'), storeSource('alice', 'Kettle')]
      rename(first, 'My gym')
      new SourceGroupStore(test.db).join({ personId: 'alice', sourceId: first, joinedId: second, nowMs: NOW })
      expect(mint({ sourceName: 'My gym' }).token.sourceName).toBe('My gym')
    })

    it('is the typed one when it is the name of a watch, or one another person gave', () => {
      rename(new SourceRegistry(test.db).resolve('alice', { platform: 'FITBIT', device: { displayName: 'Watch' } }, NOW), 'My gym')
      rename(storeSource('bob', 'openGym'), 'My app', 'bob')
      expect(mint({ id: 't1', sourceName: 'My gym' }).token.sourceName).toBe('My gym')
      expect(mint({ id: 't2', sourceName: 'My app' }).token.sourceName).toBe('My app')
    })
  })

  it('is one source for both Unicode forms of a name, in the store and in the id of a workout', () => {
    const composed = 'Zo\u00eb', decomposed = 'ZOE\u0308'
    expect(storeSource('alice', decomposed)).toBe(storeSource('alice', composed))
    expect(connectorExternalId(decomposed, 'w1')).toBe(connectorExternalId(composed, 'w1'))
    expect(test.db.select().from(schema.sources).all()).toMatchObject([{ externalId: 'CONNECTOR:zo\u00eb', displayName: 'ZO\u00cb' }])
    expect(mint({ sourceName: decomposed.toLowerCase() }).token.sourceName).toBe('ZO\u00cb')
  })

  it('is one source when only the small letter exists as one character', () => {
    // J with a caron is always two characters, and its small form also exists as one.
    expect(connectorExternalId('J\u030c', 'w1')).toBe(connectorExternalId('\u01f0', 'w1'))
  })

  it('is never taken from another person', () => {
    storeSource('bob', 'OpenGym')
    mint({ id: 't1', accountId: 'acct-bob', sourceName: 'OpenGym' })
    expect(mint({ id: 't2', sourceName: 'opengym' }).token.sourceName).toBe('opengym')
  })

  it('is kept as typed for another app', () => {
    storeSource('alice', 'OpenGym')
    mint({ id: 't1', sourceName: 'OpenGym' })
    expect(mint({ id: 't2', sourceName: 'opengym 2' }).token.sourceName).toBe('opengym 2')
  })
})
