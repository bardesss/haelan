import { describe, it, expect, afterEach } from 'vitest'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

const headers = { origin: 'http://localhost:4235', host: 'localhost:4235' }

// Walks the wizard as far as the consent step and returns the session cookie.
async function readyForConsent(h: Harness): Promise<string> {
  const created = await h.app.inject({
    method: 'POST', url: '/api/setup/account', headers,
    payload: { username: 'robin', password: 'a good long password', displayName: 'Robin', timezone: 'Europe/Amsterdam' },
  })
  const cookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
  await h.app.inject({
    method: 'POST', url: '/api/setup/sources', headers, cookies: { haelan_session: cookie },
    payload: { google: true, phone: false, baseUrl: 'http://localhost:4235' },
  })
  await h.app.inject({
    method: 'POST', url: '/api/setup/google-client', headers, cookies: { haelan_session: cookie },
    payload: { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret' },
  })
  return cookie
}

// Admin connected (connectPerson), member p2 'member' added and signed in, consent started as
// the member. Returns both cookies and the member's state.
async function memberConsent(h: Harness): Promise<{ admin: string, member: string, state: string }> {
  await h.connectPerson()
  await h.addPerson({ id: 'p2', displayName: 'Member', username: 'member' })
  const admin = await h.signIn()
  const member = await h.signIn('member')
  const start = await h.app.inject({
    method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: member },
  })
  const state = new URL(start.headers.location as string).searchParams.get('state')!
  return { admin, member, state }
}

