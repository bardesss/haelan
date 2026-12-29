// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { dataTypesKey } from '../src/data/useDataTypes.js'
import { connectorTokensKey } from '../src/data/useConnectorTokens.js'
import { mcpCallsKey, mcpTokensKey } from '../src/data/useMcpTokens.js'
import { sourceActivityKey, sourceNamesKey } from '../src/data/useSourceNames.js'
import { statusKey } from '../src/data/useStatusPanel.js'
import { sourcePriorityKey } from '../src/data/useSourcePriority.js'
import { AiPage } from '../src/pages/settings/AiPage.js'
import { AppsPage } from '../src/pages/settings/AppsPage.js'
import { CorrectionsPage } from '../src/pages/settings/CorrectionsPage.js'
import { SourcesPage } from '../src/pages/settings/SourcesPage.js'
import { YourData } from '../src/pages/settings/YourData.js'
import { SyncPage } from '../src/pages/settings/SyncPage.js'
import { useAiValue, useAppsValue, useCorrectionsValue, useSourcesValue, useSyncValue } from '../src/pages/settings/dataValues.js'
import { flush } from './flush.js'
import { leaveUnanswered } from './leaveUnanswered.js'

const NOW = 1_770_000_000_000
const DAY = 86_400_000
const SESSION: Session = {
  personId: 'p1', displayName: 'Robin', username: 'robin', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, connected: true,
  credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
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

interface Reads { types?: unknown, sources?: unknown, order?: unknown, corrections?: unknown, tokens?: unknown, apps?: unknown }

const types = (on: number, off: number) => ({
  items: Array.from({ length: on + off }, (_, i) => ({ id: `kind-${i}`, tier: 'daily', excluded: i >= on })),
})
const source = (id: string) => ({
  id, externalId: id, displayName: id, alias: null, name: id, kind: 'device', createdAtMs: 0, defaultName: null,
  lastReportedDate: '2026-01-31', reportingDates: 40, medianGapDays: 1, status: 'reporting', reportingNow: true,
  continuedElsewhere: false, panelChoice: null,
})
const sources = (...ids: string[]) => ({
  items: ids.map(source),
  groups: ids.map((id) => ({ ...source(id), key: id, sourceIds: [id], returnsTo: null, nameSourceId: id })),
})
const order = (...ids: string[]) => ({ configured: false, order: ids.map((sourceId) => ({ sourceId, configured: false })) })
const corrections = (count: number) => ({
  items: Array.from({ length: count }, (_, i) => ({
    id: `o${i}`, scope: 'day_metric', targetKey: JSON.stringify({ localDate: '2026-01-10', metric: 'steps' }),
    action: 'exclude', correctedValue: null, reason: 'Left at home', createdAtMs: NOW,
  })),
})
const token = (over: Record<string, unknown> = {}) => ({
  id: 't1', label: 'the laptop', createdAtMs: NOW - 9 * DAY, expiresAtMs: NOW + 9 * DAY,
  lastUsedAtMs: null, revokedAtMs: null, revokedReason: null, ...over,
})

function mount(node: ReactNode, reads: Reads, lng = 'en'): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const seed = (key: readonly unknown[], value: unknown) => { if (value !== undefined) client.setQueryData(key, value) }
  seed(queryKeys.session(), SESSION)
  seed(dataTypesKey('p1'), reads.types)
  seed(sourceNamesKey('p1'), reads.sources)
  seed(sourceActivityKey('p1'), reads.sources)
  seed(sourcePriorityKey('p1'), reads.order)
  seed(queryKeys.resource('p1', 'overrides'), reads.corrections)
  seed(mcpTokensKey('p1'), reads.tokens)
  seed(mcpCallsKey('p1'), { calls: [] })
  seed(connectorTokensKey('p1'), reads.apps)
  seed(statusKey('p1'), { connections: [], sync: null, problems: 0, hiddenDevices: 0 })
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}>{node}</I18nProvider></QueryClientProvider>)
  })
  return client
}

function Values() {
  const all = [useSyncValue(), useSourcesValue(), useCorrectionsValue(), useAiValue(), useAppsValue()]
  return <pre>{JSON.stringify(all.map((v) => [v.text, v.line]))}</pre>
}
const values = (): [string | null, string | null][] => JSON.parse(container.querySelector('pre')!.textContent!)

