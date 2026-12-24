// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { GooglePermissions } from '../src/auth/GooglePermissions.js'
import { statusKey } from '../src/data/useStatusPanel.js'
import type { StatusConnection, StatusPanel } from '../src/data/useStatusPanel.js'
import { dataTypesKey } from '../src/data/useDataTypes.js'

const ECG = 'https://www.googleapis.com/auth/googlehealth.ecg.readonly'
const IRN = 'https://www.googleapis.com/auth/googlehealth.irn.readonly'
const MISSING = { dataTypes: ['electrocardiogram', 'irregular-rhythm-notification'], scopes: [ECG, IRN] }

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true,
  birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: window.location.origin,
}

let container: HTMLDivElement
let root: Root
const realFetch = globalThis.fetch

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  window.history.replaceState(null, '', '/account')
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  globalThis.fetch = realFetch
  window.history.replaceState(null, '', '/')
})

function mount({ missing = MISSING, session = {}, lng = 'en', connection = {} }: {
  missing?: StatusConnection['missingPermission'], session?: Partial<Session>, lng?: 'en' | 'nl', connection?: Partial<StatusConnection>
} = {}): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), { ...PERSON, ...session })
  client.setQueryData(dataTypesKey('p1'), { items: [
    { id: 'steps', tier: 'intraday', excluded: true },
    { id: 'electrocardiogram', tier: 'daily', excluded: false },
    { id: 'irregular-rhythm-notification', tier: 'daily', excluded: false },
  ] })
  const status: StatusPanel = {
    connections: [{ kind: 'google', lastDeliveryAtMs: 1, problem: missing ? 'missing_permission' : null, devices: [], failures: [], missingPermission: missing, ...connection }],
    sync: { running: false, lastFinishedAtMs: 1, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 },
    problems: 1, hiddenDevices: 0,
  }
  client.setQueryData(statusKey('p1'), status)
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng={lng}><GooglePermissions /></I18nProvider>
      </QueryClientProvider>,
    )
  })
}
const text = () => container.textContent ?? ''
const consent = () => container.querySelector('a[href="/oauth/start"]')
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)

describe('the Google permission card', () => {
  it('renders nothing when no permission is missing', () => {
    mount({ missing: null })
    expect(text()).toBe('')
  })

  it('names what is missing, says what Google will show, and links to consent', () => {
    mount()
    expect([...container.querySelectorAll('.permission-types li')].map((li) => li.textContent)).toEqual(['ECG', 'Irregular rhythm notification'])
    expect(container.querySelectorAll('.permission-steps li')).toHaveLength(3)
    expect(consent()!.textContent).toBe('Give permission')
  })

  it('speaks Dutch', () => {
    mount({ lng: 'nl' })
    expect(consent()!.textContent).toBe('Toestemming geven')
    expect(text()).not.toMatch(/googlePermissions\./)
  })

  it('shows an admin the console steps with every missing scope to copy', () => {
    mount({ session: { isAdmin: true } })
    expect(container.querySelector('a[href="https://console.cloud.google.com/auth/scopes"]')).not.toBeNull()
    expect(container.querySelector('[data-copy-for]')!.getAttribute('data-copy-for')).toBe(`${ECG}\n${IRN}`)
  })

  it('sends a member to their admin instead, who is the one with the console', () => {
    mount()
    expect(container.querySelector('[data-copy-for]')).toBeNull()
    expect(text()).toContain('ask whoever set up haelan')
  })

  it('warns when Google cannot send this browser back', () => {
    mount({ session: { baseUrl: 'http://elsewhere:4235' } })
    expect(container.querySelector('.connect-warning')!.textContent).toContain('http://elsewhere:4235')
  })

  it('turns the missing types off without turning anything else back on', async () => {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) =>
      new Response(init?.method === 'PUT' ? String(init.body) : '{"items":[]}', { status: 200, headers: { 'content-type': 'application/json' } }))
    globalThis.fetch = fetchMock as unknown as typeof fetch
    mount()
    await act(async () => { button("Don't sync these")!.click() })
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(String(put[0])).toContain('/api/v1/p/p1/data-types')
    expect(JSON.parse(String(put[1]!.body))).toEqual({ excluded: ['steps', 'electrocardiogram', 'irregular-rhythm-notification'] })
    // The panel and this card read the status, so it has to be asked again.
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/status'))).toBe(true)
  })

  describe('after coming back from Google', () => {
    beforeEach(() => { window.history.replaceState(null, '', '/account?google=connected') })

    it('confirms that everything was granted', () => {
      mount({ missing: null })
      expect(container.querySelector('[role="status"]')!.textContent).toBe('Google is connected, with permission for everything you sync.')
      expect(consent()).toBeNull()
    })

    it('says which permission is still missing', () => {
      mount({ missing: { dataTypes: ['electrocardiogram'], scopes: [ECG] } })
      expect(container.querySelector('[role="status"]')!.textContent).toBe('Google is connected, but some permissions were not given.')
      expect(consent()).not.toBeNull()
    })

    it('does not confirm a connection that is broken', () => {
      mount({ missing: null, connection: { problem: 'revoked' } })
      expect(text()).toBe('')
    })
  })
})
