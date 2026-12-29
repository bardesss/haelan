// The last check of a capture: follows every link in the finished recording. It mounts every recorded page
// with the demo's own transport and its rule for what opens (demo/recorded.ts), presses what opens a
// panel or another page (PRESSES, and the points of its charts), gathers where each link leads, and
// mounts those pages too. A page that asks for anything that was not recorded, breaks or has no route
// fails, with the page that leads to it. A new link needs nothing here; a new kind of button that opens
// a page needs a line in PRESSES.
//
// Not pressed: the days of the calendar, which slice.ts checks (unreachableDays), and the control row's
// arrows, date, source and comparison with last year, which can go past the recording (the demo's
// banner says it holds only part of the archive). Its ranges are.
//
// Run by scripts/capture-demo.mjs after the recorder, on the files that ship.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getInstanceByDom } from 'echarts/core'
import { App } from '../../apps/web/src/Shell.js'
import { I18nProvider } from '../../apps/web/src/i18n/index.js'
import { canOpen, limitLinks, matchRoute, navigate, withQuery } from '../../apps/web/src/router.js'
import { NIGHT_ROUTE, ROUTES, WORKOUT_ROUTE } from '../../apps/web/src/routes.js'
import { CHART_VARS } from '../../apps/web/src/charts/tokens.js'
import { ApiError, createDemoTransport } from '../../apps/web/src/demo/client.js'
import { DEMO_CLOCK_MS } from '../../apps/web/src/demo/instant.js'
import { flush } from '../../apps/web/test/flush.js'

// A range pressed on one page would be remembered, and shown by the next page that names none.
vi.mock('../../apps/web/src/ui/rangePreference.js', async (original) => ({ ...(await original<object>()), writeRange: () => {} }))

// A page's numbers and dates each make a format anew, which is a third of the time this check would take.
const formats = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>()
function formatOf<T extends Intl.NumberFormat | Intl.DateTimeFormat>(kind: new (language?: string, options?: object) => T, language?: string, options?: object): T {
  const key = `${kind.name} ${JSON.stringify([language, options])}`
  const known = (formats.get(key) as T | undefined) ?? new kind(language, options)
  formats.set(key, known)
  return known
}
Number.prototype.toLocaleString = function format(this: number, language?: string, options?: object) { return formatOf(Intl.NumberFormat, language, options).format(this) } as typeof Number.prototype.toLocaleString
for (const name of ['toLocaleString', 'toLocaleTimeString'] as const) {
  const original = Date.prototype[name]
  // Without options each has fields of its own.
  Date.prototype[name] = function format(this: Date, language?: string, options?: object) {
    return options === undefined ? original.call(this, language) : formatOf(Intl.DateTimeFormat, language, options).format(this)
  } as typeof original
}

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const outDir = process.env.HAELAN_DEMO_OUT_DIR ?? 'demo/capture/out'
const read = (file: string): unknown => JSON.parse(readFileSync(join(outDir, file), 'utf8'))
const transport = createDemoTransport(async (file) => read(file))

/** What the page now shown asked for and the recording does not have, and what broke on it. */
const missed = new Set<string>()

/** The page a recorded read belongs to, or null for a read no page is named after. */
function pageOf(url: string): string | null {
  const [path = '', search = ''] = url.split('?')
  const query = new URLSearchParams(search)
  const [, name = '', rest = ''] = /^\/api\/v1\/p\/[^/]+\/([^/]+)(?:\/(.+))?$/.exec(path) ?? []
  if (name === 'glance' && rest === '') return withQuery('/', { day: query.get('day') })
  if (name === 'night') return NIGHT_ROUTE.replace(':localDate', rest)
  if (name === 'workout') return WORKOUT_ROUTE.replace(':sessionId', rest)
  if (rest === 'period') return withQuery(`/${name}`, { range: query.get('range'), on: query.get('anchor'), source: query.get('source') })
  return null
}

