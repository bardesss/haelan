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
import type { NamedSourceWithActivity, SourceGroupWithActivity } from '../src/data/useSourceNames.js'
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

/** The group of these sources, the way the server puts it together. */
const groupOf = (members: NamedSourceWithActivity[], over: Partial<SourceGroupWithActivity> = {}): SourceGroupWithActivity => {
  const latest = [...members].sort((a, b) => (b.lastReportedDate ?? '').localeCompare(a.lastReportedDate ?? ''))[0]!
  const named = members.find((s) => s.alias !== null)
  const chosen = members.filter((s) => s.panelChoice !== null)
  return {
    key: `group ${members[0]!.id}`, name: named?.alias ?? members[0]!.name, alias: named?.alias ?? null,
    defaultName: members[0]!.defaultName ?? null, sourceIds: members.map((s) => s.id), ownIds: members.map((s) => s.id),
    joined: [], returnsTo: null,
    reportingDates: latest.reportingDates, lastReportedDate: latest.lastReportedDate, status: latest.status,
    reportingNow: members.some((s) => s.reportingNow),
    panelChoice: chosen.length === 0 ? null : chosen.some((s) => s.panelChoice), ...over,
  }
}
/** What the server answers when a test passes no groups of its own: every source is one. */
const alone = (items: NamedSourceWithActivity[]) => items.map((source) => groupOf([source]))

interface Sent { method: string, path: string, body: unknown }

/** Answers the way the server does, so what a write's own refetch brings back is the new state. */
function mount(items: NamedSourceWithActivity[], options: {
  order?: PriorityBody | 'fails', refuse?: { status: number, message: string }, hold?: boolean, lng?: string,
  /** Every read after the first answer fails. */
  readsFail?: boolean,
  /** The groups as they stand for these sources, given the ids that were taken out. */
  groups?: (items: NamedSourceWithActivity[], takenOut: string[]) => SourceGroupWithActivity[],
} = {}): Sent[] {
  let sources = items
  let takenOut: string[] = []
  let joined: { into: string, from: string } | null = null
  const listing = () => {
    const groups = (options.groups ?? alone)(sources, takenOut)
    if (joined === null) return { items: sources, groups }
    const into = groups.find((one) => one.sourceIds.includes(joined!.into))!
    const from = groups.find((one) => one.sourceIds.includes(joined!.from))!
    return {
      items: sources,
      groups: groups.filter((one) => one !== from).map((one) => (one === into
        ? { ...into, sourceIds: [...into.sourceIds, ...from.sourceIds], joined: [from] } : one)),
    }
  }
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
      return json(200, path.includes('/sources') ? listing() : {})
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
    if (path.endsWith('/joined')) {
      joined = method === 'DELETE' ? null : { into: id!, from: body!['with'] as string }
      return json(200, { joined: method === 'PUT' })
    }
    if (path.endsWith('/ungrouped')) {
      takenOut = method === 'DELETE' ? takenOut.filter((one) => one !== id) : [...takenOut, id!]
      return json(200, { ungrouped: method === 'PUT' })
    }
    // A name is of the row: written to its first source here, and cleared from the one that has it.
    const row = listing().groups.find((group) => group.sourceIds.includes(id!))!
    const carrier = row.ownIds.find((one) => sources.find((s) => s.id === one)!.alias !== null) ?? id
    const change = path.endsWith('/group-panel')
      ? { panelChoice: method === 'DELETE' ? null : body!['visible'] as boolean }
      : { alias: method === 'DELETE' ? null : body!['alias'] as string }
    const changed = path.endsWith('/group-panel')
      ? row.ownIds : [carrier]
    sources = sources.map((s) => (changed.includes(s.id) ? { ...s, ...change } : s))
    return json(200, {})
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), SESSION)
  client.setQueryData(sourceActivityKey('p1'), listing())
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
    expect(bodies).toEqual([{ sourceIds: ['B', 'A'] }, { sourceIds: ['B', 'C', 'A'] }])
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
    expect(sent).toEqual([{ method: 'PUT', path: '/api/v1/p/p1/sources/Watch/group-panel', body: { visible: false } }])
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
    expect(sent.map((s) => [s.method, s.path])).toEqual([['DELETE', '/api/v1/p/p1/sources/Watch/group-panel']])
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

