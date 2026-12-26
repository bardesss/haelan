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
import { statusKey } from '../src/data/useStatusPanel.js'
import type { StatusPanel } from '../src/data/useStatusPanel.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'

/** The whole shell on a phone: the bar, More and the status sheet together. */

const PERSON: Session = {
  personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true,
  credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}
const DATA_KEY = queryKeys.resource(PERSON.personId, 'series', { metric: 'steps' })
const status = (running = false): StatusPanel => ({
  connections: [{ kind: 'google', lastDeliveryAtMs: Date.now() - 60_000, problem: null, devices: [], failures: [], missingPermission: null }],
  sync: { running, lastFinishedAtMs: Date.now() - 60_000, lastRowsWritten: 1, lastFailed: 0, cooldownRemainingMs: 0 },
  problems: 0,
  hiddenDevices: 0,
})

let container: HTMLDivElement
let root: Root
let client: QueryClient
let phone = true
let listeners = new Set<() => void>()
const realShowModal = HTMLDialogElement.prototype.showModal
const realClose = HTMLDialogElement.prototype.close

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  phone = true
  listeners = new Set()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return phone && query === PHONE_MEDIA_QUERY },
    media: query,
    addEventListener: (_type: string, listener: () => void) => { listeners.add(listener) },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener) },
  }))
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  HTMLDialogElement.prototype.showModal = realShowModal
  HTMLDialogElement.prototype.close = realClose
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

function open(address: string, panel = status()): void {
  window.history.replaceState(null, '', address)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  client.setQueryData(statusKey(PERSON.personId), panel)
  client.setQueryData(DATA_KEY, { points: [] })
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng="en"><Shell /></I18nProvider></QueryClientProvider>)
  })
}
const find = (selector: string) => container.querySelector<HTMLElement>(selector)
const press = (selector: string) => act(() => { find(selector)!.click() })

describe('the navigation on a phone', () => {
  it('is the bar, with no top bar and no rail', () => {
    open('/')
    expect(find('.bottom-bar')).not.toBeNull()
    expect(find('.top-bar')).toBeNull()
    expect(find('.rail')).toBeNull()
  })

  it.each([
    ['/sleep/night/2026-09-05', 'Sleep'], ['/activity/abc', 'Activity'],
    ['/settings/sync', 'More'], ['/body-age', 'More'],
  ])('on %s marks %s', (address, name) => {
    open(address)
    const marked = container.querySelectorAll('.bottom-bar [aria-current]')
    expect([...marked].map((el) => el.textContent)).toEqual([name])
  })

  it('marks nothing on an address that does not exist', () => {
    open('/bestaat-niet')
    expect(container.querySelectorAll('.bottom-bar [aria-current]')).toHaveLength(0)
  })

  it('opens the status from More, and gives focus back to More when it closes', () => {
    open('/')
    press('[data-testid="more-open"]')
    press('[data-testid="more-status"]')
    expect(find('dialog.more-dialog')!.hasAttribute('open')).toBe(false)
    expect(find('dialog.status-sheet')!.hasAttribute('open')).toBe(true)
    expect(find('dialog.status-sheet .status-connection')).not.toBeNull()
    press('[data-testid="status-sheet-close"]')
    expect(find('dialog.status-sheet')!.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(find('[data-testid="more-open"]'))
  })

  // One modal after the other: the sheet takes focus last, or More would take it back from under it.
  it('closes More before it opens the status', () => {
    open('/')
    press('[data-testid="more-open"]')
    const order: string[] = []
    const { showModal, close } = HTMLDialogElement.prototype
    HTMLDialogElement.prototype.showModal = function () { order.push(`open ${this.className}`); showModal.call(this) }
    HTMLDialogElement.prototype.close = function () { order.push(`close ${this.className}`); close.call(this) }
    press('[data-testid="more-status"]')
    expect(order).toEqual(['close more-dialog', 'open status-sheet'])
  })

  it('says signing out failed, and no longer once More has closed', async () => {
    open('/')
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))))
    press('[data-testid="more-open"]')
    press('[data-testid="more-sign-out"]')
    await vi.waitFor(() => { expect(find('.more-sheet [role="alert"]')).not.toBeNull() })
    expect(find('dialog.more-dialog')!.hasAttribute('open')).toBe(true)
    press('[data-testid="more-close"]')
    press('[data-testid="more-open"]')
    expect(find('.more-sheet [role="alert"]')).toBeNull()
  })

  it('refreshes the data when a sync ends, with everything shut', async () => {
    open('/', status(true))
    expect(client.getQueryState(DATA_KEY)!.isInvalidated).toBe(false)
    act(() => { client.setQueryData(statusKey(PERSON.personId), status()) })
    await vi.waitFor(() => { expect(client.getQueryState(DATA_KEY)!.isInvalidated).toBe(true) })
  })

  // A phone turned on its side. A modal left behind would keep the page from scrolling.
  it.each([
    ['More', ['[data-testid="more-open"]']],
    ['the status', ['[data-testid="more-open"]', '[data-testid="more-status"]']],
  ])('gives way to the rail when the window widens with %s open', (_name, presses) => {
    open('/')
    for (const selector of presses) press(selector)
    expect(container.querySelectorAll('dialog[open]')).toHaveLength(1)
    phone = false
    act(() => { for (const listener of [...listeners]) listener() })
    expect(find('.rail')).not.toBeNull()
    expect(find('.bottom-bar')).toBeNull()
    expect(container.querySelectorAll('dialog[open]')).toHaveLength(0)
  })
})