describe('the consent handoff', () => {
  it('redirects to Google with the exact redirect URI the wizard showed', async () => {
    harness = await withServer()
    const cookie = await readyForConsent(harness)
    const response = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    expect(response.statusCode).toBe(302)
    const location = new URL(response.headers.location as string)
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:4235/oauth/callback')
    expect(location.searchParams.get('access_type')).toBe('offline')
    expect(location.searchParams.get('state')).toBeTruthy()
  })

  // The end of the round trip, not just the gate: a revoked person walks consent again and comes
  // back connected. Fable's review found the recorded understanding was that this worked and
  // merely lacked a link in the UI; it was blocked outright.
  it('brings a revoked person back through consent, clearing the revocation', async () => {
    harness = await withServer({ google: 'ok' })
    await harness.connectPerson()
    const credentials = harness.app.haelan.stores.credentials
    credentials.markRevoked('p1', harness.clock.nowMs)
    expect(credentials.listConnectedPeople()).not.toContain('p1')

    const login = await harness.app.inject({
      method: 'POST', url: '/api/auth/login', headers,
      payload: { username: 'robin', password: 'a good long password' },
    })
    const cookie = login.cookies.find((c) => c.name === 'haelan_session')!.value

    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    expect(start.statusCode, 'consent must be reachable once setup is done').toBe(302)
    const state = new URL(start.headers.location as string).searchParams.get('state')!

    const back = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=fresh-code&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie },
    })
    expect(back.statusCode).toBe(302)
    expect(credentials.getRefreshToken('p1')?.revokedAtMs, 'a fresh grant is not a revoked one').toBeNull()
    expect(credentials.listConnectedPeople()).toContain('p1')
  })

  // The Important this suite did not catch: an invited member's own consent used to land on
  // '/setup/backfill' unconditionally, the wizard screen the admin who ran setup sees, whose
  // Continue buttons call an admin only route. Setup is already 'done' by the time a second
  // person ever reaches /oauth/start (the admin finished it first), which is what this member's
  // redirect has to key off instead.
  it('sends an invited member back to the row they connected from, not the wizard, once setup is already done', async () => {
    harness = await withServer({ google: 'ok' })
    await harness.connectPerson()
    const { personId } = await harness.addPerson({ id: 'p2', displayName: 'Member', username: 'member' })

    const login = await harness.app.inject({
      method: 'POST', url: '/api/auth/login', headers,
      payload: { username: 'member', password: 'a good long password' },
    })
    const cookie = login.cookies.find((c) => c.name === 'haelan_session')!.value

    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    expect(start.statusCode, 'a member reaches consent the same as the admin does').toBe(302)
    const state = new URL(start.headers.location as string).searchParams.get('state')!

    const callback = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie },
    })
    expect(callback.statusCode).toBe(302)
    expect(callback.headers.location).toBe('/settings?google=connected#google')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).toContain(personId)
  })

  // Somebody who was connected already came from Settings to add a permission, so that is
  // where the answer to "did it work" belongs.
  it('sends a person who reconnects back to the row Google on Settings', async () => {
    harness = await withServer({ google: 'ok' })
    await harness.connectPerson()
    const login = await harness.app.inject({
      method: 'POST', url: '/api/auth/login', headers,
      payload: { username: 'robin', password: 'a good long password' },
    })
    const cookie = login.cookies.find((c) => c.name === 'haelan_session')!.value
    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    const state = new URL(start.headers.location as string).searchParams.get('state')!
    const callback = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie },
    })
    expect(callback.headers.location).toBe('/settings?google=connected#google')
  })

  it('refuses to start consent without a session', async () => {
    harness = await withServer()
    await readyForConsent(harness)
    expect((await harness.app.inject({ method: 'GET', url: '/oauth/start' })).statusCode).toBe(401)
  })

  it('refuses to start consent before the client is stored', async () => {
    harness = await withServer()
    const created = await harness.app.inject({
      method: 'POST', url: '/api/setup/account', headers,
      payload: { username: 'robin', password: 'a good long password', displayName: 'Robin', timezone: 'Europe/Amsterdam' },
    })
    const cookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
    const response = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    expect(response.statusCode).toBe(409)
  })

  it('stores the refresh token encrypted and marks setup complete', async () => {
    harness = await withServer({ google: 'ok' })
    const cookie = await readyForConsent(harness)
    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    const state = new URL(start.headers.location as string).searchParams.get('state')!
    const callback = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie },
    })
    expect(callback.statusCode).toBe(302)
    expect(callback.headers.location).toBe('/setup/done')

    const stored = harness.app.haelan.instance.db.$client
      .prepare('select refresh_token_encrypted from credentials').get() as { refresh_token_encrypted: string }
    expect(stored.refresh_token_encrypted).not.toContain('stub-refresh-token')
    expect(harness.app.haelan.stores.settings.get()?.setupCompletedAtMs).not.toBeNull()
  })

  it('starts the first sync itself, rather than leaving the backfill screen empty for an hour', async () => {
    harness = await withServer({ google: 'ok' })
    const cookie = await readyForConsent(harness)
    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    const state = new URL(start.headers.location as string).searchParams.get('state')!
    await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie },
    })
    // The scheduler's first tick is a whole interval away, so without a kick here the screen
    // the callback redirects to would say nothing had started, and be right.
    const runner = harness.app.haelan.runner
    expect(runner.runState().running || runner.runState().lastFinishedAtMs !== null).toBe(true)
    while (runner.runState().running) await new Promise((resolve) => setImmediate(resolve))
  })

  it('sends a rejected state back to the connect step rather than exchanging it', async () => {
    harness = await withServer({ google: 'ok' })
    await readyForConsent(harness)
    const response = await harness.app.inject({ method: 'GET', url: '/oauth/callback?code=good&state=forged' })
    expect(response.statusCode).toBe(302)
    expect(response.headers.location).toBe('/setup/google?error=bad_state')
    expect(harness.app.haelan.stores.settings.get()?.setupCompletedAtMs ?? null).toBeNull()
  })

  it('reports a redirect URI mismatch as itself, with the message the console needs', async () => {
    harness = await withServer({ google: 'redirect_uri_mismatch' })
    const cookie = await readyForConsent(harness)
    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    const state = new URL(start.headers.location as string).searchParams.get('state')!
    const response = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`,
      headers, cookies: { haelan_session: cookie },
    })
    expect(response.headers.location).toBe('/setup/google?error=exchange_failed')
    const detail = await harness.app.inject({
      method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: cookie },
    })
    expect(String(detail.json().message)).toContain('redirect_uri_mismatch')
    expect(detail.json()).toMatchObject({ code: 'exchange_failed', reason: 'google_unknown_redirect' })
  })

  it('says in one word that Google gave no answer', async () => {
    harness = await withServer({ google: 'ok' })
    const cookie = await readyForConsent(harness)
    const start = await harness.app.inject({ method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie } })
    const state = new URL(start.headers.location as string).searchParams.get('state')!
    Object.assign(harness.app.haelan, { fetch: async () => { throw new TypeError('fetch failed', { cause: new Error('ENOTFOUND') }) } })
    await harness.app.inject({ method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie } })
    const detail = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: cookie } })
    expect(detail.json()).toMatchObject({ code: 'exchange_failed', reason: 'google_unreachable' })
  })

  it('reports a disabled API from the profile probe, not from the exchange', async () => {
    harness = await withServer({ google: 'service_disabled' })
    const cookie = await readyForConsent(harness)
    const start = await harness.app.inject({
      method: 'GET', url: '/oauth/start', headers, cookies: { haelan_session: cookie },
    })
    const state = new URL(start.headers.location as string).searchParams.get('state')!
    await harness.app.inject({ method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers, cookies: { haelan_session: cookie } })
    const detail = await harness.app.inject({
      method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: cookie },
    })
    expect(String(detail.json().message)).toContain('not enabled')
    expect(detail.json().reason).toBe('google_api_off')
    // The probe failed, so nothing was stored: an instance that says it is set up and cannot
    // read a single data point is the failure mode this whole step exists to prevent.
    expect(harness.app.haelan.stores.settings.get()?.setupCompletedAtMs ?? null).toBeNull()
    // The person id is a uuid the route minted, so ask which people are connected at all
    // rather than guessing one and asserting nothing.
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).toEqual([])
  })

  it('lets an invited member read their own failure on a finished Google instance', async () => {
    harness = await withServer({ google: 'ok' })
    const { member, admin, state } = await memberConsent(harness)
    await harness.app.inject({
      method: 'GET', url: `/oauth/callback?error=access_denied&state=${encodeURIComponent(state)}`,
      headers, cookies: { haelan_session: member },
    })
    const own = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: member } })
    expect(own.statusCode).toBe(200)
    expect(own.json()).toEqual({ code: 'access_denied', message: 'Google reported access_denied.' })
    const other = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: admin } })
    expect(other.json()).toEqual({ code: 'none', message: '' })
  })

  it('passes a user refusal through, encoded, for the person whose state it is', async () => {
    harness = await withServer({ google: 'ok' })
    const { member, admin, state } = await memberConsent(harness)
    const response = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?error=${encodeURIComponent('x&next=//evil.invalid')}&state=${encodeURIComponent(state)}`,
      headers, cookies: { haelan_session: member },
    })
    expect(response.headers.location).toBe('/setup/google?error=x%26next%3D%2F%2Fevil.invalid')
    const own = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: member } })
    expect(own.json()).toEqual({ code: 'x&next=//evil.invalid', message: 'Google reported x&next=//evil.invalid.' })
    // Another member's slot is untouched.
    const other = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: admin } })
    expect(other.json()).toEqual({ code: 'none', message: '' })
  })

  it('records nothing for an error that arrives without a verified state', async () => {
    harness = await withServer({ google: 'ok' })
    const { member } = await memberConsent(harness)
    const response = await harness.app.inject({ method: 'GET', url: '/oauth/callback?error=access_denied&state=x', headers })
    expect(response.headers.location).toBe('/setup/google?error=bad_state')
    const own = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: member } })
    expect(own.json()).toEqual({ code: 'none', message: '' })
  })

  it('records nothing for an error with a verified state and no session', async () => {
    harness = await withServer({ google: 'ok' })
    const { member, state } = await memberConsent(harness)
    const response = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?error=access_denied&state=${encodeURIComponent(state)}`, headers,
    })
    expect(response.headers.location).toBe('/setup/google?error=no_session')
    const own = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies: { haelan_session: member } })
    expect(own.json()).toEqual({ code: 'none', message: '' })
  })

  it('stores nothing when the callback arrives without a session', async () => {
    harness = await withServer({ google: 'ok' })
    const { state } = await memberConsent(harness)
    const response = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`, headers,
    })
    expect(response.statusCode).toBe(302)
    expect(response.headers.location).toBe('/setup/google?error=no_session')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).not.toContain('p2')
  })

  // The finding: a consent link opened by another member stores their grant under the first
  // member's person.
  it('stores nothing when another member opens the consent link', async () => {
    harness = await withServer({ google: 'ok' })
    const { admin, state } = await memberConsent(harness)
    const response = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`,
      headers, cookies: { haelan_session: admin },
    })
    expect(response.headers.location).toBe('/setup/google?error=wrong_person')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).not.toContain('p2')
  })

  // The refusal comes before the single use is spent, so a stranger opening the link cannot burn
  // it for the person it was issued to.
  it('leaves the state unspent when another member is refused, so its owner can still finish', async () => {
    harness = await withServer({ google: 'ok' })
    const { admin, member, state } = await memberConsent(harness)
    const url = `/oauth/callback?code=good&state=${encodeURIComponent(state)}`
    const refused = await harness.app.inject({ method: 'GET', url, headers, cookies: { haelan_session: admin } })
    expect(refused.headers.location).toBe('/setup/google?error=wrong_person')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).not.toContain('p2')

    const finished = await harness.app.inject({ method: 'GET', url, headers, cookies: { haelan_session: member } })
    expect(finished.headers.location).toBe('/settings?google=connected#google')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).toContain('p2')
  })

  it('accepts a state only once', async () => {
    harness = await withServer({ google: 'ok' })
    const { member, state } = await memberConsent(harness)
    const url = `/oauth/callback?code=good&state=${encodeURIComponent(state)}`
    const first = await harness.app.inject({ method: 'GET', url, headers, cookies: { haelan_session: member } })
    expect(first.headers.location).toBe('/settings?google=connected#google')
    const second = await harness.app.inject({ method: 'GET', url, headers, cookies: { haelan_session: member } })
    expect(second.headers.location).toBe('/setup/google?error=bad_state')
  })

  // Review Focus 2. A cookie whose session no longer resolves. Destroyed rather than aged out,
  // because SESSION_TTL_MS is longer than STATE_TTL_MS and ageing it would expire the state first.
  it('treats a cookie whose session is gone as no session', async () => {
    harness = await withServer({ google: 'ok' })
    const { member, state } = await memberConsent(harness)
    harness.app.haelan.stores.sessions.destroy(member)
    const response = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?code=good&state=${encodeURIComponent(state)}`,
      headers, cookies: { haelan_session: member },
    })
    expect(response.headers.location).toBe('/setup/google?error=no_session')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).not.toContain('p2')
  })
})

