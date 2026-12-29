// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider, initI18n } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { ConnectedApps } from '../src/pages/settings/ConnectedApps.js'
import { YourData } from '../src/pages/settings/YourData.js'
import { connectorTokensKey } from '../src/data/useConnectorTokens.js'
import type { ConnectorTokenRow } from '../src/data/useConnectorTokens.js'
import { flush } from './flush.js'
import { leaveUnanswered } from './leaveUnanswered.js'

const NOW = 1_770_000_000_000
const SECRET = 'hcon_a-secret-that-must-appear-exactly-once'
const TOKEN: ConnectorTokenRow = {
  id: 't1', label: 'the home server', sourceName: 'openGym', createdAtMs: NOW, expiresAtMs: NOW + 90 * 86_400_000,
  lastUsedAtMs: null, revokedAtMs: null, revokedReason: null,
}
const SESSION: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true, credentialsUnreadable: false,
  baseUrl: 'https://haelan.example.com',
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  // Whether a token still works is read off the clock.
  vi.setSystemTime(NOW)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function mount(tokens: ConnectorTokenRow[] | undefined, { session = SESSION, lng = 'en', page = <ConnectedApps /> } = {}): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  if (tokens !== undefined) client.setQueryData(connectorTokensKey(session.personId), { tokens })
  client.setQueryData(queryKeys.session(), session)
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}>{page}</I18nProvider></QueryClientProvider>)
  })
  return client
}

interface Sent { method: string, url: string, body: unknown }

/** A server that makes, lists and revokes. `spelled` is the source name it answers instead of the typed one. */
function serve({ rows = [], spelled }: { rows?: ConnectorTokenRow[], spelled?: string } = {}): Sent[] {
  let listed = rows
  const sent: Sent[] = []
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method === 'GET') return json({ tokens: listed })
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { label: string, sourceName: string } : undefined
    sent.push({ method, url: String(input), body })
    if (method === 'DELETE') {
      listed = listed.filter((row) => !String(input).endsWith(`/${row.id}`))
      return new Response(null, { status: 204 })
    }
    const token = { ...TOKEN, id: `n${sent.length}`, label: body!.label, sourceName: spelled ?? body!.sourceName }
    listed = [...listed, token]
    return json({ token, secret: SECRET }, 201)
  }))
  return sent
}

const refuse = (status: number, error: { kind: string, code: string, message: string }): void => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } })))
}

const text = (): string => container.textContent ?? ''
const buttonSaying = (label: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label)
const press = (label: string): void => { act(() => { buttonSaying(label)!.click() }) }
const field = (label: string): HTMLInputElement =>
  [...container.querySelectorAll('label')].find((one) => one.querySelector('.label')!.textContent === label)!.querySelector('input')!

// Through the native setter: React tracks its own, and onChange would not fire.
function type(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}

