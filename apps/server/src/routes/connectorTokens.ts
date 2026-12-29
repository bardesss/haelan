import { randomUUID } from 'node:crypto'
import { DEFAULT_MCP_TOKEN_DAYS } from '@haelan/core'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { errorBody, sendCoreError, statusFor } from '../api/envelope.ts'

interface MintBody { label?: unknown, sourceName?: unknown, days?: unknown }

/**
 * The caller's own tokens for connected apps, in the shape of the MCP token routes (mcpTokens.ts)
 * and with the same guard. There is no admin path to another member's token, for the reason given
 * there.
 */
export function registerConnectorTokenRoutes(app: FastifyInstance): void {
  const store = () => app.haelan.stores.connectorTokens

  void app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => sendCoreError(reply, error))

    scope.get('/api/profile/connector-tokens', { preHandler: [scope.requireSession] }, async (request, reply) =>
      reply.send({ tokens: store().listForAccount(callerAccountId(request)) }))

    scope.post<{ Body: MintBody }>('/api/profile/connector-tokens', { preHandler: [scope.requireSession] }, async (request, reply) => {
      const { label, sourceName, days } = request.body ?? {}
      if (typeof label !== 'string') {
        return reply.code(statusFor('config')).send(errorBody('config', 'token_label_required', 'a token needs a label'))
      }
      if (typeof sourceName !== 'string') {
        return reply.code(statusFor('config')).send(errorBody('config', 'source_name_invalid', 'a token needs a source name'))
      }
      if (days !== undefined && typeof days !== 'number') {
        return reply.code(statusFor('config')).send(errorBody('config', 'config', 'days must be a number'))
      }
      // The store refuses a label, name or life that is not acceptable, so no rule is repeated here.
      const { token, secret } = store().create({
        id: randomUUID(), accountId: callerAccountId(request), label, sourceName,
        days: days ?? DEFAULT_MCP_TOKEN_DAYS, nowMs: app.haelan.now(),
      })
      // The one time the secret is sent.
      return reply.code(201).send({ token, secret })
    })

    scope.delete<{ Params: { id: string } }>('/api/profile/connector-tokens/:id', { preHandler: [scope.requireSession] }, async (request, reply) => {
      const revoked = store().revoke({
        id: request.params.id, accountId: callerAccountId(request), nowMs: app.haelan.now(),
      })
      // The same answer for a token that does not exist and one of another member.
      if (!revoked) {
        return reply.code(statusFor('not_found')).send(errorBody('not_found', 'no_such_token', 'no token of yours has that id'))
      }
      return reply.code(204).send()
    })
  })
}

/** requireSession has answered its own 401 before any handler above runs, as in mcpTokens.ts. */
function callerAccountId(request: FastifyRequest): string {
  return request.accountId as string
}
