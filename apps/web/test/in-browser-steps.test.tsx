// @vitest-environment happy-dom
//
// What the Android app cannot do: sign in with Google, which it opens in a browser that is not
// signed in here, and save a file. Both cases each time, since the browser must keep its links.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { ControlRow } from '../src/components/ControlRow.js'
import { usePageControls } from '../src/controls/usePageControls.js'
import { exportPathFor } from '../src/data/pageShell.js'
import { sourceNamesKey } from '../src/data/useSourceNames.js'
import { leaveUnanswered } from './leaveUnanswered.js'
import { ADMIN, answers, openSettings } from './settingsPage.js'
import { DOMAIN, HERE, LAN, openSetup, server } from './setupPage.js'

const BROWSER = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'
const APP = `${BROWSER} HaelanAndroid/1.4.0`
const as = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)

beforeEach(() => { sessionStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

const line = (within: Element) => {
  const found = within.querySelector('.in-browser')
  return found && [found.querySelector('.label')!.textContent, found.querySelector('.copy-value')!.textContent]
}
const DEAD = 'a[href^="/oauth"], a[href^="/api"], a[download]'
const GOOGLE = 'Open this page in a browser to go to Google:'

describe('the row Google in Settings', () => {
  const missing = { dataTypes: ['electrocardiogram'], scopes: ['https://www.googleapis.com/auth/googlehealth.ecg.readonly'] }
  const status = (...connections: unknown[]) => ({ ...answers(), 'GET /api/status': { connections, sync: null, problems: 0, hiddenDevices: 0 } })
  const without = status({ kind: 'google', lastDeliveryAtMs: 1, problem: 'missing_permission', devices: [], failures: [], missingPermission: missing })

  it.each([['to connect', status()], ['to give permission', without]])('names the page %s', async (_why, at) => {
    as(APP)
    const page = await openSettings({ session: { baseUrl: `${DOMAIN}/` }, server: at })
    await page.open('Google')
    expect(line(page.body('Google'))).toEqual([GOOGLE, `${DOMAIN}/settings#google`])
    expect(page.container.querySelector(DEAD)).toBeNull()
    // It opens at the right address already.
    expect(page.container.querySelector('.connect-warning')).toBeNull()
    expect(page.buttons('Google')).toContain('Copy')
  })

  it('keeps the way to do without the data', async () => {
    as(APP)
    const page = await openSettings({ server: without })
    await page.open('Google')
    expect(page.buttons('Google')).toContain('Don\'t sync these')
    expect(page.body('Google').textContent).not.toMatch(/sends you back here|come back and give permission/)
  })

  it('says it in Dutch', async () => {
    as(APP)
    const page = await openSettings({ session: { baseUrl: DOMAIN }, server: status(), lng: 'nl' })
    await page.open('Google')
    expect(line(page.body('Google'))![0]).toBe('Open deze pagina in een browser om naar Google te gaan:')
  })

  it('says where an address of the computer itself opens', async () => {
    as(APP)
    const local = await openSettings({ session: { baseUrl: HERE }, server: status() })
    await local.open('Google')
    expect(local.body('Google').textContent).toContain('On the computer haelan runs on')
    const domain = await openSettings({ session: { baseUrl: DOMAIN }, server: status() })
    await domain.open('Google')
    expect(domain.body('Google').textContent).not.toContain('On the computer haelan runs on')
  })

  it.each([['to connect', status()], ['to give permission', without]])('has its button in a browser, %s', async (_why, at) => {
    as(BROWSER)
    const page = await openSettings({ session: { baseUrl: window.location.origin }, server: at })
    await page.open('Google')
    expect(page.body('Google').querySelector('a[href="/oauth/start"]')).not.toBeNull()
    expect(line(page.container)).toBeNull()
  })
})

describe('signing in with Google at setup', () => {
  const finished = (over: Parameters<typeof server>[1] = {}) => server('done', { ...over, state: { googleClientConfigured: true } })

  it.each([
    ['during setup', server('consent', { stored: DOMAIN }), '/setup/google', DOMAIN, `${DOMAIN}/setup/google?from=setup`],
    ['after it', finished({ stored: DOMAIN }), '/setup/google', DOMAIN, `${DOMAIN}/setup/google`],
    ['after Google said no', server('consent', { stored: DOMAIN }), '/setup/google?error=access_denied', DOMAIN, `${DOMAIN}/setup/google?from=setup`],
    ['at another address than the stored one', finished({ stored: DOMAIN }), '/setup/google', LAN, `${DOMAIN}/setup/google`],
    ['at another address that Google accepts too', finished({ stored: DOMAIN }), '/setup/google', HERE, `${DOMAIN}/setup/google`],
  ])('names the page %s', async (_when, at, path, origin, address) => {
    as(APP)
    const page = await openSetup(at, path, { origin })
    expect(line(page.container)).toEqual([GOOGLE, address])
    expect(page.container.querySelector(DEAD)).toBeNull()
    expect(page.container.querySelector('a[href^="http"]')).toBeNull()
    // It would read as the address above it, and it saves the one the app is on.
    expect(page.controls()).not.toContain('Use this address instead')
    expect(page.text()).not.toContain('sends you back here')
    expect(page.container.querySelector('.connect-warning')).toBeNull()
  })

  it('names none that Google refuses', async () => {
    as(APP)
    const page = await openSetup(finished({ stored: LAN }), '/setup/google')
    expect(line(page.container)).toBeNull()
    expect(page.text()).toContain(`Google does not accept ${LAN}`)
    await page.press(page.button('Use this address instead'))
    expect(line(page.container)).toEqual([GOOGLE, `${HERE}/setup/google`])
  })

  it('has its button in a browser', async () => {
    as(BROWSER)
    const page = await openSetup(finished(), '/setup/google')
    expect(page.link('Go to Google').getAttribute('href')).toBe('/oauth/start')
    expect(line(page.container)).toBeNull()
  })
})

describe('the last backup', () => {
  it.each([
    ['en', 'Backups', 'Open this page in a browser to download a backup:'],
    ['nl', 'Back-ups', 'Open deze pagina in een browser om een back-up te downloaden:'],
  ])('names the row in Settings, %s', async (lng, row, text) => {
    as(APP)
    const page = await openSettings({ lng })
    await page.open(row)
    expect(line(page.body(row))).toEqual([text, `${window.location.origin}/settings#backups`])
    expect(page.container.querySelector(DEAD)).toBeNull()
  })

  it('has nothing to say before the first one', async () => {
    as(APP)
    const at = answers()
    const maintenance = at['GET /api/settings/maintenance'] as object
    const page = await openSettings({ server: { ...at, 'GET /api/settings/maintenance': { ...maintenance, backups: [] } } })
    await page.open('Backups')
    expect(line(page.container)).toBeNull()
  })

  it('has its link in a browser', async () => {
    as(BROWSER)
    const page = await openSettings()
    await page.open('Backups')
    expect(page.body('Backups').querySelector('a[download]')).not.toBeNull()
    expect(line(page.container)).toBeNull()
  })
})

describe('the daily totals', () => {
  function Row() {
    const controls = usePageControls()
    return <ControlRow controls={controls} sources={['watch']} exportPath={exportPathFor('p1', ['steps'], 'sum', controls)} />
  }
  function open({ phone, at, lng = 'en' }: { phone: boolean, at: string, lng?: string }): HTMLElement {
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: phone, media, addEventListener: () => {}, removeEventListener: () => {} }))
    leaveUnanswered(['/api/sync/status', `/api/v1/p/${ADMIN.personId}/companion/cursors?platform=android`])
    window.history.replaceState(null, '', at)
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), ADMIN)
    client.setQueryData(sourceNamesKey(ADMIN.personId), { items: [] })
    onTestFinished(() => {
      act(() => { root.unmount() })
      container.remove()
      vi.unstubAllGlobals()
      window.localStorage.clear()
      window.history.replaceState(null, '', '/')
    })
    act(() => { root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}><Row /></I18nProvider></QueryClientProvider>) })
    return container
  }

  it.each([['on a phone', true], ['on a wide screen', false]])('names this page and its period, %s', (_where, phone) => {
    as(APP)
    const page = open({ phone, at: '/activity?range=week&on=2026-08-15&compare=year' })
    expect(line(page)).toEqual(['Open this page in a browser to download daily totals:',
      `${window.location.origin}/activity?range=week&on=2026-08-15&compare=year&source=all`])
    expect(page.querySelector(DEAD)).toBeNull()
  })

  it('writes out a period that only this browser remembers, and follows it', () => {
    as(APP)
    const page = open({ phone: false, at: '/activity?on=2026-08-15' })
    expect(line(page)![1]).toContain('range=month&') // the default, spelled out
    act(() => { page.querySelector<HTMLElement>('.segment[aria-keyshortcuts="5"]')!.click() })
    expect(line(page)![1]).toContain('range=year')
  })

  it('says it in Dutch', () => {
    as(APP)
    expect(line(open({ phone: true, at: '/activity', lng: 'nl' }))![0]).toBe('Open deze pagina in een browser om dagtotalen te downloaden:')
  })

  it.each([['on a phone', true], ['on a wide screen', false]])('has its link in a browser, %s', (_where, phone) => {
    as(BROWSER)
    const page = open({ phone, at: '/activity' })
    expect(page.querySelector('a[href*="/export?"]')).not.toBeNull()
    expect(line(page)).toBeNull()
  })
})