async function make(client: QueryClient, sourceName = 'openGym'): Promise<void> {
  press('Create token')
  type(field('Which app is this'), sourceName)
  type(field('What is this for'), 'the home server')
  act(() => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  await flush(client, () => container.innerHTML)
}

describe('the tokens on /settings/apps', () => {
  it.each([
    ['en', 'A token lets one app send workouts to this account. It cannot read anything.', 'No apps connected yet.'],
    ['nl', 'Met een token kan één app trainingen naar dit account sturen. De app kan er niets mee lezen.', 'Nog geen apps gekoppeld.'],
  ])('says what a token does, and that there is none yet (%s)', (lng, intro, empty) => {
    mount([], { lng })
    expect(text()).toContain(intro)
    expect(text()).toContain(empty)
  })

  it('sends the app, the label and the life', async () => {
    const sent = serve()
    const client = mount([])
    press('Create token')
    const select = container.querySelector('select')!
    expect([...select.options].map((o) => o.value)).toEqual(['30', '90', '365'])
    expect(select.value).toBe('90')
    press('Cancel')
    await make(client)
    expect(sent).toEqual([{
      method: 'POST', url: '/api/profile/connector-tokens', body: { label: 'the home server', sourceName: 'openGym', days: 90 },
    }])
  })

  it('shows the secret once beside the address, and it is gone for good once dismissed', async () => {
    serve()
    const client = mount([])
    await make(client)
    const code = [...container.querySelectorAll('code')].map((el) => el.textContent)
    expect(code).toEqual(['https://haelan.example.com/api/connect/v1', SECRET])
    // It takes the button's place, so a second token cannot push the first away before it was copied.
    expect(buttonSaying('Create token')).toBeUndefined()
    expect(document.activeElement).toBe(container.querySelector('.invite-link-panel'))

    press('I have copied it')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(container.innerHTML).not.toContain(SECRET)
    expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state))).not.toContain(SECRET)
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state))).not.toContain(SECRET)
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href])).not.toContain(SECRET)
    expect(document.activeElement).toBe(buttonSaying('Create token'))
  })

  it('never writes the secret to the query cache, also while it is on screen', async () => {
    serve()
    const client = mount([])
    await make(client)
    expect(text()).toContain(SECRET)
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state))).not.toContain(SECRET)
  })

  it('says there is no address yet instead of showing half of one', async () => {
    serve()
    const client = mount([], { session: { ...SESSION, baseUrl: '' } })
    await make(client)
    expect([...container.querySelectorAll('code')].map((el) => el.textContent)).toEqual([SECRET])
    expect(text()).toContain('This server has no address yet.')
  })

  // Only an admin has that page, and most people who read this are not one.
  it.each([
    ['en', 'An admin of this server can set it in Settings, This server, Address.'],
    ['nl', 'Een beheerder van deze server kan het instellen bij Instellingen, Deze server, Adres.'],
  ])('says who can set the address (%s)', (lng, who) => {
    const say = initI18n(lng).t
    expect(say('settings.apps.addressUnset')).toContain(who)
    expect(say('settings.mcp.endpointUnset')).toContain(who)
  })

  it('shows the name the server answered, which can be spelled as an earlier token has it', async () => {
    serve({ spelled: 'openGym' })
    const client = mount([])
    await make(client, 'OPENGYM')
    expect(container.querySelector('.mcp-token')!.textContent).toContain('Source: openGym')
    expect(text()).not.toContain('OPENGYM')
  })

  it.each([
    ['en', "Use 1 to 40 letters, digits, spaces, dots, dashes or underscores for the app's name."],
    ['nl', 'Gebruik voor de naam van de app 1 tot 40 letters, cijfers, spaties, punten, streepjes of lage streepjes.'],
  ])('says at the form why a name was refused, and keeps what was typed (%s)', async (lng, reason) => {
    refuse(400, { kind: 'config', code: 'source_name_invalid', message: 'a source name has 1 to 40 letters' })
    const client = mount([], { lng })
    press(lng === 'en' ? 'Create token' : 'Token aanmaken')
    const input = container.querySelector('input')!
    type(input, 'a:b')
    act(() => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await flush(client, () => container.innerHTML)
    expect(container.querySelector('form [role="alert"]')!.textContent).toBe(reason)
    expect(input.value).toBe('a:b')
  })

  it("gives the server's own words for a refusal this app has no words for", async () => {
    refuse(400, { kind: 'config', code: 'config', message: 'a token lasts 30, 90, 365 days, not 7' })
    const client = mount([])
    await make(client)
    expect(container.querySelector('form [role="alert"]')!.textContent).toBe('That token was not created: a token lasts 30, 90, 365 days, not 7')
  })

  it('asks before it revokes, and then the token no longer works', async () => {
    const sent = serve({ rows: [TOKEN] })
    const client = mount([TOKEN])
    press('Revoke')
    expect(text()).toContain('Revoke this token?')
    expect(text()).toContain('The app can no longer send anything. Workouts it already sent stay.')
    expect(document.activeElement).toBe(buttonSaying('Cancel'))
    expect(buttonSaying('Revoke')!.getAttribute('aria-label')).toBe('Revoke the home server')
    expect(sent).toEqual([])

    press('Revoke')
    await flush(client, () => container.innerHTML)
    expect(sent.map(({ method, url }) => [method, url])).toEqual([['DELETE', '/api/profile/connector-tokens/t1']])
    expect(container.querySelector('[role="status"]')!.textContent).toBe('the home server no longer works.')
    expect(document.activeElement).toBe(buttonSaying('Create token'))
  })

  it('sends nothing on Cancel, and puts the focus back on Revoke', () => {
    const sent = serve({ rows: [TOKEN] })
    mount([TOKEN])
    press('Revoke')
    press('Cancel')
    expect(text()).not.toContain('Revoke this token?')
    expect(document.activeElement).toBe(buttonSaying('Revoke'))
    expect(sent).toEqual([])
  })

  it('takes a revoked token off the list also when the list cannot be read again', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init?: RequestInit) => (init?.method === 'DELETE'
      ? new Response(null, { status: 204 }) : new Response('{}', { status: 500 }))))
    const client = mount([TOKEN])
    press('Revoke')
    press('Revoke')
    await flush(client, () => container.innerHTML)
    expect(buttonSaying('Revoke')).toBeUndefined()
    expect(text()).toContain('None of your tokens work any more, so no app can send anything.')
  })

  it('puts the secret away when the token it belongs to is revoked', async () => {
    serve()
    const client = mount([])
    await make(client)
    expect(text()).toContain(SECRET)
    press('Revoke')
    press('Revoke')
    await flush(client, () => container.innerHTML)
    expect(text()).not.toContain(SECRET)
    expect(document.activeElement).toBe(buttonSaying('Create token'))
  })

  it('keeps ended tokens behind a button, with the reason and without Revoke', () => {
    mount([
      { ...TOKEN, revokedAtMs: NOW, revokedReason: 'password_changed' },
      { ...TOKEN, id: 't2', label: 'the old phone', expiresAtMs: NOW - 1000 },
    ])
    expect(text()).not.toContain('the home server')
    press('Show ended tokens')
    const rows = [...container.querySelectorAll('.mcp-token')].map((row) => row.textContent)
    expect(rows[0]).toMatch(/^the home server.*Source: openGym.*Revoked .+, when your password was changed/)
    expect(rows[1]).toMatch(/^the old phone.*Expired /)
    expect(buttonSaying('Revoke')).toBeUndefined()
  })

  it('takes the focus into the form and back, and Cancel throws away what was typed', () => {
    mount([])
    press('Create token')
    expect(document.activeElement).toBe(field('Which app is this'))
    type(field('Which app is this'), 'openGym')
    type(field('What is this for'), 'the home server')
    press('Cancel')
    expect(document.activeElement).toBe(buttonSaying('Create token'))
    press('Create token')
    expect([field('Which app is this').value, field('What is this for').value]).toEqual(['', ''])
  })

  it('offers Try again when the list cannot be read, and shows it once it can', async () => {
    refuse(500, { kind: 'internal', code: 'internal_error', message: 'no' })
    const client = mount(undefined)
    await flush(client, () => container.innerHTML)
    expect(text()).not.toContain('No apps connected yet.')
    serve({ rows: [TOKEN] })
    press('Try again')
    await flush(client, () => container.innerHTML)
    expect(text()).toContain('the home server')
  })

  it("does not show the previous person's tokens to the person now signed in", async () => {
    serve({ rows: [TOKEN] })
    const client = mount(undefined)
    client.setQueryData(connectorTokensKey('p2'), { tokens: [{ ...TOKEN, id: 't2', label: 'their phone' }] })
    await flush(client, () => container.innerHTML)
    expect(text()).toContain('the home server')
    expect(text()).not.toContain('their phone')
  })
})

describe('the row on Settings', () => {
  it.each([['en', 'Connected apps', 'Off'], ['nl', 'Gekoppelde apps', 'Uit']])('is off without tokens (%s)', (lng, name, value) => {
    leaveUnanswered([
      '/api/v1/p/p1/data-types', '/api/v1/p/p1/sources', '/api/v1/p/p1/source-priority', '/api/v1/p/p1/overrides',
      '/api/profile/mcp-tokens', '/api/status',
    ])
    mount([], { lng, page: <YourData /> })
    const row = [...container.querySelectorAll('.setting-row')].at(-1)!
    expect(row.querySelector('.setting-row-name')!.textContent).toBe(name)
    expect(row.querySelector('.setting-row-value')!.textContent).toBe(value)
    expect(row.querySelector('a')!.getAttribute('href')).toBe('/settings/apps')
  })
})
