// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { nightPageKey, useNightPage } from '../src/data/useNightPage.js'
import type { NightPageData, PageFigure } from '../src/data/useNightPage.js'
import { statusKey, useRefreshOnSyncFinish, useStatusPanel } from '../src/data/useStatusPanel.js'
import type { StatusPanel } from '../src/data/useStatusPanel.js'
import { NightMorning } from '../src/pages/sleep/night/NightMorning.js'
import { nightPageFixture } from './fixtures/nightPage.js'
import { flush } from './flush.js'

// happy-dom applies no stylesheet, so the card's strips throw "missing chart token" without this.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam',
  effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

const status = (running: boolean, lastFinishedAtMs: number): StatusPanel => ({
  connections: [], problems: 0, hiddenDevices: 0,
  sync: { running, lastFinishedAtMs, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 },
})

const none = (figure: PageFigure): PageFigure => ({ ...figure, value: null, standing: null, judged: null })

/** The fixture's night before the watch has synced: no resting heart rate, HRV, dip or score yet. */
function beforeSync(page: NightPageData): NightPageData {
  const { morning } = page
  return {
    ...page,
    morning: {
      ...morning, restingHeartRate: none(morning.restingHeartRate), hrv: none(morning.hrv), heartRateDip: none(morning.heartRateDip),
      recovery: { ...morning.recovery, band: null, missing: ['hrv', 'restingHeartRate'], index: { ...morning.recovery.index, value: null, asOfDate: null } },
    },
  }
}

let container: HTMLDivElement
let root: Root
let originalFetch: typeof fetch
let served: NightPageData

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === `/api/v1/p/p1/night/${served.localDate}`
      ? new Response(JSON.stringify(served), { status: 200 })
      : originalFetch(input, init)) as typeof fetch
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  globalThis.fetch = originalFetch
})

/** The card on its page's own query, beside the two hooks the shell's status icon watches a sync with. */
function Harness({ localDate }: { localDate: string }) {
  useRefreshOnSyncFinish(useStatusPanel().data)
  const page = useNightPage(localDate).data
  return page === undefined ? null : <NightMorning page={page} />
}

const rows = () => [...container.querySelectorAll('.figure-row-label')].map((el) => el.textContent)

describe('today\'s morning after, once the watch syncs', () => {
  it('picks up the readings when the sync ends, without a reload', async () => {
    const after = nightPageFixture()
    served = after
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), PERSON)
    client.setQueryData(statusKey('p1'), status(true, 1))
    client.setQueryData(nightPageKey('p1', after.localDate), beforeSync(after))
    act(() => {
      root.render(
        <I18nProvider lng="en"><QueryClientProvider client={client}><Harness localDate={after.localDate} /></QueryClientProvider></I18nProvider>,
      )
    })

    expect(rows()).toHaveLength(3)
    expect(rows()).not.toContain('Resting heart rate')
    expect(container.textContent).toContain('Not scored')

    act(() => { client.setQueryData(statusKey('p1'), status(false, 2)) })
    await flush(client, () => container.innerHTML)

    expect(rows()).toHaveLength(6)
    expect(rows()).toContain('Resting heart rate')
    expect(container.textContent).not.toContain('Not scored')
  })
})