const restore: (() => void)[] = []
beforeAll(async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if ((init?.method ?? 'GET') !== 'GET') {
      missed.add(`${init!.method} ${url}`)
      return new Response('{}', { status: 500 })
    }
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    try {
      return answer(200, await transport.apiGet(url))
    } catch (error) {
      missed.add(error instanceof ApiError ? url : `${url}: ${String(error)}`)
      return answer(404, { error: 'not_recorded' })
    }
  }) as typeof globalThis.fetch
  restore.push(() => { globalThis.fetch = original })
  // What ErrorBoundary says when it draws an error in the place of a card or a page.
  const say = console.error
  vi.spyOn(console, 'error').mockImplementation((...said: unknown[]) => {
    if (said[0] === 'a card failed to render') missed.add(`${said[0]}: ${String(said[1])}`)
    say(...said)
  })
  vi.setSystemTime(DEMO_CLOCK_MS)
  restore.push(() => { vi.useRealTimers() })
  // The manifest is in after the first read, so the first page is already held to the rule.
  await transport.apiGet('/api/auth/me')
  limitLinks(transport.opens)
  restore.push(() => { limitLinks(() => true) })
})
afterAll(() => { for (const undo of restore) undo() })

/** Whether a chart draws a point for this value, since a visitor can only press what is drawn. */
function isDrawn(item: unknown): boolean {
  const value = typeof item === 'object' && item !== null && 'value' in item ? item.value : item
  return !(Array.isArray(value) ? value : [value]).some((part) => part === null || part === undefined || part === '-')
}

const PANEL = 'a row or tile with a panel'

/** What a press opens a panel or another page with, each found somewhere in the demo (checked below). */
const PRESSES = {
  'a "show all"': '.period-list-toggle',
  [PANEL]: 'main button[aria-haspopup="dialog"][aria-expanded="false"]',
  'an arrow': '.day-nav-btn[aria-keyshortcuts^="Arrow"]:not(:disabled)',
  'the calendar': '.day-nav-btn[aria-haspopup]',
  'a week bar': 'button.week-bar-slot',
  'a range': '.controls .segment[aria-pressed="false"]:not(:disabled)',
}

