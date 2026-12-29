import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { registeredRoutes, withServer } from './harness.ts'
import type { Harness } from './harness.ts'

/**
 * The companion to v1-isolation.test.ts's route-coverage guard, over the surface that guard does
 * not see. That one filters on '/api/v1', which leaves every flat family - /api/auth, /api/setup,
 * /api/sync, /api/settings, /api/members, /api/invite, /api/health and /oauth - invisible to it. A
 * route added to any of them without a preHandler would have reached production with no test
 * noticing, on a surface that includes instance-wide settings.
 *
 * Nothing had actually slipped through when this was written: every /api/settings route was
 * admin-gated bar the deliberate GET below. The gap was that nothing would have said so.
 *
 * Three tests, because a declaration nobody checks is worth as little as no declaration. The first
 * asserts the table below names every registered route and no route it does not, so a new route
 * cannot ship without an entry. The other two call each route and assert the guard the table claims
 * for it is the guard it actually has - anonymously, and then as a member who is not an admin.
 */

/**
 * What a route asks of its caller, as its preHandler chain actually enforces it - and, for
 * anything short of an admin, why it asks for less.
 *
 * 'admin' is what a new route on this surface is expected to want, and needs no defence here.
 * Anything weaker is the allow-list, and the shape of this type makes its one-line reason
 * mandatory rather than optional: a route that ships without a guard has to be argued for in this
 * table first, which is the whole point of the two guards below.
 */
type FlatRoute =
  /** requireSession then requireAdmin: instance-wide, so only an admin gets through. */
  | { route: string, auth: 'admin' }
  /** 'session' is requireSession alone - any signed-in member, admin or not. 'open' is neither. */
  | { route: string, auth: 'session' | 'open', why: string }
  /**
   * requireMcpToken, which is neither of the above and must never become either: an MCP token is
   * not a session and a session is not an MCP token. Its own kind here rather than 'open' with an
   * excuse, because an anonymous caller does not get a 401 from it - on an instance with no tokens
   * it gets fastify's own 404, which is the mitigation rather than an accident.
   */
  | { route: string, auth: 'mcp_token', why: string }
  /** requireConnectorToken: the token of a connected app, and like the MCP token neither of the others. */
  | { route: string, auth: 'connector_token', why: string }

