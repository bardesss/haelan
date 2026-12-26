// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { SourceNames } from '../src/pages/settings/SourceNames.js'
import { sourceActivityKey } from '../src/data/useSourceNames.js'
import type { NamedSourceWithActivity } from '../src/data/useSourceNames.js'
import { sourcePriorityKey } from '../src/data/useSourcePriority.js'
import type { PriorityBody } from '../src/data/useSourcePriority.js'
import { flush } from './flush.js'

const NOW = Date.UTC(2026, 1, 2, 12)
const SESSION: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true,
  credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

let container: HTMLDivElement
let root: Root
let client: QueryClient

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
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

const src = (id: string, over: Partial<NamedSourceWithActivity> = {}): NamedSourceWithActivity => ({
  id, externalId: id, displayName: `Provider ${id}`, alias: null, name: id, kind: 'device', createdAtMs: 0,
  lastReportedDate: '2026-02-01', reportingDates: 30, medianGapDays: 1, status: 'reporting', reportingNow: true,
  continuedElsewhere: false, panelChoice: null, ...over,
})
const orderOf = (ids: string[], configured = false): PriorityBody =>
  ({ configured, order: ids.map((sourceId) => ({ sourceId, configured })) })

interface Sent { method: string, path: string, body: unknown }

/** Answers the way the server does, so what a write's own refetch brings back is the new state. */
function mount(items: NamedSourceWithActivity[], options: {
  order?: PriorityBody | 'fails', refuse?: { status: number, message: string }, hold?: boolean, lng?: string,
  /** Every read after the first answer fails. */
  readsFail?: boolean,
} = {}): Sent[] {
  let sources = items
  let priority = options.order === 'fails' ? null : options.order ?? orderOf(items.map((s) => s.id))
  const sent: Sent[] = []
  const json = (status: number, payload: unknown) =>
    new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const method = init?.method ?? 'GET'
    if (method === 'GET') {
      if (options.readsFail) return json(500, {})
      if (path.includes('/source-priority')) return priority === null ? json(500, {}) : json(200, priority)
      return json(200, path.includes('/sources') ? { items: sources } : {})
    }
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined
    sent.push({ method, path, body })
    if (options.hold) return new Promise<Response>(() => {})
    if (options.refuse) return json(options.refuse.status, { error: { kind: 'config', message: options.refuse.message } })
    if (path.endsWith('/source-priority')) {
      const ids = body!['sourceIds'] as string[]
      priority = ids.length === 0 ? orderOf(items.map((s) => s.id)) : orderOf(ids, true)
      return json(200, priority)
    }
    const id = /\/sources\/([^/]+)\//.exec(path)![1]
    const change = path.endsWith('/panel')
      ? { panelChoice: method === 'DELETE' ? null : body!['visible'] as boolean }
      : { alias: method === 'DELETE' ? null : body!['alias'] as string }
    sources = sources.map((s) => (s.id === id ? { ...s, ...change } : s))
    return json(200, {})
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), SESSION)
  client.setQueryData(sourceActivityKey('p1'), { items })
  if (priority !== null) client.setQueryData(sourcePriorityKey('p1'), priority)
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng={options.lng ?? 'en'}><SourceNames /></I18nProvider>
      </QueryClientProvider>,
    )
  })
  return sent
}
const settle = () => flush(client, () => container.innerHTML)

const rows = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('.setting-row')]
const names = (): string[] => rows().map((row) => row.querySelector('.setting-row-name')!.textContent!)
const places = (): (string | undefined)[] => rows().map((row) => row.querySelector('.setting-row-lead')?.textContent ?? undefined)
const values = (): string[] => rows().map((row) => row.querySelector('.setting-row-value')!.textContent!)
const row = (name: string): HTMLElement => rows()[names().indexOf(name)]!
const open = (name: string): HTMLElement => {
  act(() => { row(name).querySelector<HTMLButtonElement>('.setting-row-head')!.click() })
  return row(name)
}
const button = (scope: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent === text)
const press = (scope: HTMLElement, text: string): HTMLButtonElement => {
  const found = button(scope, text)!
  act(() => { found.focus(); found.click() })
  return found
}
const field = (scope: HTMLElement): HTMLInputElement => scope.querySelector<HTMLInputElement>('input[type="text"]')!
const box = (scope: HTMLElement): HTMLInputElement => scope.querySelector<HTMLInputElement>('input[type="checkbox"]')!
const errors = (): (string | null)[] => [...container.querySelectorAll('.field-error')].map((e) => e.textContent)
const said = (): string | null => container.querySelector('[aria-live="polite"]')!.textContent
// The native setter, or React never hears of it.
function type(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}

