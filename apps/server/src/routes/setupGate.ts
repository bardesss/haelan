import type { FastifyInstance, FastifyRequest } from 'fastify'
import { CredentialsUnreadableError, setupStep } from '@haelan/core'
import type { SetupStep } from '@haelan/core'
import { errorBody } from '../api/envelope.ts'

// Open in both directions: during setup there is nobody to authenticate, and afterwards a
// container health probe still has no cookie.
const ALWAYS_OPEN = new Set(['/api/health', '/api/setup/state'])

export function registerSetupGate(app: FastifyInstance): void {
  // The wizard's backfill step does not apply to a phone path, so the state names
  // the mode next to the step: one fetch tells SetupApp whether to offer a horizon to
  // walk or a history start that is a fact rather than a choice. The client flag beside
  // them tells the connect control whether its button can work yet: pressing it with no
  // household client saved answers wrong_step, which reads as broken rather than as
  // "not yet", so the screen disables itself instead. The last one says whether
  // the gate below lets POST /api/setup/google-client through right now, which on an unfinished
  // server it always does, so that no screen offers to replace a key and is then refused.
  app.get('/api/setup/state', async () => {
    const step = currentStep(app)
    return {
      step,
      companionMode: app.haelan.stores.settings.get()?.companionMode ?? false,
      googleClientConfigured: hasReadableClient(app),
      googleClientReplaceable: step !== 'done' || takesGoogleClient(app),
    }
  })

  // Decided on the matched route, not the raw URL: the router decodes percent escapes, so
  // /api/%73etup/google-client reaches the setup handler while its raw string starts with nothing
  // this hook recognises.
  app.addHook('onRequest', async (request, reply) => {
    const path = gatedPath(request)
    if (ALWAYS_OPEN.has(path)) return
    // The gate governs the API, not the browser. A document request for /setup/google is how
    // the wizard is reached in the first place, and answering it with a 409 JSON body makes
    // an unconfigured instance impossible to configure.
    if (!path.startsWith('/api/') && !path.startsWith('/oauth/')) return

    const step = currentStep(app)
    const isConsentRoute = path.startsWith('/oauth/')
    const isSetupRoute = path.startsWith('/api/setup/') || isConsentRoute
    // Signing in is part of the wizard from the account step onwards. That step mints a session
    // as a side effect, so a wizard walked in one sitting never notices; every other way of
    // arriving at an unfinished one does. A reload after the cookie expired, a second admin
    // picking it up, and - the case this was found through - a database restored without its
    // instance.key, which lands a finished instance back on 'google-client' with accounts that
    // already exist and no session anywhere. Every remaining step requires a session, and
    // /api/setup/account answers 'account_exists', so closing this left the wizard behind a
    // session with no way left to obtain one. /api/auth/me stays closed: its 409 is what tells
    // the browser to show the wizard rather than the dashboard at all.
    const isSignIn = path === '/api/auth/login'

    if (step !== 'done' && !isSetupRoute && !isSignIn) {
      // One shape for every family. This used to branch on whether the path was versioned, because
      // the older families answered a flat string and a client narrowing on error.kind could not read
      // it. With one shape there is nothing to choose between, and the first thing a client ever sees
      // on a fresh instance is the same thing every later refusal will be.
      return reply.code(409).send(errorBody('setup_incomplete', 'setup_incomplete', `setup is at the ${step} step`))
    }
    // Consent outlives setup; the rest of the wizard does not. A grant can die after setup is
    // long finished - the owner revokes haelan in their Google account, or Google invalidates it
    // - and consent is the only thing that revives it, because putRefreshToken clearing
    // revoked_at_ms is the sole path back. Closing /oauth/* here left hand-editing SQLite as the
    // only recovery, and would have blocked a second member's first consent too (M5 invites).
    // The wizard's own API stays closed: those routes build an instance that already exists, and
    // re-running one silently rewrites what a working install depends on. /oauth/* is safe to
    // leave open because it does not rely on this gate for its protection - /oauth/start takes a
    // session, and /oauth/callback only accepts state this instance signed, for the person named
    // inside it, and only from that person's own session, once.
    if (step === 'done' && isSetupRoute && !isConsentRoute) {
      // A failed callback redirects to /setup/google?error=<code> and the screen fetches the
      // reason from here (SetupApp.tsx). The person who needs it is the invited member whose own
      // consent just failed, on any finished instance: this is a read-only GET over the caller's
      // own in-memory slot that rewrites nothing, so refusing it protects nothing and costs the
      // only explanation of the failure. The route keeps its own requireSession.
      if (path === '/api/setup/last-error') return
      // Reading the address is open for the same reason: it writes nothing, and the page that
      // signs somebody in to Google needs it on a finished server too. By method, because the
      // POST on the same path moves the address.
      if (path === '/api/setup/address' && request.method === 'GET') return
      // What keeps "no Google" a choice rather than a door that only closes.
      if (GOOGLE_CLIENT_ROUTES.has(path) && takesGoogleClient(app)) return
      // `setup_incomplete` as the kind for a refusal that means the opposite, because the kind is
      // the family a client branches on and both 409s here mean the same thing to it: this is a
      // wizard route and the wizard is not where you are. The code carries which of the two it was.
      return reply.code(409).send(errorBody('setup_incomplete', 'setup_complete', 'setup is already finished'))
    }
  })
}

