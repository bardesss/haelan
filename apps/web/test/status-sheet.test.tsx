// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { StatusSheet } from '../src/components/StatusSheet.js'
import { useStatusPanelState } from '../src/components/useStatusPanelState.js'
import { navigate } from '../src/router.js'
import { statusKey } from '../src/data/useStatusPanel.js'
import type { StatusPanel } from '../src/data/useStatusPanel.js'
import { atRest } from './flush.js'

/** The status panel on a phone: the same state as the rail's icon, in a sheet of its own. */

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true,
  credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}
const DATA_KEY = queryKeys.resource(PERSON.personId, 'series', { metric: 'steps' })

function panel(over: Partial<StatusPanel> = {}, running = false): StatusPanel {
  return {
    connections: [{
      kind: 'google', lastDeliveryAtMs: Date.now() - 60_000, problem: 'missing_permission', devices: [], failures: [],
      missingPermission: { dataTypes: ['electrocardiogram'], scopes: ['https://www.googleapis.com/auth/googlehealth.ecg.readonly'] },
    }],
    sync: { running, lastFinishedAtMs: Date.now() - 60_000, lastRowsWritten: 12, lastFailed: 0, cooldownRemainingMs: 0 },
    problems: 1,
    hiddenDevices: 0,
    ...over,
  }
}

function Host() {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const status = useStatusPanelState(open)
  return (
    <>
      <button ref={opener} data-testid="opener" onClick={() => setOpen(true)}>
        {JSON.stringify([status.loaded, status.state, status.problems, status.problemsText])}
      </button>
      <StatusSheet open={open} onClose={() => setOpen(false)} content={status.content} returnFocusTo={opener} />
    </>
  )
}

let container: HTMLDivElement
let root: Root
let client: QueryClient
let server: StatusPanel
const realShowModal = HTMLDialogElement.prototype.showModal
const realClose = HTMLDialogElement.prototype.close

beforeEach(() => {
  // happy-dom has no dialog implementation; these move the open attribute the way a browser does.
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  server = panel()
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => new Response(
    JSON.stringify(String(input) === '/api/status' ? server : {}),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )))
  window.history.replaceState(null, '', '/settings')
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

function mount(status: StatusPanel | undefined): void {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  if (status !== undefined) client.setQueryData(statusKey(PERSON.personId), status)
  client.setQueryData(DATA_KEY, { points: [] })
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng="en"><Host /></I18nProvider></QueryClientProvider>)
  })
}
const opener = () => container.querySelector<HTMLButtonElement>('[data-testid="opener"]')!
const sheet = () => container.querySelector<HTMLDialogElement>('dialog.status-sheet')!
const isOpen = () => sheet().hasAttribute('open')
const press = (el: HTMLElement) => act(() => { el.click() })
const told = () => JSON.parse(opener().textContent!) as unknown[]

describe('the status sheet', () => {
  it('opens as a modal with the connections in it, and holds nothing while shut', () => {
    mount(panel())
    expect(isOpen()).toBe(false)
    expect(sheet().querySelector('.status-connection')).toBeNull()
    press(opener())
    expect(isOpen()).toBe(true)
    expect(sheet().querySelectorAll('.status-connection')).toHaveLength(1)
  })

  it.each([
    ['its close button', () => press(sheet().querySelector<HTMLElement>('[data-testid="status-sheet-close"]')!)],
    ['the backdrop', () => act(() => { sheet().dispatchEvent(new MouseEvent('click', { bubbles: true })) })],
    // What Escape or an Android back gesture does: the dialog closes itself and only says so.
    ['the browser', () => act(() => { sheet().close() })],
  ])('closes by %s and gives focus back', (_name, close) => {
    mount(panel())
    press(opener())
    close()
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(opener())
  })

  it('says the status could not be read, rather than nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    mount(undefined)
    await atRest(client)
    press(opener())
    expect(sheet().textContent).toContain('Could not load')
  })

  it('stays open on a press inside it that is not a link', () => {
    mount(panel())
    press(opener())
    press(sheet().querySelector<HTMLElement>('.status-connection')!)
    expect(isOpen()).toBe(true)
  })

  it('closes when the route changes', () => {
    mount(panel())
    press(opener())
    act(() => { navigate('/sleep') })
    expect(isOpen()).toBe(false)
  })

  it('closes when its link is followed, even with the route unchanged', () => {
    mount(panel())
    press(opener())
    press(sheet().querySelector<HTMLElement>('.status-permission a')!)
    expect(window.location.pathname + window.location.hash).toBe('/settings#google')
    expect(isOpen()).toBe(false)
  })

  it('takes no focus when it is mounted shut', () => {
    mount(panel())
    expect(document.activeElement).toBe(document.body)
  })
})

describe('the state both layouts read', () => {
  it('claims nothing before the first answer', () => {
    mount(undefined)
    expect(told()).toEqual([false, '', 0, null])
  })

  it('counts the problems, also while a sync runs', () => {
    mount(panel({}, true))
    expect(told()).toEqual([true, 'syncing', 1, '1 problem'])
  })

  it('has no problem to tell of when there is none', () => {
    mount(panel({ problems: 0 }))
    expect(told()[3]).toBeNull()
  })

  it('refreshes the data when a run ends, with the sheet shut', async () => {
    mount(panel({}, true))
    expect(client.getQueryState(DATA_KEY)!.isInvalidated).toBe(false)
    server = panel()
    act(() => { client.setQueryData(statusKey(PERSON.personId), server) })
    await atRest(client)
    expect(client.getQueryState(DATA_KEY)!.isInvalidated).toBe(true)
  })
})