describe('what the rows and the pages behind them say', () => {
  it.each([
    ['en', { types: types(35, 2), sources: sources('Watch', 'Phone'), order: order('Watch', 'Phone'), corrections: corrections(4), tokens: { tokens: [token({ lastUsedAtMs: NOW - DAY })] }, apps: { tokens: [token(), token({ id: 't2', lastUsedAtMs: NOW - DAY })] } },
      [['35 of 37 kinds', '35 of 37 kinds'], ['2 · Watch goes first', '2 devices and apps · Watch goes first'], ['4', '4 corrections'], ['1 token · used yesterday', '1 token · used yesterday'], ['2 tokens · used yesterday', '2 tokens · used yesterday']]],
    ['nl', { types: types(35, 2), sources: sources('Horloge', 'Telefoon'), order: order('Horloge', 'Telefoon'), corrections: corrections(4), tokens: { tokens: [token({ lastUsedAtMs: NOW - DAY })] }, apps: { tokens: [token(), token({ id: 't2', lastUsedAtMs: NOW - DAY })] } },
      [['35 van 37 soorten', '35 van 37 soorten'], ['2 · Horloge gaat voor', '2 apparaten en apps · Horloge gaat voor'], ['4', '4 correcties'], ['1 token · gisteren gebruikt', '1 token · gisteren gebruikt'], ['2 tokens · gisteren gebruikt', '2 tokens · gisteren gebruikt']]],
    ['en', { types: types(37, 0), sources: sources('Watch'), order: order('Watch'), corrections: corrections(1), tokens: { tokens: [token(), token({ id: 't2' })] }, apps: { tokens: [token()] } },
      [['All 37 kinds', 'All 37 kinds'], ['1', '1 device or app'], ['1', '1 correction'], ['2 tokens · never used', '2 tokens · never used'], ['1 token · never used', '1 token · never used']]],
    ['nl', { types: types(37, 0), sources: sources('Horloge'), order: order('Horloge'), corrections: corrections(1), tokens: { tokens: [token()] }, apps: { tokens: [token()] } },
      [['Alle 37 soorten', 'Alle 37 soorten'], ['1', '1 apparaat of app'], ['1', '1 correctie'], ['1 token · nooit gebruikt', '1 token · nooit gebruikt'], ['1 token · nooit gebruikt', '1 token · nooit gebruikt']]],
    ['en', { types: types(0, 37), sources: sources(), order: order(), corrections: corrections(0), tokens: { tokens: [] }, apps: { tokens: [] } },
      [['Nothing', 'Nothing'], ['None yet', 'None yet'], ['None', 'None'], ['Off', 'Off'], ['Off', 'Off']]],
    ['nl', { types: types(0, 37), sources: sources(), order: order(), corrections: corrections(0), tokens: { tokens: [] }, apps: { tokens: [] } },
      [['Niets', 'Niets'], ['Nog geen', 'Nog geen'], ['Geen', 'Geen'], ['Uit', 'Uit'], ['Uit', 'Uit']]],
  ] as [string, Reads, [string, string][]][])('%s, case %#', (lng, reads, expected) => {
    mount(<Values />, reads, lng)
    expect(values()).toEqual(expected)
  })

  it.each([['tokens', 3], ['apps', 4]] as const)('counts only the %s that still work, and only their last use', (list, at) => {
    leaveUnanswered([
      '/api/v1/p/p1/data-types', '/api/v1/p/p1/sources', '/api/v1/p/p1/source-priority', '/api/v1/p/p1/overrides',
      '/api/profile/mcp-tokens', '/api/profile/connector-tokens',
    ])
    mount(<Values />, { [list]: { tokens: [
      token(),
      token({ id: 't2', expiresAtMs: NOW - DAY, lastUsedAtMs: NOW - 60_000 }),
      token({ id: 't3', revokedAtMs: NOW - DAY, lastUsedAtMs: NOW - 60_000 }),
    ] } })
    expect(values()[at]![0]).toBe('1 token · never used')
  })

  it('counts devices and apps, and names the one that holds the first source', () => {
    const listed = sources('Watch', 'Watch 2', 'Phone')
    const [watch, , phone] = listed.groups
    const groups = [{ ...watch!, name: 'Pixel Watch 4', sourceIds: ['Watch', 'Watch 2'] }, phone!]
    mount(<Values />, {
      types: types(1, 0), sources: { ...listed, groups }, order: order('Watch 2', 'Phone', 'Watch'),
      corrections: corrections(0), tokens: { tokens: [] }, apps: { tokens: [] },
    })
    expect(values()[1]).toEqual(['2 · Pixel Watch 4 goes first', '2 devices and apps · Pixel Watch 4 goes first'])
  })

  it('says how many there are when the order cannot be read, and leaves the other values alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    const client = mount(<Values />, { sources: sources('Watch', 'Phone'), corrections: corrections(4) })
    await flush(client, () => container.innerHTML)
    expect(values()).toEqual([[null, null], ['2', '2 devices and apps'], ['4', '4 corrections'], [null, null], [null, null]])
  })
})