// An unmatched request reaches no handler, so the raw-URL fallback protects nothing. Without
// @fastify/static it keeps today's 409 for paths like /api/v1/daily; in production the static
// '/*' route matches unmatched GETs, so they skip the gate, which is harmless because no handler
// acts on them.
function gatedPath(request: FastifyRequest): string {
  return request.routeOptions.url ?? request.url.split('?')[0] ?? ''
}

function currentStep(app: FastifyInstance): SetupStep {
  const { accounts, settings, credentials, people } = app.haelan.stores
  return setupStep({ accounts, settings, credentials, people })
}

// Whether pressing connect can work right now. The same guard oauth.ts reads consent
// through: an unreadable client opens nothing, so it counts as not configured here too
// rather than as a flag the screen would enable itself on.
export function hasReadableClient(app: FastifyInstance): boolean {
  const { credentials } = app.haelan.stores
  return !credentials.isClientUnreadable() && credentials.getClient() !== null
}

// The key itself, and the two reads its form is built from. Those answer nothing about this
// server: the scope list is this build's own and the candidates come from the request.
const GOOGLE_CLIENT_ROUTES = new Set([
  '/api/setup/google-client', '/api/setup/scopes', '/api/setup/redirect-uris',
])

/**
 * Whether a finished server still takes a Google key. POST /api/setup/google-client is the only
 * writer of one, and /oauth/start needs a key it can read, so with this always false a server that
 * was finished with only the phone could never add Google.
 *
 * It is shut to protect connections that work: replacing the key under a grant that was given to
 * the old one breaks it, and the admin doing so would not notice. So it is open in two cases:
 *
 * - nobody has connected Google here. A revoked grant counts as connected, because it comes back by
 *   consenting again to the client it was given to. One sealed with a lost instance.key does not:
 *   nothing here can use it, and counting it would refuse the right key after a mistyped one.
 * - there is no key this server can read: none, or one sealed with an instance.key that a restored
 *   backup did not bring along.
 *
 * What opens is the gate, not the guard: each route keeps its own requireSession, and the writer
 * its requireAdmin.
 */
function takesGoogleClient(app: FastifyInstance): boolean {
  if (!hasReadableClient(app)) return true
  const { credentials } = app.haelan.stores
  return !credentials.listTokenPeople().some((personId) => hasReadableToken(app, personId))
}

// Not isCredentialsUnreadable: that answers false for a revoked row whether or not the key opens it.
function hasReadableToken(app: FastifyInstance, personId: string): boolean {
  try {
    return app.haelan.stores.credentials.getRefreshToken(personId) !== null
  } catch (error) {
    if (error instanceof CredentialsUnreadableError) return false
    throw error
  }
}