describe('a device of several sources', () => {
  // Seven names of one watch, W1 the latest, between a phone and a scale.
  const watches = [1, 2, 3, 4, 5, 6, 7].map((n) => src(`W${n}`, {
    lastReportedDate: `2026-01-${String(32 - n * 3).padStart(2, '0')}`, reportingDates: n, reportingNow: n === 1,
    status: n === 1 ? 'reporting' : 'stale', displayName: `Watch name ${n}`,
  }))
  const all = [src('Phone'), ...watches, src('Scale')]
  const watchGroup = (items: NamedSourceWithActivity[], takenOut: string[]) => {
    const of = (id: string) => items.find((s) => s.id === id)!
    const inIt = watches.map((s) => of(s.id)).filter((s) => !takenOut.includes(s.id))
    const watch = groupOf(inIt, { reportingDates: 486, name: inIt.find((s) => s.alias !== null)?.alias ?? 'Pixel Watch 4' })
    return [
      groupOf([of('Phone')]), watch, groupOf([of('Scale')]),
      ...takenOut.map((id) => groupOf([of(id)], { returnsTo: { name: watch.name, alias: watch.alias, defaultName: null } })),
    ]
  }
  const grouped = (options: Parameters<typeof mount>[1] = {}, items = all) => mount(items, { groups: watchGroup, ...options })
  const together = orderOf(all.map((s) => s.id))
  const spreadOut = orderOf(['Phone', 'W1', 'Scale', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'])
  const lines = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLElement>('.source-member')]
  const lineNames = (scope: HTMLElement) => lines(scope).map((line) => line.querySelector('.source-member-name')!.textContent)
  const NOTICE = 'Some groups are spread through the order'

  it.each([
    ['en', '7 sources · 486 days · last 4 days ago'], ['nl', '7 bronnen · 486 dagen · laatst 4 dagen geleden'],
  ])('is one row that says how many, how many days and when last (%s)', (lng, expected) => {
    grouped({ lng })
    expect(names()).toEqual(['Phone', 'Pixel Watch 4', 'Scale'])
    expect(places()).toEqual(['1', '2', '3'])
    expect(values()[1]).toBe(expected)
    expect(row('Pixel Watch 4').dataset['muted']).toBeUndefined()
  })

  it('says nothing about the number for a source alone', () => {
    grouped()
    expect(values()[0]).toBe('30 days · last yesterday')
    expect(lines(open('Phone'))).toEqual([])
    expect(row('Phone').querySelector('.source-name-detail')!.textContent).toBe('Provider Phone - Phone')
  })

  it('writes nothing when it opens', async () => {
    const sent = grouped({ order: spreadOut })
    names().forEach((name) => open(name))
    await settle()
    expect(sent).toEqual([])
  })

  it('moves with all its sources, and says its new place among the groups', async () => {
    const sent = grouped({ order: spreadOut })
    expect(container.textContent).toContain(NOTICE)
    press(open('Pixel Watch 4'), 'Move up')
    await settle()
    expect(sent.map((s) => s.body)).toEqual([{ sourceIds: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'Phone', 'Scale'] }])
    expect(said()).toBe('Pixel Watch 4 moved to position 1 of 3')
    expect(names()).toEqual(['Pixel Watch 4', 'Phone', 'Scale'])
    expect(container.textContent).not.toContain(NOTICE)
  })

  it('does not say the groups are spread out when they are not', () => {
    grouped({ order: together })
    expect(container.textContent).not.toContain(NOTICE)
  })

  it('lists its sources, the latest first, with days, provider and id', () => {
    grouped({ order: orderOf(['Phone', 'W3', 'W2', 'W1', 'W4', 'W5', 'W6', 'W7', 'Scale']) })
    const opened = open('Pixel Watch 4')
    expect(opened.textContent).toContain('7 sources in this group')
    expect(lineNames(opened)).toEqual(['W1', 'W2', 'W3', 'W4', 'W5'])
    expect(lines(opened)[1]!.textContent).toContain('2 days · stopped reporting, last on Jan 26, 2026')
    expect(lines(opened)[1]!.querySelector('.source-name-detail')!.textContent).toBe('Watch name 2 - W2')
  })

  it('shows all of them on Show all, and puts the focus on the first new one', () => {
    grouped()
    const opened = open('Pixel Watch 4')
    press(opened, 'Show all 7')
    expect(lineNames(opened)).toHaveLength(7)
    expect(button(opened, 'Show all 7')).toBeUndefined()
    expect(lines(opened)[5]!.contains(document.activeElement)).toBe(true)
  })

  it('shows five without a button', () => {
    const five = all.filter((s) => !['W6', 'W7'].includes(s.id))
    mount(five, { groups: (items) => [groupOf(items.filter((s) => s.id.startsWith('W')), { name: 'Pixel Watch 4' })] })
    const opened = open('Pixel Watch 4')
    expect(lineNames(opened)).toHaveLength(5)
    expect(opened.textContent).not.toContain('Show all')
  })

  it('lets go of a source on Take out, says so, and puts the focus on the row it came from', async () => {
    const sent = grouped()
    const opened = open('Pixel Watch 4')
    const takeOut = press(lines(opened)[1]!, 'Take out')
    expect(takeOut.getAttribute('aria-label')).toBe('Take out: W2')
    await settle()
    expect(sent).toEqual([{ method: 'PUT', path: '/api/v1/p/p1/sources/W2/ungrouped', body: undefined }])
    expect(names()).toContain('W2')
    expect(row('Pixel Watch 4').contains(opened) || row('Pixel Watch 4') === opened).toBe(true)
    expect(lineNames(row('Pixel Watch 4'))).not.toContain('W2')
    expect(document.activeElement).toBe(row('Pixel Watch 4').querySelector('.setting-row-head'))
    expect(said()).toBe('W2 now has a row of its own')
  })

  it('leaves the focus where somebody went on in the meantime', async () => {
    grouped()
    const scale = open('Scale')
    press(lines(open('Pixel Watch 4'))[1]!, 'Take out')
    field(scale).focus()
    await settle()
    expect(names()).toContain('W2')
    expect(document.activeElement).toBe(field(scale))
  })

  it('takes it back from its own row, and puts the focus on the row it went to', async () => {
    const sent = grouped()
    press(lines(open('Pixel Watch 4'))[1]!, 'Take out')
    await settle()
    press(open('W2'), 'Put back in Pixel Watch 4')
    await settle()
    expect(sent.at(-1)).toEqual({ method: 'DELETE', path: '/api/v1/p/p1/sources/W2/ungrouped', body: undefined })
    expect(names()).toEqual(['Phone', 'Pixel Watch 4', 'Scale'])
    expect(document.activeElement).toBe(row('Pixel Watch 4').querySelector('.setting-row-head'))
    expect(said()).toBe('W2 is back in Pixel Watch 4')
  })

  it('says beside the button when taking out was not saved', async () => {
    grouped({ refuse: { status: 500, message: 'no' } })
    const opened = open('Pixel Watch 4')
    const pressed = press(lines(opened)[1]!, 'Take out')
    await settle()
    expect(lines(opened)[1]!.querySelector('[role="alert"]')!.textContent).toBe('That did not save. Try again.')
    expect(document.activeElement).toBe(pressed)
    expect(said()).toBe('')
  })

  it('takes one source out at a time', async () => {
    const sent = grouped({ hold: true })
    const opened = open('Pixel Watch 4')
    press(lines(opened)[1]!, 'Take out')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    press(lines(opened)[2]!, 'Take out')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(sent).toHaveLength(1)
  })

  it('has no way back for a source of which the group is gone', () => {
    mount([src('W1')])
    expect(open('W1').textContent).not.toContain('Put back')
  })

  it('shows the other name once the one it had is cleared', async () => {
    const named = all.map((s) => (s.id === 'W2' ? { ...s, alias: 'My watch', name: 'My watch' }
      : s.id === 'W3' ? { ...s, alias: 'Old watch', name: 'Old watch' } : s))
    const sent = grouped({}, named)
    const opened = open('My watch')
    type(field(opened), '')
    press(opened, 'Save')
    await settle()
    expect(sent).toEqual([{ method: 'DELETE', path: '/api/v1/p/p1/sources/W1/alias', body: undefined }])
    expect(names()).toEqual(['Phone', 'Old watch', 'Scale'])
  })

  it('has one status panel choice, which stays also when the list cannot be read again', async () => {
    const sent = grouped({ readsFail: true })
    const opened = open('Pixel Watch 4')
    act(() => { box(opened).click() })
    await settle()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.path).toMatch(/\/sources\/W\d\/group-panel$/)
    expect(box(opened).checked).toBe(false)
  })

  it('still is one row, without a place, when the order cannot be read', async () => {
    grouped({ order: 'fails' })
    await settle()
    expect(names()).toEqual(['Phone', 'Pixel Watch 4', 'Scale'])
    expect(places()).toEqual([undefined, undefined, undefined])
    expect(container.textContent).not.toContain(NOTICE)
  })
})

