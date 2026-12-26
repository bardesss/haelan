// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Shell } from '../src/Shell.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'

const PERSON: Session = {
  personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true,
  credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  // What the page asks for stays unanswered: these cases are about the address alone.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

function open(address: string, lng = 'en'): void {
  window.history.replaceState(null, '', address)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  act(() => {
    root.render(
      <QueryClientProvider client={client}><I18nProvider lng={lng}><Shell /></I18nProvider></QueryClientProvider>,
    )
  })
}
const address = () => window.location.pathname + window.location.search
const title = () => container.querySelector('h1')?.textContent
const TITLE = 'This page does not exist'

describe('an address that does not exist', () => {
  it.each(['/bestaat-niet', '/sleep/night', '/settings/nothing', '/activity/a/b', '/invite'])(
    'says so on %s, offers the dashboard and marks no page', (from) => {
      open(from)
      const main = container.querySelector('main')!
      expect(title()).toBe(TITLE)
      expect(main.textContent).toContain('The address is wrong, or the page has moved.')
      const link = main.querySelector('a')!
      expect(link.getAttribute('href')).toBe('/')
      expect(link.textContent).toBe('Go to the dashboard')
      expect(container.querySelector('.rail')).not.toBeNull()
      expect(container.querySelector('.rail [aria-current="page"]')).toBeNull()
      expect(address()).toBe(from)
    })

  it('says it in Dutch', () => {
    open('/bestaat-niet', 'nl')
    expect(title()).toBe('Deze pagina bestaat niet')
    expect(container.querySelector('main')!.textContent).toContain('Het adres klopt niet, of de pagina is verhuisd.')
    expect(container.querySelector('main a')!.textContent).toBe('Naar het dashboard')
  })

  // Every shape the app itself, the Android app, the server and an old bookmark send people to.
  it.each(['/', '/?day=2026-09-02', '/sleep/night/2026-09-20', '/recovery', '/activity', '/activity/abc', '/activity/',
    '/records#steps', '/health?range=week&on=2026-09-06', '/weight?range=month&on=2026-09-06',
    '/settings?google=connected#google', '/notes', '/account'])('still opens %s', (from) => {
    open(from)
    expect(container.querySelector('main')).not.toBeNull()
    expect(title()).not.toBe(TITLE)
  })

  // Joining leaves the reader on the invite's own address with a session.
  it('takes somebody who just joined to the dashboard, and Back does not return to the invite', () => {
    window.history.replaceState(null, '', '/invite/token')
    const before = window.history.length
    open('/invite/token')
    expect(address()).toBe('/')
    expect(window.history.length).toBe(before)
    expect(title()).not.toBe(TITLE)
    expect(container.querySelector('.rail [aria-current="page"]')?.getAttribute('href')).toBe('/')
  })
})