describe('the pages behind a row', () => {
  const reads: Reads = {
    types: types(35, 2), sources: sources('Watch', 'Phone'), order: order('Watch', 'Phone'),
    corrections: corrections(1), tokens: { tokens: [token()] }, apps: { tokens: [token({ lastUsedAtMs: NOW - DAY })] },
  }
  it.each([
    ['en', <SyncPage />, 'What to sync', '35 of 37 kinds', 'Settings'],
    ['en', <SourcesPage />, 'Sources', '2 devices and apps · Watch goes first', 'Settings'],
    ['en', <CorrectionsPage />, 'Corrections', '1 correction', 'Settings'],
    ['en', <AiPage />, 'AI access', '1 token · never used', 'Settings'],
    ['en', <AppsPage />, 'Connected apps', '1 token · used yesterday', 'Settings'],
    ['nl', <SyncPage />, 'Wat synchroniseren', '35 van 37 soorten', 'Instellingen'],
    ['nl', <SourcesPage />, 'Bronnen', '2 apparaten en apps · Watch gaat voor', 'Instellingen'],
    ['nl', <CorrectionsPage />, 'Correcties', '1 correctie', 'Instellingen'],
    ['nl', <AiPage />, 'AI-toegang', '1 token · nooit gebruikt', 'Instellingen'],
    ['nl', <AppsPage />, 'Gekoppelde apps', '1 token · gisteren gebruikt', 'Instellingen'],
  ])('%s, case %#: its name, its line and the way back', (lng, page, title, line, back) => {
    mount(page, reads, lng)
    expect(container.querySelector('h1')!.textContent).toBe(title)
    expect(container.querySelector('.dash-date')!.textContent).toBe(line)
    const link = container.querySelector('.dash-header a')!
    expect([link.textContent, link.getAttribute('href')]).toEqual([back, '/settings'])
  })

  it.each([
    ['sync', <SyncPage />], ['sources', <SourcesPage />], ['corrections', <CorrectionsPage />], ['ai', <AiPage />],
    ['apps', <AppsPage />],
  ])('%s keeps its header and offers a retry when its read fails', async (_name, page) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    const client = mount(page, {})
    await flush(client, () => container.innerHTML)
    expect(container.querySelector('h1')).not.toBeNull()
    expect(container.querySelector('.dash-date')!.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('.card .button')).not.toBeNull()
  })
})

describe('the card Your data', () => {
  // The first two open in place: settings-google.test.tsx.
  const rows = () => [...container.querySelectorAll('.setting-row')].slice(2).map((row) => [
    row.querySelector('.setting-row-name')!.textContent, row.querySelector('.setting-row-value')!.textContent!.trim(),
    row.querySelector('a')!.getAttribute('href'),
  ])

  it.each([
    ['en', 'Your data', [
      ['What to sync', '35 of 37 kinds', '/settings/sync'], ['Sources', '2 · Watch goes first', '/settings/sources'],
      ['Corrections', '4', '/settings/corrections'], ['AI access', 'Off', '/settings/ai'],
      ['Connected apps', '1 token · never used', '/settings/apps'],
    ]],
    ['nl', 'Je gegevens', [
      ['Wat synchroniseren', '35 van 37 soorten', '/settings/sync'], ['Bronnen', '2 · Watch gaat voor', '/settings/sources'],
      ['Correcties', '4', '/settings/corrections'], ['AI-toegang', 'Uit', '/settings/ai'],
      ['Gekoppelde apps', '1 token · nooit gebruikt', '/settings/apps'],
    ]],
  ])('leads to the five pages and says how each stands (%s)', (lng, title, expected) => {
    mount(<YourData />, {
      types: types(35, 2), sources: sources('Watch', 'Phone'), order: order('Watch', 'Phone'),
      corrections: corrections(4), tokens: { tokens: [] }, apps: { tokens: [token()] },
    }, lng)
    expect(container.querySelector('.label')!.textContent).toBe(title)
    expect(rows()).toEqual(expected)
  })

  it('is red only for syncing nothing, which loses data', () => {
    mount(<YourData />, { types: types(0, 37), sources: sources(), order: order(), corrections: corrections(0), tokens: { tokens: [] }, apps: { tokens: [] } })
    expect([...container.querySelectorAll('.setting-row-value')].slice(2).map((v) => v.getAttribute('data-tone'))).toEqual(['problem', null, null, null, null])
  })

  it('keeps every row and its page when one read fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    const client = mount(<YourData />, { sources: sources('Watch', 'Phone'), order: order('Watch', 'Phone'), corrections: corrections(4), tokens: { tokens: [] }, apps: { tokens: [] } })
    await flush(client, () => container.innerHTML)
    expect(rows().map((row) => row[1])).toEqual(['Could not load', '2 · Watch goes first', '4', 'Off', 'Off'])
    expect(rows()[0]![2]).toBe('/settings/sync')
  })
})
