import type { FastifyInstance } from 'fastify'
import { sendCoreError } from '../../api/envelope.ts'
import { registerRequirePerson } from '../../api/requirePerson.ts'
import { registerSeriesRoutes } from './series.ts'
import { registerTier2Routes } from './tier2.ts'
import { registerChangesRoutes } from './changes.ts'
import { registerExportRoutes } from './export.ts'
import { registerAnnotationRoutes } from './annotations.ts'
import { registerQuickLogRoutes } from './quickLog.ts'
import { registerLogbookRoutes } from './logbook.ts'
import { registerIngestRoutes } from './ingest.ts'
import { registerSourceRoutes } from './sources.ts'
import { registerAllTimeRoutes } from './allTime.ts'
import { registerBodyAgeRoutes } from './bodyAge.ts'
import { registerGlanceRoutes } from './glance.ts'
import { registerDetailRoutes } from './detail.ts'
import { registerPeriodRoutes } from './period.ts'
import { registerNutritionRoutes } from './nutrition.ts'
import { registerMoreRoutes } from './more.ts'
import { registerDataTypeRoutes } from './dataTypes.ts'
import { registerWorkoutMergeRoutes } from './workoutMerges.ts'
import { registerCompanionRoutes } from './companion.ts'

/**
 * Registers the versioned surface. Called through app.register with the /api/v1 prefix (see
 * app.ts), so this plugin's own encapsulation is what keeps the isolation rule and the error
 * handler both scoped here rather than leaking onto the routes outside it. Those answer the same
 * error shape now - M5e-1 saw to that - but the isolation rule and this handler are still this
 * surface's alone.
 *
 * The error handler is registered once, here, rather than each route calling the serialiser
 * itself: a route inside this file can let a core call's throw propagate instead of wrapping it,
 * which is what keeps a route down to a parameter check, one core call and a serialiser.
 *
 * testOnlyExtra exists only for apps/server/test/v1-isolation.test.ts, which needs to register a
 * route inside this same plugin scope with no preHandler of its own, to prove the hook below is
 * what guards it rather than something a route author remembered to add. app.ts's real call site
 * never passes it.
 */
export function registerV1(app: FastifyInstance, testOnlyExtra?: (app: FastifyInstance) => void): void {
  registerRequirePerson(app)

  // onRequest, so a caller without a session or a person is refused before its body is read or parsed.
  // A plugin-wide hook rather than a per-route preHandler array: the isolation rule has to be a
  // property of this file, not of a list every route author has to remember to update. Five more
  // tasks add routes here; a forgotten array is a silent, fully unauthenticated endpoint, and a
  // hook at this level guards a route whether or not its author thought about it.
  app.addHook('onRequest', async (request, reply) => {
    await app.requireSession(request, reply)
    if (reply.sent) return
    await app.requirePerson(request, reply)
  })

  app.setErrorHandler((error, _request, reply) => sendCoreError(reply, error))

  registerSeriesRoutes(app)
  registerTier2Routes(app)
  registerChangesRoutes(app)
  registerExportRoutes(app)
  registerAnnotationRoutes(app)
  registerQuickLogRoutes(app)
  registerLogbookRoutes(app)
  registerIngestRoutes(app)
  registerSourceRoutes(app)
  registerAllTimeRoutes(app)
  registerBodyAgeRoutes(app)
  registerGlanceRoutes(app)
  registerDetailRoutes(app)
  registerPeriodRoutes(app)
  registerNutritionRoutes(app)
  registerMoreRoutes(app)
  registerDataTypeRoutes(app)
  registerWorkoutMergeRoutes(app)
  registerCompanionRoutes(app)

  testOnlyExtra?.(app)
}
