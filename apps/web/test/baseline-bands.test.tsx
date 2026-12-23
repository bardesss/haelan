// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { Activity } from '../src/pages/Activity.js'
import { ACTIVITY_PERIOD_MONTH } from './fixtures/activityPeriod.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'
import { flush } from './flush.js'

// Sparkline draws for real here, and echarts.init's effect throws "missing chart token" without
// this, the same reason every other page test file needs it.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
})

function mount(node: ReactNode): void {
  act(() => { root?.render(node) })
}

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: true, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

// The control row's own rebuild field, carrying no news: ControlRow now trusts SyncStatus.rebuild
// to exist whenever status.data does (see its own comment), so a fixture whose /api/sync/status
// answer omits it is not a smaller, harmless stub -- it is a shape the real route never sends.
const NO_REBUILD_NEWS = { quarantined: false, droppedPages: 0, lastError: null, drops: [] }

function withQuery(node: ReactNode): { client: QueryClient, tree: ReactNode } {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  return { client, tree: <QueryClientProvider client={client}>{node}</QueryClientProvider> }
}

/**
 * The Activity overview's routes (M10b): its one period read answers the synthetic month fixture,
 * whose every point carries its own usual from the server. Activity.tsx never calls useBaseline, so
 * a `/baselines` call from this page would itself be the defect the last test below checks for.
 */
function stubActivity(urls: string[] = []): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/activity/period')) return json(ACTIVITY_PERIOD_MONTH)
    if (url.includes('/overrides') || url.includes('/notes') || url.includes('/events')) return json({ items: [] })
    if (url.includes('/api/sync/status')) {
      return json({ running: false, lastFinishedAtMs: null, rebuild: NO_REBUILD_NEWS })
    }
    return json({})
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}

describe('the usual band on an overview', () => {
  // Activity's steps draw their band from the period read (M10b), which carries each day's own
  // usual, the way every overview strip does; the page asks no `/baselines` of its own. It used to
  // draw steps on the heatmap alone, which has no axis a band could sit on, and asked none then either.
  it('draws the steps band from the period read, and requests no baseline', async () => {
    const urls: string[] = []
    const restore = stubActivity(urls)
    const { client, tree } = withQuery(<Activity />)
    mount(<I18nProvider lng="en">{tree}</I18nProvider>)
    await flush(client, () => container!.innerHTML)
    expect(urls.some((u) => u.includes('/baselines'))).toBe(false)
    expect(urls.some((u) => u.includes('/activity/period'))).toBe(true)
    const hero = [...container!.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'Steps, average per day')
    expect(hero?.querySelector('[data-baseline-band]')).not.toBeNull()
    restore()
  })
})
