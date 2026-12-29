// @vitest-environment happy-dom
//
// happy-dom for the moved addresses at the end, which are about the browser's own address and history.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Shell } from '../src/Shell.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { setBaseForTest } from '../src/router.js'
import type { Session } from '../src/auth/session.js'
import { Sidebar, RAIL_PATHS } from '../src/components/Sidebar.js'
import { ROUTES, NIGHT_ROUTE } from '../src/routes.js'
import { Dashboard } from '../src/pages/Dashboard.js'
import { Records } from '../src/pages/Records.js'
import { Activity } from '../src/pages/Activity.js'
import { Sleep } from '../src/pages/Sleep.js'
import { Recovery } from '../src/pages/Recovery.js'
import { BodyAge } from '../src/pages/BodyAge.js'
import { Health } from '../src/pages/Health.js'
import { Weight } from '../src/pages/Weight.js'
import { Nutrition } from '../src/pages/Nutrition.js'
import { Logbook } from '../src/pages/Logbook.js'
import { Settings } from '../src/pages/Settings.js'
import { SyncPage } from '../src/pages/settings/SyncPage.js'
import { SourcesPage } from '../src/pages/settings/SourcesPage.js'
import { CorrectionsPage } from '../src/pages/settings/CorrectionsPage.js'
import { AiPage } from '../src/pages/settings/AiPage.js'
import { AppsPage } from '../src/pages/settings/AppsPage.js'
import { WorkoutDetail } from '../src/pages/WorkoutDetail.js'
import { NightDetail } from '../src/pages/NightDetail.js'

describe('the navigation rail', () => {
  it('links to a real path rather than to a fragment, so a link can be opened in a new tab', () => {
    const html = renderToStaticMarkup(<Sidebar person="Robin" active="/sleep" onSignOut={() => {}} />)
    expect(html).toContain('href="/sleep"')
    expect(html).not.toContain('href="#sleep"')
  })

  it('marks the current page and only the current page', () => {
    const html = renderToStaticMarkup(<Sidebar person="Robin" active="/sleep" onSignOut={() => {}} />)
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
  })

  // A button, because what a press does is open a menu; rail-menu.test.tsx has what is in it.
  it('opens a menu from the name, and leads nowhere itself', () => {
    const html = renderToStaticMarkup(<Sidebar person="Robin" active="/settings" onSignOut={() => {}} />)
    expect(html).toMatch(/<button [^>]*class="rail-person"[^>]*aria-haspopup="menu"/)
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
  })

  it('shows the signed-in person rather than a hardcoded name', () => {
    expect(renderToStaticMarkup(<Sidebar person="Wilma" active="/" onSignOut={() => {}} />)).toContain('Wilma')
  })
})

