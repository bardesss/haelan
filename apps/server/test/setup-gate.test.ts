import { describe, it, expect, afterEach } from 'vitest'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

describe('the setup gate', () => {
  it('reports the current step without a session, because nobody can have one yet', async () => {
    harness = await withServer()
    const response = await harness.app.inject({ method: 'GET', url: '/api/setup/state' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ step: 'account', companionMode: false, googleClientConfigured: false, googleClientReplaceable: true })
  })

  it('gates a percent-encoded setup path exactly like the plain one', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    for (const url of ['/api/%73etup/google-client', '/%61pi/setup/google-client']) {
      const response = await harness.app.inject({
        method: 'POST', url, headers: { authorization: `Bearer ${token}` },
        payload: { clientId: 'other.apps.googleusercontent.com', clientSecret: 'other' },
      })
      expect(response.statusCode, url).toBe(409)
      expect(response.json(), url).toEqual({
        error: { kind: 'setup_incomplete', code: 'setup_complete', message: 'setup is already finished' },
      })
    }
    expect(harness.app.haelan.stores.credentials.getClient()?.clientId).toBe('id.apps.googleusercontent.com')
  })

  it('gates a percent-encoded API path on an unfinished instance', async () => {
    harness = await withServer()
    const response = await harness.app.inject({ method: 'GET', url: '/%61pi/auth/me' })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({
      error: { kind: 'setup_incomplete', code: 'setup_incomplete', message: 'setup is at the account step' },
    })
  })

  it('keeps an encoded spelling of the setup state open once setup is finished', async () => {
    harness = await withServer()
    await harness.connectPerson()
    const response = await harness.app.inject({ method: 'GET', url: '/api/%73etup/state' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ step: 'done', companionMode: false, googleClientConfigured: true, googleClientReplaceable: false })
  })

  it('refuses every non setup route while setup is unfinished, and names the step that is due', async () => {
    harness = await withServer()
    const response = await harness.app.inject({ method: 'GET', url: '/api/auth/me' })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({
      error: { kind: 'setup_incomplete', code: 'setup_incomplete', message: 'setup is at the account step' },
    })
  })

  // The same refusal, on the versioned surface. On a fresh instance this gate is reached before
  // any session check, so it is the first thing a v1 client ever sees. Found by curling a real
  // server rather than by app.inject, which is why it survived the round that fixed the 401 on
  // the same surface.
  it('refuses a v1 route the same way', async () => {
    harness = await withServer()
    const response = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/series?metric=steps&agg=sum&from=2026-08-01&to=2026-08-02',
    })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({
      error: { kind: 'setup_incomplete', code: 'setup_incomplete', message: 'setup is at the account step' },
    })
  })

  it('answers one shape, whatever the path family', async () => {
    harness = await withServer()
    const flat = await harness.app.inject({ method: 'GET', url: '/api/sync/status' })
    const versioned = await harness.app.inject({ method: 'GET', url: '/api/v1/daily' })

    expect(flat.statusCode).toBe(409)
    expect(versioned.statusCode).toBe(409)
    // Same body shape from both families - the branch this replaces is the seam the unit removes.
    expect(flat.json()).toEqual({
      error: { kind: 'setup_incomplete', code: 'setup_incomplete', message: expect.any(String) },
    })
    expect(versioned.json()).toEqual(flat.json())
  })

  it('leaves the health check open, so a container probe works during setup', async () => {
    harness = await withServer()
    expect((await harness.app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200)
  })

  it('leaves a browser navigation alone, because that is how the wizard is reached at all', async () => {
    harness = await withServer()
    // No webRoot in the harness, so this falls through to Fastify's own 404. What matters is
    // that it is not a 409: the gate answering a document request would make an unconfigured
    // instance impossible to configure, since /setup/account is where the browser must land.
    const response = await harness.app.inject({ method: 'GET', url: '/setup/account' })
    expect(response.statusCode).not.toBe(409)
  })

  // The account step hands back a session cookie, so a wizard walked in one sitting never signs
  // in and this hole stayed shut for as long as nothing else could reach an unfinished wizard
  // with accounts in it. A database restored without instance.key does exactly that: setup is
  // 'google-client' again, /api/setup/account answers account_exists, and every remaining step
  // wants a session. Refusing sign-in here left no way to obtain one.
  it('lets an account that already exists sign in while the wizard is unfinished', async () => {
    harness = await withServer()
    const headers = { origin: 'http://localhost:4235', host: 'localhost:4235' }
    await harness.app.inject({
      method: 'POST', url: '/api/setup/account', headers,
      payload: {
        username: 'robin', password: 'a good long password',
        displayName: 'Robin', timezone: 'Europe/Amsterdam',
      },
    })
    // The cookie that step minted, thrown away - a reload, a second browser, or a restore.
    const response = await harness.app.inject({
      method: 'POST', url: '/api/auth/login', headers,
      payload: { username: 'robin', password: 'a good long password' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.cookies.some((c) => c.name === 'haelan_session')).toBe(true)
    // And nothing else opened with it: the gate still holds the API shut at this step.
    expect((await harness.app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(409)
  })

  // Spec section 13 pauses a revoked person and the reconnect banner tells them so, but consent
  // is the only thing that can un-revoke them: putRefreshToken clears revoked_at_ms and nothing
  // else does. Closing /oauth/* once setup is done left the sole recovery path as hand-editing
  // SQLite, and it is the same path a second household member's first consent will take (M5).
  it('keeps consent reachable after setup, because a revoked grant has no other way back', async () => {
    harness = await withServer()
    await harness.connectPerson()
    // 401 rather than 302: the gate is open, and the route's own session check is what answers.
    // A 409 here would mean the gate never let it through at all.
    expect((await harness.app.inject({ method: 'GET', url: '/oauth/start' })).statusCode).toBe(401)
  })

  it('still refuses the wizard API after setup, because those routes build an instance that exists', async () => {
    harness = await withServer()
    await harness.connectPerson()
    const response = await harness.app.inject({
      method: 'POST', url: '/api/setup/instance-url',
      payload: { baseUrl: 'http://elsewhere.invalid', consentPath: 'elsewhere.invalid' },
    })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({
      error: { kind: 'setup_incomplete', code: 'setup_complete', message: expect.any(String) },
    })
  })

  it('still reports the step after setup is finished, because the SPA asks on every load', async () => {
    harness = await withServer()
    await harness.connectPerson()
    expect((await harness.app.inject({ method: 'GET', url: '/api/setup/state' })).json()).toEqual({ step: 'done', companionMode: false, googleClientConfigured: true, googleClientReplaceable: false })
  })
})

describe('the setup gate on a finished server', () => {
  const headers = { origin: 'http://localhost:4235', host: 'localhost:4235' }
  const CLIENT = { clientId: 'late.apps.googleusercontent.com', clientSecret: 'late' }
  const shut = { error: { kind: 'setup_incomplete', code: 'setup_complete', message: 'setup is already finished' } }

  const call = (h: Harness, method: 'GET' | 'POST', url: string, cookie: string, payload?: Record<string, unknown>) =>
    h.app.inject({ method, url, headers, cookies: { haelan_session: cookie }, ...(payload ? { payload } : {}) })
  const replaceable = async (h: Harness) =>
    (await h.app.inject({ method: 'GET', url: '/api/setup/state' })).json().googleClientReplaceable

  async function phoneOnly(h: Harness): Promise<string> {
    const created = await h.app.inject({
      method: 'POST', url: '/api/setup/account', headers,
      payload: { username: 'robin', password: 'a good long password', displayName: 'Robin', timezone: 'Europe/Amsterdam' },
    })
    const cookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
    const chosen = await call(h, 'POST', '/api/setup/sources', cookie, { google: false, phone: true, baseUrl: 'http://192.168.1.20:4235' })
    expect(chosen.json()).toEqual({ step: 'done' })
    return cookie
  }

  it('opens only the reading of the address where somebody has Google', async () => {
    harness = await withServer()
    await harness.connectPerson()
    const cookie = await harness.signIn()
    const read = await call(harness, 'GET', '/api/setup/address?origin=https://haelan.example.com', cookie)
    expect(read.statusCode).toBe(200)
    expect(read.json()).toMatchObject({ stored: 'http://localhost:4235', registrable: true })

    const before = harness.app.haelan.stores.settings.get()
    const writes = [
      { url: '/api/setup/address', payload: { baseUrl: 'https://haelan.example.com' } },
      { url: '/%61pi/setup/address', payload: { baseUrl: 'https://haelan.example.com' } },
      { url: '/api/setup/google-client', payload: { ...CLIENT, baseUrl: 'https://haelan.example.com' } },
      { url: '/api/setup/sources', payload: { google: false, phone: true, baseUrl: 'https://haelan.example.com' } },
      { url: '/api/setup/finish', payload: {} },
    ]
    for (const { url, payload } of writes) {
      const response = await call(harness, 'POST', url, cookie, payload)
      expect(response.statusCode, url).toBe(409)
      expect(response.json(), url).toEqual(shut)
    }
    expect((await call(harness, 'GET', '/api/setup/scopes', cookie)).statusCode).toBe(409)
    expect(harness.app.haelan.stores.settings.get()).toEqual(before)
    expect(harness.app.haelan.stores.credentials.getClient()?.clientId).toBe('id.apps.googleusercontent.com')
    expect(await replaceable(harness)).toBe(false)
  })

  it('still wants a session for the address', async () => {
    harness = await withServer()
    await harness.connectPerson()
    expect((await harness.app.inject({ method: 'GET', url: '/api/setup/address' })).statusCode).toBe(401)
  })

  it('takes a Google key where nobody has Google, and nothing else', async () => {
    harness = await withServer()
    const cookie = await phoneOnly(harness)
    expect(await replaceable(harness)).toBe(true)
    expect((await call(harness, 'GET', '/api/setup/scopes', cookie)).statusCode).toBe(200)
    expect((await call(harness, 'GET', '/api/setup/address', cookie)).json().stored).toBe('http://192.168.1.20:4235')
    for (const [url, payload] of [
      ['/api/setup/sources', { google: true, phone: true, baseUrl: 'https://haelan.example.com' }],
      ['/api/setup/finish', {}],
      ['/api/setup/address', { baseUrl: 'https://haelan.example.com' }],
    ] as const) {
      const response = await call(harness, 'POST', url, cookie, payload)
      expect(response.statusCode, url).toBe(409)
      expect(response.json(), url).toEqual(shut)
    }
    expect(harness.app.haelan.stores.settings.get()?.baseUrl).toBe('http://192.168.1.20:4235')

    // The key brings the address it was made for along, since the stored one is no use to Google.
    const saved = await call(harness, 'POST', '/api/setup/google-client', cookie, { ...CLIENT, baseUrl: 'https://haelan.example.com' })
    expect(saved.statusCode).toBe(200)
    expect(saved.json()).toEqual({ step: 'done' })
    expect(harness.app.haelan.stores.settings.get()?.baseUrl).toBe('https://haelan.example.com')
    // A key pasted wrong can be replaced until somebody has connected with it.
    expect(await replaceable(harness)).toBe(true)
  })

  // A revoked grant comes back through the key it was given to, so it keeps the door shut too.
  it('takes no other key while the only connection is a revoked one', async () => {
    harness = await withServer()
    await harness.connectPerson()
    harness.app.haelan.stores.credentials.markRevoked('p1', harness.clock.nowMs)
    const cookie = await harness.signIn()
    expect(await replaceable(harness)).toBe(false)
    expect((await call(harness, 'POST', '/api/setup/google-client', cookie, CLIENT)).statusCode).toBe(409)
  })

  it('says a key can be stored for as long as setup is unfinished', async () => {
    harness = await withServer()
    const created = await harness.app.inject({
      method: 'POST', url: '/api/setup/account', headers,
      payload: { username: 'robin', password: 'a good long password', displayName: 'Robin', timezone: 'Europe/Amsterdam' },
    })
    const cookie = created.cookies.find((c) => c.name === 'haelan_session')!.value
    expect(await replaceable(harness)).toBe(true)
    await call(harness, 'POST', '/api/setup/sources', cookie, { google: true, phone: false, baseUrl: 'http://localhost:4235' })
    await call(harness, 'POST', '/api/setup/google-client', cookie, CLIENT)
    expect((await harness.app.inject({ method: 'GET', url: '/api/setup/state' })).json())
      .toEqual({ step: 'consent', companionMode: false, googleClientConfigured: true, googleClientReplaceable: true })
  })
})