describe('joining two rows', () => {
  const picker = (scope: HTMLElement) => scope.querySelector<HTMLSelectElement>('.source-join select')
  const pick = (scope: HTMLElement, label: string): void => {
    const select = picker(scope)!
    const option = [...select.options].find((one) => one.textContent === label)!
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(select, option.value)
    act(() => { select.dispatchEvent(new Event('change', { bubbles: true })) })
  }
  const lines = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLElement>('.source-member')]
  const three = () => [src('Phone'), src('Watch'), src('Scale')]

  it('offers every other row, by its name, and sends nothing before one is picked', async () => {
    const sent = mount(three())
    const opened = open('Watch')
    const start = press(opened, 'Merge with…')
    expect(start.getAttribute('aria-label')).toBe('Merge with another row: Watch')
    expect([...picker(opened)!.options].map((one) => one.textContent)).toEqual(['Pick a row', 'Phone', 'Scale'])
    expect(document.activeElement).toBe(picker(opened))
    expect(button(opened, 'Merge')!.getAttribute('aria-disabled')).toBe('true')
    press(opened, 'Merge')
    await settle()
    expect(sent).toEqual([])
  })

  it('puts the focus back on its button on Cancel', () => {
    mount(three())
    const opened = open('Watch')
    press(opened, 'Merge with…')
    press(opened.querySelector<HTMLElement>('.source-join')!, 'Cancel')
    expect(picker(opened)).toBeNull()
    expect(document.activeElement).toBe(button(opened, 'Merge with…'))
  })

  it('keeps the name of the row it was opened in, says so, and puts the focus on it', async () => {
    const sent = mount(three())
    const opened = open('Watch')
    press(opened, 'Merge with…')
    pick(opened, 'Phone')
    press(opened, 'Merge')
    await settle()
    expect(sent).toEqual([{ method: 'PUT', path: '/api/v1/p/p1/sources/Watch/joined', body: { with: 'Phone' } }])
    expect(names()).toEqual(['Watch', 'Scale'])
    expect(said()).toBe('Phone is now part of Watch')
    expect(document.activeElement).toBe(row('Watch').querySelector('.setting-row-head'))
    expect(picker(row('Watch'))).toBeNull()
  })

  it('shows what was joined as one line with a way back, and none for a source that has nothing to leave', async () => {
    const sent = mount(three())
    const opened = open('Watch')
    press(opened, 'Merge with…')
    pick(opened, 'Phone')
    press(opened, 'Merge')
    await settle()
    expect(lines(row('Watch')).map((line) => [line.querySelector('.source-member-name')!.textContent, button(line, 'Take out') !== undefined]))
      .toEqual([['Watch', false], ['Phone', true]])
    expect(lines(row('Watch'))[1]!.textContent).toContain('Merged by hand')
    press(lines(row('Watch'))[1]!, 'Take out')
    await settle()
    expect(sent.at(-1)).toEqual({ method: 'DELETE', path: '/api/v1/p/p1/sources/Phone/joined', body: undefined })
    expect(names()).toEqual(['Phone', 'Watch', 'Scale'])
    expect(document.activeElement).toBe(row('Watch').querySelector('.setting-row-head'))
  })

  it('keeps the form and what was picked when it was not saved', async () => {
    mount(three(), { refuse: { status: 500, message: 'no' } })
    const opened = open('Watch')
    press(opened, 'Merge with…')
    pick(opened, 'Phone')
    press(opened, 'Merge')
    await settle()
    expect(errors()).toEqual(['That did not save. Try again.'])
    expect(picker(opened)!.selectedOptions[0]!.textContent).toBe('Phone')
  })

  it('is not offered to somebody with one row', () => {
    mount([src('Watch')])
    expect(button(open('Watch'), 'Merge with…')).toBeUndefined()
  })

  it.each([
    ['given to the device', { alias: 'My watch', name: 'My watch', deviceName: 'My watch' }],
    // From before a name was the device's: one source still has it.
    ['given to one of them', { alias: 'My watch', name: 'My watch' }],
  ])('calls the sources of a named device by their own names, %s', (_, named) => {
    const items = [src('W1', named), src('W2', 'deviceName' in named ? named : { name: 'Provider W2' })]
    mount(items, { groups: (all) => [groupOf(all, { name: 'My watch', alias: 'My watch' })] })
    expect(lines(open('My watch')).map((line) => line.querySelector('.source-member-name')!.textContent)).toEqual(['Provider W1', 'Provider W2'])
  })
})
