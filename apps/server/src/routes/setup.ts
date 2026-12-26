import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { setupStep, CONSENT_PATHS, SCOPES, isKnownTimezone } from '@haelan/core'
import type { ConsentPath } from '@haelan/core'
import { setSessionCookie } from '../auth/cookie.ts'
import { addressFor, candidateFor, consentPathFor, loopbackCandidates, redirectUriFor } from '../oauth/redirectUri.ts'
import { errorBody } from '../api/envelope.ts'

interface AccountBody { username?: unknown, password?: unknown, displayName?: unknown, timezone?: unknown }
interface InstanceUrlBody { baseUrl?: unknown, consentPath?: unknown }
interface SourcesBody { google?: unknown, phone?: unknown, baseUrl?: unknown }
interface AddressBody { baseUrl?: unknown }

export function registerSetup(app: FastifyInstance): void {
  const stores = () => app.haelan.stores
  const step = () => setupStep({
    accounts: stores().accounts,
    settings: stores().settings,
    credentials: stores().credentials,
    people: stores().people,
  })

  // The account step is the only open one, because it mints the session every step after it
  // presents. Leaving the rest open let an unauthenticated caller set the base URL that consent
  // is then required to match.
  app.post<{ Body: AccountBody }>('/api/setup/account', async (request, reply) => {
    if (step() !== 'account') return reply.code(409).send(errorBody('setup_incomplete', 'account_exists', 'an account already exists'))
    const { username, password, displayName, timezone } = request.body ?? {}
    if (typeof username !== 'string' || typeof password !== 'string'
      || typeof displayName !== 'string' || typeof timezone !== 'string') {
      return reply.code(400).send(errorBody('config', 'config', 'username, password, displayName and timezone are required'))
    }
    if (password.length < 8) return reply.code(400).send(errorBody('config', 'config', 'password must be at least 8 characters'))
    if (!isKnownTimezone(timezone)) return reply.code(400).send(errorBody('config', 'config', `unknown timezone ${timezone}`))

    const personId = randomUUID()
    const nowMs = app.haelan.now()
    // The person row must exist before the account's foreign key can point at it, and hashing
    // is async so this cannot be one better-sqlite3 transaction. The account insert is the
    // serialised step: it refuses once any account exists, so of two requests that both passed the
    // check above only one keeps its person row. A losing request undoes that row the same way a
    // failed one does, because an instance with a person and no account cannot be recovered
    // through the wizard.
    stores().people.create({ id: personId, displayName, timezone, nowMs })
    try {
      const account = await stores().accounts.createFirstAccount({
        id: randomUUID(), personId, username, password, isAdmin: true, nowMs,
      })
      if (!account) {
        stores().people.remove(personId)
        return reply.code(409).send(errorBody('setup_incomplete', 'account_exists', 'an account already exists'))
      }
      setSessionCookie(request, reply, stores().sessions.create(account.id, nowMs))
      return reply.code(201).send({ personId, step: step() })
    } catch (error) {
      stores().people.remove(personId)
      return reply.code(400).send(errorBody('config', 'config', error instanceof Error ? error.message : 'could not create the account'))
    }
  })

  app.post<{ Body: InstanceUrlBody }>('/api/setup/instance-url', { preHandler: [app.requireSession, app.requireAdmin] }, async (request, reply) => {
    if (step() !== 'sources') {
      const current = step()
      return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${current} step`))
    }
    const { baseUrl, consentPath } = request.body ?? {}
    if (typeof baseUrl !== 'string' || typeof consentPath !== 'string'
      || !(CONSENT_PATHS as readonly string[]).includes(consentPath)) {
      return reply.code(400).send(errorBody('config', 'config', 'baseUrl and a known consentPath are required'))
    }
    const candidate = candidateFor(baseUrl)
    if (!candidate.registrable) {
      return reply.code(400).send(errorBody('config', 'config', candidate.reason ?? 'that URL cannot be registered with Google'))
    }
    // The validated origin rather than the trimmed input, for the reason the settings route's
    // twin gives: a bare host is accepted as https and must be stored that way, or every consent
    // built from this row carries a redirect with no scheme.
    const normalized = candidate.origin
    stores().settings.put({ baseUrl: normalized, consentPath: consentPath as ConsentPath, nowMs: app.haelan.now() })
    return reply.send({ step: step(), redirectUri: redirectUriFor(normalized) })
  })

  app.get<{ Querystring: { host?: string } }>('/api/setup/redirect-uris', { preHandler: [app.requireSession] }, async (request, reply) => {
    const candidates = [...loopbackCandidates(portOf(request.headers.host))]
    const host = request.query.host
    if (typeof host === 'string' && host.trim() !== '') candidates.push(candidateFor(host))
    return reply.send({ candidates })
  })

  // Served rather than restated in the browser bundle, so the list the wizard shows and the
  // list buildConsentUrl requests are the same array. A wizard that told somebody to declare
  // five scopes and then asked for six would fail at consent, having been the reason.
  app.get('/api/setup/scopes', { preHandler: [app.requireSession] }, async (_request, reply) => reply.send({ scopes: [...SCOPES] }))

  // The companion app's way past the wizard: no Google Cloud project, no OAuth client, no
  // consent. Only past the address step, which is what makes google-client and consent the
  // two states this accepts: before it there is no settings row to complete, and once setup
  // is done the gate shuts every setup route before this handler runs, this one included. A
  // client pasted earlier stays stored and unused, and one pasted afterwards is accepted too:
  // setupGate.ts keeps that route open while no Google connection could break, so that this
  // choice always has a way back to Google. Either way nothing stored here contradicts the mode.
  // Closing without Google is also this person's choice of the phone path, so it is
  // recorded on their person row next to the instance flag. The flag alone could never say
  // which member walks which path on a mixed instance; the consent exit needs no twin write
  // because putRefreshToken already records that person's Google choice the same way.
  app.post('/api/setup/companion', { preHandler: [app.requireSession, app.requireAdmin] }, async (request, reply) => {
    const current = step()
    if (current !== 'google-client' && current !== 'consent') {
      return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${current} step`))
    }
    const account = request.accountId ? stores().accounts.getById(request.accountId) : null
    if (account) stores().people.setCompanionPath(account.personId, true)
    stores().settings.completeCompanionSetup(app.haelan.now())
    return reply.send({ step: step() })
  })

  const storeAddress = (origin: string): void => {
    stores().settings.put({ baseUrl: origin, consentPath: consentPathFor(origin), nowMs: app.haelan.now() })
  }

  // Google, the phone or both, with the address this server was opened at. It can be sent again
  // for as long as setup is unfinished, so somebody can change their mind. Only Google has a rule
  // about addresses, so only a choice with Google in it is held to that rule: a phone reaches
  // http://192.168.1.20:4235 perfectly well. Everything is checked before the first write.
  app.post<{ Body: SourcesBody }>('/api/setup/sources', { preHandler: [app.requireSession, app.requireAdmin] }, async (request, reply) => {
    const current = step()
    if (current !== 'sources' && current !== 'google-client' && current !== 'consent') {
      return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${current} step`))
    }
    const { google, phone, baseUrl } = request.body ?? {}
    if (typeof google !== 'boolean' || typeof phone !== 'boolean' || typeof baseUrl !== 'string') {
      return reply.code(400).send(errorBody('config', 'config', 'google, phone and baseUrl are required'))
    }
    if (!google && !phone) return reply.code(400).send(errorBody('config', 'config', 'choose Google, the phone or both'))
    const candidate = addressFor(baseUrl)
    if (candidate.origin === '' || (google && !candidate.registrable)) {
      return reply.code(400).send(errorBody('config', 'config', candidate.reason ?? 'that is not a usable address'))
    }
    const account = request.accountId ? stores().accounts.getById(request.accountId) : null
    if (!account) return reply.code(401).send(errorBody('unauthorized', 'no_session', 'sign in required'))

    storeAddress(candidate.origin)
    stores().people.setCompanionPath(account.personId, phone)
    if (!google) stores().settings.completeCompanionSetup(app.haelan.now())
    return reply.send({ step: step() })
  })

  // "Do this later" on the Google page. The key and the choice about the phone stay as they are,
  // so signing in to Google from Settings afterwards needs nothing twice.
  app.post('/api/setup/finish', { preHandler: [app.requireSession, app.requireAdmin] }, async (_request, reply) => {
    const current = step()
    if (current !== 'google-client' && current !== 'consent') {
      return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${current} step`))
    }
    stores().settings.completeCompanionSetup(app.haelan.now())
    return reply.send({ step: step() })
  })

  // Google's rule on addresses is asked here rather than repeated in the browser. An origin that
  // is missing or unusable is answered with empty strings, because the stored address is worth
  // reading either way. isAdmin because the setup pages show an admin something else, and until
  // setup is finished they cannot read the session (setupGate.ts).
  app.get<{ Querystring: { origin?: unknown } }>('/api/setup/address', { preHandler: [app.requireSession] }, async (request, reply) => {
    const { origin } = request.query
    const candidate = addressFor(typeof origin === 'string' ? origin : '')
    const account = request.accountId ? stores().accounts.getById(request.accountId) : null
    return reply.send({
      stored: stores().settings.get()?.baseUrl ?? null,
      origin: candidate.origin,
      redirectUri: candidate.uri,
      registrable: candidate.registrable,
      isAdmin: account?.isAdmin ?? false,
    })
  })

  // "Use this address instead", while setup is unfinished. A finished server has
  // PUT /api/settings/instance-url for it.
  app.post<{ Body: AddressBody }>('/api/setup/address', { preHandler: [app.requireSession, app.requireAdmin] }, async (request, reply) => {
    const current = step()
    if (current !== 'google-client' && current !== 'consent') {
      return reply.code(409).send(errorBody('setup_incomplete', 'wrong_step', `setup is at the ${current} step`))
    }
    const { baseUrl } = request.body ?? {}
    if (typeof baseUrl !== 'string') return reply.code(400).send(errorBody('config', 'config', 'baseUrl is required'))
    const candidate = addressFor(baseUrl)
    if (!candidate.registrable) {
      return reply.code(400).send(errorBody('config', 'config', candidate.reason ?? 'that URL cannot be registered with Google'))
    }
    storeAddress(candidate.origin)
    return reply.send({ stored: candidate.origin, redirectUri: candidate.uri })
  })
}

function portOf(hostHeader: string | undefined): number {
  const parsed = Number(hostHeader?.split(':')[1])
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 4235
}

// Core's, so the wizard, Profile and the phone's zone header all refuse the same zones.
export { isKnownTimezone }
