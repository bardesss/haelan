import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { RefusalCode } from '@haelan/core/errors'
import { AuthError, ConfigError, HaelanError, TransientError, buildConsentUrl, exchangeAuthorizationCode, probeAccess, setupStep } from '@haelan/core'
import { addressFor, consentPathFor, redirectUriFor } from '../oauth/redirectUri.ts'
import { ConsumedStates, signState, verifyState } from '../oauth/state.ts'
import type { StatePayload } from '../oauth/state.ts'
import { SESSION_COOKIE } from '../auth/cookie.ts'
import { errorBody } from '../api/envelope.ts'

interface ClientBody { clientId?: unknown, clientSecret?: unknown, baseUrl?: unknown }

/** Why the exchange failed. A fetch that got no answer throws a TypeError with a cause. */
function reasonOf(error: unknown): RefusalCode | undefined {
  if (error instanceof ConfigError) return error.code
  if (error instanceof AuthError) return 'google_code_expired'
  if (error instanceof TransientError || (error instanceof TypeError && error.cause !== undefined)) return 'google_unreachable'
  return undefined
}

export function registerOauth(app: FastifyInstance): void {
  const stores = () => app.haelan.stores
  // One slot per person, overwritten per attempt. The callback is reachable by anyone, so a single
  // shared slot let one caller write the message another reads. The wizard reads its own slot
  // right after a failed callback and nothing else does, so persisting it would outlive its reader.
  const lastErrors = new Map<string, { code: string, message: string, reason?: string }>()
  const consumed = new ConsumedStates()

  app.post<{ Body: ClientBody }>('/api/setup/google-client', { preHandler: [app.requireSession, app.requireAdmin] }, async (request, reply) => {
    const { clientId, clientSecret, baseUrl } = request.body ?? {}
    if (typeof clientId !== 'string' || typeof clientSecret !== 'string'
      || clientId.trim() === '' || clientSecret.trim() === '') {
      return reply.code(400).send(errorBody('config', 'config', 'clientId and clientSecret are required'))
    }
    if (!clientId.trim().endsWith('.apps.googleusercontent.com')) {
      // A cheap check that catches the commonest paste error while the owner is still in the
      // console. It is not validation: only the exchange can validate.
      return reply.code(400).send(errorBody('config', 'not_a_client_id', 'that does not look like a client ID. It ends in .apps.googleusercontent.com'))
    }
    // The address the key was made for, when the page sends it: after setup with only the phone the
    // stored one may be an address Google refuses. Checked before either is written, so a refusal
    // leaves both as they were.
    if (baseUrl !== undefined) {
      if (typeof baseUrl !== 'string') return reply.code(400).send(errorBody('config', 'config', 'baseUrl must be text'))
      const candidate = addressFor(baseUrl)
      if (!candidate.registrable) {
        return reply.code(400).send(errorBody('config', candidate.code ?? 'config', candidate.reason ?? 'that URL cannot be registered with Google'))
      }
      // Before the choice of sources there is no settings row, and writing the first one here would
      // skip that step.
      if (stores().settings.get() === null) {
        return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${currentStep()} step`))
      }
      stores().settings.put({
        baseUrl: candidate.origin, consentPath: consentPathFor(candidate.origin), nowMs: app.haelan.now(),
      })
    }
    stores().credentials.putClient({
      clientId: clientId.trim(), clientSecret: clientSecret.trim(), nowMs: app.haelan.now(),
    })
    return reply.send({ step: currentStep() })
  })

  app.get('/api/setup/last-error', { preHandler: [app.requireSession] }, async (request) => {
    const account = request.accountId ? stores().accounts.getById(request.accountId) : null
    return (account && lastErrors.get(account.personId)) ?? { code: 'none', message: '' }
  })

  app.get<{ Querystring: { from?: unknown } }>('/oauth/start', { preHandler: [app.requireSession] }, async (request, reply) => {
    const account = request.accountId ? stores().accounts.getById(request.accountId) : null
    const client = readableClient()
    const settings = stores().settings.get()
    if (!account || !client || !settings) {
      const step = currentStep()
      return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${step} step`))
    }

    const state = signState(app.haelan.instance.key, {
      personId: account.personId,
      issuedAtMs: app.haelan.now(),
      ...(request.query.from === 'setup' ? { from: 'setup' as const } : {}),
    })
    return reply.redirect(buildConsentUrl({
      clientId: client.clientId,
      redirectUri: redirectUriFor(settings.baseUrl),
      state,
      authEndpoint: app.haelan.endpoints?.authEndpoint,
    }), 302)
  })

  app.get<{ Querystring: { code?: string, state?: string, error?: string } }>('/oauth/callback', async (request, reply) => {
    // Records nothing: a refusal is about a caller who is not the person the state names.
    // `from` only ever comes out of a state that checked out, so that Try again leads back to the
    // wizard for somebody who came from it.
    const refuse = (code: string, from?: StatePayload['from']) =>
      reply.redirect(`/setup/google?error=${encodeURIComponent(code)}${from === undefined ? '' : `&from=${from}`}`, 302)
    // Only reached once the state, the session and the single use have all checked out, so the
    // slot it writes belongs to the person who really started this round trip.
    // `reason` is the RefusalCode where there is one: `code` is also in the address, and says only
    // at which point it went wrong.
    const fail = ({ personId, from }: StatePayload, code: string, message: string, reason?: RefusalCode) => {
      lastErrors.set(personId, { code, message, ...(reason === undefined ? {} : { reason }) })
      return refuse(code, from)
    }

    const state = typeof request.query.state === 'string' ? request.query.state : null
    const payload = state !== null ? verifyState(app.haelan.instance.key, state, app.haelan.now()) : null
    if (!payload || state === null) return refuse('bad_state')
    // The state names a person; only that person's own browser may finish the round trip.
    // Otherwise a consent link opened by someone else stores their Google grant under the
    // person who started it.
    const sessionPerson = sessionPersonId(request)
    if (sessionPerson === null) return refuse('no_session', payload.from)
    if (sessionPerson !== payload.personId) return refuse('wrong_person', payload.from)
    if (!consumed.consume(state, payload.issuedAtMs, app.haelan.now())) {
      return refuse('bad_state', payload.from)
    }
    if (typeof request.query.error === 'string' && request.query.error !== '') {
      return fail(payload, request.query.error, `Google reported ${request.query.error}.`)
    }
    if (typeof request.query.code !== 'string' || request.query.code === '') {
      return fail(payload, 'no_code', 'Google returned no authorization code.')
    }

    const client = readableClient()
    const settings = stores().settings.get()
    if (!client || !settings) return fail(payload, 'wrong_step', 'The OAuth client is no longer configured.')

    // Read before this callback can change it: an invited member granting their own consent
    // reaches this route with setup already 'done' (the admin finished it long ago), and that has
    // to send them past the wizard rather than into it. markSetupComplete below runs unconditionally
    // (it is also how a revoked admin's own fresh grant clears the revocation), so checking after it
    // would find every caller 'done' and this distinction would never fire.
    const alreadySetUp = currentStep() === 'done'

    try {
      const exchanged = await exchangeAuthorizationCode({
        code: request.query.code,
        redirectUri: redirectUriFor(settings.baseUrl),
        client,
        deps: {
          fetch: app.haelan.fetch,
          now: app.haelan.now,
          tokenEndpoint: app.haelan.endpoints?.tokenEndpoint,
        },
      })
      // Before storing anything: a stored token on a project whose API is off produces an
      // instance that reports success and syncs nothing.
      await probeAccess({
        accessToken: exchanged.accessToken,
        deps: { fetch: app.haelan.fetch, apiRoot: app.haelan.endpoints?.apiRoot },
      })
      stores().credentials.putRefreshToken({
        personId: payload.personId,
        refreshToken: exchanged.refreshToken,
        scopes: exchanged.scopes,
        nowMs: app.haelan.now(),
      })
      stores().settings.markSetupComplete(app.haelan.now())
      lastErrors.delete(payload.personId)
      // The wizard's last screens say the history is coming in, so something has to be. Without
      // this the scheduler's first tick is a whole interval away and they would truthfully report
      // that nothing has started, for an hour.
      app.haelan.runner.tryStart('setup')
      // Somebody in the wizard goes on in it: to the phone when they picked that too, otherwise to
      // the end. The first consent of a server is always the wizard, whatever the state says.
      if (!alreadySetUp || payload.from === 'setup') {
        const usesPhone = stores().people.get(payload.personId)?.companionPath === true
        return reply.redirect(usesPhone ? '/setup/phone' : '/setup/done', 302)
      }
      // Anybody else who comes here after setup pressed a button in the row Google on Settings, for the
      // first time or again. That row says whether everything was granted.
      return reply.redirect('/settings?google=connected#google', 302)
    } catch (error) {
      return fail(payload, 'exchange_failed', error instanceof HaelanError ? error.detail : error instanceof Error ? error.message : 'the exchange failed',
        reasonOf(error))
    }
  })

  // touch: false because this is a read on the way to a decision, not a request the session is
  // being used for; the session's own routes keep lastSeen.
  function sessionPersonId(request: FastifyRequest): string | null {
    const raw = request.cookies[SESSION_COOKIE]
    if (!raw) return null
    const accountId = stores().sessions.resolve(raw, app.haelan.now(), { touch: false })
    if (!accountId) return null
    const account = stores().accounts.getById(accountId)
    return account && account.disabledAtMs === null ? account.personId : null
  }

  // A client sealed with a key this instance no longer holds is a client neither of these two
  // routes can spend: consent would be started with a secret the callback cannot read back to
  // exchange the code with. It reads as "not configured" here, which is the branch both routes
  // already have and which sends the caller to the step setupStep is already reporting, rather
  // than as a throw out of a handler that has a perfectly good 409 to give.
  function readableClient() {
    return stores().credentials.isClientUnreadable() ? null : stores().credentials.getClient()
  }

  function currentStep() {
    return setupStep({
      accounts: stores().accounts,
      settings: stores().settings,
      credentials: stores().credentials,
      people: stores().people,
    })
  }
}
