// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { activityDayKey, useActivityDay } from '../src/data/useActivityDay.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { flush } from './flush.js'
import { activityDayBody } from './activityDayFixture.js'

let container: HTMLDivElement
let root: Root
let seen: ReturnType<typeof useActivityDay>
let asked: string[]
let answer: () => Response

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  asked = []
  answer = () => new Response(JSON.stringify(activityDayBody()), { headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => { asked.push(String(input)); return answer() })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.UTC(2026, 8, 23, 9, 40))
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function Probe({ day }: { day: string }) { seen = useActivityDay(day); return null }

async function mount(day: string, session = true): Promise<QueryClient> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  if (session) client.setQueryData(queryKeys.session(), PERSON)
  await show(client, day)
  return client
}
async function show(client: QueryClient, day: string): Promise<void> {
  act(() => { root.render(<QueryClientProvider client={client}><Probe day={day} /></QueryClientProvider>) })
  await flush(client, () => container.innerHTML)
}

describe('useActivityDay', () => {
  it('reads the one day it is given', async () => {
    await mount('2026-09-22')
    expect(asked).toEqual(['/api/v1/p/p1/activity/day/2026-09-22'])
    expect(seen).toEqual({ day: activityDayBody(), isPending: false })
  })

  it('asks for nothing before the session names a person', async () => {
    answer = () => new Response('{}', { status: 401 })
    await mount('2026-09-22', false)
    expect(asked.filter((url) => url.includes('/activity/day'))).toEqual([])
  })

  it('has no day after a failed request, and is no longer waiting for one', async () => {
    answer = () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } })
    await mount('2026-09-22')
    expect(seen).toEqual({ day: undefined, isPending: false })
  })

  it('reads a day again once it is over, since its figures are judged only then', async () => {
    const client = await mount('2026-09-23')
    vi.setSystemTime(Date.UTC(2026, 8, 24, 9, 40))
    act(() => { root.unmount() })
    root = createRoot(container)
    await show(client, '2026-09-23')
    expect(asked).toHaveLength(2)
  })

  it('is keyed under the resource a correction invalidates', () => {
    expect(activityDayKey('p1', '2026-09-22', '2026-09-23').slice(0, 3)).toEqual(queryKeys.resource('p1', 'activity-day'))
  })
})