describe('the route table', () => {
  // A parameterised route is by construction not a rail destination: the rail cannot link to
  // /activity/:sessionId without inventing a session id. So the comparison is against the routes
  // without a `rail` of their own, which is a rule rather than an exception list that would need editing
  // again the next time a detail page lands.
  it('agrees with the rail on exactly which unparameterised paths exist', () => {
    const railable = ROUTES.filter((r) => r.rail === undefined).map((r) => r.path)
    expect(new Set(RAIL_PATHS)).toEqual(new Set(railable))
  })

  // And the parameterised ones still mark a rail item, rather than leaving a reader on a page with
  // nothing in the rail highlighted: each names the rail path it belongs under.
  it('gives every route the rail cannot list a rail path that the rail actually has', () => {
    for (const route of ROUTES.filter((r) => r.path.includes(':') || r.rail !== undefined)) {
      expect(RAIL_PATHS, route.path).toContain(route.rail)
    }
  })

  it('has an entry for every page the design names', () => {
    expect(ROUTES.map((r) => r.path).sort()).toEqual(
      ['/', '/activity', '/activity/:sessionId', '/health', '/logbook', '/nutrition',
        '/records', '/recovery', '/body-age', '/settings', '/settings/sync', '/settings/sources', '/settings/corrections', '/settings/ai', '/settings/apps',
        '/sleep', NIGHT_ROUTE, '/weight'].sort(),
    )
  })

  // The gap the two tests above cannot see: both compare path sets, and Shell.tsx renders
  // whichever `.element` a matched path carries (`active.element`) rather than looking a
  // component up by name, so a path pointing at the wrong component passes both of them and the
  // whole rest of this suite, which mounts each page directly by importing it rather than by
  // walking the route table. That is exactly how the rail linked to nowhere for as long as it
  // did: nothing here pinned path to component, only path to path.
  //
  // `.type`, not a render: every one of these pages needs a session, a query client and often a
  // route to render at all, and this test is only asking which component a path resolves to, not
  // whether that component itself works (its own page test already covers that). `<Weight />`'s
  // own `.type` is the `Weight` function reference, the exact value Shell.tsx's `active.element`
  // carries at runtime, so comparing it here is the same check Shell.tsx's own render makes.
  //
  // Every path, not just `/weight`: `/nutrition` used to be pinned to Dashboard on purpose
  // (routes.tsx's own old comment said so, since it had no page of its own yet), so leaving it
  // out would have made this test silently correct about eight of nine paths and asserted nothing
  // about the ninth, which is the same "wrote a map that looks complete but resolves nothing"
  // wound the M3e review found the last time a map like this stayed partial. `/nutrition` and
  // `/logbook` (then `/notes`) both joined the resolved side across these two tasks, the same way `/weight` and
  // `/health` did in the tasks before them.
  it('resolves every path to the page component it names, not one that merely renders', () => {
    const byPath: Record<string, unknown> = {
      '/': Dashboard,
      '/records': Records,
      '/activity': Activity,
      '/sleep': Sleep,
      '/recovery': Recovery,
      '/body-age': BodyAge,
      '/health': Health,
      '/weight': Weight,
      '/nutrition': Nutrition,
      '/logbook': Logbook,
      '/settings': Settings,
      '/settings/sync': SyncPage,
      '/settings/sources': SourcesPage,
      '/settings/corrections': CorrectionsPage,
      '/settings/ai': AiPage,
      '/settings/apps': AppsPage,
      '/activity/:sessionId': WorkoutDetail,
      [NIGHT_ROUTE]: NightDetail,
    }
    for (const route of ROUTES) {
      const element = route.element as { type: unknown }
      expect(element.type, route.path).toBe(byPath[route.path])
    }
  })
})

