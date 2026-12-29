import type { FastifyInstance, FastifyReply } from 'fastify'
import { errorBody, statusFor } from '../../api/envelope.ts'
import { applyChange } from './annotations.ts'
import { personIdOf, personQueryOf, sendHashed, textField } from './shared.ts'

interface PersonParams { personId: string }
interface CandidatesParams extends PersonParams { sessionId: string }
interface MergeParams extends PersonParams { mergeId: string }
interface MergeBody { sessionId?: unknown, withSessionId?: unknown }

const SOURCE = 'workout merges'

/**
 * Two workouts a person makes one by hand, and the way back. Writes answer as the override routes do:
 * the days whose figures changed, and whether those are derived already.
 */
export function registerWorkoutMergeRoutes(app: FastifyInstance): void {
  app.get<{ Params: CandidatesParams }>('/p/:personId/sessions/:sessionId/merge-candidates', async (request, reply) => {
    const { sessionId } = request.params
    if (personQueryOf(request).sessionById({ sessionId }) === null) return noSuchSession(reply, sessionId)
    return sendHashed(reply, request, { items: app.haelan.instance.workoutMerges.candidates(personIdOf(request), sessionId) })
  })

  app.post<{ Params: PersonParams, Body: MergeBody }>('/p/:personId/workout-merges', async (request, reply) => {
    const personId = personIdOf(request)
    const body = request.body ?? {}
    const sessionId = textField(body.sessionId, 'sessionId')
    const withSessionId = textField(body.withSessionId, 'withSessionId')
    // The query is one person's, so somebody else's session is answered as one that is not there.
    for (const id of [sessionId, withSessionId]) {
      if (personQueryOf(request).sessionById({ sessionId: id }) === null) return noSuchSession(reply, id)
    }
    const made = app.haelan.instance.workoutMerges.put({ personId, sessionId, withSessionId, nowMs: app.haelan.now() })
    return reply.send({ id: made.id, ...applyChange(app, personId, made.localDates, SOURCE) })
  })

  app.delete<{ Params: MergeParams }>('/p/:personId/workout-merges/:mergeId', async (request, reply) => {
    const personId = personIdOf(request)
    const { mergeId } = request.params
    const undone = app.haelan.instance.workoutMerges.remove({ personId, id: mergeId, nowMs: app.haelan.now() })
    if (undone === null) {
      return reply.code(statusFor('not_found')).send(errorBody('not_found', 'no_such_merge', `no merge '${mergeId}'`))
    }
    return reply.send({ id: undone.id, ...applyChange(app, personId, undone.localDates, SOURCE) })
  })
}

const noSuchSession = (reply: FastifyReply, sessionId: string) =>
  reply.code(statusFor('not_found')).send(errorBody('not_found', 'no_such_session', `no session '${sessionId}'`))