// `${METHOD} ${url}` in the exact form fastify registers, params included, matching what
// registeredRoutes observes. Grouped by family, not by auth level, so a family's entries stay
// next to each other when one is added.
const FLAT_ROUTES: readonly FlatRoute[] = [
  {
    route: 'GET /api/health',
    auth: 'open',
    why: 'a container health probe carries no cookie, and the setup gate holds it open both ways',
  },

  {
    route: 'POST /api/auth/login',
    auth: 'open',
    why: 'signing in is how a session is obtained in the first place',
  },
  {
    route: 'POST /api/auth/logout',
    auth: 'open',
    why: 'it destroys whatever cookie arrived and answers 204 regardless, so a guard would only make signing out fail',
  },
  {
    route: 'GET /api/auth/me',
    auth: 'session',
    why: 'it reports the caller their own account and nobody else\'s',
  },

  {
    route: 'GET /api/setup/state',
    auth: 'open',
    why: 'the wizard has to ask which step it is on before an account exists to sign in to',
  },
  {
    route: 'POST /api/setup/account',
    auth: 'open',
    why: 'it mints the first session, so there is none to require; it 409s the moment an account exists',
  },
  {
    route: 'GET /api/setup/scopes',
    auth: 'session',
    why: 'the wizard window: a session from the account step, and closed by the gate afterwards; it returns this build\'s scope list, which is not instance state, and it stays open beside the client writer on the same companion exception',
  },
  { route: 'POST /api/setup/google-client', auth: 'admin' },
  {
    route: 'GET /api/setup/last-error',
    auth: 'session',
    why: 'the same wizard window; it reports the last consent failure to whoever is walking the wizard, and the gate lets it through on any finished instance for the member whose consent just failed',
  },
  { route: 'POST /api/setup/sources', auth: 'admin' },
  { route: 'POST /api/setup/finish', auth: 'admin' },
  { route: 'POST /api/setup/address', auth: 'admin' },
  {
    route: 'GET /api/setup/address',
    auth: 'session',
    why: 'it reports the address the member already typed into their browser, and judges the one they send; it writes nothing',
  },

  {
    route: 'GET /oauth/start',
    auth: 'session',
    why: 'consent outlives setup (setupGate.ts), so the session is its only guard - it signs state for the account it resolves',
  },
  {
    route: 'GET /oauth/callback',
    auth: 'open',
    why: 'Google redirects the browser here; it acts only on state this instance signed, spent once, for the person whose session cookie rides the redirect, and refuses by redirect rather than 401',
  },

  {
    route: 'GET /api/sync/status',
    auth: 'session',
    why: 'it answers about the one person the session resolves to and no other (sync.ts)',
  },
  {
    route: 'POST /api/sync/run',
    auth: 'session',
    why: 'a member may trigger their own sync; the run is scoped to the person their session resolves to',
  },
  {
    route: 'GET /api/sync/events',
    auth: 'session',
    why: 'the same stream as the status above, filtered to the caller\'s own person',
  },

  {
    route: 'GET /api/status',
    auth: 'session',
    why: 'the status panel\'s one read; it answers for the caller\'s own person, resolved from the session, never from a path segment',
  },

  {
    route: 'GET /api/settings/backfill-horizon',
    auth: 'session',
    why: 'reading the horizon tells a member how far their own history reaches; the PUT beside it is admin',
  },
  { route: 'PUT /api/settings/backfill-horizon', auth: 'admin' },

  {
    route: 'GET /api/settings/instance-url',
    auth: 'session',
    why: 'it reports the address the member already typed into their browser and the public OAuth redirect built from it',
  },
  { route: 'PUT /api/settings/instance-url', auth: 'admin' },

  // The instance's own housekeeping: what the database is costing, what backups exist, and the two
  // buttons that change either. Admin like the rest of /api/settings, and no `why` because the type
  // only asks for one where the answer is less than admin.
  { route: 'GET /api/settings/maintenance', auth: 'admin' },
  { route: 'PUT /api/settings/maintenance/backup-policy', auth: 'admin' },
  { route: 'POST /api/settings/maintenance/backup', auth: 'admin' },
  { route: 'GET /api/settings/maintenance/backups/:name/download', auth: 'admin' },
  { route: 'POST /api/settings/maintenance/reclaim', auth: 'admin' },

  { route: 'GET /api/settings/rebuild', auth: 'admin' },

  {
    route: 'GET /api/settings/update',
    auth: 'session',
    why: 'which release is out is not an instance secret, and the member who notices something is broken is who needs it',
  },
  { route: 'PUT /api/settings/update', auth: 'admin' },

  {
    route: 'GET /api/settings/route-basemap',
    auth: 'session',
    why: 'every member who opens a workout page needs this to know what the route card will draw, not just an admin',
  },
  { route: 'PUT /api/settings/route-basemap', auth: 'admin' },

  { route: 'GET /api/members', auth: 'admin' },
  { route: 'POST /api/members', auth: 'admin' },
  { route: 'POST /api/members/:accountId/disable', auth: 'admin' },
  { route: 'POST /api/members/:accountId/enable', auth: 'admin' },
  { route: 'POST /api/members/:accountId/password', auth: 'admin' },
  { route: 'DELETE /api/members/invites/:id', auth: 'admin' },
  { route: 'POST /api/members/people/:personId/invite', auth: 'admin' },
  { route: 'DELETE /api/members/people/:personId', auth: 'admin' },

  {
    route: 'PUT /api/profile',
    auth: 'session',
    why: 'it changes the caller\'s own name, username and timezone; the account acted on is the one the session resolves to, never one named in the request',
  },
  {
    route: 'PUT /api/profile/password',
    auth: 'session',
    why: 'the same account, and it asks for the current password on top of the session before it writes',
  },

  {
    route: 'GET /api/profile/mcp-tokens',
    auth: 'session',
    why: 'it lists the caller\'s own tokens; the account is the one the session resolves to, never one named in the request',
  },
  {
    route: 'POST /api/profile/mcp-tokens',
    auth: 'session',
    why: 'minting is the member\'s own act by design - there is deliberately no admin path to another member\'s token',
  },
  {
    route: 'DELETE /api/profile/mcp-tokens/:id',
    auth: 'session',
    why: 'the store scopes the revocation to the caller\'s own account, so an id from elsewhere is a 404 rather than a revocation',
  },
  {
    route: 'GET /api/profile/mcp-calls',
    auth: 'session',
    why: 'it reports calls made with the caller\'s own tokens, reached through the token\'s account rather than a path parameter',
  },

  {
    route: 'GET /api/profile/connector-tokens',
    auth: 'session',
    why: 'it lists the caller\'s own tokens for connected apps; the account is the one the session resolves to',
  },
  {
    route: 'POST /api/profile/connector-tokens',
    auth: 'session',
    why: 'the member\'s own act, as with an MCP token: there is no admin path to a token for somebody else',
  },
  {
    route: 'DELETE /api/profile/connector-tokens/:id',
    auth: 'session',
    why: 'the store scopes the revocation to the caller\'s own account, so an id from elsewhere is a 404 rather than a revocation',
  },

  {
    route: 'POST /mcp',
    auth: 'mcp_token',
    why: 'the agent surface: its own credential, checked at onRequest, and invisible until this instance has minted one',
  },

  {
    route: 'POST /api/connect/v1/workouts',
    auth: 'connector_token',
    why: 'a connected app sends its workouts for the person of its token, which never opens anything else',
  },
  {
    route: 'DELETE /api/connect/v1/workouts/:id',
    auth: 'connector_token',
    why: 'the same app takes back one of its own workouts',
  },
  {
    route: 'GET /api/connect/v1/me',
    auth: 'connector_token',
    why: 'it tells an app what its own token is called, may do and when it ends',
  },

  {
    route: 'GET /api/invite/:token',
    auth: 'open',
    why: 'the invited member has no account yet; the unguessable token is the credential',
  },
  {
    route: 'POST /api/invite/:token',
    auth: 'open',
    why: 'redeeming that token is how they get their first session',
  },
]

