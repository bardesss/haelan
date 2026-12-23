// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useHealthPeriod, periodKey } from '../src/data/usePeriodRead.js'
import { useWriteOverride } from '../src/data/useAnnotations.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { flush } from './flush.js'
import { HEALTH_PERIOD_MONTH, HEALTH_PERIOD_YEAR } from './fixtures/healthPeriod.js'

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

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

/** Mounts a probe calling the hook and returns the request URLs (path and query) it made. */
async function urlsFor(input: { range: 'day' | 'week' | 'month' | '3months' | 'year', anchor: string, source: string }): Promise<string[]> {
  const calls: string[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (req: RequestInfo | URL) => {
    const url = new URL(req instanceof Request ? req.url : String(req), 'http://localhost')
    calls.push(url.pathname + url.search)
    return new Response(JSON.stringify(HEALTH_PERIOD_MONTH), { status: 200 })
  }) as typeof fetch
  function Probe() {
    useHealthPeriod(input)
    return null
  }
  try {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), PERSON)
    act(() => { root?.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>) })
    await flush(client, () => container!.innerHTML)
  } finally {
    globalThis.fetch = originalFetch
  }
  return calls
}

describe('periodKey for health', () => {
  it('is the resource key prefix plus range, anchor and source', () => {
    expect(periodKey('health', 'p1', 'month', '2026-09-15', 'all'))
      .toEqual([...queryKeys.resource('p1', 'health-period'), 'month', '2026-09-15', 'all'])
  })
})

describe('useHealthPeriod', () => {
  it('sends no source parameter for the merge', async () => {
    expect(await urlsFor({ range: 'month', anchor: '2026-09-15', source: 'all' }))
      .toEqual(['/api/v1/p/p1/health/period?range=month&anchor=2026-09-15'])
  })

  it('sends a named source', async () => {
    expect(await urlsFor({ range: 'week', anchor: '2026-09-15', source: 'watch' }))
      .toEqual(['/api/v1/p/p1/health/period?range=week&anchor=2026-09-15&source=watch'])
  })

  it('fetches nothing on the Day tab', async () => {
    expect(await urlsFor({ range: 'day', anchor: '2026-09-15', source: 'all' })).toEqual([])
  })
})

describe('saving an override', () => {
  it('refetches the health period read', async () => {
    let reads = 0
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (_req: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'o1', affected: { from: '2026-08-15', to: '2026-08-15' }, applied: true }), { status: 200 })
      }
      reads += 1
      return new Response(JSON.stringify(HEALTH_PERIOD_MONTH), { status: 200 })
    }) as typeof fetch
    function Probe() {
      useHealthPeriod({ range: 'month', anchor: '2026-08-15', source: 'all' })
      const write = useWriteOverride()
      const input = { scope: 'day_metric', targetKey: '{"localDate":"2026-08-15","metric":"daily_hrv"}', action: 'exclude', reason: 'loose strap' } as const
      return <button type="button" onClick={() => write.mutate(input)}>exclude</button>
    }
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
      client.setQueryData(queryKeys.session(), PERSON)
      act(() => { root?.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>) })
      await flush(client, () => container!.innerHTML)
      expect(reads).toBe(1)
      act(() => { container!.querySelector('button')!.click() })
      await flush(client, () => container!.innerHTML)
      expect(reads).toBe(2)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('the health period fixtures', () => {
  it('hold the states the page tests need', () => {
    const month = HEALTH_PERIOD_MONTH
    expect(month.hero.metric).toBe('vitals_outside')
    expect(month.vitals.map((f) => f.metric))
      .toEqual(['resting_heart_rate', 'daily_hrv', 'respiratory_rate', 'daily_spo2', 'sleep_temperature'])
    expect(month.vitals.some((f) => f.standing === 'above')).toBe(true)
    expect(month.vitals.some((f) => f.standing === 'below')).toBe(true)
    expect(month.vitals.some((f) => f.standing === 'within')).toBe(true)
    expect(month.vitals.some((f) => f.reason === 'thin-usual' && f.standing === null)).toBe(true)
    expect(month.summary).toEqual({ outside: 2, of: 4, reason: null })
    expect(month.high?.of).toBeGreaterThan(0)
    expect(month.days.length).toBeGreaterThan(0)
    expect(month.other.map((o) => o.metric)).toEqual(['blood_glucose'])
    expect(month.events).toEqual([])
    expect(month.previous.value).not.toBeNull()
    expect(month.yearEarlier.value).not.toBeNull()
    const year = HEALTH_PERIOD_YEAR
    expect(year.summary).toEqual({ outside: 2, of: 4, reason: null })
    expect(year.hero.standing).not.toBeNull()
    expect(year.yearEarlier.value).not.toBeNull()
    expect(year.vitals.map((f) => f.metric)).toEqual(month.vitals.map((f) => f.metric))
    expect(year.days).toEqual([])
    expect(year.vitals.every((f) => f.daily.length === 0 && (f.weekly?.length ?? 0) > 0)).toBe(true)
    expect(year.hero.daily.length).toBeGreaterThan(0)
    expect(year.hero.weekly?.length).toBeGreaterThan(0)
    expect(year.events.map((e) => [e.kind, e.result, e.heartRateBpm])).toEqual([
      ['ecg', 'INCONCLUSIVE', null], ['ecg', 'ATRIAL_FIBRILLATION', 97], ['irregular_rhythm', null, null], ['ecg', 'NORMAL_SINUS_RHYTHM', 64],
    ])
  })
})
