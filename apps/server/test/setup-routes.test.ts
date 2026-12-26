import { describe, it, expect, afterEach } from 'vitest'
import { SCOPES } from '@haelan/core'
import { signState } from '../src/oauth/state.ts'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

const headers = { origin: 'http://localhost:4235', host: 'localhost:4235' }

const createAccount = (h: Harness, overrides: Record<string, unknown> = {}) => h.app.inject({
  method: 'POST', url: '/api/setup/account', headers,
  payload: {
    username: 'robin', password: 'a good long password',
    displayName: 'Robin', timezone: 'Europe/Amsterdam', ...overrides,
  },
})

// The account step logs the owner in, so every step after it has a session to present.
async function accountCookie(h: Harness): Promise<string> {
  const created = await createAccount(h)
  return created.cookies.find((c) => c.name === 'haelan_session')!.value
}

describe('setup routes', () => {
  it('creates the person and the account together and logs the owner in', async () => {
    harness = await withServer()
    const response = await createAccount(harness)
    expect(response.statusCode).toBe(201)
    expect(response.json()).toEqual({ personId: expect.any(String), step: 'sources' })
    expect(response.cookies.find((c) => c.name === 'haelan_session')).toBeDefined()
  })

  it('refuses a second account through the setup route', async () => {
    harness = await withServer()
    await createAccount(harness)
    expect((await createAccount(harness, { username: 'other' })).statusCode).toBe(409)
  })

  it('lets exactly one of two concurrent first accounts through', async () => {
    harness = await withServer()
    const [a, b] = await Promise.all([createAccount(harness), createAccount(harness, { username: 'wilma' })])
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409])
    const loser = a.statusCode === 409 ? a : b
    expect(loser.json()).toEqual({ error: { kind: 'setup_incomplete', code: 'account_exists', message: 'an account already exists' } })
    expect(harness.app.haelan.stores.accounts.count()).toBe(1)
    const people = harness.app.haelan.instance.db.$client.prepare('select count(*) as n from people').get() as { n: number }
    expect(people.n).toBe(1)
  })

  it('rejects a timezone the runtime does not know, and stores nothing', async () => {
    harness = await withServer()
    const response = await createAccount(harness, { timezone: 'Mars/Olympus' })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
    expect(response.json().error.message).toContain('timezone')
    // Spec invariant 3 computes every day boundary in this zone, so a bad value here is wrong
    // data forever rather than a cosmetic error.
    expect(harness.app.haelan.stores.accounts.count()).toBe(0)
    expect(harness.app.haelan.stores.people.count()).toBe(0)
  })

  it('rejects a short password before hashing it', async () => {
    harness = await withServer()
    expect((await createAccount(harness, { password: 'short' })).statusCode).toBe(400)
  })

  it('leaves no orphan person row when account creation fails', async () => {
    harness = await withServer()
    // A blank username passes the route's type check and the password and timezone checks, so
    // the person row is already inserted when AccountStore rejects it. Without the rollback
    // the instance is left with a person nobody can log in as, and no way back through the
    // wizard, since the account step only reopens when there are no accounts.
    const response = await createAccount(harness, { username: '   ' })
    expect(response.statusCode).toBe(400)
    expect(harness.app.haelan.stores.people.count()).toBe(0)
    expect(harness.app.haelan.stores.accounts.count()).toBe(0)
  })

  it('stores the instance URL and hands back the exact redirect URI', async () => {
    harness = await withServer()
    const cookie = await accountCookie(harness)
    const response = await harness.app.inject({
      method: 'POST', url: '/api/setup/instance-url', headers, cookies: { haelan_session: cookie },
      payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      step: 'google-client', redirectUri: 'http://localhost:4235/oauth/callback',
    })
  })

  it('refuses an instance URL that could never be registered', async () => {
    harness = await withServer()
    const cookie = await accountCookie(harness)
    const response = await harness.app.inject({
      method: 'POST', url: '/api/setup/instance-url', headers, cookies: { haelan_session: cookie },
      payload: { baseUrl: 'http://192.168.178.82:4235', consentPath: 'proxy' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
    expect(response.json().error.message).toContain('raw IP addresses')
  })

  it('lists concrete candidates and never a placeholder', async () => {
    harness = await withServer()
    const cookie = await accountCookie(harness)
    const response = await harness.app.inject({
      method: 'GET', url: '/api/setup/redirect-uris?host=box.tail1234.ts.net', headers,
      cookies: { haelan_session: cookie },
    })
    const body = response.json() as { candidates: Array<{ uri: string }> }
    expect(body.candidates.map((c) => c.uri)).toContain('https://box.tail1234.ts.net/oauth/callback')
    for (const candidate of body.candidates) expect(candidate.uri).not.toMatch(/[<>]/)
  })

  it('serves the scopes the consent screen has to declare, complete and copyable', async () => {
    harness = await withServer()
    const cookie = await accountCookie(harness)
    const response = await harness.app.inject({
      method: 'GET', url: '/api/setup/scopes', headers, cookies: { haelan_session: cookie },
    })
    expect(response.statusCode).toBe(200)
    const body = response.json() as { scopes: string[] }
    // The wizard counts what it is handed rather than printing a number, so this pins the length
    // only to catch the list silently shrinking between core and the route that serves it.
    expect(body.scopes).toHaveLength(8)
    for (const scope of body.scopes) {
      expect(scope.startsWith('https://www.googleapis.com/auth/googlehealth.')).toBe(true)
    }
  })

  it('asks Google for exactly the scopes it told the owner to declare', async () => {
    harness = await withServer()
    const cookie = await accountCookie(harness)
    const listed = (await harness.app.inject({
      method: 'GET', url: '/api/setup/scopes', headers, cookies: { haelan_session: cookie },
    })).json() as { scopes: string[] }
    // The failure this prevents: declaring five in the console because the wizard listed five,
    // then failing at consent because the request asked for six. One array, two readers.
    expect([...SCOPES].sort()).toEqual([...listed.scopes].sort())
  })

  // The account step is the only one that cannot take a session, because it is what creates the
  // one everything after it uses. Leaving the rest open let an unauthenticated caller on the
  // network set the instance's base URL, which is the address consent is later required to
  // match exactly.
  it('refuses an unauthenticated caller on every setup route after the account step', async () => {
    harness = await withServer()
    await createAccount(harness)
    const unauthenticated = [
      { method: 'POST' as const, url: '/api/setup/instance-url', payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' } },
      { method: 'GET' as const, url: '/api/setup/redirect-uris?host=box.tail1234.ts.net' },
      { method: 'GET' as const, url: '/api/setup/scopes' },
      { method: 'GET' as const, url: '/api/setup/last-error' },
      { method: 'POST' as const, url: '/api/setup/companion', payload: {} },
    ]
    for (const request of unauthenticated) {
      const response = await harness.app.inject({ ...request, headers })
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(401)
    }
    // And nothing was written by the attempt that would have written something.
    expect(harness.app.haelan.stores.settings.get()).toBeNull()
  })

  it('refuses the setup routes once setup is finished', async () => {
    harness = await withServer()
    await harness.connectPerson()
    const response = await createAccount(harness)
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({
      error: { kind: 'setup_incomplete', code: 'setup_complete', message: expect.any(String) },
    })
  })

  it('finishes the wizard without a Google client through the companion route', async () => {
    harness = await withServer()
    const created = await createAccount(harness)
    const cookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
    const personId = (created.json() as { personId: string }).personId
    const cookies = { haelan_session: cookie }

    const addressed = await harness.app.inject({
      method: 'POST', url: '/api/setup/instance-url', headers, cookies,
      payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' },
    })
    expect(addressed.statusCode).toBe(200)

    const finished = await harness.app.inject({
      method: 'POST', url: '/api/setup/companion', headers, cookies, payload: {},
    })
    expect(finished.statusCode).toBe(200)
    expect(finished.json()).toEqual({ step: 'done' })
    expect(harness.app.haelan.stores.settings.get()?.companionMode).toBe(true)
    // Closing without Google is this person's phone choice, recorded next to the flag.
    expect(harness.app.haelan.stores.people.get(personId)?.companionPath).toBe(true)

    const state = await harness.app.inject({ method: 'GET', url: '/api/setup/state' })
    expect(state.json()).toEqual({ step: 'done', companionMode: true, googleClientConfigured: false, googleClientReplaceable: true })

    // The gate is open now: the versioned surface answers instead of 409 setup_incomplete,
    // with no Google client and no consent anywhere behind it.
    const sources = await harness.app.inject({
      method: 'GET', url: `/api/v1/p/${personId}/sources`, headers, cookies,
    })
    expect(sources.statusCode).toBe(200)
  })

  it('refuses the companion route before the address step and after setup is done', async () => {
    harness = await withServer()
    const cookie = await accountCookie(harness)
    const cookies = { haelan_session: cookie }

    // At the sources step: there is no settings row yet to complete.
    const early = await harness.app.inject({
      method: 'POST', url: '/api/setup/companion', headers, cookies, payload: {},
    })
    expect(early.statusCode).toBe(409)
    expect(early.json()).toMatchObject({ error: { kind: 'setup_incomplete', code: 'wrong_step' } })
    expect(harness.app.haelan.stores.settings.get()).toBeNull()

    await harness.app.inject({
      method: 'POST', url: '/api/setup/instance-url', headers, cookies,
      payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' },
    })
    const finished = await harness.app.inject({
      method: 'POST', url: '/api/setup/companion', headers, cookies, payload: {},
    })
    expect(finished.statusCode).toBe(200)

    // Finished means finished: the gate shuts the setup routes, this one included.
    const again = await harness.app.inject({
      method: 'POST', url: '/api/setup/companion', headers, cookies, payload: {},
    })
    expect(again.statusCode).toBe(409)
    expect(again.json()).toMatchObject({ error: { kind: 'setup_incomplete', code: 'setup_complete' } })
  })

  // The phone path was a one-way door: POST /api/setup/companion finishes the wizard with no
  // client, and at 'done' the gate shut POST /api/setup/google-client - the only writer of one
  // (oauth.ts) - while /oauth/start needs a readable client. So whoever chose the phone could
  // never add Google afterwards. The three cases below are the door, the refusal that has to
  // survive beside it, and the read the failed-consent screen depends on.
  async function companionInstance(h: Harness): Promise<{ cookies: { haelan_session: string }, personId: string }> {
    const created = await createAccount(h)
    const cookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
    const personId = (created.json() as { personId: string }).personId
    const cookies = { haelan_session: cookie }
    await h.app.inject({
      method: 'POST', url: '/api/setup/instance-url', headers, cookies,
      payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' },
    })
    const skipped = await h.app.inject({
      method: 'POST', url: '/api/setup/companion', headers, cookies, payload: {},
    })
    expect(skipped.json()).toEqual({ step: 'done' })
    return { cookies, personId }
  }

  async function memberCookies(h: Harness): Promise<{ haelan_session: string }> {
    h.app.haelan.stores.people.create({
      id: 'p2', displayName: 'Wilma', timezone: 'Europe/Amsterdam', nowMs: h.clock.nowMs,
    })
    await h.app.haelan.stores.accounts.create({
      id: 'a-p2', personId: 'p2', username: 'wilma', password: 'a good long password',
      isAdmin: false, nowMs: h.clock.nowMs,
    })
    const login = await h.app.inject({
      method: 'POST', url: '/api/auth/login', headers,
      payload: { username: 'wilma', password: 'a good long password' },
    })
    return { haelan_session: login.cookies.find((c) => c.name === 'haelan_session')!.value }
  }

  it('refuses a member on every wizard writer while the wizard is unfinished', async () => {
    harness = await withServer()
    const admin = { haelan_session: await accountCookie(harness) }
    await harness.app.inject({
      method: 'POST', url: '/api/setup/instance-url', headers, cookies: admin,
      payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' },
    })
    const cookies = await memberCookies(harness)
    const writes = [
      { url: '/api/setup/instance-url', payload: { baseUrl: 'http://localhost:4235', consentPath: 'localhost' } },
      { url: '/api/setup/google-client', payload: { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret' } },
      { url: '/api/setup/companion', payload: {} },
    ]
    for (const { url, payload } of writes) {
      const response = await harness.app.inject({ method: 'POST', url, headers, cookies, payload })
      expect(response.statusCode, url).toBe(403)
      expect(response.json(), url).toEqual({ error: { kind: 'forbidden', code: 'not_admin', message: 'this needs an admin' } })
    }
    expect(harness.app.haelan.stores.credentials.getClient()).toBeNull()
    expect(harness.app.haelan.stores.settings.get()?.companionMode).toBe(false)
  })

  it('refuses a member the late client paste on a companion instance, on every spelling', async () => {
    harness = await withServer()
    await companionInstance(harness)
    const cookies = await memberCookies(harness)
    for (const url of ['/api/setup/google-client', '/api/%73etup/google-client', '/%61pi/setup/google-client']) {
      const response = await harness.app.inject({
        method: 'POST', url, headers, cookies,
        payload: { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret' },
      })
      expect(response.statusCode, url).toBe(403)
      expect(response.json(), url).toEqual({ error: { kind: 'forbidden', code: 'not_admin', message: 'this needs an admin' } })
    }
    expect(harness.app.haelan.stores.credentials.getClient()).toBeNull()
  })

  it('lets a phone-only instance paste a client later, and keeps every other wizard route shut', async () => {
    harness = await withServer()
    const { cookies } = await companionInstance(harness)
    expect(harness.app.haelan.stores.credentials.getClient()).toBeNull()

    // The paste form's own reads ride the same exemption: without candidates and scopes
    // the open writer below would still be unreachable from any screen.
    const scopes = await harness.app.inject({ method: 'GET', url: '/api/setup/scopes', headers, cookies })
    expect(scopes.statusCode).toBe(200)
    expect((scopes.json() as { scopes: string[] }).scopes.length).toBeGreaterThan(0)
    const uris = await harness.app.inject({
      method: 'GET', url: '/api/setup/redirect-uris?host=localhost', headers, cookies,
    })
    expect(uris.statusCode).toBe(200)

    const pasted = await harness.app.inject({
      method: 'POST', url: '/api/setup/google-client', headers, cookies,
      payload: { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret' },
    })
    expect(pasted.statusCode).toBe(200)
    // Pasting a client is not walking the wizard again: the step it reports is still 'done'.
    expect(pasted.json()).toEqual({ step: 'done' })
    expect(harness.app.haelan.stores.credentials.getClient()?.clientId)
      .toBe('id.apps.googleusercontent.com')

    // With a client stored, consent is the open door it has always been past 'done'.
    const start = await harness.app.inject({ method: 'GET', url: '/oauth/start', headers, cookies })
    expect(start.statusCode).toBe(302)
    expect(start.headers.location).toContain('client_id=id.apps.googleusercontent.com')

    // The exemption is those two paths, not the wizard reopening: the route that closed this
    // instance is still shut, which is what stops one being re-run from the phone alone.
    const again = await harness.app.inject({
      method: 'POST', url: '/api/setup/companion', headers, cookies, payload: {},
    })
    expect(again.statusCode).toBe(409)
    expect(again.json()).toMatchObject({ error: { kind: 'setup_incomplete', code: 'setup_complete' } })
  })

  it('keeps the client route shut on a companion instance that has since connected Google', async () => {
    harness = await withServer()
    const { cookies, personId } = await companionInstance(harness)
    // The member's own consent is how a companion instance ends up mixed. Written straight to the
    // store: this case is about the gate, not about the consent flow e2e-setup.test.ts walks.
    harness.app.haelan.instance.credentials.putClient({
      clientId: 'first.apps.googleusercontent.com', clientSecret: 'first', nowMs: harness.clock.nowMs,
    })
    harness.app.haelan.instance.credentials.putRefreshToken({
      personId, refreshToken: 'stub-refresh-token', scopes: [...SCOPES], nowMs: harness.clock.nowMs,
    })

    const pasted = await harness.app.inject({
      method: 'POST', url: '/api/setup/google-client', headers, cookies,
      payload: { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret' },
    })
    expect(pasted.statusCode).toBe(409)
    expect(pasted.json()).toMatchObject({ error: { kind: 'setup_incomplete', code: 'setup_complete' } })
    // Nothing was written: the refusal is the point, not a redirect to a form.
    expect(harness.app.haelan.stores.credentials.getClient()?.clientId).toBe('first.apps.googleusercontent.com')
    // The helpers shut with the writer: on a mixed instance there is no late paste form.
    const scopes = await harness.app.inject({ method: 'GET', url: '/api/setup/scopes', headers, cookies })
    expect(scopes.statusCode).toBe(409)
    const uris = await harness.app.inject({
      method: 'GET', url: '/api/setup/redirect-uris?host=localhost', headers, cookies,
    })
    expect(uris.statusCode).toBe(409)
  })

  it('answers the failed-consent screen on a completed companion instance', async () => {
    harness = await withServer()
    const { cookies, personId } = await companionInstance(harness)

    const before = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies })
    expect(before.statusCode).toBe(200)
    expect(before.json()).toEqual({ code: 'none', message: '' })

    // The callback is open past 'done' - consent outlives setup - and a failure redirects to the
    // screen that fetches the reason from the route above. A companion instance has no client to
    // start consent with, so the state is minted directly.
    const state = signState(harness.app.haelan.instance.key, { personId, issuedAtMs: harness.clock.nowMs })
    const failed = await harness.app.inject({
      method: 'GET', url: `/oauth/callback?error=access_denied&state=${encodeURIComponent(state)}`, headers, cookies,
    })
    expect(failed.statusCode).toBe(302)
    expect(failed.headers.location).toBe('/setup/google?error=access_denied')

    const after = await harness.app.inject({ method: 'GET', url: '/api/setup/last-error', headers, cookies })
    expect(after.statusCode).toBe(200)
    expect(after.json()).toMatchObject({ code: 'access_denied' })
  })
})

const LAN = 'http://192.168.1.20:4235'
const CLIENT = { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret' }

describe('choosing the sources', () => {
  interface Owner { cookies: { haelan_session: string }, personId: string }

  async function owner(h: Harness): Promise<Owner> {
    const created = await createAccount(h)
    return {
      cookies: { haelan_session: created.cookies.find((c) => c.name === 'haelan_session')!.value },
      personId: (created.json() as { personId: string }).personId,
    }
  }

  const post = (h: Harness, url: string, cookies: Record<string, string>, payload: Record<string, unknown> = {}) =>
    h.app.inject({ method: 'POST', url, headers, cookies, payload })
  const choose = (h: Harness, who: Owner, payload: Record<string, unknown>) =>
    post(h, '/api/setup/sources', who.cookies, payload)
  const address = (h: Harness, cookies: Record<string, string>, origin: string) => h.app.inject({
    method: 'GET', url: `/api/setup/address?origin=${encodeURIComponent(origin)}`, headers, cookies,
  })
  const settingsOf = (h: Harness) => h.app.haelan.stores.settings.get()
  const usesPhone = (h: Harness, who: Owner) => h.app.haelan.stores.people.get(who.personId)?.companionPath

  // Accounts that are not admins, made through the stores because the members route is shut until
  // setup is finished.
  async function memberOf(h: Harness): Promise<Record<string, string>> {
    h.app.haelan.stores.people.create({ id: 'p2', displayName: 'Wilma', timezone: 'Europe/Amsterdam', nowMs: h.clock.nowMs })
    await h.app.haelan.stores.accounts.create({
      id: 'a-p2', personId: 'p2', username: 'wilma', password: 'a good long password', isAdmin: false, nowMs: h.clock.nowMs,
    })
    return { haelan_session: await h.app.inject({
      method: 'POST', url: '/api/auth/login', headers, payload: { username: 'wilma', password: 'a good long password' },
    }).then((r) => r.cookies.find((c) => c.name === 'haelan_session')!.value) }
  }

  it('finishes with only the phone from an address on the home network', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const response = await choose(harness, who, { google: false, phone: true, baseUrl: LAN })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ step: 'done' })
    expect(settingsOf(harness)).toMatchObject({ baseUrl: LAN, consentPath: 'proxy', companionMode: true })
    expect(usesPhone(harness, who)).toBe(true)
  })

  it('refuses Google from an address on the home network, and writes nothing', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const response = await choose(harness, who, { google: true, phone: true, baseUrl: LAN })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('raw IP addresses')
    expect(settingsOf(harness)).toBeNull()
    expect(usesPhone(harness, who)).toBe(false)
  })

  it('goes on to the Google key with both picked', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const response = await choose(harness, who, { google: true, phone: true, baseUrl: 'http://localhost:4235' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ step: 'google-client' })
    expect(settingsOf(harness)).toMatchObject({ baseUrl: 'http://localhost:4235', consentPath: 'localhost', companionMode: false })
    expect(usesPhone(harness, who)).toBe(true)
  })

  it('leaves the phone out with only Google picked', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const response = await choose(harness, who, { google: true, phone: false, baseUrl: 'https://box.tail1234.ts.net' })
    expect(response.json()).toEqual({ step: 'google-client' })
    expect(settingsOf(harness)?.consentPath).toBe('tailscale')
    expect(usesPhone(harness, who)).toBe(false)
  })

  it('refuses neither, and anything that is not a yes or a no', async () => {
    harness = await withServer()
    const who = await owner(harness)
    for (const picks of [{ google: false, phone: false }, { phone: true }, { google: true }, { google: 'false', phone: true }]) {
      const response = await choose(harness, who, { ...picks, baseUrl: 'http://localhost:4235' })
      expect(response.statusCode, JSON.stringify(picks)).toBe(400)
    }
    expect(settingsOf(harness)).toBeNull()
  })

  it('takes another choice for as long as Google is not connected', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const baseUrl = 'http://localhost:4235'
    await choose(harness, who, { google: true, phone: true, baseUrl })
    const changed = await choose(harness, who, { google: true, phone: false, baseUrl })
    expect(changed.statusCode).toBe(200)
    expect(usesPhone(harness, who)).toBe(false)

    await post(harness, '/api/setup/google-client', who.cookies, CLIENT)
    const atConsent = await choose(harness, who, { google: true, phone: true, baseUrl })
    expect(atConsent.statusCode).toBe(200)
    expect(atConsent.json()).toEqual({ step: 'consent' })
    expect(usesPhone(harness, who)).toBe(true)

    // And back to the phone alone, which finishes from here too.
    const phoneOnly = await choose(harness, who, { google: false, phone: true, baseUrl })
    expect(phoneOnly.json()).toEqual({ step: 'done' })
  })

  it('stores a bare host as https', async () => {
    harness = await withServer()
    const who = await owner(harness)
    expect((await choose(harness, who, { google: true, phone: false, baseUrl: 'haelan.example.com:8443' })).statusCode).toBe(200)
    expect(settingsOf(harness)).toMatchObject({ baseUrl: 'https://haelan.example.com:8443', consentPath: 'proxy' })
  })

  it('refuses an address that is no web address, whatever was picked, and writes nothing', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const bad = ['ftp://haelan.example.com', 'ftp:/haelan.example.com', 'mailto:robin@haelan.example.com', '', '   ', 'not a url at all', undefined, 7]
    for (const google of [true, false]) {
      for (const baseUrl of bad) {
        const response = await choose(harness, who, { google, phone: true, baseUrl })
        expect(response.statusCode, `${google} ${String(baseUrl)}`).toBe(400)
        expect(response.json().error.kind).toBe('config')
      }
    }
    expect(settingsOf(harness)).toBeNull()
    expect(usesPhone(harness, who)).toBe(false)
  })

  it('changes nothing about an earlier choice when a later one is refused', async () => {
    harness = await withServer()
    const who = await owner(harness)
    await choose(harness, who, { google: true, phone: true, baseUrl: 'https://haelan.example.com' })
    expect((await choose(harness, who, { google: true, phone: false, baseUrl: LAN })).statusCode).toBe(400)
    expect((await choose(harness, who, { google: false, phone: true, baseUrl: 'ftp://x' })).statusCode).toBe(400)
    expect(settingsOf(harness)).toMatchObject({ baseUrl: 'https://haelan.example.com', companionMode: false })
    expect(usesPhone(harness, who)).toBe(true)
  })

  it('refuses a member and a caller without a session', async () => {
    harness = await withServer()
    const who = await owner(harness)
    await choose(harness, who, { google: true, phone: true, baseUrl: 'http://localhost:4235' })
    const member = await memberOf(harness)
    const writes = [
      { url: '/api/setup/sources', payload: { google: false, phone: true, baseUrl: LAN } },
      { url: '/api/setup/finish', payload: {} },
      { url: '/api/setup/address', payload: { baseUrl: 'https://haelan.example.com' } },
    ]
    for (const { url, payload } of writes) {
      expect((await post(harness, url, member, payload)).statusCode, `member ${url}`).toBe(403)
      expect((await post(harness, url, {}, payload)).statusCode, `nobody ${url}`).toBe(401)
    }
    expect((await address(harness, {}, LAN)).statusCode).toBe(401)
    expect((await address(harness, member, LAN)).statusCode).toBe(200)
    expect(settingsOf(harness)).toMatchObject({ baseUrl: 'http://localhost:4235', companionMode: false })
  })

  it('finishes without signing in to Google, keeping the key and the choice about the phone', async () => {
    harness = await withServer()
    const who = await owner(harness)
    await choose(harness, who, { google: true, phone: false, baseUrl: 'http://localhost:4235' })
    await post(harness, '/api/setup/google-client', who.cookies, CLIENT)
    const response = await post(harness, '/api/setup/finish', who.cookies)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ step: 'done' })
    expect(harness.app.haelan.stores.credentials.getClient()).toEqual(CLIENT)
    expect(usesPhone(harness, who)).toBe(false)
    // Later is really possible: Settings starts the same sign-in with the key that is there.
    const start = await harness.app.inject({ method: 'GET', url: '/oauth/start', headers, cookies: who.cookies })
    expect(start.statusCode).toBe(302)
    expect(start.headers.location).toContain(`client_id=${CLIENT.clientId}`)
  })

  it('finishes before there is a key too, and not before there is a choice', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const early = await post(harness, '/api/setup/finish', who.cookies)
    expect(early.statusCode).toBe(409)
    expect(early.json()).toMatchObject({ error: { kind: 'setup_incomplete', code: 'wrong_step' } })
    await choose(harness, who, { google: true, phone: true, baseUrl: 'http://localhost:4235' })
    expect((await post(harness, '/api/setup/finish', who.cookies)).json()).toEqual({ step: 'done' })
    expect(usesPhone(harness, who)).toBe(true)
  })

  it('says which address is stored and whether Google takes another', async () => {
    harness = await withServer()
    const who = await owner(harness)
    expect((await address(harness, who.cookies, LAN)).json()).toEqual({
      stored: null, origin: LAN, redirectUri: `${LAN}/oauth/callback`, registrable: false, isAdmin: true,
    })
    await choose(harness, who, { google: true, phone: true, baseUrl: 'https://haelan.example.com' })
    expect((await address(harness, who.cookies, 'http://127.0.0.1:4392')).json()).toEqual({
      stored: 'https://haelan.example.com',
      origin: 'http://127.0.0.1:4392',
      redirectUri: 'http://127.0.0.1:4392/oauth/callback',
      registrable: true,
      isAdmin: true,
    })
    // The setup pages cannot read the session yet, and a restored server has members before it is set up.
    expect((await address(harness, await memberOf(harness), LAN)).json()).toMatchObject({ isAdmin: false })
  })

  it('answers the address route without a usable origin', async () => {
    harness = await withServer()
    const { cookies } = await owner(harness)
    for (const query of ['', '?origin=', '?origin=ftp://haelan.example.com', '?origin=https://a.example.com&origin=https://b.example.com']) {
      const response = await harness.app.inject({ method: 'GET', url: `/api/setup/address${query}`, headers, cookies })
      expect(response.statusCode, query).toBe(200)
      expect(response.json(), query).toEqual({ stored: null, origin: '', redirectUri: '', registrable: false, isAdmin: true })
    }
  })

  it('moves the address during setup, and only to one Google takes', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const early = await post(harness, '/api/setup/address', who.cookies, { baseUrl: 'https://haelan.example.com' })
    expect(early.statusCode).toBe(409)
    expect(settingsOf(harness)).toBeNull()

    await choose(harness, who, { google: true, phone: true, baseUrl: 'http://localhost:4235' })
    await post(harness, '/api/setup/google-client', who.cookies, CLIENT)
    const moved = await post(harness, '/api/setup/address', who.cookies, { baseUrl: 'https://haelan.example.com' })
    expect(moved.statusCode).toBe(200)
    expect(moved.json()).toEqual({
      stored: 'https://haelan.example.com', redirectUri: 'https://haelan.example.com/oauth/callback',
    })
    for (const baseUrl of ['http://192.168.1.20', 'ftp://haelan.example.com', '', undefined]) {
      expect((await post(harness, '/api/setup/address', who.cookies, { baseUrl })).statusCode, String(baseUrl)).toBe(400)
    }
    expect(settingsOf(harness)).toMatchObject({ baseUrl: 'https://haelan.example.com', consentPath: 'proxy' })
  })

  it('stores the address together with the key, or neither', async () => {
    harness = await withServer()
    const who = await owner(harness)
    await choose(harness, who, { google: true, phone: true, baseUrl: 'http://localhost:4235' })
    for (const baseUrl of [LAN, '', null, 7]) {
      const refused = await post(harness, '/api/setup/google-client', who.cookies, { ...CLIENT, baseUrl })
      expect(refused.statusCode, String(baseUrl)).toBe(400)
    }
    // A key that is refused leaves the address alone as well.
    const badKey = await post(harness, '/api/setup/google-client', who.cookies, { clientId: 'x', clientSecret: 'y', baseUrl: 'https://haelan.example.com' })
    expect(badKey.statusCode).toBe(400)
    expect(harness.app.haelan.stores.credentials.getClient()).toBeNull()
    expect(settingsOf(harness)?.baseUrl).toBe('http://localhost:4235')

    const saved = await post(harness, '/api/setup/google-client', who.cookies, { ...CLIENT, baseUrl: 'https://box.tail1234.ts.net' })
    expect(saved.json()).toEqual({ step: 'consent' })
    expect(harness.app.haelan.stores.credentials.getClient()).toEqual(CLIENT)
    expect(settingsOf(harness)).toMatchObject({ baseUrl: 'https://box.tail1234.ts.net', consentPath: 'tailscale' })
  })

  it('does not let a key with an address skip the choice', async () => {
    harness = await withServer()
    const who = await owner(harness)
    const response = await post(harness, '/api/setup/google-client', who.cookies, { ...CLIENT, baseUrl: 'http://localhost:4235' })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toMatchObject({ error: { code: 'wrong_step' } })
    expect(settingsOf(harness)).toBeNull()
    expect(harness.app.haelan.stores.credentials.getClient()).toBeNull()
  })
})