describe('an address that moved', () => {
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
    setBaseForTest('')
    window.history.replaceState(null, '', '/')
  })

  function open(address: string, session: Partial<Session> = {}): void {
    window.history.replaceState(null, '', address)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), { ...PERSON, ...session })
    act(() => {
      root.render(
        <QueryClientProvider client={client}><I18nProvider lng="en"><Shell /></I18nProvider></QueryClientProvider>,
      )
    })
  }
  const address = () => window.location.pathname + window.location.search

  it('sends /notes on to /logbook, and Back does not return to it', () => {
    window.history.replaceState(null, '', '/notes')
    const before = window.history.length
    open('/notes')
    expect(address()).toBe('/logbook')
    expect(window.history.length).toBe(before)
  })

  it('sends /notes?range=month&on=2026-08-15 on without its query', () => {
    open('/notes?range=month&on=2026-08-15')
    expect(address()).toBe('/logbook')
  })

  it('does it under a base path as well', () => {
    setBaseForTest('/haelan/demo/')
    open('/haelan/demo/notes')
    expect(address()).toBe('/haelan/demo/logbook')
  })

  it('sends /account#sources on to /settings/sources, and Back does not return to it', () => {
    window.history.replaceState(null, '', '/account#sources')
    const before = window.history.length
    open('/account#sources')
    expect(address()).toBe('/settings/sources')
    expect(window.location.hash).toBe('')
    expect(window.history.length).toBe(before)
    expect(container.querySelector('h1')?.textContent).toBe('Sources')
    expect(container.querySelector('.rail [aria-current="page"]')?.textContent).toBe('Settings')
  })

  it('sends it on too when only the # changes on /account', () => {
    open('/account')
    act(() => {
      window.history.pushState(null, '', '/account#sources')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(address()).toBe('/settings/sources')
  })

  it.each([
    ['/account', '/settings'],
    ['/account#google', '/settings#google'],
    ['/account?google=connected#google', '/settings?google=connected#google'],
    ['/account?google=connected', '/settings?google=connected'],
    ['/account/#google', '/settings#google'],
    ['/account?google=connected#sources', '/settings/sources'],
  ])('sends %s on to %s with what stands after ? and #, for anyone, and Back does not return', (from, to) => {
    for (const isAdmin of [false, true]) {
      window.history.replaceState(null, '', from)
      const before = window.history.length
      open(from, { isAdmin })
      expect(address() + window.location.hash).toBe(to)
      expect(window.history.length).toBe(before)
      expect(container.querySelector('h1')?.textContent).toBe(to === '/settings/sources' ? 'Sources' : 'Settings')
      expect(container.querySelector('.rail [aria-current="page"]')?.textContent).toBe('Settings')
    }
  })

  it('keeps the # under a base path too', () => {
    setBaseForTest('/haelan/demo/')
    open('/haelan/demo/account?google=connected#google')
    expect(address() + window.location.hash).toBe('/haelan/demo/settings?google=connected#google')
  })

  // Google sends people back to the old address when the server is older than the page, or from a
  // consent screen that was open during the update.
  it.each(['/account?google=connected#google', '/settings?google=connected#google'])('opens the row Google for somebody back from Google at %s', async (from) => {
    vi.stubGlobal('fetch', vi.fn((input: unknown) => (String(input).endsWith('/api/status')
      ? Promise.resolve(new Response(JSON.stringify({
        connections: [{ kind: 'google', lastDeliveryAtMs: null, problem: null, devices: [], failures: [], missingPermission: null }],
        sync: null, problems: 0, hiddenDevices: 0,
      })))
      : new Promise(() => {}))))
    open(from)
    await act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((done) => { setTimeout(done, 0) }) })
    const row = container.querySelector('#google')!
    expect(row.querySelector('button')!.getAttribute('aria-expanded')).toBe('true')
    expect(row.querySelector('[role=status]')!.textContent).toBe('Google is connected, with permission for everything you sync.')
  })

  it('opens the row Google for "Fix this" in the status panel, on Settings itself too', async () => {
    const missing = { dataTypes: ['electrocardiogram'], scopes: ['https://www.googleapis.com/auth/googlehealth.ecg.readonly'] }
    vi.stubGlobal('fetch', vi.fn((input: unknown) => (String(input).endsWith('/api/status')
      ? Promise.resolve(new Response(JSON.stringify({
        connections: [{ kind: 'google', lastDeliveryAtMs: null, problem: 'missing_permission', devices: [], failures: [], missingPermission: missing }],
        sync: null, problems: 1, hiddenDevices: 0,
      })))
      : new Promise(() => {}))))
    const beat = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((done) => { setTimeout(done, 0) }) })
    open('/settings')
    await beat()
    const row = () => container.querySelector('#google button')!.getAttribute('aria-expanded')
    expect(row()).toBe('false')
    act(() => { container.querySelector<HTMLElement>('.status-button')!.click() })
    await beat()
    act(() => { document.querySelector<HTMLElement>('.status-permission a')!.click() })
    await beat()
    expect(address() + window.location.hash).toBe('/settings#google')
    expect(row()).toBe('true')
    expect(document.querySelector('.status-permission')).toBeNull()
  })

  it('marks Logbook in the rail and draws its icon', () => {
    open('/notes')
    const current = container.querySelector('.rail [aria-current="page"]')
    expect(current?.textContent).toBe('Logbook')
    expect(current?.querySelector('svg rect')).not.toBeNull()
  })
})
