// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useWeightPeriod } from '../src/data/usePeriodRead.js'
import type { PeriodReadInput } from '../src/data/usePeriodRead.js'
import { useWriteOverride } from '../src/data/useAnnotations.js'
import type { WeightPeriodData } from '../src/data/periodTypes.js'
import { usePeriodShell, usePeriodSource } from '../src/pages/period/usePeriodPage.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { flush } from './flush.js'
import { weightPeriod } from './fixtures/weightPeriod.js'

let container: HTMLDivElement | null = null
let root: Root | null = null
const originalFetch = globalThis.fetch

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
  globalThis.fetch = originalFetch
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

/** Mounts `node` as PERSON over a fetch that records every request's path and query. */
async function mount(node: ReactNode): Promise<{ calls: string[], client: QueryClient }> {
  const calls: string[] = []
  globalThis.fetch = (async (req: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(req instanceof Request ? req.url : String(req), 'http://localhost')
    if (init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'o1', affected: { from: '2026-12-22', to: '2026-12-22' }, applied: true }), { status: 200 })
    }
    calls.push(url.pathname + url.search)
    return new Response(JSON.stringify(url.pathname.endsWith('/weight/period') ? weightPeriod() : []), { status: 200 })
  }) as typeof fetch
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(queryKeys.session(), PERSON)
  act(() => { root?.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>) })
  await flush(client, () => container!.innerHTML)
  return { calls, client }
}

function Read({ input }: { input: PeriodReadInput }) {
  useWeightPeriod(input)
  return null
}

describe('useWeightPeriod', () => {
  it('asks for the weight period with its range, anchor and source', async () => {
    const { calls } = await mount(<Read input={{ range: 'month', anchor: '2026-12-23', source: 'scale' }} />)
    expect(calls).toEqual(['/api/v1/p/p1/weight/period?range=month&anchor=2026-12-23&source=scale'])
  })

  it('asks nothing on the Day tab', async () => {
    const { calls } = await mount(<Read input={{ range: 'day', anchor: '2026-12-23', source: 'all' }} />)
    expect(calls).toEqual([])
  })

  it('asks again after an exclusion is written', async () => {
    function Probe() {
      useWeightPeriod({ range: 'month', anchor: '2026-12-23', source: 'all' })
      const write = useWriteOverride()
      const input = { scope: 'day_metric', targetKey: '{"localDate":"2026-12-22","metric":"weight"}', action: 'exclude', reason: 'wrong scale' } as const
      return <button type="button" onClick={() => write.mutate(input)}>exclude</button>
    }
    const { calls, client } = await mount(<Probe />)
    expect(calls).toHaveLength(1)
    act(() => { container!.querySelector('button')!.click() })
    await flush(client, () => container!.innerHTML)
    expect(calls).toHaveLength(2)
  })
})

describe('usePeriodShell for a payload without a hero', () => {
  const data = weightPeriod()
  const query = { data, isError: false, error: null, refetch: () => undefined }

  it('takes the dates from heroDatesOf and keeps them across renders', async () => {
    const seen: string[][] = []
    function Probe({ title }: { title: string }) {
      const page = usePeriodSource((anchor) => `/?date=${anchor}`)
      const shell = usePeriodShell({
        title, page, query, exportMetrics: ['weight'], lastYearGroups: [],
        heroDatesOf: (d) => d.weight!.points.map((point) => point.localDate),
      })
      seen.push(shell.heroDates)
      return null
    }
    const { client } = await mount(<Probe title="one" />)
    const first = seen.at(-1)!
    act(() => { root?.render(<QueryClientProvider client={client}><Probe title="two" /></QueryClientProvider>) })
    expect(first).toEqual(data.weight!.points.map((point) => point.localDate))
    expect(seen.at(-1)).toBe(first)
  })

  it('cannot be called without heroDatesOf', () => {
    // Never run: pnpm typecheck is what holds it.
    const without = (page: ReturnType<typeof usePeriodSource>, q: { data: WeightPeriodData | undefined, isError: boolean, error: unknown, refetch: () => unknown }) =>
      // @ts-expect-error a payload with no hero has to say where the dates are
      usePeriodShell({ title: 'Weight', page, query: q, exportMetrics: ['weight'], lastYearGroups: [] })
    expect(without).toBeTypeOf('function')
  })
})
