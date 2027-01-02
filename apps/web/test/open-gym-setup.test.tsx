// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { ConnectedApps } from '../src/pages/settings/ConnectedApps.js'
import { connectorTokensKey } from '../src/data/useConnectorTokens.js'
import type { ConnectorTokenRow } from '../src/data/useConnectorTokens.js'
import { flush } from './flush.js'

const NOW = 1_770_000_000_000
const SECRET = 'hcon_a-secret-for-the-adapter'
const TOKEN: ConnectorTokenRow = {
  id: 't1', label: 'the home server', sourceName: 'openGym', createdAtMs: NOW, expiresAtMs: NOW + 90 * 86_400_000,
  lastUsedAtMs: null, revokedAtMs: null, revokedReason: null,
}
const SESSION: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Lisbon', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true, credentialsUnreadable: false,
  baseUrl: 'https://haelan.example.com',
}

let container: HTMLDivElement
let root: Root
let listed: ConnectorTokenRow[]
let sent: { method: string, url: string, body: unknown }[]

beforeEach(() => {
  vi.setSystemTime(NOW)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  sent = []
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method === 'GET') return json({ tokens: listed })
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { label: string, sourceName: string } : undefined
    sent.push({ method, url: String(input), body })
    if (method === 'DELETE') {
      listed = listed.map((row) => (String(input).endsWith(`/${row.id}`) ? { ...row, revokedAtMs: NOW, revokedReason: 'manual' } : row))
      return new Response(null, { status: 204 })
    }
    const token = { ...TOKEN, id: 'new', label: body!.label, sourceName: body!.sourceName }
    listed = [...listed, token]
    return json({ token, secret: SECRET }, 201)
  }))
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function mount({ tokens = [] as ConnectorTokenRow[], baseUrl = SESSION.baseUrl, lng = 'en' } = {}): QueryClient {
  listed = tokens
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(connectorTokensKey('p1'), { tokens })
  client.setQueryData(queryKeys.session(), { ...SESSION, baseUrl })
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}><ConnectedApps /></I18nProvider></QueryClientProvider>)
  })
  return client
}

const text = (): string => container.textContent ?? ''
const setup = (): HTMLElement => container.querySelector('.app-setup')!
const buttonSaying = (label: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label)
const press = (label: string): void => { act(() => { buttonSaying(label)!.click() }) }
const files = (): string[] => [...setup().querySelectorAll('pre')].map((pre) => pre.textContent ?? '')

async function make(client: QueryClient, address = 'https://gym.example.com/'): Promise<void> {
  const input = setup().querySelector('input')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, address)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
  act(() => { setup().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  await flush(client, () => container.innerHTML)
}

describe('setting up openGym on /settings/apps', () => {
  it('makes a token for openGym and fills in both files', async () => {
    const client = mount()
    expect(setup().querySelector('ol')).toBeNull()
    press('Set up openGym')
    expect(files()).toEqual([])
    await make(client)
    expect(sent).toEqual([{
      method: 'POST', url: '/api/profile/connector-tokens', body: { label: 'openGym adapter', sourceName: 'openGym', days: 90 },
    }])
    const [compose, env] = files()
    expect(compose).toContain('OPENGYM_URL: https://gym.example.com\n')
    expect(compose).toContain('HAELAN_URL: https://haelan.example.com\n')
    expect(compose).toContain('TZ: Europe/Lisbon\n')
    expect(compose).not.toContain(SECRET)
    expect(env).toBe(`OPENGYM_TOKEN=\nHAELAN_TOKEN=${SECRET}\n`)
    expect(document.activeElement?.textContent).toContain('Save both files in one new folder')
  })

  it('makes no token for an address the adapter cannot use', async () => {
    mount()
    press('Set up openGym')
    act(() => { setup().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(setup().querySelector('[role="alert"]')!.textContent).toContain('starts with http:// or https://')
    expect(sent).toEqual([])
  })

  it('says why no token was made', async () => {
    const client = mount()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { kind: 'config', code: 'config', message: 'not now' } }), { status: 400, headers: { 'content-type': 'application/json' } })))
    press('Set up openGym')
    await make(client)
    expect(setup().querySelector('[role="alert"]')!.textContent).toBe('That token was not created: not now')
    expect(files()).toEqual([])
  })

  it('waits for the adapter, and says when it used the token', async () => {
    const client = mount()
    press('Set up openGym')
    await make(client)
    const status = (): string | null => setup().querySelector('[role="status"]')!.textContent
    expect(status()).toBe('Waiting for the adapter…')
    const waiting = client.getQueryCache().find({ queryKey: connectorTokensKey('p1') })!
    const intervals = (): unknown[] => waiting.observers.map((observer) => observer.options.refetchInterval)
    expect(intervals()).toContain(5000)

    listed = listed.map((row) => ({ ...row, lastUsedAtMs: NOW }))
    await act(async () => { await client.refetchQueries({ queryKey: connectorTokensKey('p1') }) })
    await flush(client, () => container.innerHTML)
    expect(status()).toBe('The adapter is connected. Your workouts are on their way.')
    expect(intervals()).not.toContain(5000)
    expect(text()).not.toContain('docker compose logs')
  })

  it.each(['I have copied it', 'Close'])('leaves the token nowhere after %s', async (button) => {
    const client = mount()
    press('Set up openGym')
    await make(client)
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state))).not.toContain(SECRET)
    press(button)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(container.innerHTML).not.toContain(SECRET)
    expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state))).not.toContain(SECRET)
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href])).not.toContain(SECRET)
    expect(document.activeElement).toBe(buttonSaying('Set up again'))
  })

  it('puts the files away when their token is revoked', async () => {
    const client = mount()
    press('Set up openGym')
    await make(client)
    press('Revoke')
    press('Revoke')
    await flush(client, () => container.innerHTML)
    expect(container.innerHTML).not.toContain(SECRET)
    expect(setup().querySelector('form')).not.toBeNull()
  })

  it.each([
    ['a working token', TOKEN, 'Set up again'],
    ['an ended token', { ...TOKEN, expiresAtMs: NOW - 1 }, 'Set up openGym'],
    ['the token of another app', { ...TOKEN, sourceName: 'My gym app' }, 'Set up openGym'],
  ])('with %s the button says so', (_name, token, label) => {
    mount({ tokens: [token] })
    expect(setup().querySelector('button')!.textContent).toBe(label)
  })

  it('offers no steps while this server has no address', () => {
    mount({ baseUrl: '' })
    press('Set up openGym')
    expect(setup().textContent).toContain('This server has no address yet.')
    expect(setup().querySelector('form')).toBeNull()
  })

  it.each([
    ['en', 'Set up openGym', 'The adapter cannot reach that from its container.'],
    ['nl', 'openGym instellen', 'De adapter kan dat vanuit zijn container niet bereiken.'],
  ])('warns when haelan is on localhost (%s)', (lng, button, warning) => {
    mount({ baseUrl: 'http://localhost:4235', lng })
    press(button)
    expect(setup().querySelector('.app-setup-warning')!.textContent).toContain(warning)
  })

  it('warns when openGym is on localhost', async () => {
    const client = mount()
    press('Set up openGym')
    await make(client, 'http://localhost:8080')
    expect(setup().querySelector('.app-setup-warning')!.textContent).toContain('cannot reach http://localhost:8080')
  })
})
