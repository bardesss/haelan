import { connectorTokenUsable } from '@haelan/core'
import type { ConnectorScope, ConnectorToken } from '@haelan/core'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { bearerToken } from '../auth/bearer.ts'
import { errorBody, statusFor } from '../api/envelope.ts'

declare module 'fastify' {
  interface FastifyRequest {
    /** The token of a connected app, once this request's was accepted. Null everywhere else. */
    connectorToken: ConnectorToken | null
  }
  interface FastifyInstance {
    /** The guard of `/api/connect/v1`, and of nothing else. Never `requireSession`. */
    requireConnectorToken: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

/** How often the last use is written, for the reasons given with the same number in mcp/guard.ts. */
const TOKEN_TOUCH_INTERVAL_MS = 60_000

/**
 * Its own guard and an `onRequest` hook, as the one for MCP tokens is (mcp/guard.ts). It opens nothing
 * for a session or an MCP token, and those guards open nothing for a connector token.
 *
 * Unlike `/mcp` this surface does not hide while no token exists: every failure is the same 401.
 */
export function registerRequireConnectorToken(app: FastifyInstance): void {
  app.decorateRequest('connectorToken', null)

  app.decorate('requireConnectorToken', async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { connectorTokens, accounts } = app.haelan.stores
    const nowMs = app.haelan.now()

    const presented = bearerToken(request.headers.authorization)
    const token = presented === null ? null : connectorTokens.match(presented)
    if (token === null || !connectorTokenUsable(token, nowMs)) return refuse(reply)
    // Asked on every request: suspending an account does not revoke its tokens.
    const account = accounts.getById(token.accountId)
    if (!account || account.disabledAtMs !== null) return refuse(reply)

    // Not during a rebuild, which holds the write lock: waiting for it would hold up every other
    // request, once per retry of an app that is being told to come back later.
    const due = token.lastUsedAtMs === null || nowMs - token.lastUsedAtMs >= TOKEN_TOUCH_INTERVAL_MS
    if (due && !app.haelan.rebuildInFlight?.()) {
      try {
        connectorTokens.touch(token.id, nowMs)
      } catch (error) {
        console.error('connect guard: failed to record when a token was last used', error)
      }
    }
    request.connectorToken = token
  })
}

/** An `onRequest` hook for after requireConnectorToken: 403 for a token without this scope. */
export function requireScope(scope: ConnectorScope) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.connectorToken?.scopes.includes(scope)) return
    reply.code(statusFor('forbidden')).send(errorBody('forbidden', 'missing_scope', `this token does not have the scope ${scope}`))
  }
}

/** The challenge of RFC 6750, the same for each failure as the body is. */
const WWW_AUTHENTICATE = 'Bearer realm="haelan", error="invalid_token", '
  + 'error_description="make a token for a connected app under Settings"'

/** One answer for a token that is unknown, expired, revoked or of a suspended account, as in mcp/guard.ts. */
function refuse(reply: FastifyReply): void {
  reply.code(statusFor('unauthorized'))
    .header('www-authenticate', WWW_AUTHENTICATE)
    .send(errorBody('unauthorized', 'no_connector_token', 'this surface needs a valid token of a connected app'))
}