describe('the list of sources', () => {
  it('names each source once, in the order that wins, a stopped one in its own place', () => {
    mount([src('Phone'), src('Old', { reportingNow: false, status: 'stale' }), src('Watch')], { order: orderOf(['Watch', 'Old', 'Phone']) })
    expect(names()).toEqual(['Watch', 'Old', 'Phone'])
    expect(places()).toEqual(['1', '2', '3'])
    expect(rows().map((r) => r.dataset['muted'])).toEqual([undefined, 'true', undefined])
  })

  const all = [
    src('a', { reportingDates: 412 }),
    src('b', { reportingDates: 1, lastReportedDate: '2026-02-02' }),
    src('c', { reportingDates: 40, lastReportedDate: '2026-01-23' }),
    src('d', { status: 'stale', reportingNow: false, reportingDates: 61, lastReportedDate: '2026-01-20' }),
    // 14 days of reporting is where a history is long enough to judge.
    src('e', { status: 'unjudged', reportingNow: false, reportingDates: 14, lastReportedDate: '2026-01-20' }),
    src('f', { status: 'unjudged', reportingNow: false, reportingDates: 13, lastReportedDate: '2026-01-20' }),
    src('g', { status: 'unjudged', reportingNow: false, reportingDates: 0, lastReportedDate: null }),
  ]
  it.each([
    ['en', [
      '412 days · last yesterday', '1 day · last today', '40 days · last 10 days ago',
      '61 days · stopped reporting, last on Jan 20, 2026', '14 days · nothing logged since Jan 20, 2026',
      '13 days · too little history to judge, last on Jan 20, 2026', 'Has never reported',
    ]],
    ['nl', [
      '412 dagen · laatst gisteren', '1 dag · laatst vandaag', '40 dagen · laatst 10 dagen geleden',
      '61 dagen · rapporteert niet meer, laatst op 20 jan 2026', '14 dagen · niets meer gelogd sinds 20 jan 2026',
      '13 dagen · te weinig historie om te beoordelen, laatst op 20 jan 2026', 'Heeft nooit gerapporteerd',
    ]],
  ])('says how many days each reported and when last (%s)', (lng, expected) => {
    mount(all, { lng })
    expect(values()).toEqual(expected)
  })

  it('says so when there are no sources yet', () => {
    mount([])
    expect(container.textContent).toContain('Nothing has reported data yet')
  })

  it('still lists them when the order cannot be read, without places, moves or the rule about the top', async () => {
    mount([src('Watch'), src('Phone')], { order: 'fails' })
    await settle()
    expect(names()).toEqual(['Watch', 'Phone'])
    expect(places()).toEqual([undefined, undefined])
    const opened = open('Phone')
    expect(field(opened)).not.toBeNull()
    expect(button(opened, 'Move up')).toBeUndefined()
    expect(container.textContent).not.toContain('nearest the top')
    expect(container.textContent).toContain('This did not load')
  })

  it('prints the name of the provider with the id inside the row', () => {
    mount([src('abc123', { displayName: 'Pixel Watch 4' })])
    expect(open('abc123').querySelector('.source-name-detail')!.textContent).toBe('Pixel Watch 4 - abc123')
  })
})