describe('coming back from Google to where the person started', () => {
  const start = async (h: Harness, cookie: string, query = ''): Promise<string> => {
    const response = await h.app.inject({
      method: 'GET', url: `/oauth/start${query}`, headers, cookies: { haelan_session: cookie },
    })
    expect(response.statusCode).toBe(302)
    return new URL(response.headers.location as string).searchParams.get('state')!
  }
  const comeBack = async (h: Harness, cookie: string | null, state: string, answer = 'code=good') =>
    (await h.app.inject({
      method: 'GET', url: `/oauth/callback?${answer}&state=${encodeURIComponent(state)}`, headers,
      cookies: cookie === null ? {} : { haelan_session: cookie },
    })).headers.location

  async function finished(h: Harness, usesPhone: boolean): Promise<string> {
    await h.connectPerson()
    h.app.haelan.stores.people.setCompanionPath('p1', usesPhone)
    return h.signIn()
  }

  it.each([[true, '/setup/phone'], [false, '/setup/done']])(
    'goes on with the wizard on a finished server (phone: %s)', async (usesPhone, location) => {
      harness = await withServer({ google: 'ok' })
      const cookie = await finished(harness, usesPhone)
      expect(await comeBack(harness, cookie, await start(harness, cookie, '?from=setup'))).toBe(location)
    })

  it.each(['', '?from=elsewhere', '?from=', '?from=setup&from=setup'])(
    'goes to Settings on a finished server for "%s"', async (query) => {
      harness = await withServer({ google: 'ok' })
      const cookie = await finished(harness, true)
      expect(await comeBack(harness, cookie, await start(harness, cookie, query))).toBe('/settings?google=connected#google')
    })

  it.each([
    ['', true, '/setup/phone'], ['', false, '/setup/done'],
    ['?from=setup', true, '/setup/phone'], ['?from=setup', false, '/setup/done'],
  ])('goes on with the wizard after the first consent of the server ("%s", phone: %s)', async (query, usesPhone, location) => {
    harness = await withServer({ google: 'ok' })
    const cookie = await readyForConsent(harness)
    const personId = harness.app.haelan.stores.people.list()[0]!.id
    harness.app.haelan.stores.people.setCompanionPath(personId, usesPhone)
    expect(await comeBack(harness, cookie, await start(harness, cookie, query))).toBe(location)
  })

  // Cancelling at Google and pressing Try again has to end up in the wizard as well, so every
  // refusal of a state that checks out carries where it came from.
  it('keeps where the person started when Google or haelan refuses', async () => {
    harness = await withServer({ google: 'ok' })
    const { admin, member } = await memberConsent(harness)
    const denied = await start(harness, member, '?from=setup')
    expect(await comeBack(harness, null, denied)).toBe('/setup/google?error=no_session&from=setup')
    expect(await comeBack(harness, admin, denied)).toBe('/setup/google?error=wrong_person&from=setup')
    expect(await comeBack(harness, member, denied, 'error=access_denied')).toBe('/setup/google?error=access_denied&from=setup')
    expect(await comeBack(harness, member, denied)).toBe('/setup/google?error=bad_state&from=setup')
    expect(await comeBack(harness, member, await start(harness, member), 'error=access_denied')).toBe('/setup/google?error=access_denied')
  })

  it('keeps it when the exchange fails', async () => {
    harness = await withServer({ google: 'redirect_uri_mismatch' })
    const cookie = await finished(harness, false)
    expect(await comeBack(harness, cookie, await start(harness, cookie, '?from=setup')))
      .toBe('/setup/google?error=exchange_failed&from=setup')
  })

  it('refuses a state whose start was changed after signing, and stores nothing', async () => {
    harness = await withServer({ google: 'ok' })
    const { member, state } = await memberConsent(harness)
    const [encoded, signature] = state.split('.') as [string, string]
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>
    const altered = `${Buffer.from(JSON.stringify({ ...payload, from: 'setup' })).toString('base64url')}.${signature}`
    expect(await comeBack(harness, member, altered)).toBe('/setup/google?error=bad_state')
    expect(harness.app.haelan.stores.credentials.listConnectedPeople()).not.toContain('p2')
  })
})