describe('the links of the finished recording', () => {
  it('each lead to a page that was recorded whole', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    async function show(path: string): Promise<void> {
      act(() => {
        navigate(path, { replace: true })
        root.render(<I18nProvider lng="en"><QueryClientProvider client={client}><App key={path} /></QueryClientProvider></I18nProvider>)
      })
      await flush(client, () => container.innerHTML)
    }

    const pressed = new Map<string, number>()
    const rows = new Set<string>()
    /** Every address the page now shown, at `path`, leads to. */
    async function leadsTo(path: string): Promise<Set<string>> {
      const [page, search = ''] = path.split('?')
      const source = new URLSearchParams(search).get('source')
      const found = new Set<string>()
      const gather = () => {
        for (const link of container.querySelectorAll('a[href^="/"]')) {
          const href = link.getAttribute('href')!.split('#')[0]!
          if (href !== '' && !href.startsWith('/api/') && !href.startsWith('/oauth/')) found.add(href)
        }
      }
      // An opener that leaves the page says where it goes, and the page stays.
      const push = vi.spyOn(window.history, 'pushState').mockImplementation((_state, _title, to) => { found.add(String(to)) })
      const count = (what: string) => pressed.set(what, (pressed.get(what) ?? 0) + 1)
      try {
        gather()
        // Found anew for every press, since one can draw its page's charts again.
        const charts = () => [...container.querySelectorAll<HTMLElement>('[_echarts_instance_]')].flatMap((host) => getInstanceByDom(host) ?? [])
        for (let at = 0; at < charts().length; at += 1) {
          const { xAxis = [], series: drawn = [] } = charts()[at]!.getOption() as { xAxis?: { type?: string }[], series?: { silent?: boolean, data?: unknown[] }[] }
          // The hundreds of moments of the page's own day, which lead to no other page.
          if (xAxis.some(({ type }) => type === 'time')) continue
          for (const [seriesIndex, { silent = false, data = [] }] of drawn.entries()) {
            if (silent) continue
            for (const [dataIndex, value] of data.entries()) {
              if (!isDrawn(value)) continue
              const before = found.size
              const chart = charts()[at] as unknown as { trigger: (name: string, event: object) => void }
              act(() => { chart.trigger('click', { componentType: 'series', seriesIndex, dataIndex, data: value, value }) })
              gather()
              if (found.size > before) count('a point of a chart')
            }
          }
        }
        for (const [what, selector] of Object.entries(PRESSES)) {
          for (const button of [...container.querySelectorAll<HTMLElement>(selector)]) {
            // A day's row on Month is the one on Week and Year too, and opens the same panel there.
            const row = `${page} ${source ?? ''} ${button.getAttribute('aria-label') ?? button.textContent}`
            if (what === PANEL && rows.has(row)) continue
            rows.add(row)
            await act(async () => { button.click() })
            count(what)
            gather()
          }
        }
      } finally {
        push.mockRestore()
      }
      return found
    }

    const recorded = Object.keys(read('manifest.json') as Record<string, string>)
    const from = new Map<string, string>()
    for (const path of [...ROUTES.map((route) => route.path).filter((path) => !path.includes(':')), ...recorded.flatMap((url) => pageOf(url) ?? [])]) {
      from.set(path, 'the recording itself')
    }
    // The rule may not hide what is there: every page with a recording of its own opens.
    expect([...from.keys()].filter((path) => !canOpen(path)), 'recorded pages the demo does not open').toEqual([])
    const dead: string[] = []
    // A Map gives what is added to it while it is walked, so a page found on the way is shown as well.
    for (const [path, origin] of from) {
      missed.clear()
      if (!ROUTES.some((route) => matchRoute(route.path, path.split('?')[0]!))) missed.add('no page at this address')
      await show(path)
      if (missed.size > 0) {
        dead.push(`${path} (from ${origin}): ${[...missed].join(', ')}`)
        client.removeQueries({ predicate: (query) => query.state.status === 'error' })
        continue
      }
      // The Day range goes on to the day or the night itself, which is followed as its own page.
      const at = `${window.location.pathname}${window.location.search}`
      if (at !== path) {
        if (!from.has(at)) from.set(at, path)
        continue
      }
      // A link that is not drawn may not take what it said along.
      const empty = [...container.querySelectorAll('li')].filter((item) => item.textContent === '' && item.querySelector('svg, img, button, input') === null)
      if (empty.length > 0) dead.push(`${path}: ${empty.length} empty list items in ${empty[0]!.parentElement!.className}`)
      const found = await leadsTo(path)
      // What a panel asked for as it opened.
      await flush(client, () => container.innerHTML)
      if (missed.size > 0) dead.push(`a panel on ${path}: ${[...missed].join(', ')}`)
      client.removeQueries({ predicate: (query) => query.state.status === 'error' })
      for (const to of found) if (!from.has(to)) from.set(to, path)
    }
    act(() => { root.unmount() })
    container.remove()

    console.log(`followed ${from.size} pages: ${[...pressed].map(([what, times]) => `${what} ${times}x`).join(', ')}`)
    expect(dead, `${dead.length} pages the demo leads to and cannot show`).toEqual([])
    // A renamed class would otherwise pass over every one of its links.
    expect([...Object.keys(PRESSES), 'a point of a chart'].filter((what) => !pressed.has(what)), 'openers no page has').toEqual([])
    // The rule recognises these by one read of their traces, and would otherwise drop the source from every link.
    expect([...from.keys()].filter((path) => /^\/sleep\/night\/.*\?source=/.test(path)), 'nights on one source').not.toEqual([])
  }, 30 * 60_000)
})
