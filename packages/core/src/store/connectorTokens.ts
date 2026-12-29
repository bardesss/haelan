import { and, asc, eq, isNull } from 'drizzle-orm'
import { CONNECTOR_SOURCE_PREFIX, connectorSourceKey, connectorSourceName } from '../api/connectorWorkout.ts'
import type { DbOrTx } from '../db/open.ts'
import { CONNECTOR_SCOPES, accounts, connectorTokens } from '../db/schema/index.ts'
import type { ConnectorScope, McpTokenRevokeReason } from '../db/schema/index.ts'
import { ConfigError } from '../errors.ts'
import { mcpTokenUsable, mintToken, tokenDigest } from './mcpTokens.ts'
import type { McpToken } from './mcpTokens.ts'
import { namedSourcesOf } from './sourceAliases.ts'

/** Every connector token starts with this, so it can be told from an MCP token by eye. */
export const CONNECTOR_TOKEN_PREFIX = 'hcon_'

/** What an MCP token has, and which app it is for and what that app may do. */
export interface ConnectorToken extends McpToken {
  sourceName: string
  scopes: readonly ConnectorScope[]
}

/** The same rule as an MCP token: not revoked and not expired. */
export function connectorTokenUsable(token: ConnectorToken, nowMs: number): boolean {
  return mcpTokenUsable(token, nowMs)
}

/**
 * No colon among them: connectorExternalId (api/connectorWorkout.ts) refuses one. Marks may follow a
 * letter, since many scripts write their vowels with them, and count towards the 40.
 */
const SOURCE_NAME = /^(?=.{1,40}$)(?:\p{L}\p{M}*|[\p{Nd} ._-])+$/u

/**
 * The tokens of connected apps, kept as McpTokenStore keeps its own: see there for why a row is
 * stamped rather than deleted, and why each answer is scoped to an account.
 */
export class ConnectorTokenStore {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  /** The secret is returned here and never again. The token has the source name as it was stored. */
  create(input: {
    id: string, accountId: string, label: string, sourceName: string, days: number, nowMs: number
  }): { token: ConnectorToken, secret: string } {
    const { token: common, secret, tokenHash } = mintToken(CONNECTOR_TOKEN_PREFIX, input)
    const typed = connectorSourceName(input.sourceName)
    if (!SOURCE_NAME.test(typed)) {
      throw new ConfigError(
        'a source name has 1 to 40 letters, digits, spaces, dots, dashes or underscores',
        { code: 'source_name_invalid' },
      )
    }
    const token: ConnectorToken = {
      ...common,
      sourceName: this.#knownSpelling(input.accountId, typed, input.nowMs) ?? typed,
      scopes: CONNECTOR_SCOPES,
    }
    this.#db.insert(connectorTokens).values({ ...token, tokenHash }).run()
    return { token, secret }
  }

  listForAccount(accountId: string): ConnectorToken[] {
    return this.#db.select().from(connectorTokens)
      .where(eq(connectorTokens.accountId, accountId))
      .orderBy(asc(connectorTokens.createdAtMs)).all().map(toToken)
  }

  /** The row a presented secret hashes to, usable or not: that is for the caller to ask. */
  match(secret: string): ConnectorToken | null {
    const row = this.#db.select().from(connectorTokens)
      .where(eq(connectorTokens.tokenHash, tokenDigest(secret))).get()
    return row ? toToken(row) : null
  }

  /** Records that the token was accepted. Its expiry does not move. */
  touch(id: string, nowMs: number): void {
    this.#db.update(connectorTokens).set({ lastUsedAtMs: nowMs }).where(eq(connectorTokens.id, id)).run()
  }

  /** False for a token that is already revoked, belongs to another account or does not exist. */
  revoke(input: { id: string, accountId: string, nowMs: number }): boolean {
    return this.#db.update(connectorTokens).set({ revokedAtMs: input.nowMs, revokedReason: 'manual' })
      .where(and(
        eq(connectorTokens.id, input.id),
        eq(connectorTokens.accountId, input.accountId),
        isNull(connectorTokens.revokedAtMs),
      ))
      .run().changes > 0
  }

  /** Ends every live token of this account, on each path that sets a new password. */
  revokeAllForAccount(accountId: string, nowMs: number, reason: McpTokenRevokeReason): number {
    return this.#db.update(connectorTokens).set({ revokedAtMs: nowMs, revokedReason: reason })
      .where(and(eq(connectorTokens.accountId, accountId), isNull(connectorTokens.revokedAtMs)))
      .run().changes
  }

  /**
   * How this account already spells the name, whatever its capitals.
   *
   * Capitals do not make another source, but the spelling is part of the archived body, so a new one
   * would store every workout again. The stored source comes first, by the name the app sent. An
   * earlier token is next, for an app that has sent nothing yet, but only one that works or was used:
   * a mistyped name ends with the token it was made for.
   *
   * Last comes the name the person gave an app, which is the one they see and so may type when they
   * renew its token. As a new source its history would split in two under one name. Two apps in one
   * row share that name, and then nothing says which is meant.
   */
  #knownSpelling(accountId: string, name: string, nowMs: number): string | undefined {
    const key = connectorSourceKey(name)
    const account = this.#db.select({ personId: accounts.personId }).from(accounts).where(eq(accounts.id, accountId)).get()
    const apps = account === undefined ? []
      : namedSourcesOf(this.#db, account.personId).filter((source) => source.connector)
    const stored = apps.find((app) => app.externalId === `${CONNECTOR_SOURCE_PREFIX}${key}`)
    if (stored) return stored.displayName
    const earlier = this.listForAccount(accountId).find((token) => connectorSourceKey(token.sourceName) === key
      && (token.lastUsedAtMs !== null || connectorTokenUsable(token, nowMs)))
    if (earlier) return earlier.sourceName
    const given = apps.filter((app) => app.alias !== null && connectorSourceKey(app.alias) === key)
    return given.length === 1 ? given[0]!.displayName : undefined
  }
}

/** Each field by name, so a private column that is added later is not answered by itself. */
function toToken(row: typeof connectorTokens.$inferSelect): ConnectorToken {
  return {
    id: row.id, accountId: row.accountId, label: row.label, sourceName: row.sourceName, scopes: row.scopes,
    createdAtMs: row.createdAtMs, expiresAtMs: row.expiresAtMs,
    lastUsedAtMs: row.lastUsedAtMs, revokedAtMs: row.revokedAtMs, revokedReason: row.revokedReason,
  }
}