describe('what stays on screen', () => {
  it('keeps an open row and what was typed in it while the order is asked for again', async () => {
    mount([src('Watch'), src('Phone')], { order: 'fails' })
    await settle()
    const opened = open('Phone')
    type(field(opened), 'Typed')
    const failing = globalThis.fetch
    let answer: () => void = () => {}
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/source-priority')) return failing(input, init)
      await new Promise<void>((resolve) => { answer = resolve })
      return new Response(JSON.stringify(orderOf(['Phone', 'Watch'])), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    press(container, 'Try again')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(field(opened).isConnected).toBe(true)
    answer()
    await settle()
    expect(names()).toEqual(['Phone', 'Watch'])
    expect(places()).toEqual(['1', '2'])
    expect(field(opened).value).toBe('Typed')
    expect(container.querySelector('.setting-rows')!.contains(document.activeElement)).toBe(true)
  })

  it('shows a saved name and choice also when the list cannot be read again', async () => {
    mount([src('Watch')], { readsFail: true })
    const opened = open('Watch')
    type(field(opened), 'My watch')
    press(opened, 'Save')
    await settle()
    act(() => { box(opened).click() })
    await settle()
    expect(names()).toEqual(['My watch'])
    expect(field(opened).value).toBe('My watch')
    expect(box(opened).checked).toBe(false)
  })
})

describe('changing the order', () => {
  const four = ['A', 'B', 'C', 'D'].map((id) => src(id))

  it('sends every source, keeps the row open and the focus on the button, and says the new place', async () => {
    const sent = mount(four)
    const pressed = press(open('B'), 'Move down')
    await settle()
    expect(sent).toEqual([{ method: 'PUT', path: '/api/v1/p/p1/source-priority', body: { sourceIds: ['A', 'C', 'B', 'D'] } }])
    expect(names()).toEqual(['A', 'C', 'B', 'D'])
    expect(row('B').querySelector('.setting-row-head')!.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(pressed)
    expect(row('B').contains(pressed)).toBe(true)
    expect(said()).toBe('B moved to position 3 of 4')
    expect(pressed.getAttribute('aria-label')).toBe('Move down: B')
  })

  it('keeps the focus on the pressed button at the top too, where it does nothing more', async () => {
    const sent = mount(four)
    const pressed = press(open('B'), 'Move up')
    await settle()
    expect(names()).toEqual(['B', 'A', 'C', 'D'])
    expect(document.activeElement).toBe(pressed)
    expect(pressed.getAttribute('aria-disabled')).toBe('true')
    press(row('B'), 'Move up')
    await settle()
    expect(sent).toHaveLength(1)
  })

  it('sends one move at a time', async () => {
    const sent = mount(four, { hold: true })
    const opened = open('B')
    press(opened, 'Move down')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    press(opened, 'Move down')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(sent).toHaveLength(1)
  })

  it('says beside the button that a move was not saved, and leaves the order alone', async () => {
    mount(four, { refuse: { status: 400, message: 'stale' } })
    const opened = open('B')
    const pressed = press(opened, 'Move up')
    await settle()
    expect(names()).toEqual(['A', 'B', 'C', 'D'])
    expect(opened.querySelector('[role="alert"]')!.textContent).toBe('That did not save. Try again.')
    expect(document.activeElement).toBe(pressed)
    expect(said()).toBe('')
  })

  it('reads the order again after a refusal, so the next try sends the source that was missing', async () => {
    mount([src('A'), src('B')], { refuse: { status: 400, message: 'incomplete' } })
    const refusing = globalThis.fetch
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') bodies.push(JSON.parse(String(init.body)))
      else if (String(input).includes('/source-priority')) {
        return new Response(JSON.stringify(orderOf(['A', 'B', 'C'])), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return refusing(input, init)
    })
    const opened = open('B')
    press(opened, 'Move up')
    await settle()
    press(opened, 'Move up')
    await settle()
    expect(bodies).toEqual([{ sourceIds: ['B', 'A'] }, { sourceIds: ['B', 'A', 'C'] }])
  })

  it('offers the default order only once an order was chosen, and moves the focus to the list', async () => {
    mount(four)
    expect(button(container, 'Use the default order')).toBeUndefined()
    act(() => { root.unmount() })
    root = createRoot(container)
    const sent = mount(four, { order: orderOf(['D', 'A', 'B', 'C'], true) })
    press(container, 'Use the default order')
    await settle()
    expect(sent[0]!.body).toEqual({ sourceIds: [] })
    expect(names()).toEqual(['A', 'B', 'C', 'D'])
    expect(said()).toBe('Order reset to the default')
    expect(button(container, 'Use the default order')).toBeUndefined()
    expect(container.querySelector('.setting-rows')!.contains(document.activeElement)).toBe(true)
  })
})

describe('the name of a source', () => {
  const watch = src('watch', { alias: 'My watch', name: 'My watch', displayName: 'Pixel Watch 4' })

  it('is sent on Save and not before, and the row then carries it', async () => {
    const sent = mount([watch])
    const opened = open('My watch')
    type(field(opened), ' New name ')
    act(() => { field(opened).blur() })
    expect(sent).toEqual([])
    press(opened, 'Save')
    await settle()
    expect(sent).toEqual([{ method: 'PUT', path: '/api/v1/p/p1/sources/watch/alias', body: { alias: 'New name' } }])
    expect(names()).toEqual(['New name'])
    expect(field(opened).value).toBe('New name')
    expect(opened.textContent).toContain('Saved.')
  })

  it('is taken away by an empty field, which shows what the source is called without it', async () => {
    const sent = mount([watch])
    const opened = open('My watch')
    type(field(opened), '')
    press(opened, 'Save')
    await settle()
    expect(sent.map((s) => [s.method, s.path])).toEqual([['DELETE', '/api/v1/p/p1/sources/watch/alias']])
    expect(field(opened).value).toBe('')
  })

  it('says why it was refused and keeps what was typed', async () => {
    mount([watch, src('Phone')], { refuse: { status: 400, message: "'My watch' is already the name of another source" } })
    const opened = open('Phone')
    type(field(opened), 'My watch')
    press(opened, 'Save')
    await settle()
    expect(errors()).toEqual(["'My watch' is already the name of another source"])
    expect(field(opened).value).toBe('My watch')
  })

  it('is put back by Cancel, and a row closed without Save says so', () => {
    const sent = mount([watch])
    const opened = open('My watch')
    type(field(opened), 'Other')
    open('My watch')
    expect(values()).toEqual(['Not saved'])
    open('My watch')
    press(opened, 'Cancel')
    expect(field(opened).value).toBe('My watch')
    expect(values()).toEqual(['30 days · last yesterday'])
    expect(sent).toEqual([])
  })
})

/** Without a choice the switch draws what the panel itself does: reported in the last thirty days. */
describe('showing a source in the status panel', () => {
  it('draws a recent source without a choice as shown and an old one as hidden, with no way back', () => {
    mount([src('Watch'), src('Old', { lastReportedDate: '2025-11-01' })])
    expect(box(open('Watch')).checked).toBe(true)
    expect(box(open('Old')).checked).toBe(false)
    expect(button(container, 'Back to automatic')).toBeUndefined()
  })

  it('saves a choice at once, apart from the name', async () => {
    const sent = mount([src('Watch')])
    const opened = open('Watch')
    type(field(opened), 'Typed')
    act(() => { box(opened).click() })
    await settle()
    expect(sent).toEqual([{ method: 'PUT', path: '/api/v1/p/p1/sources/Watch/panel', body: { visible: false } }])
    expect(box(opened).checked).toBe(false)
    expect(field(opened).value).toBe('Typed')
    expect(box(opened).getAttribute('aria-label')).toBe('Show in status panel: Watch')
  })

  it('forgets the choice on Back to automatic, and puts the focus on the switch', async () => {
    const sent = mount([src('Watch', { panelChoice: false })])
    const opened = open('Watch')
    expect(button(opened, 'Back to automatic')!.getAttribute('aria-label')).toBe('Back to automatic: Watch')
    press(opened, 'Back to automatic')
    await settle()
    expect(sent.map((s) => [s.method, s.path])).toEqual([['DELETE', '/api/v1/p/p1/sources/Watch/panel']])
    expect(box(opened).checked).toBe(true)
    expect(document.activeElement).toBe(box(opened))
  })

  it('sends one choice at a time', async () => {
    const sent = mount([src('Watch')], { hold: true })
    const opened = open('Watch')
    act(() => { box(opened).click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    act(() => { box(opened).click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(sent).toHaveLength(1)
    expect(box(opened).getAttribute('aria-disabled')).toBe('true')
  })
})