// The five verbs this surface uses. Narrower than fastify's own HTTPMethods, which inject does not
// accept in full; a route registered on anything else would reach inject as an unhandled method and
// fail there, loudly, which is the answer this file wants for a verb nobody has thought about.
type InjectableMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const MUTATING = new Set<InjectableMethod>(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * The setup gate answers /api/setup/* with 409 setup_complete once the wizard has finished, ahead
 * of any route's own preHandler (setupGate.ts). So the only state in which those routes reach
 * their guards at all is an unfinished wizard. That is why the sweeps use two different
 * harnesses: duringSetup (no account, nobody signed in) for the anonymous sweep, and midWizard
 * (an admin exists and the instance URL is saved, so the wizard is unfinished, plus a signed-in
 * member who is not an admin) for the member sweep. Everything else goes to afterSetup. Derived
 * from the path rather than declared per entry, because that is the rule the gate itself applies,
 * so a new /api/setup route lands on the right side of it without a second edit here.
 *
 * Three of them are exempt from that rule while no Google connection could break (takesGoogleClient
 * in setupGate.ts: the client writer and the two read-only helpers its form is built from, which is
 * what lets the phone path paste a client later). The derivation stays right anyway, because no
 * harness below is that instance: afterSetup connects Google, so the gate still shuts those
 * there. Reading the last error and the address is open on every finished instance, but this file
 * only asserts that anonymous callers are refused, which duringSetup covers. A companion harness would need
 * the other side of the exemption proven as well - setup-routes.test.ts does that.
 *
 * /api/setup/state is in the gate's ALWAYS_OPEN and passes in every state, so which harness it
 * is swept against does not matter.
 */
const onlyReachableDuringSetup = (route: string): boolean => route.includes(' /api/setup/')

/**
 * A request aimed at the pattern fastify registered. Every guard on this surface runs as an
 * onRequest or preHandler hook, before the handler looks at a param, so what a `:segment` is filled with does not
 * matter - only that there is one.
 */
async function call(app: Harness['app'], route: string, headers: Record<string, string> = {}) {
  const [method, url] = route.split(' ') as [InjectableMethod, string]
  return await app.inject({
    method,
    url: url.replace(/:[^/]+/g, 'x'),
    headers,
    // An empty JSON body rather than none, because the routes' own preHandler guards run after
    // fastify parses the body: a POST arriving with no content-type would be refused during parsing and the
    // guard this file is about would never run, which would read here as a route that refuses
    // everyone. Origin is left off on purpose - auth.ts's origin hook passes a mutating request
    // that carries none, so omitting it reaches the guard without this file having to agree with
    // the harness about the host.
    ...(MUTATING.has(method) ? { payload: {} } : {}),
  })
}

function errorOf(response: { body: string }): unknown {
  try {
    return (JSON.parse(response.body) as { error?: unknown }).error
  } catch {
    return undefined
  }
}

/**
 * The whole envelope, not only the field this file used to key off: kind, code and message, and
 * nothing beside them. A route still answering the flat `{ error: 'a string' }` shape this unit
 * deleted the second responder for fails already at the `typeof error !== 'object'` check; the
 * key check beside it is what would also catch a route that wraps the right two fields in an
 * envelope-shaped object but leaves a stray third one in, or ships with no message because no
 * caller has needed to read one yet. That is the whole reason this table exists: the status and
 * the code were never what a future route from an old example would get wrong.
 */
function isEnvelope(error: unknown, kind: string, code: string): boolean {
  if (typeof error !== 'object' || error === null) return false
  if (Object.keys(error).sort().join(',') !== 'code,kind,message') return false
  const body = error as { kind: unknown, code: unknown, message: unknown }
  return body.kind === kind && body.code === code
    && typeof body.message === 'string' && body.message.length > 0
}

/**
 * A refused session, in the one shape it comes back as: the envelope's { error: { kind, code,
 * message } }, from app.requireSession itself now that no caller on this surface picks its own
 * responder.
 */
function refusedForNoSession(response: { statusCode: number, body: string }): boolean {
  if (response.statusCode !== 401) return false
  return isEnvelope(errorOf(response), 'unauthorized', 'no_session')
}

/** requireAdmin's one refusal: a resolved session whose account is not an admin. */
function refusedForNotAdmin(response: { statusCode: number, body: string }): boolean {
  if (response.statusCode !== 403) return false
  return isEnvelope(errorOf(response), 'forbidden', 'not_admin')
}

describe('the flat surface outside /api/v1 is guarded', () => {
  // Two instances, because the setup gate makes "which routes are reachable" a property of the
  // instance rather than of the request: mid-wizard it 409s everything that is not a setup route,
  // and once finished it 409s the setup routes instead. duringSetup is never signed in to and
  // never has completeSetup called on it, which is what keeps it mid-wizard.
  let duringSetup: Harness
  let afterSetup: Harness
  let midWizard: Harness
  let memberToken: string
  let midWizardMemberToken: string

  beforeAll(async () => {
    duringSetup = await withServer()
    afterSetup = await withServer()
    // A second household member with an account of their own and isAdmin false - the caller the
    // admin sweep below needs, and the one a session-only check cannot tell from an admin.
    await afterSetup.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    memberToken = await afterSetup.signIn('wilma', 'a good long password')

    // The only state where the admin-only wizard writers reach their guards: an admin exists and
    // the wizard is unfinished. The member is made through the stores because addPerson would
    // finish setup first.
    midWizard = await withServer()
    const origin = { origin: 'http://localhost:4235', host: 'localhost:4235' }
    const created = await midWizard.app.inject({
      method: 'POST', url: '/api/setup/account', headers: origin,
      payload: {
        username: 'robin', password: 'a good long password',
        displayName: 'Robin', timezone: 'Europe/Amsterdam',
      },
    })
    const adminCookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
    await midWizard.app.inject({
      method: 'POST', url: '/api/setup/sources', headers: origin,
      cookies: { haelan_session: adminCookie },
      payload: { google: true, phone: false, baseUrl: 'http://localhost:4235' },
    })
    midWizard.app.haelan.stores.people.create({
      id: 'p2', displayName: 'Wilma', timezone: 'Europe/Amsterdam', nowMs: midWizard.clock.nowMs,
    })
    await midWizard.app.haelan.stores.accounts.create({
      id: 'a-p2', personId: 'p2', username: 'wilma', password: 'a good long password',
      isAdmin: false, nowMs: midWizard.clock.nowMs,
    })
    const login = await midWizard.app.inject({
      method: 'POST', url: '/api/auth/login', headers: origin,
      payload: { username: 'wilma', password: 'a good long password' },
    })
    midWizardMemberToken = login.cookies.find((c) => c.name === 'haelan_session')!.value
  })

  afterAll(async () => {
    await duringSetup.cleanup()
    await afterSetup.cleanup()
    await midWizard.cleanup()
  })

  // Compared as a set in both directions, not a count, so a mismatch names the offending route
  // rather than failing with an opaque "expected 26 to be 25" that means nothing to whoever trips
  // it next. `missing` is the case this file was written for: a route registered and never
  // declared. `stale` is its mirror, a declaration left behind by a route that was removed.
  it('declares every route registered outside the versioned surface', async () => {
    const registered = await registeredRoutes((url) => !url.startsWith('/api/v1'))

    // Both halves are hand written from separate sources - one from fastify's own router, one
    // from the table above - so neither can go empty without the other noticing. Asserted anyway
    // rather than left to that, since this project has shipped a vacuous guard once already.
    expect(registered.size).toBeGreaterThan(0)

    const declared = new Set(FLAT_ROUTES.map((entry) => entry.route))
    // A duplicated entry collapses into the set silently and would hide whichever of the two
    // declarations is wrong; the table is the thing under review here, so it has to be exact.
    expect(declared.size).toBe(FLAT_ROUTES.length)

    const missing = [...registered].filter((entry) => !declared.has(entry))
    const stale = [...declared].filter((entry) => !registered.has(entry))
    expect({ missing, stale }).toEqual({ missing: [], stale: [] })
  })

  // Every route in one test rather than a case each, so a failure lists all of them at once: the
  // way this guard is met is by reading the whole table, and a run that stops at the first
  // offender hides how many there are.
  it('turns away a caller with no session, everywhere the table says it should', async () => {
    const wrong: string[] = []
    for (const entry of FLAT_ROUTES) {
      const harness = onlyReachableDuringSetup(entry.route) ? duringSetup : afterSetup
      const response = await call(harness.app, entry.route)
      if (entry.auth === 'mcp_token') {
        // Not 401. The harness this runs against has minted no token, and an instance with none
        // answers as though the route were not registered - which is the whole of the mitigation
        // for a surface that gets deployed and forgotten. mcp-http-auth.test.ts is where that 404
        // is compared, byte for byte, against a genuinely unregistered path.
        if (response.statusCode !== 404) {
          wrong.push(`${entry.route} is declared mcp_token but answered an anonymous caller ${response.statusCode} ${response.body}`)
        }
        continue
      }
      if (entry.auth === 'connector_token') {
        // Its own code and not no_session, which would mean that the route asks for a session.
        if (response.statusCode !== 401 || !isEnvelope(errorOf(response), 'unauthorized', 'no_connector_token')) {
          wrong.push(`${entry.route} is declared connector_token but answered an anonymous caller ${response.statusCode} ${response.body}`)
        }
        continue
      }
      const refused = refusedForNoSession(response)
      if (entry.auth === 'open') {
        // Not "answered 200": /api/auth/login answers 401 invalid_credentials to the empty body
        // this sends, and /api/invite/:token answers 404. What makes a route open is that it does
        // not refuse for want of a session, which is narrower than any status check.
        if (refused) wrong.push(`${entry.route} is declared open but refused an anonymous caller for no_session`)
      } else if (!refused) {
        wrong.push(`${entry.route} is declared ${entry.auth} but answered an anonymous caller ${response.statusCode} ${response.body}`)
      }
    }
    expect(wrong).toEqual([])
  })

  // Only the admin entries are called with the member's session. Sweeping the session-only routes
  // the same way would prove the mirror image - that none of them secretly wants an admin - but
  // it would do so by running their handlers with a valid session, and POST /api/sync/run means
  // it: it would start a real sync. Over-protection surfaces as that route's own tests failing;
  // under-protection is what has nothing else watching it, and is what this sweep is for.
  it('and turns away a member who is not an admin, everywhere the table says admin', async () => {
    const wrong: string[] = []
    for (const entry of FLAT_ROUTES) {
      if (entry.auth !== 'admin') continue
      // The gate shuts /api/setup/* once setup is done, so those are called mid-wizard instead.
      const [target, token] = onlyReachableDuringSetup(entry.route)
        ? [midWizard, midWizardMemberToken] as const
        : [afterSetup, memberToken] as const
      const response = await call(target.app, entry.route, { authorization: `Bearer ${token}` })
      if (!refusedForNotAdmin(response)) {
        wrong.push(`${entry.route} is declared admin but answered a non-admin member ${response.statusCode} ${response.body}`)
      }
    }
    expect(wrong).toEqual([])
  })
})
