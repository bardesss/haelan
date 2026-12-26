// @vitest-environment happy-dom
//
// The menu rule in the running shell, where its answer comes from a request: rail-hidden-pages
// covers the rule itself, and this covers the rail, More and the go-to box following it while
// that request is open, after it failed, and when a later answer differs.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act, useEffect } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { Shell } from '../src/Shell.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { dataTypesKey, useDataTypes } from '../src/data/useDataTypes.js'
import { statusKey, useStatusPanel } from '../src/data/useStatusPanel.js'
import type { StatusPanel } from '../src/data/useStatusPanel.js'
import { navigate } from '../src/router.js'
import type { Session } from '../src/auth/session.js'
import { pumpUntil } from './flush.js'

// Stand-in pages, for the reason error-boundary.test.tsx gives: what is asserted here is the menu
// around the page. That the real table has /nutrition is shell.test.tsx's to say.
vi.mock('../src/routes.js', () => ({
  movedTo: () => null,
  ROUTES: [
    { path: '/', element: 'the dashboard' },
    { path: '/weight', element: 'the weight page' },
    { path: '/nutrition', element: 'the nutrition page' },
  ],
}))

const PERSON: Session = {
  personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

const dataTypes = (hasData: boolean) => ({
  items: [
    { id: 'nutrition-log', tier: 'daily', excluded: false, hasData, fromPhone: false },
    { id: 'hydration-log', tier: 'daily', excluded: false, hasData: false, fromPhone: false },
  ],
})

let container: HTMLDivElement
let root: Root
let client: QueryClient
/** What the data-types request answers now; null leaves it open. */
let reply: (() => Response) | null
let asked: number
/** What the tree on screen was last drawn from; see Reader. */
let shown: { answer: 'pending' | 'success' | 'error', lastFinishedAtMs: number | null | undefined }

const ok = (hasData: boolean) => () => Response.json(dataTypes(hasData))
const broken = () => Response.json({ error: { kind: 'internal' } }, { status: 500 })

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  reply = null
  asked = 0
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (!String(url).endsWith('/data-types')) return new Promise(() => {})
    asked += 1
    return reply === null ? new Promise(() => {}) : Promise.resolve(reply())
  }))
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

/**
 * Reads what the shell reads, beside it. The query cache has an answer before the shell does:
 * react-query tells its readers on a later turn, so a test that waits for the cache can look at the
 * menu from before it. It tells all readers of an answer together and React draws them in one
 * commit, so once this has it, so has the menu, also when the answer leaves the menu as it was.
 */
function Reader(): null {
  const { isPending, isError } = useDataTypes()
  const lastFinishedAtMs = useStatusPanel().data?.sync?.lastFinishedAtMs
  useEffect(() => {
    shown = { answer: isPending ? 'pending' : isError ? 'error' : 'success', lastFinishedAtMs }
  }, [isPending, isError, lastFinishedAtMs])
  return null
}

function mount({ phone = false, staleTime = Infinity } = {}): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone, media: query,
    addEventListener: () => {}, removeEventListener: () => {},
  }))
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })
  client.setQueryDefaults(queryKeys.session(), { staleTime: Infinity })
  client.setQueryData(queryKeys.session(), PERSON)
  shown = { answer: 'pending', lastFinishedAtMs: undefined }
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng="en"><Shell /><Reader /></I18nProvider>
      </QueryClientProvider>,
    )
  })
}

const settled = (answer: 'success' | 'error') =>
  pumpUntil(() => shown.answer === answer, `the shell to have the data types end in ${answer}`)

/** Whether the rail lists a page or, on a phone, More does. */
function railHas(path: string): boolean {
  const more = container.querySelector<HTMLElement>('[data-testid="more-open"]')
  if (more === null) return container.querySelector(`.rail a[href="${path}"]`) !== null
  act(() => { more.click() })
  const listed = container.querySelector(`.more-sheet a[href="${path}"]`) !== null
  act(() => { container.querySelector<HTMLElement>('[data-testid="more-close"]')!.click() })
  return listed
}

