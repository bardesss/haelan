import { ConnectorWorkouts, TransientError } from '@haelan/core'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sendCoreError } from '../api/envelope.ts'
import { drainPersonDerivation } from '../routes/v1/annotations.ts'
import { requireScope } from './guard.ts'
import { parseWorkoutId, parseWorkouts } from './workoutSchema.ts'

/**
 * Room for a long history in one request, where Fastify's own limit of 1 MiB is not. Not for 200 of
 * the largest workouts: 38 with 100 exercises of 100 sets each are over 7 MiB when a set is only its
 * number and its reps, and about 19 MiB with kg, side and rpe. An app that is refused for the size
 * sends fewer workouts at a time.
 */
const MAX_BODY_BYTES = 8 * 1024 * 1024

/**
 * The API through which a connected app sends the workouts it recorded.
 *
 * No route takes a person: it is always the one the token belongs to.
 */
export function registerConnect(app: FastifyInstance): void {
  void app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => sendCoreError(reply, error))
    // On the plugin, so that a route added here is guarded whether or not its author thought of it.
    scope.addHook('onRequest', app.requireConnectorToken)
    const writes = { onRequest: [requireScope('workouts:write')] }

    scope.get('/me', async (request, reply) => {
      const { label, sourceName, scopes, expiresAtMs } = request.connectorToken!
      return reply.send({ label, sourceName, scopes, expiresAt: new Date(expiresAtMs).toISOString() })
    })

    scope.post('/workouts', { ...writes, bodyLimit: MAX_BODY_BYTES }, async (request, reply) => {
      refuseDuringRebuild(app)
      const nowMs = app.haelan.now()
      const workouts = parseWorkouts(request.body, nowMs)
      const { changed } = write(app, request, nowMs, (store, sender) => store.write({ ...sender, workouts, nowMs }))
      return reply.send({ received: workouts.length, changed })
    })

    scope.delete<{ Params: { id: string } }>('/workouts/:id', writes, async (request, reply) => {
      refuseDuringRebuild(app)
      const workoutId = parseWorkoutId(request.params.id)
      const nowMs = app.haelan.now()
      const { deleted } = write(app, request, nowMs, (store, sender) => store.remove({ ...sender, workoutId, nowMs }))
      return reply.send({ deleted })
    })
  }, { prefix: '/api/connect/v1' })
}

/** A rebuild holds the write lock for as long as it runs, so the app is told to come back (503). */
function refuseDuringRebuild(app: FastifyInstance): void {
  if (app.haelan.rebuildInFlight?.()) throw new TransientError('a rebuild is in progress, try again shortly')
}

/** One change in one transaction with the days it touches, which are derived after it. */
function write<T extends { localDates: string[] }>(
  app: FastifyInstance, request: FastifyRequest, nowMs: number,
  change: (store: ConnectorWorkouts, sender: { personId: string, sourceName: string }) => T,
): T {
  const { instance, stores } = app.haelan
  // Both non-null: the guard has accepted the token, and its account with it.
  const { accountId, sourceName } = request.connectorToken!
  const { personId } = stores.accounts.getById(accountId)!
  let result: T
  try {
    result = instance.db.transaction((tx) => {
      const changed = change(new ConnectorWorkouts(tx, stores.sources), { personId, sourceName })
      for (const localDate of changed.localDates) instance.deriveQueue.markDirty({ personId, localDate, nowMs }, tx)
      return changed
    })
  } catch (error) {
    // The registry can remember a source that was just rolled back, and every later write would fail on it.
    stores.sources.forget(personId)
    throw error
  }
  // One day at a time, so the time limit in there is kept: the app is waiting for this answer.
  if (result.localDates.length > 0) drainPersonDerivation(app, personId, 'connect', 1)
  return result
}