function goToHas(name: string): boolean {
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })) })
  const names = [...document.querySelectorAll('dialog[open] [role="option"]')].map((option) => option.textContent)
  expect(names, 'the go-to box did not open').toContain('Weight')
  act(() => { document.querySelector<HTMLDialogElement>('dialog[open]')!.close() })
  return names.includes(name)
}

const page = () => container.querySelector('main.main')!.textContent

/** The rail or More and the go-to box say the same, and the page behind the address is up. */
function expectListed(listed: boolean): void {
  expect(railHas('/weight')).toBe(true)
  expect(railHas('/nutrition')).toBe(listed)
  expect(goToHas('Nutrition')).toBe(listed)
}

describe.each([['the rail', false], ['More on a phone', true]])('Nutrition in %s and the go-to box', (_name, phone) => {
  beforeEach(() => { window.history.replaceState(null, '', '/nutrition') })

  it('is absent while the answer is loading, and opens by its address', () => {
    mount({ phone })
    expectListed(false)
    expect(page()).toBe('the nutrition page')
  })

  it('is absent after the answer failed, and opens by its address', async () => {
    reply = broken
    mount({ phone })
    await settled('error')
    expectListed(false)
    expect(page()).toBe('the nutrition page')
  })

  it('is absent for somebody who never logged, and opens by its address', async () => {
    reply = ok(false)
    mount({ phone })
    await settled('success')
    expectListed(false)
    expect(page()).toBe('the nutrition page')
  })

  it('is listed for somebody who did', async () => {
    reply = ok(true)
    mount({ phone })
    await settled('success')
    expectListed(true)
    expect(page()).toBe('the nutrition page')
  })
})

describe('the menu keeping up', () => {
  it('lists Nutrition once a sync that brought food has finished', async () => {
    reply = ok(false)
    mount()
    await settled('success')
    expect(railHas('/nutrition')).toBe(false)

    // One answer at a time: two before the shell has read the first would reach it as a single
    // first answer.
    const statusSays = async (lastFinishedAtMs: number) => {
      const panel: StatusPanel = {
        connections: [], problems: 0, hiddenDevices: 0,
        sync: { running: false, lastFinishedAtMs, lastRowsWritten: 1, lastFailed: 0, cooldownRemainingMs: 0 },
      }
      client.setQueryData(statusKey('p1'), panel)
      await pumpUntil(() => shown.lastFinishedAtMs === lastFinishedAtMs, `the shell to read finish ${lastFinishedAtMs}`)
    }
    await statusSays(1)
    expect(asked, 'the first status is no sync finishing').toBe(1)
    reply = ok(true)
    await statusSays(2)
    await pumpUntil(() => railHas('/nutrition'), 'Nutrition to be listed after the sync')
  })

  // An upload from the phone is no sync run, so nothing announces it. A page's own reads are asked
  // again when the reader opens it, once they are old enough; the shell never mounts again.
  it('asks again on the way to another page when its answer is old', async () => {
    reply = ok(false)
    mount({ staleTime: 0 })
    await settled('success')
    expect(railHas('/nutrition')).toBe(false)
    reply = ok(true)
    act(() => { navigate('/weight') })
    await pumpUntil(() => railHas('/nutrition'), 'Nutrition to be listed after navigating')
  })

  it('does not ask again while its answer is fresh, nor for a change of period', async () => {
    reply = ok(false)
    mount()
    await settled('success')
    act(() => { navigate('/weight') })
    expect(asked).toBe(1)

    act(() => { root.unmount() })
    root = createRoot(container)
    mount({ staleTime: 0 })
    await settled('success')
    const before = asked
    act(() => { navigate('/weight?range=week') })
    expect(asked).toBe(before)
  })

  // The last answer still stands: a hiccup must not take a page out of the menu.
  it('keeps Nutrition listed when a later request fails', async () => {
    reply = ok(true)
    mount({ staleTime: 0 })
    await settled('success')
    reply = broken
    act(() => { navigate('/weight') })
    await settled('error')
    expect(railHas('/nutrition')).toBe(true)
  })
})
