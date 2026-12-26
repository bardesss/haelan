// @vitest-environment happy-dom
//
// happy-dom because the page's arrows are buttons that navigate on click, and the only way to see
// where one goes is to press it and read the URL it left behind.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { sourceNamesKey } from '../src/data/useSourceNames.js'
import { statusKey } from '../src/data/useStatusPanel.js'
import { workoutPageKey } from '../src/data/useWorkoutPage.js'
import type { WorkoutPageData } from '../src/data/useWorkoutPage.js'
import type { WorkoutSessionDetail } from '../src/data/useSessions.js'
import * as echarts from 'echarts'
import { CHART_VARS, readChartTokens } from '../src/charts/tokens.js'
import { SESSION_ZONE_KEYS, ZONE_TOKENS } from '../src/charts/ZoneBar.js'
import { PageHeader } from '../src/components/PageHeader.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { WorkoutDetail } from '../src/pages/WorkoutDetail.js'
import { navigate } from '../src/router.js'
import { expectFocusRoundTrip } from './noteDialog.js'
import { pumpUntil } from './flush.js'
import {
  NAV_PREVIOUS_ID, NEXT_ID, PREVIOUS_ID, ROUTE_FIXTURE, SPLITS_FIXTURE, WORKOUT_ID,
  ridePageFixture, rideSessionFixture, saunaPageFixture, strengthPageFixture, strengthSessionFixture, swimPageFixture,
  workoutPageFixture, workoutSessionFixture,
} from './fixtures/workoutPage.js'
import type { IntradayPoint } from '../src/data/useIntraday.js'
import { pausesOf } from '../src/pages/activity/workout/workoutText.js'

// happy-dom applies no stylesheet, so the page's charts throw "missing chart token" without this.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

/**
 * Sets custom properties for one test and hands back what undoes it: each property restored to
 * the value it had before (the file-level stub's, when it set one), or removed when it had none,
 * so a later test never inherits a value this one invented.
 */
function overrideVars(values: Record<string, string>): () => void {
  const style = document.documentElement.style
  const before = Object.keys(values).map((variable) => [variable, style.getPropertyValue(variable)] as const)
  for (const [variable, value] of Object.entries(values)) style.setProperty(variable, value)
  return () => {
    for (const [variable, value] of before) {
      if (value === '') style.removeProperty(variable)
      else style.setProperty(variable, value)
    }
  }
}

let container: HTMLDivElement | null = null
let root: Root | null = null
let restoreFetch: (() => void) | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  window.history.replaceState(null, '', `/activity/${WORKOUT_ID}`)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
  restoreFetch?.()
  restoreFetch = null
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 450, sleepUseBaseline: false, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

type Answer = { status: number, body: unknown }
const NO_SUCH_WORKOUT: Answer = { status: 404, body: { error: { code: 'not_found', reason: 'no_such_workout', message: 'no workout' } } }

/**
 * Everything the page asks for beyond what the cache is seeded with: the old sections still below
 * the new ones (the trace's intraday window), answering empty, and the workout page itself
 * answering `page`, which only the cases that seed nothing ever reach.
 */
let tracePoints: IntradayPoint[] = []
// What the trace read says it thinned, null (the whole series) unless a test sets it.
let traceReduction: { method: 'lttb' | 'minmax', from: number, to: number } | null = null
// Every URL the page asked for, in order.
let fetched: string[] = []
// The answer to the sync button's POST /api/sync/run, and the status the page reads beside it.
let syncAnswer: Answer = { status: 202, body: { started: true } }
let statusAnswer: unknown = {}
// The last mount's client, so a test can stand in for the shell's status poll.
let mounted: QueryClient | null = null

function stubFetch(page: Answer): void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.includes('/api/auth/me')) return json(PERSON)
    fetched.push(url)
    if (url === '/api/sync/run' && init?.method === 'POST') return json(syncAnswer.body, syncAnswer.status)
    if (url === '/api/status') return json(statusAnswer)
    if (url.includes('/workout/')) return json(page.body, page.status)
    // An unseeded session read fails the way the page read is told to.
    if (url.includes(`/sessions/${WORKOUT_ID}`)) return json(page.body, page.status)
    if (url.includes('/intraday/window')) return json({ points: tracePoints, reduction: traceReduction })
    if (url.includes('/sources')) return json({ items: [] })
    return json({ items: [], cursor: null })
  }) as typeof fetch
  restoreFetch = () => {
    globalThis.fetch = original; tracePoints = []; traceReduction = null; fetched = []
    syncAnswer = { status: 202, body: { started: true } }; statusAnswer = {}; mounted = null
  }
}

async function mount(
  page: WorkoutPageData | null, session: WorkoutSessionDetail = workoutSessionFixture(),
  lng: 'en' | 'nl' = 'en', answer: Answer = NO_SUCH_WORKOUT, seedSession = true,
): Promise<HTMLDivElement> {
  stubFetch(answer)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  mounted = client
  client.setQueryData(queryKeys.session(), PERSON)
  client.setQueryData(sourceNamesKey('p1'), { items: [] })
  if (seedSession) client.setQueryData(queryKeys.resource('p1', 'session', { sessionId: WORKOUT_ID }), session)
  if (page !== null) client.setQueryData(workoutPageKey('p1', WORKOUT_ID), page)
  act(() => {
    root!.render(<I18nProvider lng={lng}><QueryClientProvider client={client}><WorkoutDetail /></QueryClientProvider></I18nProvider>)
  })
  await pumpUntil(() => !container!.innerHTML.includes('>Loading<') && !container!.innerHTML.includes('>Laden<'), 'the workout page to leave its loading state')
  await pumpUntil(() => client.isFetching() + client.isMutating() === 0, 'the page to have nothing left in flight')
  return container!
}

const text = (host: ParentNode, selector: string) => host.querySelector(selector)?.textContent
const button = (host: ParentNode, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)

// Each mini row as [label, value, verdict], cell by cell, so a value that changed format fails on
// its own cell rather than hiding inside a run of text.
function minis(host: ParentNode): string[][] {
  return [...host.querySelectorAll('.detail-minis .figure-row')].map((row) => [
    text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '', text(row, '.figure-row-verdict') ?? '',
  ])
}

// How many sessions of a strip carry a shaded usual band: Sparkline's per-point band series.
function bandCount(chart: HTMLDivElement): number {
  const option = echarts.getInstanceByDom(chart)?.getOption() as { series: { type: string, data?: unknown[] }[] }
  return option.series.find((s) => s.type === 'custom')?.data?.length ?? 0
}

// The comparison table, one array of cell texts per body row.
function compared(host: ParentNode): string[][] {
  return [...host.querySelectorAll('.workout-compared tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''))
}

describe('the workout page\'s top', () => {
  // The dashboard's own header (PageHeader), as the night page's: the title, then when and who on
  // one line, and nothing else - the note and the name live in cards.
  it('is the shared header, titled with the exercise type, saying when it ran and who recorded it', async () => {
    const host = await mount(workoutPageFixture())
    expect(host.firstElementChild?.className).toBe('detail-page')
    expect(text(host, '.detail-page > .dash-header h1.dash-title')).toBe('Running')
    expect(text(host, '.dash-header .dash-date')).toBe('Friday, September 4, 18:00–18:34 · watch')
    expect(host.querySelector('.dash-header')!.textContent).not.toContain('Easy start')
  })

  // No card repeats the times, and a phone has no pointer to read a tooltip with, so there the line
  // takes the short date and wraps (app.css's .dash-date-wraps) instead of ending in an ellipsis.
  it('wraps its line on a phone, under the short date, and keeps that height while it loads', async () => {
    const realMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: query === PHONE_MEDIA_QUERY, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    try {
      const line = (await mount(workoutPageFixture())).querySelector('.dash-header .dash-date')!
      expect(line.textContent).toBe('Fri, Sep 4, 18:00–\u206018:34 · watch')
      expect(line.classList).toContain('dash-date-wraps')
      expect(renderToStaticMarkup(<PageHeader title="Workout" wrapsOnPhone />)).toContain('class="dash-date dash-date-wraps" aria-hidden="true"')
    } finally { window.matchMedia = realMatchMedia }
  })

  it('quotes the workout\'s note in the day block, beside the day\'s own words', async () => {
    const card = cardLabelled(await mount(workoutPageFixture()), 'That day')!
    expect([...card.querySelectorAll('.day-log-note')].map((note) => note.textContent)).toEqual(['“Easy start, pushed the last kilometre.”'])
  })

  it('names the workout in the About line only when the name says something the type does not', async () => {
    // The fixture's displayName is "Running", the type's own label: said once, not twice.
    expect(text(cardLabelled(await mount(workoutPageFixture()), 'About this workout')!, '.detail-about-line'))
      .toBe('Recorded by watch · exclude or add a note')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const session = workoutSessionFixture()
    const named = { ...session, attrs: { ...(session.attrs as object), displayName: 'Morning run' } }
    const host = await mount(workoutPageFixture(), named)
    expect(text(cardLabelled(host, 'About this workout')!, '.detail-about-line'))
      .toBe('Recorded by watch · named “Morning run” · exclude or add a note')
    expect(host.querySelector('.dash-header')!.textContent).not.toContain('Morning run')
  })

  it('says nothing about a note the workout does not have', async () => {
    const host = await mount(strengthPageFixture(), strengthSessionFixture())
    expect(host.textContent).not.toContain('Easy start')
  })

  it('steps to the neighbouring workouts the payload names, of any type', async () => {
    const host = await mount(workoutPageFixture())
    act(() => { button(host, 'Previous workout')!.click() })
    expect(window.location.pathname).toBe(`/activity/${NAV_PREVIOUS_ID}`)
    act(() => { navigate(`/activity/${WORKOUT_ID}`) })
    act(() => { button(host, 'Next workout')!.click() })
    expect(window.location.pathname).toBe(`/activity/${NEXT_ID}`)
  })

  it('leaves the arrow keys to the map when they are pressed on it', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    // MapLibre never loads under happy-dom (the SVG drawing stands in), so a stand-in for its
    // container: the live map pans on the arrow keys, which must not also step to another workout.
    const map = document.createElement('div')
    map.className = 'workout-route-map'
    host.querySelector('.workout-map')!.append(map)
    act(() => { map.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(window.location.pathname).toBe(`/activity/${WORKOUT_ID}`)
  })

  it('disables the arrow with no workout behind it', async () => {
    const host = await mount({ ...workoutPageFixture(), nav: { previous: NAV_PREVIOUS_ID, next: null } })
    expect(button(host, 'Next workout')!.disabled).toBe(true)
    expect(button(host, 'Previous workout')!.disabled).toBe(false)
  })

  it('links back to every workout with the header row\'s button, no arrow glyph', async () => {
    const host = await mount(workoutPageFixture())
    const link = host.querySelector<HTMLAnchorElement>('.dash-header .day-nav a.button.day-nav-back')
    expect(link?.textContent).toBe('All workouts')
    expect(link?.getAttribute('href')).toBe('/activity')
  })
})

describe('the workout page\'s hero', () => {
  it('leads with the pace, where it sits against the usual, and how it ranks among recent runs', async () => {
    const host = await mount(workoutPageFixture())
    expect(host.querySelector('.detail-hero')?.closest('.card')?.querySelector('.label')?.textContent).toBe('Pace')
    expect(text(host, '.detail-hero-value')).toBe('5:24\u00a0/km')
    expect(text(host, '.detail-hero .detail-verdict')).toBe('within your usual 5:22 – 5:36\u00a0/km')
    expect(host.querySelector('.detail-hero .detail-verdict')?.className).toBe('detail-verdict')
    expect(text(host, '.workout-hero-rank')).toBe('Faster than 17 of your last 20 of this type')
    expect(text(host, '.detail-hero .dash-caption')).toBe('this workout and the 9 of this type before it · higher = faster')
    expect(host.querySelector('.detail-hero [role="img"][aria-label="Pace"]')).not.toBeNull()
  })

  // The caption counts the points the strip draws, never a fixed "nine": a type done four times
  // before draws five points and says so, and one done once before says "the one".
  it('captions the strip with the number of earlier workouts it actually draws', async () => {
    const page = workoutPageFixture()
    const short = { ...page.figures.pace!, strip: page.figures.pace!.strip.slice(-4) }
    const host = await mount({ ...page, figures: { ...page.figures, pace: short } })
    expect(text(host, '.detail-hero .dash-caption')).toBe('this workout and the 3 of this type before it · higher = faster')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const two = { ...page.figures.pace!, strip: page.figures.pace!.strip.slice(-2) }
    const pair = await mount({ ...page, figures: { ...page.figures, pace: two } }, workoutSessionFixture(), 'nl')
    expect(text(pair, '.detail-hero .dash-caption')).toBe('deze training en de vorige van dit type · hoger = sneller')
  })

  // "Faster than 20 of your last 20" reads as a sum to check; every one of them is "all".
  it('says "all" when the workout beat every one it is ranked against', async () => {
    const page = workoutPageFixture()
    const host = await mount({ ...page, rank: { better: 20, of: 20 } })
    expect(text(host, '.workout-hero-rank')).toBe('Faster than all of your last 20 of this type')
  })

  // verdictTone, as the night's hero: better or worse on a judged figure, outside the usual on one
  // judged neither way.
  it('colours its verdict the way every other verdict on the page is coloured', async () => {
    const page = workoutPageFixture()
    const faster = { ...page.figures.pace!, value: 300, standing: 'below' as const, judged: 'better' as const }
    const fast = await mount({ ...page, figures: { ...page.figures, pace: faster } })
    expect(fast.querySelector('.detail-hero .detail-verdict')?.className).toBe('detail-verdict better')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const strength = strengthPageFixture()
    const long = { ...strength.figures.movingTime!, baseline: { center: 2000, low: 1800, high: 2200, thin: false }, standing: 'above' as const, judged: null }
    const host = await mount({ ...strength, figures: { ...strength.figures, movingTime: long } }, strengthSessionFixture())
    expect(host.querySelector('.detail-hero .detail-verdict')?.className).toBe('detail-verdict is-out')
  })

  it('draws no rank beside a thin usual, or when the server says why there is nothing to compare', async () => {
    const page = workoutPageFixture()
    const pace = { ...page.figures.pace!, baseline: { ...page.figures.pace!.baseline!, thin: true }, standing: null, judged: null }
    const thin = await mount({ ...page, figures: { ...page.figures, pace } })
    expect(thin.querySelector('.workout-hero-rank')).toBeNull()
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const few = await mount({ ...page, comparison: { ...page.comparison, reason: 'too-few' } })
    expect(few.querySelector('.workout-hero-rank')).toBeNull()
  })

  it('turns a pace strip upside down, so a faster run sits higher, and leaves a speed strip the right way up', async () => {
    const yInverse = (h: ParentNode) => {
      const option = echarts.getInstanceByDom(h.querySelector<HTMLDivElement>('.detail-hero [role="img"]')!)?.getOption() as { yAxis: { inverse?: boolean }[] }
      return option.yAxis[0]!.inverse === true
    }
    const paceHost = await mount(workoutPageFixture())
    expect(yInverse(paceHost)).toBe(true)
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const page = workoutPageFixture()
    const speed = { ...page.figures.pace!, key: 'speed' as const, metric: 'speed', unit: 'meters_per_second', precision: 1, direction: 'up' as const,
      value: 3.1, baseline: null, standing: null, judged: null,
      strip: page.figures.pace!.strip.map((point) => ({ ...point, value: point.value === null ? null : 1000 / point.value })) }
    const speedHost = await mount({ ...page, hero: 'speed', figures: { ...page.figures, speed } })
    expect(yInverse(speedHost)).toBe(false)
    expect(text(speedHost, '.detail-hero .dash-caption')).toBe('this workout and the 9 of this type before it')
  })

  it('says how it compares with the previous one of this type, and links to it', async () => {
    const host = await mount(workoutPageFixture())
    expect(text(host, '.workout-hero-previous')).toBe('12\u00a0s/km faster than the previous one, Tuesday, September 1')
    const link = host.querySelector<HTMLAnchorElement>('.detail-hero a.card-link')
    expect(link?.textContent).toBe('View the previous one')
    expect(link?.getAttribute('href')).toBe(`/activity/${PREVIOUS_ID}`)
  })

  it('says slower, not a negative faster, when the pace was slower', async () => {
    const page = workoutPageFixture()
    const host = await mount({ ...page, previous: { ...page.previous!, values: { ...page.previous!.values, pace: 318 } } })
    expect(text(host, '.workout-hero-previous')).toBe('6\u00a0s/km slower than the previous one, Tuesday, September 1')
  })

  it('names the Records best for this type as "your best"', async () => {
    const host = await mount(workoutPageFixture())
    expect(text(host, '.workout-hero-best')).toBe('Your best: fastest kilometre 4:50\u00a0/km (June)')
  })

  // Records' longest is start to finish: beside an elapsed hero it is the same measure, beside a
  // moving-time hero it set elapsed against moving as if one could beat the other.
  it('names the longest only under an elapsed-time hero, never under a moving-time one', async () => {
    const strength = strengthPageFixture()
    const best = { ...strength.best, longest: { value: 3_235_000, sessionId: 'long', localDate: '2026-03-10' } }
    const moving = await mount({ ...strength, best }, strengthSessionFixture())
    expect(moving.querySelector('.workout-hero-best')).toBeNull()
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const { movingTime: _m, ...figures } = strength.figures
    const elapsed = await mount({ ...strength, best, hero: 'elapsed', figures }, strengthSessionFixture())
    expect(text(elapsed, '.workout-hero-best')).toBe('Your best: longest 53:55 (March)')
  })

  it('leads with moving time for a strength session, with no ranking, no previous one and no best', async () => {
    const host = await mount(strengthPageFixture(), strengthSessionFixture())
    expect(host.querySelector('.detail-hero')?.closest('.card')?.querySelector('.label')?.textContent).toBe('Moving time')
    expect(text(host, '.detail-hero-value')).toBe('45:00')
    expect(text(host, '.detail-hero .detail-verdict')).toBe('not enough history for a usual yet')
    expect(host.querySelector('.workout-hero-rank')).toBeNull()
    expect(host.querySelector('.workout-hero-previous')).toBeNull()
    expect(host.querySelector('.workout-hero-best')).toBeNull()
    // One session is one dot, which joins nothing.
    expect(host.querySelector('.detail-hero [role="img"]')).toBeNull()
  })

  it('shades the hero strip with the figure\'s usual band, and draws none for a thin one', async () => {
    const page = workoutPageFixture()
    const bandedHost = await mount(page)
    expect(bandCount(bandedHost.querySelector<HTMLDivElement>('.detail-hero [role="img"]')!)).toBe(10)
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const pace = { ...page.figures.pace!, baseline: { ...page.figures.pace!.baseline!, thin: true }, standing: null, judged: null }
    const thinHost = await mount({ ...page, figures: { ...page.figures, pace } })
    expect(bandCount(thinHost.querySelector<HTMLDivElement>('.detail-hero [role="img"]')!)).toBe(0)
  })
})

describe('the workout page\'s four figures', () => {
  it('are distance, moving time, average heart rate and cardio load, each with its verdict and strip', async () => {
    const host = await mount(workoutPageFixture())
    expect(minis(host)).toEqual([
      ['Distance', '5.20\u00a0km', 'within your usual 4.60 – 5.60\u00a0km'],
      ['Moving time', '28:04', 'within your usual 25:00 – 31:00'],
      ['Avg heart rate', '157\u00a0bpm', 'within your usual 150 – 158\u00a0bpm'],
      ['Cardio load', '71', 'above your usual 55 – 70'],
    ])
    expect(host.querySelectorAll('.detail-minis [role="img"]')).toHaveLength(4)
    expect(host.querySelector('.detail-minis .detail-rows')?.getAttribute('data-columns')).toBe('4')
    // Cardio load sits above its usual on a figure judged neither way: its words take the tone.
    expect(host.querySelectorAll('.detail-minis .figure-row-verdict')[3]?.className).toBe('figure-row-verdict is-out')
    expect(text(host, '.detail-minis .dash-caption')).toBe('each line: this workout and the 9 of this type before it · band = your usual range')
  })

  // No band is drawn behind a strip with a thin usual, so the caption does not name one.
  it('caption no band when none of the strips draws one', async () => {
    const page = workoutPageFixture()
    const thin = (key: 'distance' | 'movingTime' | 'averageHeartRate' | 'cardioLoad') =>
      ({ ...page.figures[key]!, baseline: { ...page.figures[key]!.baseline!, thin: true }, standing: null, judged: null })
    const figures = { ...page.figures, distance: thin('distance'), movingTime: thin('movingTime'), averageHeartRate: thin('averageHeartRate'), cardioLoad: thin('cardioLoad') }
    const host = await mount({ ...page, figures })
    expect(text(host, '.detail-minis .dash-caption')).toBe('each line: this workout and the 9 of this type before it')
  })

  it('leave out a figure the workout has no reading for, and the one the hero already leads with', async () => {
    const host = await mount(strengthPageFixture(), strengthSessionFixture())
    expect(minis(host).map(([label]) => label)).toEqual(['Avg heart rate'])
    // One figure takes the card rather than a quarter of it.
    expect(host.querySelector('.detail-minis .detail-rows')?.getAttribute('data-columns')).toBe('1')
  })

  it('colour each strip dot by where the server said that session stood', async () => {
    const restore = overrideVars({ '--negative': '#ff0000' })
    try {
      const host = await mount(workoutPageFixture())
      // Cardio load's latest session (71) is above its usual 55-70; the first (58) inside it.
      const chart = host.querySelector<HTMLDivElement>('.detail-minis [role="img"][aria-label="Cardio load"]')!
      const option = echarts.getInstanceByDom(chart)?.getOption() as { series: { data: ({ itemStyle?: { color?: string } } | null)[] }[] }
      const dots = option.series.find((s) => Array.isArray(s.data) && s.data.some((d) => d !== null && typeof d === 'object' && 'itemStyle' in d))!
      expect(dots.data.at(-1)?.itemStyle?.color).toBe('#ff0000')
      expect(dots.data[0]?.itemStyle?.color).not.toBe('#ff0000')
    } finally { restore() }
  })

  it('leave out the whole card when none of the four has a reading', async () => {
    const page = workoutPageFixture()
    const { distance: _d, movingTime: _m, averageHeartRate: _a, cardioLoad: _c, ...rest } = page.figures
    const host = await mount({ ...page, figures: rest })
    expect(host.querySelector('.detail-minis')).toBeNull()
  })
})

describe('the workout page\'s compared-with table', () => {
  it('sets this workout beside the previous one, the usual and the best, row by row', async () => {
    const host = await mount(workoutPageFixture())
    expect([...host.querySelectorAll('.workout-compared thead th')].map((th) => th.textContent)).toEqual([
      'Measure', 'This workout', 'Previous · Sep 1', 'Usual', 'Your best',
    ])
    // The corner cell is named for a screen reader, and the table says what it holds: in words for every
    // column and in words without the best, of which the stylesheet shows one.
    expect(host.querySelector('.workout-compared thead th .sr-only')?.textContent).toBe('Measure')
    expect(host.querySelector('.workout-compared caption.sr-only')?.textContent).toBe('This workout beside the previous one of its type, the usual range and your best and the usual range')
    expect(compared(host)).toEqual([
      ['Pace', '5:24\u00a0/km', '5:36\u00a0/km -12\u00a0s/km', '5:22 – 5:36\u00a0/km', 'fastest km 4:50\u00a0/km · June'],
      ['Distance', '5.20\u00a0km', '5.00\u00a0km +0.20', '4.60 – 5.60\u00a0km', '10.40\u00a0km · May'],
      ['Avg heart rate', '157\u00a0bpm', '153\u00a0bpm +4', '150 – 158\u00a0bpm', '—'],
      ['Cardio load', '71', '62 +9', '55 – 70', '—'],
    ])
    expect(host.querySelector('.workout-compared thead a.card-link')?.getAttribute('href')).toBe(`/activity/${PREVIOUS_ID}`)
    expect(text(host, '.workout-compared-footnote')).toBe('This type only · your best from Records')
  })

  // The difference is the difference of the two printed values, so the row adds up: 5.20 against
  // 5.00 reads +0.20, even when the unrounded readings (5204 and 4996 m) differ by 208 m.
  it('computes each difference from the values as printed', async () => {
    const page = workoutPageFixture()
    const distance = { ...page.figures.distance!, value: 5204 }
    const host = await mount({ ...page, figures: { ...page.figures, distance }, previous: { ...page.previous!, values: { ...page.previous!.values, distance: 4996, pace: 335.6 } } })
    expect(compared(host)[1]![2]).toBe('5.00\u00a0km +0.20')
    // 5:24 against 5:36 (335.6 s printed as 5:36): 12 s/km, not 11.6 rounded to 12 by luck.
    expect(compared(host)[0]![2]).toBe('5:36\u00a0/km -12\u00a0s/km')
  })

  // A time hero leads the table with its own row, and the caption and footnote name only the
  // columns that are there.
  it('leads a time hero\'s table with that time, and words its captions for the columns shown', async () => {
    const strength = strengthPageFixture()
    const host = await mount({
      ...strength, previous: { sessionId: PREVIOUS_ID, localDate: '2026-09-01', values: { movingTime: 2600, averageHeartRate: 115 } },
    }, strengthSessionFixture())
    expect(compared(host).map((row) => row[0])).toEqual(['Moving time', 'Avg heart rate'])
    expect(compared(host)[0]![2]).toBe('43:20 +1:40')
    expect(host.querySelector('.workout-compared caption')?.textContent).toBe('This workout beside the previous one of its type')
    expect(text(host, '.workout-compared-footnote')).toBe('This type only')
  })

  // The best column goes in a narrow card, so the words naming it go with it, and the caption then says the
  // usual alone for as long as that column is there.
  it('hides the words about the best wherever the best column is hidden', async () => {
    const host = await mount(workoutPageFixture())
    expect(host.querySelector('.workout-compared caption .workout-compared-wide')?.textContent).toBe(', the usual range and your best')
    expect(host.querySelector('.workout-compared-footnote .workout-compared-wide')?.textContent).toBe(' · your best from Records')
    const css = readFileSync('apps/web/src/app.css', 'utf8')
    expect(css).toMatch(/@container compared \(max-width: 560px\) \{[^}]*\.workout-compared-best, \.workout-compared-wide \{ display: none; \}/)
    expect(host.querySelector('.workout-compared caption .workout-compared-without-best')?.textContent).toBe(' and the usual range')
    expect(css).toMatch(/\.workout-compared-without-best \{ display: none; \}/)
    expect(css).toMatch(/@container compared \(max-width: 560px\) \{[^@]*\.workout-compared-without-best \{ display: inline; \}/)
  })

  it('draws the last row\'s rule under every cell or none, never under the first column alone', () => {
    const css = readFileSync('apps/web/src/app.css', 'utf8')
    expect(css).toMatch(/\.override-table tbody tr:last-child td, \.override-table tbody tr:last-child th \{ border-bottom: 0; \}/)
  })

  // A ride leads with its speed, so its table's first row is speed, with the previous ride's own.
  it('follows a speed hero with a speed row, its difference in km/h', async () => {
    const page = workoutPageFixture()
    const speed = { ...page.figures.pace!, key: 'speed' as const, metric: 'speed', unit: 'meters_per_second', precision: 2, direction: 'up' as const,
      value: 7.5, baseline: { center: 7, low: 6.5, high: 7.5, thin: false }, standing: 'within' as const, judged: null }
    const { pace: _p, ...rest } = page.figures
    const host = await mount({
      ...page, exerciseType: 'BIKING', hero: 'speed', figures: { ...rest, speed },
      previous: { ...page.previous!, values: { speed: 7, distance: 5000, averageHeartRate: 153, cardioLoad: 62 } },
    })
    expect(compared(host)[0]).toEqual(['Speed', '27.0\u00a0km/h', '25.2\u00a0km/h +1.8', '23.4 – 27.0\u00a0km/h', '—'])
  })

  it('leaves every difference from the previous one the plain colour', async () => {
    const host = await mount(workoutPageFixture())
    const diffs = [...host.querySelectorAll('.workout-compared .workout-diff')].map((span) => span.className)
    // One faster run says nothing about a trend, so no difference is judged better or worse.
    expect(diffs).toEqual(['workout-diff', 'workout-diff', 'workout-diff', 'workout-diff'])
    const css = readFileSync('apps/web/src/app.css', 'utf8')
    expect(css).not.toMatch(/\.workout-diff\.(better|worse)/)
  })

  // No silent sideways scroll: the best goes first, then the usual as well, and the rest fits.
  it('drops the best column on a tablet, and the usual one too where even that does not fit', async () => {
    const host = await mount(workoutPageFixture())
    expect(host.querySelectorAll('.workout-compared .workout-compared-best')).toHaveLength(5)
    expect(host.querySelectorAll('.workout-compared .workout-compared-usual')).toHaveLength(5)
    const css = readFileSync('apps/web/src/app.css', 'utf8')
    expect(css).toMatch(/@container compared \(max-width: 560px\) \{[^}]*\.workout-compared-best, \.workout-compared-wide \{ display: none; \}/)
    expect(css).toMatch(/@container compared \(max-width: 440px\) \{[^}]*\.workout-compared-usual, \.workout-compared-without-best \{ display: none; \}/)
  })

  it('leaves out a row the workout has no value for, and the previous column when there is no previous one', async () => {
    const page = workoutPageFixture()
    const { pace: _p, ...rest } = page.figures
    const host = await mount({ ...page, figures: rest, previous: null })
    expect(compared(host).map((row) => row[0])).toEqual(['Distance', 'Avg heart rate', 'Cardio load'])
    expect([...host.querySelectorAll('.workout-compared thead th')].map((th) => th.textContent)).toEqual([
      'Measure', 'This workout', 'Usual', 'Your best',
    ])
  })

  it('is left out for a strength session, where there is nothing to set its figures beside', async () => {
    const host = await mount(strengthPageFixture(), strengthSessionFixture())
    expect(host.querySelector('.workout-compared')).toBeNull()
    // A short page: no pace anywhere on it.
    expect(host.textContent).not.toContain('/km')
  })
})

describe('the workout page in Dutch', () => {
  it('words the hero, its ranking and the previous one from the Dutch catalogue', async () => {
    const host = await mount(workoutPageFixture(), workoutSessionFixture(), 'nl')
    expect(host.querySelector('.detail-hero')?.closest('.card')?.querySelector('.label')?.textContent).toBe('Tempo')
    expect(text(host, '.workout-hero-rank')).toBe('Sneller dan 17 van je laatste 20 van dit type')
    expect(text(host, '.workout-hero-previous')).toBe('12\u00a0s/km sneller dan de vorige, dinsdag 1 september')
    expect(text(host, '.detail-hero a.card-link')).toBe('Bekijk de vorige')
    expect(text(host, '.workout-hero-best')).toBe('Je beste: snelste kilometer 4:50\u00a0/km (juni)')
    expect(text(host, '.detail-page h1')).toBe('Hardlopen')
    expect(text(host, '.day-nav-back')).toBe('Alle trainingen')
    expect(text(host, '.detail-minis .dash-caption')).toBe('elk lijntje: deze training en de 9 van dit type ervoor · band = je gebruikelijke bereik')
    expect([...host.querySelectorAll('.workout-compared thead th')].map((th) => th.textContent)).toContain('Gebruikelijk')
    expect(host.querySelector('.workout-compared caption')?.textContent).toBe('Deze training naast de vorige van dit type, het gebruikelijke bereik en je beste en het gebruikelijke bereik')
    expect(text(host, '.workout-compared-footnote')).toBe('Alleen dit type · je beste uit Records')
  })
})

describe('the workout page without a workout', () => {
  // Never a dead end: the header stays, with a generic title, the arrows disabled and the way
  // back live, and the message sits in a card as every other state's does.
  it('says there is no such workout when the page read answers 404, under the header', async () => {
    const host = await mount(null)
    expect(text(host, '.detail-page > .grid > .card')).toContain('No such workout')
    expect(text(host, '.detail-page > .dash-header h1')).toBe('Workout')
    expect(button(host, 'Previous workout')!.disabled).toBe(true)
    expect(button(host, 'Next workout')!.disabled).toBe(true)
    expect(host.querySelector('.day-nav-back')?.getAttribute('href')).toBe('/activity')
  })

  it('offers a retry when the page read fails for any other reason, under the header', async () => {
    const host = await mount(null, workoutSessionFixture(), 'en', { status: 500, body: { error: { code: 'internal', message: 'boom' } } })
    expect(host.innerHTML).not.toContain('No such workout')
    expect(host.querySelector('.detail-page > .grid .card button')?.textContent).toBe('Try again')
    expect(text(host, '.detail-page > .dash-header h1')).toBe('Workout')
  })

  it('retries every read that failed, not only the first', async () => {
    const boom = { status: 500, body: { error: { code: 'internal', message: 'boom' } } }
    const host = await mount(null, workoutSessionFixture(), 'en', boom, false)
    fetched = []
    act(() => { host.querySelector<HTMLButtonElement>('.grid .card button')!.click() })
    await pumpUntil(() => fetched.length >= 2, 'both reads to be asked for again')
    expect(fetched.some((url) => url.includes(`/sessions/${WORKOUT_ID}`))).toBe(true)
    expect(fetched.some((url) => url.includes('/workout/'))).toBe(true)
  })
})

// The session's start and end (the fixture's 18:00 to 18:34 in Amsterdam), for placing readings.
const START = workoutSessionFixture().startMs
const END = workoutSessionFixture().endMs
const minute = (n: number) => START + n * 60_000

/**
 * The fixture session with a route, the mockup's six splits, a pause and the four zones. The pause
 * is synthetic: a PAUSE twelve minutes in, resumed by a START, is the shape a mid-session pause
 * would take, but no archived session has one yet. Real sessions carry PAUSE only in the finish
 * sequence (`finishEvents` below), which draws no pause at all.
 */
function fullSession(): WorkoutSessionDetail {
  const session = workoutSessionFixture()
  return {
    ...session,
    route: ROUTE_FIXTURE,
    autoSplits: SPLITS_FIXTURE,
    attrs: {
      ...(session.attrs as Record<string, unknown>),
      metricsSummary: {
        caloriesKcal: 412, distanceMillimeters: 5_200_000,
        heartRateZoneDurations: { lightTime: '240s', moderateTime: '540s', vigorousTime: '720s', peakTime: '180s' },
      },
      exerciseEvents: [
        { eventTime: new Date(START).toISOString(), exerciseEventType: 'START' },
        { eventTime: new Date(minute(12)).toISOString(), exerciseEventType: 'PAUSE' },
        { eventTime: new Date(minute(13) + 40_000).toISOString(), exerciseEventType: 'START' },
        { eventTime: new Date(END).toISOString(), exerciseEventType: 'STOP' },
      ],
    },
  }
}

/** The two finish sequences archived sessions really carry: PAUSE a second before STOP at the end,
 *  and STOP at the end with PAUSE a second after it. */
const finishEvents = {
  pauseThenStop: [
    { eventTime: new Date(START).toISOString(), exerciseEventType: 'START' },
    { eventTime: new Date(END - 1000).toISOString(), exerciseEventType: 'PAUSE' },
    { eventTime: new Date(END).toISOString(), exerciseEventType: 'STOP' },
  ],
  stopThenPause: [
    { eventTime: new Date(START).toISOString(), exerciseEventType: 'START' },
    { eventTime: new Date(END).toISOString(), exerciseEventType: 'STOP' },
    { eventTime: new Date(END + 1000).toISOString(), exerciseEventType: 'PAUSE' },
  ],
}

const withEvents = (events: unknown[]): WorkoutSessionDetail => {
  const session = fullSession()
  return { ...session, attrs: { ...(session.attrs as Record<string, unknown>), exerciseEvents: events } }
}

const reading = (utcMs: number, mean: number, max = mean + 2): IntradayPoint =>
  ({ sourceId: 'watch', utcMs, min: mean - 2, mean, max, n: 1, excluded: false })

// The kilometre table, one array of cell texts per body row.
function kilometres(host: ParentNode): string[][] {
  return [...host.querySelectorAll('.workout-km tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''))
}

/** The option the chart inside `selector` was last given. */
function optionIn(host: ParentNode, selector: string) {
  return echarts.getInstanceByDom(host.querySelector<HTMLDivElement>(`${selector} [role="img"]`)!)!.getOption() as {
    xAxis: { type: string, min: number, max: number, interval: number }[]
    series: { id?: string, markArea?: { data: { name?: string, xAxis?: number, yAxis?: number }[][] } }[]
  }
}

describe('the workout page\'s route and kilometres', () => {
  it('draws the route with its height profile beside the kilometres, each with its pace, bar and heart rate', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    expect(host.querySelector('.workout-map .workout-route-svg')).not.toBeNull()
    expect(host.querySelector('.workout-elevation-line')?.getAttribute('points')).toBe('0,40 133.3,0 400,36')
    expect(text(host, '.workout-elevation-gain')).toBe('+42\u00a0m')
    expect(kilometres(host)).toEqual([
      ['1', '5:32', '', '146'], ['2', '5:24', '', '152'], ['3', '5:26', '', '156'],
      ['4', '5:15', '', '163'], ['5', '5:02', '', '171'], ['0.2', '4:51', '', '176†'],
    ])
    // The fastest kilometre fills its row, the slowest draws the floor.
    const widths = [...host.querySelectorAll<HTMLElement>('.workout-km-bar-fill')].map((bar) => bar.style.width)
    expect(widths[0]).toBe('40%')
    expect(widths[5]).toBe('100%')
    expect(host.querySelector('.workout-map .workout-splits-footnote')).not.toBeNull()
    expect(text(host, '.workout-split-trend')).toBe('Negative split · second half 22\u00a0s/km faster')
  })

  it('words a slower second half as a positive split, and a level one as even', async () => {
    const slower = await mount({ ...workoutPageFixture(), splitTrend: { secondHalfFasterBySecondsPerKm: -9 } }, fullSession())
    expect(text(slower, '.workout-split-trend')).toBe('Positive split · second half 9\u00a0s/km slower')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const even = await mount({ ...workoutPageFixture(), splitTrend: { secondHalfFasterBySecondsPerKm: 0 } }, fullSession())
    expect(text(even, '.workout-split-trend')).toBe('Even split · both halves at the same pace')
  })

  it('draws the route alone without two kilometres, and the kilometres alone without a route', async () => {
    const routeOnly = await mount(workoutPageFixture(), { ...fullSession(), autoSplits: SPLITS_FIXTURE.slice(0, 1) })
    expect(routeOnly.querySelector('.workout-map .workout-route-svg')).not.toBeNull()
    expect(routeOnly.querySelector('.workout-km')).toBeNull()
    expect(routeOnly.querySelector('.workout-split-trend')).toBeNull()
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const kmOnly = await mount(workoutPageFixture(), { ...fullSession(), route: [] })
    expect(kmOnly.querySelector('.workout-route-svg')).toBeNull()
    expect(kilometres(kmOnly)).toHaveLength(6)
  })

  it('is left out with neither a route nor two kilometres', async () => {
    const host = await mount(workoutPageFixture(), { ...fullSession(), route: [], autoSplits: SPLITS_FIXTURE.slice(0, 1) })
    expect(host.querySelector('.workout-map')).toBeNull()
  })

  it('says nothing about the split without the server\'s trend', async () => {
    const host = await mount({ ...workoutPageFixture(), splitTrend: null }, fullSession())
    expect(kilometres(host)).toHaveLength(6)
    expect(host.querySelector('.workout-split-trend')).toBeNull()
  })

  // Moved from the old WorkoutRoute.tsx's own card test (workout-route-card.test.tsx), which
  // asserted this against WorkoutRoute directly before Task 5 of M10a-3 retired that card: the
  // count is still real behaviour of this card, now built by WorkoutMap.tsx from the session's own
  // route length rather than by the component this used to test.
  it('marks the start and numbers each whole kilometre on the route', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    const svg = host.querySelector('.workout-route-svg')!
    expect(svg.querySelectorAll('.workout-route-start')).toHaveLength(1)
    // Five whole kilometres; the last 200 m gets no number.
    expect([...svg.querySelectorAll('.workout-route-km text')].map((label) => label.textContent)).toEqual(['1', '2', '3', '4', '5'])
  })

  // The card's first line is its label, as on every other card; the basis is a caption under the map.
  it('states how many points the phone recorded under the map, after the route\'s label', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    const card = host.querySelector('.workout-map')!.closest('.card')!
    expect(card.querySelector('.basis')).toBeNull()
    const route = card.querySelector('.workout-map-route')!
    expect(route.firstElementChild?.textContent).toBe('Route')
    expect(text(route, '.workout-route-svg + .dash-caption, .dash-caption')).toBe(`every point the phone recorded, ${ROUTE_FIXTURE.length} in total`)
  })

  // Moved from the old WorkoutSplits.tsx's own tests (workout-splits.test.tsx), which asserted this
  // absent-vs-zero distinction against that component's table directly before Task 5 of M10a-3
  // retired it: the kilometre table (WorkoutMap.tsx's KilometreTable) reads pace and heart rate the
  // same defensive way, `=== null` rather than truthiness, so a recorded zero must not collapse
  // into the same absent marker as a field the split never recorded.
  it('leaves the pace and heart rate cells absent when a split recorded neither, without turning a real zero absent too', async () => {
    const mixed = [
      { ...SPLITS_FIXTURE[0]!, paceSecondsPerKm: null, averageHeartRateBpm: null, averageHeartRateBpmSource: null },
      { ...SPLITS_FIXTURE[1]!, averageHeartRateBpm: 0, averageHeartRateBpmSource: 'provider' as const },
    ]
    const host = await mount(workoutPageFixture(), { ...fullSession(), autoSplits: mixed })
    expect(kilometres(host)).toEqual([
      ['1', '—', '', '—'],
      ['2', '5:24', '', '0'],
    ])
  })
})

// The fastest-efforts table, one array of cell texts per row, head row first.
function efforts(card: ParentNode): string[][] {
  return [...card.querySelectorAll('.workout-efforts tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''))
}

describe('the workout page\'s same route', () => {
  it('sets this pace and time against the earlier ones on the route, with a way to the previous one', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), fullSession()), 'This route')!
    // This workout counted in, since the month of the oldest time on the route.
    expect(text(card, '.detail-side-caption')).toBe('12 times on this route since May')
    // The time labelled from its key, and worded as a time is on a course: less of it is faster.
    expect(rowsIn(card)).toEqual([
      ['Pace', '5:24 /km', 'faster than your usual 5:29 – 5:43 /km'],
      ['Moving time', '28:04', 'faster than your usual 28:20 – 30:00'],
    ])
    expect([...card.querySelectorAll('.figure-row-verdict')].map((v) => v.className))
      .toEqual(['figure-row-verdict better', 'figure-row-verdict better'])
    expect(card.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('2')
    expect(text(card, '.detail-rows + .dash-caption')).toBe(
      'each line: every time on this route, oldest left · matched by start, finish, direction and distance · higher = faster · band = your usual range')
    const link = card.querySelector<HTMLAnchorElement>('a.card-link')
    expect(link?.textContent).toBe('View the previous time, Sep 1')
    expect(link?.getAttribute('href')).toBe('/activity/loop-8')
  })

  it('labels an elapsed time as elapsed, and counts one earlier time with this one', async () => {
    const page = workoutPageFixture()
    const same = page.sameRoute!
    const card = cardLabelled(await mount({
      ...page, sameRoute: { ...same, times: 2, since: '2025-11-02', time: { ...same.time, key: 'elapsed', metric: 'elapsed' } },
    }, fullSession()), 'This route')!
    // Another year's month carries its year.
    expect(text(card, '.detail-side-caption')).toBe('2 times on this route since November 2025')
    expect(rowsIn(card).map(([label]) => label)).toEqual(['Pace', 'Elapsed'])
  })

  it('draws the time alone without a pace on the route', async () => {
    const page = workoutPageFixture()
    const card = cardLabelled(await mount({ ...page, sameRoute: { ...page.sameRoute!, rate: null } }, fullSession()), 'This route')!
    expect(rowsIn(card).map(([label]) => label)).toEqual(['Moving time'])
    expect(card.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('1')
  })

  it('names no band when neither row draws one', async () => {
    const page = workoutPageFixture()
    const same = page.sameRoute!
    const thin = (f: typeof same.time) => ({ ...f, baseline: { ...f.baseline!, thin: true }, standing: null, judged: null })
    const both = cardLabelled(await mount({
      ...page, sameRoute: { ...same, time: thin(same.time), rate: thin(same.rate!) },
    }, fullSession()), 'This route')!
    expect(text(both, '.detail-rows + .dash-caption')).toBe(
      'each line: every time on this route, oldest left · matched by start, finish, direction and distance · higher = faster')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    // One row's band is enough to name it.
    const one = cardLabelled(await mount({ ...page, sameRoute: { ...same, time: thin(same.time) } }, fullSession()), 'This route')!
    expect(text(one, '.detail-rows + .dash-caption')).toContain(' · band = your usual range')
  })

  it('draws no link without a previous time', async () => {
    const page = workoutPageFixture()
    const card = cardLabelled(await mount({ ...page, sameRoute: { ...page.sameRoute!, previous: null } }, fullSession()), 'This route')!
    expect(card.querySelector('a.card-link')).toBeNull()
  })

  it('sits under the route beside the fastest efforts, half each, and either alone takes the row', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    const route = cardLabelled(host, 'This route')!
    const fastest = cardLabelled(host, 'Fastest efforts')!
    expect(host.querySelector('.workout-map')!.closest('.card')!.nextElementSibling).toBe(route)
    expect(route.nextElementSibling).toBe(fastest)
    expect([route.getAttribute('data-span'), fastest.getAttribute('data-span')]).toEqual(['6', '6'])
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const noRoute = await mount({ ...workoutPageFixture(), sameRoute: null }, fullSession())
    expect(cardLabelled(noRoute, 'This route')).toBeUndefined()
    expect(cardLabelled(noRoute, 'Fastest efforts')!.getAttribute('data-span')).toBe('12')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const noEfforts = await mount({ ...workoutPageFixture(), efforts: null }, fullSession())
    expect(cardLabelled(noEfforts, 'Fastest efforts')).toBeUndefined()
    expect(cardLabelled(noEfforts, 'This route')!.getAttribute('data-span')).toBe('12')
  })

  it('reads the same in Dutch', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), fullSession(), 'nl'), 'Deze route')!
    expect(text(card, '.detail-side-caption')).toBe('12 keer op deze route sinds mei')
    expect(rowsIn(card)).toEqual([
      ['Tempo', '5:24 /km', 'sneller dan je gebruikelijke 5:29 – 5:43 /km'],
      ['Tijd in beweging', '28:04', 'sneller dan je gebruikelijke 28:20 – 30:00'],
    ])
    expect(text(card, '.detail-rows + .dash-caption')).toBe(
      'elk lijntje: elke keer op deze route, oudste links · herkend aan start, einde, richting en afstand · hoger = sneller · band = je gebruikelijke bereik')
    expect(card.querySelector('a.card-link')?.textContent).toBe('Bekijk de vorige keer, 1 sep')
  })
})

describe('the workout page\'s fastest efforts', () => {
  it('times the fastest kilometre, mile and 5 km, where each lay, beside each best, marking the one that is this run\'s', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), fullSession()), 'Fastest efforts')!
    expect(efforts(card)).toEqual([
      ['Distance', 'Time', 'Where', 'Your best'],
      ['1 km', '4:56', '3.4 – 4.4 km', '4:50 · June'],
      ['1 mile', '7:59', '3.2 – 4.8 km', '7:51 · June'],
      ['5 km', '26:42 ✦', '0.2 – 5.2 km', 'this workout'],
    ])
    // The where column is the one a phone drops.
    expect(card.querySelectorAll('.workout-efforts-where')).toHaveLength(4)
    expect([...card.querySelectorAll('.workout-hero-line')].map((line) => line.textContent))
      .toEqual(['✦ your fastest 5 km ever, 12 s faster than in August'])
    expect(text(card, '.workout-compared-footnote')).toBe('from the distance along the GPS route · counts towards Records')
    const link = card.querySelector<HTMLAnchorElement>('a.card-link')
    expect(link?.textContent).toBe('View records')
    expect(link?.getAttribute('href')).toBe('/records#run')
  })

  it('leaves out a distance the route is shorter than, and marks nothing without a best of this run\'s', async () => {
    const page = workoutPageFixture()
    const card = cardLabelled(await mount({ ...page, efforts: { ...page.efforts!, '5k': null } }, fullSession()), 'Fastest efforts')!
    expect(efforts(card).map(([distance]) => distance)).toEqual(['Distance', '1 km', '1 mile'])
    expect(card.querySelector('.workout-hero-line')).toBeNull()
    expect(card.textContent).not.toContain('✦')
  })

  it('names every best of this run\'s, by a stopwatch past a minute, and without a margin with no best before it', async () => {
    const page = workoutPageFixture()
    const mine = (value: number) => ({ value, sessionId: WORKOUT_ID, localDate: '2026-09-04' })
    const card = cardLabelled(await mount({
      ...page,
      efforts: {
        '1k': { seconds: 296, fromMeters: 0, source: 'gps', best: mine(296), previousBest: null, isBest: true },
        mile: { seconds: 479, fromMeters: 0, source: 'gps', best: null, previousBest: null, isBest: false },
        '5k': { seconds: 1602, fromMeters: 0, source: 'gps', best: mine(1602), previousBest: { value: 1667, sessionId: 'old', localDate: '2025-10-01' }, isBest: true },
      },
    }, fullSession()), 'Fastest efforts')!
    expect(efforts(card).slice(1).map((row) => [row[0], row[1], row[3]]))
      .toEqual([['1 km', '4:56 ✦', 'this workout'], ['1 mile', '7:59', '—'], ['5 km', '26:42 ✦', 'this workout']])
    expect([...card.querySelectorAll('.workout-hero-line')].map((line) => line.textContent))
      .toEqual(['✦ your fastest 1 km ever', '✦ your fastest 5 km ever, 1:05 faster than in October 2025'])
  })

  it("names the watch's split in the footnote for a kilometre that is one, and the GPS for the rest", async () => {
    const page = workoutPageFixture()
    const km = { ...page.efforts!['1k']!, source: 'split' as const }
    const card = cardLabelled(await mount({ ...page, efforts: { ...page.efforts!, '1k': km } }, fullSession()), 'Fastest efforts')!
    expect(text(card, '.workout-compared-footnote'))
      .toBe("1 km: your watch's split · the rest from the distance along the GPS route · counts towards Records")
  })

  it('leaves the GPS out of the footnote when the split kilometre is the only row', async () => {
    const page = workoutPageFixture()
    const km = { ...page.efforts!['1k']!, source: 'split' as const }
    const card = cardLabelled(await mount({ ...page, efforts: { '1k': km, mile: null, '5k': null } }, fullSession()), 'Fastest efforts')!
    expect(text(card, '.workout-compared-footnote')).toBe("1 km: your watch's split · counts towards Records")
  })

  it('names the split in Dutch too', async () => {
    const page = workoutPageFixture()
    const km = { ...page.efforts!['1k']!, source: 'split' as const }
    const card = cardLabelled(await mount({ ...page, efforts: { ...page.efforts!, '1k': km } }, fullSession(), 'nl'), 'Snelste stukken')!
    expect(text(card, '.workout-compared-footnote'))
      .toBe('1 km: de split van je horloge · de rest uit de afstand langs de gps-route · telt mee in Records')
  })

  it('says no margin over a best before it that prints the same', async () => {
    const page = workoutPageFixture()
    const fiveK = { ...page.efforts!['5k']!, previousBest: { value: 1602, sessionId: 'old', localDate: '2026-08-15' } }
    const card = cardLabelled(await mount({ ...page, efforts: { ...page.efforts!, '5k': fiveK } }, fullSession()), 'Fastest efforts')!
    expect(text(card, '.workout-hero-line')).toBe('✦ your fastest 5 km ever')
  })

  const NBSP = String.fromCharCode(0xa0)
  it("reads a ride's rows over the ride's distances, in their order, each stretch its own length", async () => {
    const page = workoutPageFixture()
    const card = cardLabelled(await mount({
      ...page,
      exerciseType: 'MOUNTAIN_BIKE',
      efforts: {
        '20k': { seconds: 2410, fromMeters: 1200, source: 'gps', best: { value: 2300, sessionId: 'ride-may', localDate: '2026-05-10' }, previousBest: null, isBest: false },
        '40k': { seconds: 5000, fromMeters: 0, source: 'gps', best: { value: 5000, sessionId: WORKOUT_ID, localDate: '2026-09-04' }, previousBest: null, isBest: true },
        '100k': null,
      },
    }, fullSession()), 'Fastest efforts')!
    expect(efforts(card).slice(1)).toEqual([
      ['20 km', '40:10', '1.2 – 21.2' + NBSP + 'km', '38:20 · May'],
      ['40 km', '1:23:20 ✦', '0.0 – 40.0' + NBSP + 'km', 'this workout'],
    ])
  })

  it('is left out when no distance fits inside the route', async () => {
    const host = await mount({ ...workoutPageFixture(), efforts: { '1k': null, mile: null, '5k': null } }, fullSession())
    expect(cardLabelled(host, 'Fastest efforts')).toBeUndefined()
    expect(cardLabelled(host, 'This route')!.getAttribute('data-span')).toBe('12')
  })

  it('reads the same in Dutch', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), fullSession(), 'nl'), 'Snelste stukken')!
    expect(efforts(card)).toEqual([
      ['Afstand', 'Tijd', 'Waar', 'Je beste'],
      ['1 km', '4:56', '3,4 – 4,4 km', '4:50 · juni'],
      ['1 mijl', '7:59', '3,2 – 4,8 km', '7:51 · juni'],
      ['5 km', '26:42 ✦', '0,2 – 5,2 km', 'deze training'],
    ])
    expect(text(card, '.workout-hero-line')).toBe('✦ je snelste 5 km ooit, 12 s sneller dan in augustus')
    expect(text(card, '.workout-compared-footnote')).toBe('uit de afstand langs de gps-route · telt mee in Records')
    expect(card.querySelector('a.card-link')?.textContent).toBe('Bekijk records')
  })

  it('is not drawn for a strength session, nor is the same route', async () => {
    const host = await mount(strengthPageFixture(), strengthSessionFixture())
    expect(cardLabelled(host, 'Fastest efforts')).toBeUndefined()
    expect(cardLabelled(host, 'This route')).toBeUndefined()
  })
})

describe('the workout page\'s trace', () => {
  it('draws the heart rate on the workout\'s own clock, with its zones behind it and its pause shaded', async () => {
    tracePoints = [reading(minute(1), 120), reading(minute(10), 150), reading(minute(26) + 30_000, 175, 178), reading(minute(33), 160)]
    const host = await mount(workoutPageFixture(), fullSession())
    const card = host.querySelector('.workout-through')!.closest('.card')!
    expect(text(card, '.label')).toBe('Through the workout')
    // Label, then the chart, then what the axis is under it: the card's first line is its label.
    expect(card.querySelector('.basis')).toBeNull()
    expect(text(card, '.workout-through ~ .dash-caption')).toBe('on the workout\'s own clock, 0:00 to 34:00 · one pause of 1:40 · pace and cadence smoothed over three minutes')
    expect(text(host, '.workout-through-summary')).toBe('highest 178\u00a0bpm at 26:30')
    const option = optionIn(host, '.workout-through-chart')
    expect(option.xAxis[0]).toMatchObject({ type: 'value', min: 0, max: 34 * 60_000, interval: 5 * 60_000 })
    const zones = option.series.find((series) => series.id === 'zones')!
    expect(zones.markArea!.data.map(([from, to]) => [from!.name, from!.yAxis, to!.yAxis])).toEqual([
      ['Light', 110, 113], ['Moderate', 113, 137], ['Vigorous', 137, 162], ['Peak', 162, 187],
    ])
    const pause = option.series.find((series) => series.markArea?.data[0]?.[0]?.xAxis !== undefined)!
    expect(pause.markArea!.data).toEqual([[expect.objectContaining({ xAxis: 12 * 60_000 }), expect.objectContaining({ xAxis: 13 * 60_000 + 40_000 })]])
  })

  for (const [shape, events] of Object.entries(finishEvents)) {
    it(`reads the finish sequence (${shape}) as the end of the workout, not as a pause`, async () => {
      tracePoints = [reading(minute(10), 150), reading(minute(33), 160)]
      const host = await mount(workoutPageFixture(), withEvents(events))
      const card = host.querySelector('.workout-through')!.closest('.card')!
      expect(text(card, '.workout-through ~ .dash-caption')).toBe("on the workout's own clock, 0:00 to 34:00 · pace and cadence smoothed over three minutes")
      const option = echarts.getInstanceByDom(host.querySelector<HTMLDivElement>('.workout-through-chart [role="img"]')!)!
        .getOption() as { series: { markArea?: { data: { xAxis?: number }[][] }, markLine?: unknown }[] }
      expect(option.series.some((series) => series.markArea?.data[0]?.[0]?.xAxis !== undefined)).toBe(false)
      expect(option.series.some((series) => series.markLine !== undefined)).toBe(false)
    })
  }

  it('draws no zones when the server sent no bounds, and is left out with no heart rate, pace or cadence at all', async () => {
    tracePoints = [reading(minute(10), 150)]
    const host = await mount({ ...workoutPageFixture(), zoneBounds: null }, fullSession())
    expect(optionIn(host, '.workout-through-chart').series.some((series) => series.id === 'zones')).toBe(false)
    act(() => { root!.unmount() })
    root = createRoot(container!)
    tracePoints = []
    const empty = await mount({ ...workoutPageFixture(), through: { pace: null, speed: null, cadence: null } }, fullSession())
    expect(empty.querySelector('.workout-through')).toBeNull()
  })
})

describe('the workout page\'s zones', () => {
  it('says how long was hard against the usual, beside one bar and a legend of each zone\'s minutes', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    const card = host.querySelector('.workout-zones')!.closest('.card')!
    expect(text(card, '.label')).toBe('Heart-rate zones')
    // The legend's own names: the zones are called one thing everywhere on the page.
    expect(text(host, '.workout-zones-verdict')).toBe('15\u00a0min vigorous or peak · above your usual 8 – 14\u00a0min')
    expect([...host.querySelectorAll('.workout-zones .detail-legend li')].map((li) => li.textContent)).toEqual([
      'Light 4\u00a0min', 'Moderate 9\u00a0min', 'Vigorous 12\u00a0min', 'Peak 3\u00a0min',
    ])
    expect([...host.querySelectorAll('.workout-zones .detail-legend-key')].map((key) => key.getAttribute('data-zone'))).toEqual(['light', 'moderate', 'vigorous', 'peak'])
  })

  it('says zones were estimated from age and resting heart rate', async () => {
    const estimated = await mount({ ...workoutPageFixture(), zoneFormula: true }, fullSession())
    expect(text(estimated.querySelector('.workout-zones')!.closest('.card')!, '.dash-caption')).toContain('zones estimated from your age and resting heart rate')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const measured = await mount({ ...workoutPageFixture(), zoneFormula: false }, fullSession())
    expect(measured.querySelector('.workout-zones')!.closest('.card')!.textContent).not.toContain('estimated from your age')
  })

  it('draws the bar in the four zone colours, not the ramp', async () => {
    const restore = overrideVars({
      '--chart-zone-light': '#0000b0', '--chart-zone-moderate': '#0000b1', '--chart-zone-vigorous': '#0000b2', '--chart-zone-peak': '#0000b3',
    })
    try {
      const host = await mount(workoutPageFixture(), fullSession())
      const option = echarts.getInstanceByDom(host.querySelector<HTMLDivElement>('.workout-zones-bar [role="img"]')!)!
        .getOption() as { series: { itemStyle: { color: string } }[] }
      expect(option.series.map((series) => series.itemStyle.color)).toEqual(['#0000b0', '#0000b1', '#0000b2', '#0000b3'])
    } finally { restore() }
  })

  // The legend's swatches are CSS and the bar and the trace's bands are ZONE_TOKENS; this ties the
  // two, reading each token's custom property off readChartTokens itself (handed a style whose
  // every property "is" its own name), so a zone recoloured in one place fails here until the
  // other follows.
  it('keys the legend in the same zone colours the bar and the bands are drawn in', () => {
    const css = readFileSync('apps/web/src/app.css', 'utf8')
    const variableOf = readChartTokens({ getPropertyValue: (variable: string) => variable })
    for (const zone of SESSION_ZONE_KEYS) {
      expect(css).toContain(`.detail-legend-key[data-zone="${zone}"] { background: var(${variableOf[ZONE_TOKENS[zone]]}); }`)
    }
  })

  it('is left out when the session recorded no zones', async () => {
    const host = await mount(workoutPageFixture())
    expect(host.querySelector('.workout-zones')).toBeNull()
  })

  it('words the zones and the trace in Dutch', async () => {
    tracePoints = [reading(minute(10), 150), reading(minute(26) + 30_000, 175, 178)]
    const host = await mount(workoutPageFixture(), fullSession(), 'nl')
    expect(text(host, '.workout-zones-verdict')).toBe('15\u00a0min intensief of piek · boven je gebruikelijke bereik 8 – 14\u00a0min')
    expect(text(host, '.workout-split-trend')).toBe('Negatieve split · tweede helft 22\u00a0s/km sneller')
    expect(host.querySelector('.workout-through')!.closest('.card')!.querySelector('.label')?.textContent).toBe('Door de training')
    // Elapsed time, not a clock time: "na" 26:30, never "om".
    expect(text(host, '.workout-through-summary')).toBe('hoogste 178\u00a0bpm na 26:30')
  })
})

describe('pausesOf', () => {
  const at = (ms: number, kind: string) => ({ atMs: ms, kind })
  const end = 34 * 60_000

  it('shades a pause the clock was started again after, by START, RESUME or AUTO_RESUME', () => {
    for (const resume of ['START', 'RESUME', 'AUTO_RESUME']) {
      expect(pausesOf([at(0, 'START'), at(600_000, 'PAUSE'), at(700_000, resume), at(end, 'STOP')], end))
        .toEqual({ spans: [{ startMs: 600_000, endMs: 700_000 }], marks: [] })
    }
  })

  it('draws nothing for the finish: a pause near the end, or one only a STOP closes', () => {
    expect(pausesOf([at(0, 'START'), at(end - 1000, 'PAUSE'), at(end, 'STOP')], end)).toEqual({ spans: [], marks: [] })
    expect(pausesOf([at(0, 'START'), at(end, 'STOP'), at(end + 1000, 'PAUSE')], end)).toEqual({ spans: [], marks: [] })
    expect(pausesOf([at(0, 'START'), at(end - 90_000, 'PAUSE'), at(end - 30_000, 'START')], end)).toEqual({ spans: [], marks: [] })
    // Mid-session, but closed by STOP: the person paused and then finished.
    expect(pausesOf([at(0, 'START'), at(600_000, 'PAUSE'), at(end, 'STOP')], end)).toEqual({ spans: [], marks: [] })
  })

  it('marks a mid-session pause nothing after it closes, drawing no span it would have to invent', () => {
    expect(pausesOf([at(0, 'START'), at(600_000, 'AUTO_PAUSE')], end)).toEqual({ spans: [], marks: [{ atMs: 600_000 }] })
  })
})

// The card whose own label reads `label`, or undefined when the page drew none.
const cardLabelled = (host: ParentNode, label: string) =>
  [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === label)

// Each figure row in `card` as [label, value, verdict], cell by cell (the minis' own reason).
function rowsIn(card: ParentNode): string[][] {
  return [...card.querySelectorAll('.figure-row')].map((row) => [
    text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '', text(row, '.figure-row-verdict') ?? '',
  ])
}

describe('the workout page\'s running form', () => {
  it('reads cadence, stride, ground contact in milliseconds, oscillation in centimetres and the ratio, each against its usual', async () => {
    const card = cardLabelled(await mount(workoutPageFixture()), 'Running form')!
    expect(text(card, '.detail-side-caption')).toBe('from your watch, runs and walks only')
    expect(rowsIn(card)).toEqual([
      ['Cadence', '172\u00a0/min', 'within your usual 166 – 174\u00a0/min'],
      ['Stride length', '1.09\u00a0m', 'within your usual 1.02 – 1.10\u00a0m'],
      ['Ground contact', '248\u00a0ms', 'within your usual 240 – 262\u00a0ms'],
      ['Vertical oscillation', '8.9\u00a0cm', 'within your usual 8.4 – 9.6\u00a0cm'],
      ['Vertical ratio', '8.2\u00a0%', 'within your usual 7.9 – 8.9\u00a0%'],
    ])
  })

  it('is left out for a workout with no running form at all', async () => {
    expect(cardLabelled(await mount(strengthPageFixture(), strengthSessionFixture()), 'Running form')).toBeUndefined()
  })
})

describe('the workout page\'s more about this workout', () => {
  it('lists the rest of the figures, elapsed against moving with its pause, and VO2max with its strip', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), fullSession()), 'More about this workout')!
    expect(rowsIn(card)).toEqual([
      ['Calories', '412\u00a0kcal', 'within your usual 340 – 430\u00a0kcal'],
      ['Steps', '5,310', 'within your usual 4,700 – 5,600'],
      ['Highest heart rate', '178\u00a0bpm', 'no usual yet'],
      ['Active zone minutes', '43\u00a0min', 'within your usual 30 – 45\u00a0min'],
      ['Elevation gain', '42\u00a0m', 'within your usual 20 – 60\u00a0m'],
      ['Load (TRIMP)', '64', 'no usual yet'],
      ['Elapsed', '34:00', '28:04 moving · one pause'],
      ['VO₂max', '46', 'within your usual 44 – 46'],
    ])
    const rows = [...card.querySelectorAll('.figure-row')]
    // The trend is VO2max's alone: every other row here draws today's reading on its bar.
    expect(rows[7]!.querySelector('[role="img"]')).not.toBeNull()
    expect(rows.slice(0, 7).some((row) => row.querySelector('[role="img"]') !== null)).toBe(false)
  })

  it('says only the moving time when the workout never paused, and counts more than one', async () => {
    const plain = cardLabelled(await mount(workoutPageFixture()), 'More about this workout')!
    expect(rowsIn(plain).find(([label]) => label === 'Elapsed')?.[2]).toBe('28:04 moving')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const twice = withEvents([
      { eventTime: new Date(START).toISOString(), exerciseEventType: 'START' },
      { eventTime: new Date(minute(5)).toISOString(), exerciseEventType: 'PAUSE' },
      { eventTime: new Date(minute(6)).toISOString(), exerciseEventType: 'RESUME' },
      { eventTime: new Date(minute(15)).toISOString(), exerciseEventType: 'AUTO_PAUSE' },
      { eventTime: new Date(minute(16)).toISOString(), exerciseEventType: 'AUTO_RESUME' },
      { eventTime: new Date(END).toISOString(), exerciseEventType: 'STOP' },
    ])
    const card = cardLabelled(await mount(workoutPageFixture(), twice), 'More about this workout')!
    expect(rowsIn(card).find(([label]) => label === 'Elapsed')?.[2]).toBe('28:04 moving · 2 pauses')
  })

  it('judges elapsed against its own usual when there is no moving time and no pause to set beside it', async () => {
    const page = workoutPageFixture()
    const { movingTime: _m, ...figures } = page.figures
    const card = cardLabelled(await mount({ ...page, figures }), 'More about this workout')!
    expect(rowsIn(card).find(([label]) => label === 'Elapsed')).toEqual(['Elapsed', '34:00', 'within your usual 27:00 – 35:00'])
  })

  it('counts a swim\'s lengths and names the pool they were swum in', async () => {
    const page = workoutPageFixture()
    const swim: WorkoutPageData = {
      ...page, exerciseType: 'SWIMMING',
      figures: { swimLengths: { ...page.figures.calories!, key: 'swimLengths', metric: 'swimLengths', unit: 'count', value: 40, baseline: null, standing: null, judged: null } },
    }
    const session = workoutSessionFixture()
    const card = cardLabelled(await mount(swim, { ...session, attrs: { exerciseType: 'SWIMMING', exerciseMetadata: { poolLengthMillimeters: 25_000 } } }), 'More about this workout')!
    expect(rowsIn(card)).toEqual([['Lengths', '40', '25 m pool · no usual yet']])
  })

  it('is left out when none of its figures has a reading', async () => {
    const page = workoutPageFixture()
    const host = await mount({ ...page, figures: { pace: page.figures.pace! } })
    expect(cardLabelled(host, 'More about this workout')).toBeUndefined()
  })
})

describe('the workout page\'s day', () => {
  // The night's day before, for the day of: SideCard, the log, the rows, and no fake row for the
  // workouts the day did not have.
  it('draws the day\'s mood, chips, steps and active minutes in the shared side layout', async () => {
    const card = cardLabelled(await mount(workoutPageFixture()), 'That day')!
    expect(card.querySelector('.detail-side')).not.toBeNull()
    expect(text(card, '.detail-side-caption')).toBe('Friday, September 4, the day of this workout')
    expect(text(card, '.day-log-mood-word')).toBe('Great')
    expect([...card.querySelectorAll('.day-log-chip')].map((chip) => chip.textContent)).toEqual(['Caffeine'])
    expect(rowsIn(card)).toEqual([
      ['Steps', '12,880', 'above your usual 6,000 – 10,500'],
      ['Active minutes', '61\u00a0min', 'above your usual 25 – 60\u00a0min'],
    ])
    expect(card.querySelector('.today-workouts')).toBeNull()
    expect(card.textContent).not.toContain('only this one')
  })

  it('links every other workout that day to its own page', async () => {
    const page = workoutPageFixture()
    const other = { ...workoutSessionFixture(), id: 'walk1', attrs: { exerciseType: 'WALKING' }, startMs: START - 3_600_000, endMs: START - 1_800_000 }
    const card = cardLabelled(await mount({ ...page, day: { ...page.day, otherWorkouts: [other] } }), 'That day')!
    expect(text(card, '.today-workouts > .label')).toBe('Workouts')
    const link = card.querySelector<HTMLAnchorElement>('.today-workouts a.session-row-link')
    expect(text(link!, '.session-row-type')).toBe('Walking')
    expect(text(link!, '.session-row-duration')).toBe('30\u00a0min')
    expect(link?.getAttribute('href')).toBe('/activity/walk1')
  })

  it('is left out when the day has no log, no figures and no other workout', async () => {
    const page = workoutPageFixture()
    const blank = { value: null, standing: null, judged: null }
    const host = await mount({
      ...page,
      day: { steps: { ...page.day.steps, ...blank }, activeMinutes: { ...page.day.activeMinutes, ...blank }, otherWorkouts: [] },
      log: { ...page.log, mood: null, counts: {}, note: null },
    }, strengthSessionFixture())
    expect(cardLabelled(host, 'That day')).toBeUndefined()
  })
})

describe('the workout page\'s afterwards', () => {
  it('draws the night after, linked to its page, and the next morning\'s resting heart rate', async () => {
    const card = cardLabelled(await mount(workoutPageFixture()), 'Afterwards')!
    expect(text(card, '.detail-side-caption')).toBe('the night after this workout and the morning after it')
    expect(rowsIn(card)).toEqual([
      ['Time asleep', '7h\u00a012m', 'within your usual 5h\u00a030m – 7h\u00a050m'],
      ['Deep sleep', '1h\u00a022m', 'within your usual 1h\u00a010m – 1h\u00a040m'],
      ['Resting heart rate', '55\u00a0bpm', 'within your usual 51 – 57\u00a0bpm'],
    ])
    const link = card.querySelector<HTMLAnchorElement>('a.card-link')
    expect(link?.textContent).toBe('View the night')
    expect(link?.getAttribute('href')).toBe('/sleep/night/2026-09-05')
  })

  it('keeps the resting heart rate without a night', async () => {
    const page = workoutPageFixture()
    const card = cardLabelled(await mount({ ...page, after: { ...page.after, night: null } }), 'Afterwards')!
    expect(rowsIn(card).map(([label]) => label)).toEqual(['Resting heart rate'])
    expect(card.querySelector('a.card-link')).toBeNull()
  })

  it('is left out with neither a night nor a resting heart rate', async () => {
    const page = workoutPageFixture()
    const host = await mount({ ...page, after: { night: null, restingHeartRate: null } })
    expect(cardLabelled(host, 'Afterwards')).toBeUndefined()
  })
})

describe('the workout page\'s before', () => {
  it('draws the night before, that morning\'s recovery index and resting heart rate, linked to the night', async () => {
    const card = cardLabelled(await mount(workoutPageFixture()), 'Before')!
    expect(text(card, '.detail-side-caption')).toBe('the night before this workout and that morning')
    // The approved mockup's three: time asleep, the index and resting heart rate; no deep sleep.
    expect(rowsIn(card)).toEqual([
      ['Time asleep', '6h\u00a012m', 'within your usual 5h\u00a030m – 7h\u00a050m'],
      ['Recovery index', '58', 'within your usual 52 – 74'],
      ['Resting heart rate', '53\u00a0bpm', 'within your usual 51 – 57\u00a0bpm'],
    ])
    const link = card.querySelector<HTMLAnchorElement>('a.card-link')
    expect(link?.textContent).toBe('View the night')
    expect(link?.getAttribute('href')).toBe('/sleep/night/2026-09-04')
  })

  it('sits beside Afterwards at half width each, before it, its caption over its rows', async () => {
    const host = await mount(workoutPageFixture())
    const before = cardLabelled(host, 'Before')!
    const after = cardLabelled(host, 'Afterwards')!
    expect([before.getAttribute('data-span'), after.getAttribute('data-span')]).toEqual(['6', '6'])
    expect(before.nextElementSibling).toBe(after)
    expect(before.querySelector('.detail-side')?.className).toBe('detail-side detail-side-stacked')
    expect(after.querySelector('.detail-side')?.className).toBe('detail-side detail-side-stacked')
    // A side card on a row of its own keeps the caption beside its rows.
    expect(cardLabelled(host, 'That day')!.querySelector('.detail-side')?.className).toBe('detail-side')
  })

  it('leaves out a row without its value, and the link without a night', async () => {
    const page = workoutPageFixture()
    const card = cardLabelled(await mount({ ...page, before: { ...page.before, night: null, recovery: null } }), 'Before')!
    expect(rowsIn(card).map(([label]) => label)).toEqual(['Resting heart rate'])
    expect(card.querySelector('a.card-link')).toBeNull()
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const night = page.before.night!
    const noSleep = { ...night, asleep: { ...night.asleep, value: null } }
    const other = cardLabelled(await mount({ ...page, before: { ...page.before, night: noSleep, restingHeartRate: null } }), 'Before')!
    expect(rowsIn(other).map(([label]) => label)).toEqual(['Recovery index'])
    expect(other.querySelector('.detail-side-rows')?.getAttribute('data-columns')).toBe('1')
    // A night with no time asleep draws no night row, so there is no night to link to either.
    expect(other.querySelector('a.card-link')).toBeNull()
  })

  it('is left out with nothing to show, and Afterwards takes the whole row', async () => {
    const page = workoutPageFixture()
    const night = page.before.night!
    const host = await mount({ ...page, before: { night: { ...night, asleep: { ...night.asleep, value: null } }, recovery: null, restingHeartRate: null } })
    expect(cardLabelled(host, 'Before')).toBeUndefined()
    expect(cardLabelled(host, 'Afterwards')!.getAttribute('data-span')).toBe('12')
    expect(cardLabelled(host, 'Afterwards')!.querySelector('.detail-side')?.className).toBe('detail-side')
  })

  it('takes the whole row itself when there is no Afterwards', async () => {
    const page = workoutPageFixture()
    const host = await mount({ ...page, after: { night: null, restingHeartRate: null } })
    expect(cardLabelled(host, 'Afterwards')).toBeUndefined()
    expect(cardLabelled(host, 'Before')!.getAttribute('data-span')).toBe('12')
  })

  it('words the card in Dutch', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), workoutSessionFixture(), 'nl'), 'Daarvoor')!
    expect(text(card, '.detail-side-caption')).toBe('de nacht voor deze training en die ochtend')
    expect(rowsIn(card).map(([label]) => label)).toEqual(['Tijd in slaap', 'Herstelindex', 'Rusthartslag'])
    expect(rowsIn(card)[0]?.[1]).toBe('6u\u00a012m')
    expect(card.querySelector('a.card-link')?.textContent).toBe('Bekijk de nacht')
  })
})

describe('the workout page\'s heart-rate recovery', () => {
  it('reads how far heart rate fell one and two minutes after, each against its usual, under the zones', async () => {
    const host = await mount(workoutPageFixture(), fullSession())
    const card = cardLabelled(host, 'Heart-rate recovery')!
    expect(rowsIn(card)).toEqual([
      ['Drop after 1 minute', '25\u00a0bpm', 'within your usual 18 – 27\u00a0bpm'],
      ['Drop after 2 minutes', '41\u00a0bpm', 'above your usual 30 – 38\u00a0bpm'],
    ])
    // The two readings each fall is between, under its verdict.
    expect([...card.querySelectorAll('.figure-row')].map((row) => text(row, '.figure-row-verdict + .figure-row-note')))
      .toEqual(['from 146 to 121\u00a0bpm', 'from 146 to 105\u00a0bpm'])
    const verdicts = [...card.querySelectorAll('.figure-row-verdict')].map((v) => v.className)
    expect(verdicts).toEqual(['figure-row-verdict', 'figure-row-verdict better'])
    expect(card.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('2')
    expect(text(card, '.detail-rows + .dash-caption')).toBe(
      'from your heart rate in the minutes after you stopped · usual from 10 workouts of this type before it · band = your usual range')
    // The mockup's place: its own card after the zones, before running form.
    expect(cardLabelled(host, 'Heart-rate zones')!.nextElementSibling).toBe(card)
    expect(card.nextElementSibling).toBe(cardLabelled(host, 'Running form'))
  })

  it('reads the same in Dutch', async () => {
    const card = cardLabelled(await mount(workoutPageFixture(), workoutSessionFixture(), 'nl'), 'Hartslagherstel')!
    expect(rowsIn(card)).toEqual([
      ['Daling na 1 minuut', '25\u00a0bpm', 'binnen je gebruikelijke bereik 18 – 27\u00a0bpm'],
      ['Daling na 2 minuten', '41\u00a0bpm', 'boven je gebruikelijke bereik 30 – 38\u00a0bpm'],
    ])
    expect(text(card, '.figure-row-note')).toBe('van 146 naar 121\u00a0bpm')
    expect(text(card, '.detail-rows + .dash-caption')).toContain('gebruikelijk uit 10 trainingen van dit type ervoor')
  })

  it('names how many earlier workouts the usual is built from, in the singular for one', async () => {
    const page = workoutPageFixture()
    const one = cardLabelled(await mount({ ...page, heartRateRecovery: { ...page.heartRateRecovery!, history: 1 } }), 'Heart-rate recovery')!
    expect(text(one, '.detail-rows + .dash-caption')).toContain('usual from 1 workout of this type before it')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const nl = cardLabelled(await mount({ ...page, heartRateRecovery: { ...page.heartRateRecovery!, history: 1 } }, workoutSessionFixture(), 'nl'), 'Hartslagherstel')!
    expect(text(nl, '.detail-rows + .dash-caption')).toContain('gebruikelijk uit 1 training van dit type ervoor')
  })

  it('says there is no earlier workout of the type rather than a usual from 0, for the first of its type', async () => {
    const page = workoutPageFixture()
    const none = cardLabelled(await mount({ ...page, heartRateRecovery: { ...page.heartRateRecovery!, history: 0 } }, workoutSessionFixture(), 'nl'), 'Hartslagherstel')!
    expect(text(none, '.detail-rows + .dash-caption')).toContain('nog geen training van dit type ervoor voor een gebruikelijke waarde')
    expect(text(none, '.detail-rows + .dash-caption')).not.toContain('uit 0')
  })

  it('leaves out the minute without a value, and the card without either', async () => {
    const page = workoutPageFixture()
    const recovery = page.heartRateRecovery!
    const one = cardLabelled(await mount({
      ...page, heartRateRecovery: { ...recovery, twoMinutes: { ...recovery.twoMinutes, value: null }, readings: { ...recovery.readings, twoMinutesBpm: null } },
    }), 'Heart-rate recovery')!
    expect(rowsIn(one).map(([label]) => label)).toEqual(['Drop after 1 minute'])
    expect(one.querySelectorAll('.figure-row-note')).toHaveLength(1)
    expect(one.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('1')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const two = cardLabelled(await mount({
      ...page, heartRateRecovery: { ...recovery, oneMinute: { ...recovery.oneMinute, value: null }, readings: { ...recovery.readings, oneMinuteBpm: null } },
    }), 'Heart-rate recovery')!
    expect(rowsIn(two).map(([label]) => label)).toEqual(['Drop after 2 minutes'])
    expect(text(two, '.figure-row-note')).toBe('from 146 to 105\u00a0bpm')
    expect(two.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('1')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    expect(cardLabelled(await mount({ ...page, heartRateRecovery: null }), 'Heart-rate recovery')).toBeUndefined()
  })

  it('names the band only when a drawn row has one: not over two thin usuals, nor over a lone thin row', async () => {
    const page = workoutPageFixture()
    const recovery = page.heartRateRecovery!
    const thin = <F extends { baseline: { thin: boolean } | null }>(f: F): F => ({ ...f, baseline: { ...f.baseline!, thin: true } })
    const both = cardLabelled(await mount({
      ...page, heartRateRecovery: { ...recovery, oneMinute: thin(recovery.oneMinute), twoMinutes: thin(recovery.twoMinutes) },
    }), 'Heart-rate recovery')!
    expect(text(both, '.detail-rows + .dash-caption')).toBe(
      'from your heart rate in the minutes after you stopped · usual from 10 workouts of this type before it')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    // The two-minute row's band would count, but the row is not drawn without its value.
    const lone = cardLabelled(await mount({
      ...page, heartRateRecovery: { ...recovery, oneMinute: thin(recovery.oneMinute), twoMinutes: { ...recovery.twoMinutes, value: null } },
    }), 'Heart-rate recovery')!
    expect(text(lone, '.detail-rows + .dash-caption')).toBe(
      'from your heart rate in the minutes after you stopped · usual from 10 workouts of this type before it')
  })
})

describe('the workout page\'s pace and cadence', () => {
  type SeriesOption = {
    xAxis: { axisLabel: { show?: boolean } }[]
    yAxis: { inverse?: boolean }[]
    series: { id?: string, data?: [number, number | null][], markLine?: { data: { yAxis?: number }[], label?: { formatter?: string } } }[]
  }
  const charts = (host: ParentNode): SeriesOption[] => [...host.querySelectorAll<HTMLDivElement>('.workout-through-chart [role="img"]')]
    .map((chart) => echarts.getInstanceByDom(chart)!.getOption() as SeriesOption)
  const heads = (host: ParentNode) => [...host.querySelectorAll('.workout-through-head')]
    .map((head) => [text(head, '.label') ?? '', text(head, '.workout-through-summary') ?? null])
  // The one source's line: its min, range and mean series come first, the mean third.
  const line = (option: SeriesOption) => option.series[2]!.data!
  const caption = (host: ParentNode) => text(host.querySelector('.workout-through')!.closest('.card')!, '.workout-through ~ .dash-caption')

  it('draws pace upside down and cadence under the heart rate, each minute at its own elapsed time', async () => {
    tracePoints = [reading(minute(1), 120), reading(minute(20), 150)]
    const host = await mount(workoutPageFixture(), fullSession())
    expect(heads(host)).toEqual([
      ['Heart rate', 'highest 178\u00a0bpm'],
      ['Pace', 'fastest 5:18\u00a0/km at 14:00'],
      ['Cadence', 'average 172\u00a0/min'],
    ])
    const [heart, pace, cadence] = charts(host)
    // Only the lowest row labels the time.
    expect([heart, pace, cadence].map((o) => o!.xAxis[0]!.axisLabel.show)).toEqual([false, false, true])
    expect(pace!.yAxis[0]!.inverse).toBe(true)
    expect(cadence!.yAxis[0]!.inverse).toBe(false)
    // Pace from minute 0, a gap where the pause left minutes 12 and 13 out, then minute 14 on.
    expect(line(pace!).slice(10, 14)).toEqual([[10 * 60_000, 332], [11 * 60_000, 332], [12 * 60_000, null], [14 * 60_000, 318]])
    // Cadence starts a minute in: placed by its own seconds, not lined up with pace by index.
    expect(line(cadence!)[0]).toEqual([60_000, 160])
    const reference = (o: SeriesOption) => o.series.find((series) => series.id === 'reference')!.markLine!
    expect([reference(pace!).data[0]!.yAxis, reference(pace!).label!.formatter]).toEqual([324, 'avg 5:24\u00a0/km'])
    expect([reference(cadence!).data[0]!.yAxis, reference(cadence!).label!.formatter]).toEqual([172, 'avg 172\u00a0/min'])
    expect(text(host, '.workout-through-note')).toBe('The pace comes from the times of the 4 route points, the cadence from the steps per minute.')
    // The axis in the stopwatch form, the tooltip and the table in the value's own unit.
    const paceAxis = (pace as unknown as { yAxis: { axisLabel: { formatter: (v: number) => string } }[] }).yAxis[0]!.axisLabel
    expect(paceAxis.formatter(330)).toBe('5:30')
    const tooltip = (o: SeriesOption) => (o as unknown as { tooltip: { formatter: (p: unknown) => string }[] }).tooltip[0]!.formatter
    expect(tooltip(pace!)([{ seriesIndex: 2, dataIndex: 0 }])).toBe('0:00<br/>5:32 /km')
    expect(tooltip(cadence!)([{ seriesIndex: 2, dataIndex: 0 }])).toBe('1:00<br/>160 /min')
    const table = (i: number) => [...host.querySelectorAll('.workout-through-chart')[i]!.querySelectorAll('table tr')]
      .slice(0, 2).map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent))
    expect(table(1)).toEqual([['Time', 'Pace'], ['0:00', '5:32 /km']])
    expect(table(2)).toEqual([['Time', 'Cadence'], ['1:00', '160 /min']])
    // Shorter than the heart rate's 170, the rows under it.
    const heights = [...host.querySelectorAll<HTMLDivElement>('.workout-through-chart [role="img"]')].map((chart) => chart.style.height)
    expect(heights).toEqual(['170px', '120px', '120px'])
    // Three labels on each slim row's value axis, the heart rate's echarts default of five.
    const splits = [heart, pace, cadence].map((o) => (o as unknown as { yAxis: { splitNumber?: number }[] }).yAxis[0]!.splitNumber)
    expect(splits).toEqual([5, 2, 2])
    // A chart without its time labels keeps no room under it for them.
    const bottoms = [heart, pace, cadence].map((o) => (o as unknown as { grid: { bottom: number }[] }).grid[0]!.bottom)
    expect(bottoms).toEqual([6, 6, 24])
  })

  it('shows the three tables from one control under the stacked charts, and a lone chart keeps its own', async () => {
    tracePoints = [reading(minute(1), 120), reading(minute(20), 150)]
    const host = await mount(workoutPageFixture(), fullSession())
    const card = host.querySelector('.workout-through')!.closest('.card')!
    const toggles = [...card.querySelectorAll<HTMLButtonElement>('.chart-table-toggle')]
    expect(toggles).toHaveLength(1)
    const [toggle] = toggles
    // After the charts, before the caption, where the mockup puts it.
    expect(toggle!.parentElement!.previousElementSibling).toBe(card.querySelector('.workout-through'))
    expect(toggle!.parentElement!.nextElementSibling).toBe(card.querySelector('.dash-caption'))
    expect(toggle!.getAttribute('aria-label')).toBe('Show numbers for Through the workout')
    const tables = toggle!.getAttribute('aria-controls')!.split(' ').map((id) => document.getElementById(id))
    expect(tables.map((table) => table?.closest('.workout-through-chart') ?? null))
      .toEqual([...card.querySelectorAll('.workout-through-chart')])
    expect(tables.map((table) => table!.className)).toEqual(['sr-only', 'sr-only', 'sr-only'])
    act(() => { toggle!.click() })
    expect(tables.map((table) => table!.className)).toEqual(['chart-table', 'chart-table', 'chart-table'])
    expect(toggle!.getAttribute('aria-expanded')).toBe('true')
    expect(toggle!.textContent).toBe('Hide numbers')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const strength = await mount(strengthPageFixture(), strengthSessionFixture())
    const lone = strength.querySelector('.workout-through')!.closest('.card')!
    expect(lone.querySelector('.workout-through-toggle')).toBeNull()
    expect(lone.querySelectorAll('.workout-through-chart .chart-table-toggle')).toHaveLength(1)
  })

  it('draws no pace without a route, and says so under a workout that covers a distance', async () => {
    tracePoints = [reading(minute(1), 120)]
    const page = workoutPageFixture()
    const host = await mount({ ...page, through: { ...page.through, pace: null } }, { ...fullSession(), route: [] })
    expect(heads(host).map(([label]) => label)).toEqual(['Heart rate', 'Cadence'])
    expect(charts(host).map((o) => o.xAxis[0]!.axisLabel.show)).toEqual([false, true])
    expect(caption(host)).toBe("on the workout's own clock, 0:00 to 34:00 · one pause of 1:40 · cadence smoothed over three minutes · no route, no pace line")
    expect(text(host, '.workout-through-note')).toBe('The cadence comes from the steps per minute.')
  })

  it('does not blame a missing route when the route is there but gives no pace', async () => {
    tracePoints = [reading(minute(1), 120)]
    const page = workoutPageFixture()
    const host = await mount({ ...page, through: { ...page.through, pace: null } }, fullSession())
    expect(heads(host).map(([label]) => label)).toEqual(['Heart rate', 'Cadence'])
    expect(caption(host)).toBe("on the workout's own clock, 0:00 to 34:00 · one pause of 1:40 · cadence smoothed over three minutes")
  })

  it('draws no cadence without one, the pace row then labelling the time', async () => {
    tracePoints = [reading(minute(1), 120)]
    const page = workoutPageFixture()
    const host = await mount({ ...page, through: { ...page.through, cadence: null } }, fullSession())
    expect(heads(host).map(([label]) => label)).toEqual(['Heart rate', 'Pace'])
    expect(charts(host).map((o) => o.xAxis[0]!.axisLabel.show)).toEqual([false, true])
    expect(caption(host)).toBe('on the workout\'s own clock, 0:00 to 34:00 · one pause of 1:40 · pace smoothed over three minutes')
    expect(text(host, '.workout-through-note')).toBe('The pace comes from the times of the 4 route points.')
  })

  it('draws pace and cadence without a heart rate, the cadence row labelling the time, and nothing with none of the three', async () => {
    tracePoints = []
    const host = await mount(workoutPageFixture(), fullSession())
    expect(heads(host).map(([label]) => label)).toEqual(['Pace', 'Cadence'])
    expect(charts(host).map((o) => o.xAxis[0]!.axisLabel.show)).toEqual([false, true])
    expect(text(host.querySelector('.workout-through')!.closest('.card')!, '.label')).toBe('Through the workout')
    expect(text(host, '.workout-through-note')).toBe('The pace comes from the times of the 4 route points, the cadence from the steps per minute.')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const page = workoutPageFixture()
    const paceOnly = await mount({ ...page, through: { ...page.through, cadence: null } }, fullSession())
    expect(heads(paceOnly).map(([label]) => label)).toEqual(['Pace'])
    expect(charts(paceOnly).map((o) => o.xAxis[0]!.axisLabel.show)).toEqual([true])
    act(() => { root!.unmount() })
    root = createRoot(container!)
    const none = await mount({ ...page, through: { pace: null, speed: null, cadence: null } }, fullSession())
    expect(none.querySelector('.workout-through')).toBeNull()
  })

  it('draws neither for a strength session, whose heart rate labels its own time, with no word about a route', async () => {
    tracePoints = [reading(minute(1), 120)]
    const host = await mount(strengthPageFixture(), strengthSessionFixture())
    expect(heads(host).map(([label]) => label)).toEqual(['Heart rate'])
    expect(charts(host).map((o) => o.xAxis[0]!.axisLabel.show)).toEqual([true])
    expect(caption(host)).toBe('on the workout\'s own clock, 0:00 to 34:00')
    expect(host.querySelector('.workout-through-note')).toBeNull()
  })

  it('heads pace with its average when the server names no fastest minute', async () => {
    tracePoints = [reading(minute(1), 120)]
    const page = workoutPageFixture()
    const host = await mount({ ...page, through: { ...page.through, pace: { ...page.through.pace!, fastest: null } } }, fullSession())
    expect(heads(host)[1]).toEqual(['Pace', 'average 5:24\u00a0/km'])
  })

  it('draws a row without its average line when the page has no figure for it', async () => {
    tracePoints = [reading(minute(1), 120)]
    const page = workoutPageFixture()
    const { cadence: _cadence, ...figures } = page.figures
    const host = await mount({ ...page, figures }, fullSession())
    expect(heads(host)[2]).toEqual(['Cadence', null])
    expect(charts(host)[2]!.series.some((series) => series.id === 'reference')).toBe(false)
  })

  it('continues the note about a thinned trace with where the series come from, after its semicolon', async () => {
    tracePoints = [reading(minute(1), 120)]
    traceReduction = { method: 'lttb', from: 2040, to: 400 }
    const host = await mount(workoutPageFixture(), fullSession())
    expect(text(host, '.workout-through-note')).toBe(
      '2040 readings thinned to 400 points; the pace comes from the times of the 4 route points, the cadence from the steps per minute.')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    tracePoints = [reading(minute(1), 120)]
    traceReduction = { method: 'lttb', from: 2040, to: 400 }
    const page = workoutPageFixture()
    const nl = await mount({ ...page, through: { ...page.through, pace: null } }, fullSession(), 'nl')
    expect(text(nl, '.workout-through-note')).toBe('2040 metingen teruggebracht tot 400 punten; de cadans komt uit de stappen per minuut.')
  })

  it('words the rows in Dutch', async () => {
    tracePoints = [reading(minute(1), 120)]
    const host = await mount(workoutPageFixture(), fullSession(), 'nl')
    expect(heads(host).slice(1)).toEqual([['Tempo', 'snelste 5:18\u00a0/km na 14:00'], ['Cadans', 'gemiddeld 172\u00a0/min']])
    expect(caption(host)).toBe('op de tijd van de training zelf, 0:00 tot 34:00 · één pauze van 1:40 · tempo en cadans gladgestreken over drie minuten')
    expect(text(host, '.workout-through-note')).toBe('Het tempo komt uit de tijden van de 4 routepunten, de cadans uit de stappen per minuut.')
  })
})

describe('the workout page\'s about fold', () => {
  it('says who recorded it above the fold, and keeps the sources, the route sentence and the annotate button inside it', async () => {
    const host = await mount(workoutPageFixture(), { ...fullSession(), sources: ['watch', 'phone'], alternateIds: ['phone-run'] })
    const card = cardLabelled(host, 'About this workout')!
    expect(text(card, '.detail-about-line')).toBe('Recorded by watch, merged with phone · exclude or add a note')
    const details = card.querySelector('details.detail-about')!
    // happy-dom does not hide a closed <details>' children, so the attribute is what is asserted.
    expect(details.hasAttribute('open')).toBe(false)
    expect(text(details, 'summary')).toBe('Details')
    expect(text(details, '.workout-also')).toBe('Also recorded by phone')
    expect(details.querySelector('.workout-gps')).not.toBeNull()
    expect(details.querySelector('.workout-actions button')?.textContent).toBe('Exclude or add a note')
    // Nothing of it is left in the header.
    expect(host.querySelector('.dash-header .workout-also, .dash-header .workout-gps, .dash-header .workout-excluded')).toBeNull()
    expect(host.querySelectorAll('.workout-actions')).toHaveLength(1)
  })

  it('says a workout is excluded above the fold, with the reason inside it', async () => {
    const host = await mount(workoutPageFixture(), { ...workoutSessionFixture(), excluded: true, excludeReason: 'duplicate' })
    const card = cardLabelled(host, 'About this workout')!
    expect(text(card, '.detail-about-line')).toBe('Recorded by watch · excluded · exclude or add a note')
    expect(card.querySelector('details .workout-excluded')?.textContent).toContain('duplicate')
  })

  it('opens the annotate panel from inside the fold and gives the focus back to its button', async () => {
    const host = await mount(workoutPageFixture(), { ...workoutSessionFixture(), alternateIds: ['phone-run'] })
    const button = () => host.querySelector<HTMLButtonElement>('details.detail-about .workout-actions button')
    expectFocusRoundTrip(() => act(() => { button()!.click() }), button)
  })

  it('words the lower sections in Dutch', async () => {
    const host = await mount(workoutPageFixture(), workoutSessionFixture(), 'nl')
    expect(rowsIn(cardLabelled(host, 'Loopvorm')!)[2]).toEqual(['Grondcontact', '248\u00a0ms', 'binnen je gebruikelijke bereik 240 – 262\u00a0ms'])
    expect(cardLabelled(host, 'Meer over deze training')).toBeDefined()
    expect(text(cardLabelled(host, 'Die dag')!, '.detail-side-caption')).toBe('vrijdag 4 september, de dag van deze training')
    expect(rowsIn(cardLabelled(host, 'Die dag')!)[0]?.[0]).toBe('Stappen')
    expect(rowsIn(cardLabelled(host, 'Daarna')!)[2]?.[0]).toBe('Rusthartslag')
    expect(cardLabelled(host, 'Daarna')!.querySelector('a.card-link')?.textContent).toBe('Bekijk de nacht')
    expect(text(cardLabelled(host, 'Over deze training')!, '.detail-about-line')).toBe('Opgenomen door watch · uitsluiten of een notitie toevoegen')
  })
})

describe('the workout page per sport', () => {
  const heroLabel = (host: ParentNode) => host.querySelector('.detail-hero')?.closest('.card')?.querySelector('.label')?.textContent
  const remount = () => { act(() => { root!.unmount() }); root = createRoot(container!) }
  const throughHeads = (host: ParentNode) => [...host.querySelectorAll('.workout-through-head')]
    .map((head) => [text(head, '.label') ?? '', text(head, '.workout-through-summary') ?? null])
  const throughCharts = (host: ParentNode) => [...host.querySelectorAll<HTMLDivElement>('.workout-through-chart [role="img"]')]
    .map((chart) => echarts.getInstanceByDom(chart)!.getOption() as { yAxis: { inverse?: boolean }[] })
  const swimSession = (): WorkoutSessionDetail => ({ ...workoutSessionFixture(), attrs: { exerciseType: 'SWIMMING_POOL', activeDuration: '1875s' } })

  it('leads a ride with its speed in km/h, and says how much faster it went than the previous one', async () => {
    const host = await mount(ridePageFixture(), rideSessionFixture())
    expect(heroLabel(host)).toBe('Speed')
    expect(text(host, '.detail-hero-value')).toBe('27.4\u00a0km/h')
    expect(text(host, '.workout-hero-previous')).toBe('0.8\u00a0km/h faster than the previous one, Tuesday, September 1')
  })

  it('words a slower ride as slower, and one the same to the tenth as just as fast', async () => {
    const page = ridePageFixture()
    const slower = await mount({ ...page, previous: { ...page.previous!, values: { ...page.previous!.values, speed: 7.7 } } }, rideSessionFixture())
    expect(text(slower, '.workout-hero-previous')).toBe('0.3\u00a0km/h slower than the previous one, Tuesday, September 1')
    remount()
    // 27.43 km/h prints as 27.4, the same as this ride's 27.36.
    const same = await mount({ ...page, previous: { ...page.previous!, values: { ...page.previous!.values, speed: 7.62 } } }, rideSessionFixture())
    expect(text(same, '.workout-hero-previous')).toBe('As fast as the previous one, Tuesday, September 1')
  })

  it("ranks a ride by the server's rank on its speed, which the comparison carries no facet for", async () => {
    const host = await mount(ridePageFixture(), rideSessionFixture())
    expect(text(host, '.workout-hero-rank')).toBe('Faster than 12 of your last 20 of this type')
  })

  it('ranks a swim by its pace per 100 m, in the same words in Dutch', async () => {
    const swim = { ...workoutSessionFixture(), attrs: { exerciseType: 'SWIMMING_POOL', activeDuration: '1875s' } }
    const host = await mount(swimPageFixture(), swim, 'nl')
    expect(text(host, '.workout-hero-rank')).toBe('Sneller dan al je laatste 20 van dit type')
  })

  it('draws no rank when the server sends none, whatever the comparison holds', async () => {
    const host = await mount({ ...workoutPageFixture(), rank: null })
    expect(host.querySelector('.workout-hero-rank')).toBeNull()
  })

  it('says a ride without a route has no speed line, not no pace line', async () => {
    const page = ridePageFixture()
    tracePoints = [reading(minute(1), 120)]
    const host = await mount({ ...page, exerciseType: 'STATIONARY_BIKE', hero: 'movingTime', through: { pace: null, speed: null, cadence: null } },
      { ...rideSessionFixture(), route: [] })
    const caption = text(host.querySelector('.workout-through')!.closest('.card')!, '.workout-through ~ .dash-caption')
    expect(caption).toContain('no route, no speed line')
    expect(caption).not.toContain('pace')
  })

  it('says nothing of a missing route under a swim, which a pool never has', async () => {
    tracePoints = [reading(minute(1), 120)]
    const host = await mount(swimPageFixture(), { ...workoutSessionFixture(), attrs: { exerciseType: 'SWIMMING_POOL', activeDuration: '1875s' }, route: [] }, 'nl')
    const caption = text(host.querySelector('.workout-through')!.closest('.card')!, '.workout-through ~ .dash-caption')
    expect(caption).toContain('0:00')
    expect(caption).not.toContain('zonder route')
  })

  it('reads the same ride in Dutch, in km/u', async () => {
    const host = await mount(ridePageFixture(), rideSessionFixture(), 'nl')
    expect(heroLabel(host)).toBe('Snelheid')
    expect(text(host, '.detail-hero-value')).toBe('27,4\u00a0km/u')
    expect(text(host, '.workout-hero-previous')).toBe('0,8\u00a0km/u sneller dan de vorige, dinsdag 1 september')
  })

  it('sets a ride\'s speed beside the previous one\'s in the compared table, with no pace row', async () => {
    const host = await mount(ridePageFixture(), rideSessionFixture())
    expect(compared(host).map((row) => row[0])).toEqual(['Speed', 'Distance', 'Avg heart rate', 'Cardio load'])
    expect(compared(host)[0]!.slice(0, 3)).toEqual(['Speed', '27.4\u00a0km/h', '26.6\u00a0km/h +0.8'])
  })

  it('keeps an indoor ride\'s speed row under its moving time hero', async () => {
    const page = ridePageFixture()
    const host = await mount({ ...page, exerciseType: 'STATIONARY_BIKE', hero: 'movingTime' }, rideSessionFixture())
    expect(heroLabel(host)).toBe('Moving time')
    expect(compared(host).map((row) => row[0])).toEqual(['Moving time', 'Speed', 'Distance', 'Avg heart rate', 'Cardio load'])
  })

  it('reads a ride\'s kilometres in km/h, the quickest filling its bar, and its split trend in km/h', async () => {
    const host = await mount(ridePageFixture(), rideSessionFixture())
    expect([...host.querySelectorAll('.workout-km thead th')].map((th) => th.textContent))
      .toEqual(['km', 'Speed', 'Speed against the other kilometres', 'Heart rate'])
    expect(kilometres(host)).toEqual([
      ['1', '30.0\u00a0km/h', '', '140'], ['2', '36.0\u00a0km/h', '', '141'], ['3', '24.0\u00a0km/h', '', '142'],
    ])
    // By speed, not by pace: 30 km/h sits halfway between 24 and 36, so 0.4 + 0.6 * 0.5 of the row.
    expect([...host.querySelectorAll<HTMLElement>('.workout-km-bar-fill')].map((bar) => bar.style.width)).toEqual(['70%', '100%', '40%'])
    expect(text(host, '.workout-split-trend')).toBe('Negative split · second half 1.2\u00a0km/h faster')
  })

  it('words a ride\'s slower second half, and one level to the tenth, in km/h', async () => {
    const slower = await mount({ ...ridePageFixture(), splitTrend: { secondHalfFasterByMetersPerSecond: -0.33 } }, rideSessionFixture())
    expect(text(slower, '.workout-split-trend')).toBe('Positive split · second half 1.2\u00a0km/h slower')
    remount()
    // 0.01 m/s is 0.036 km/h, which prints as nothing.
    const level = await mount({ ...ridePageFixture(), splitTrend: { secondHalfFasterByMetersPerSecond: 0.01 } }, rideSessionFixture())
    expect(text(level, '.workout-split-trend')).toBe('Even split · both halves at the same speed')
  })

  it('reads a ride\'s kilometres and split trend in Dutch, in km/u', async () => {
    const host = await mount(ridePageFixture(), rideSessionFixture(), 'nl')
    expect(host.querySelectorAll('.workout-km thead th')[1]?.textContent).toBe('Snelheid')
    expect(kilometres(host)[0]).toEqual(['1', '30,0\u00a0km/u', '', '140'])
    expect(text(host, '.workout-split-trend')).toBe('Negatieve split · tweede helft 1,2\u00a0km/u sneller')
  })

  it('draws a ride\'s speed through the workout the right way up, headed by its highest minute', async () => {
    tracePoints = [reading(minute(1), 120), reading(minute(20), 150)]
    const host = await mount(ridePageFixture(), rideSessionFixture())
    expect(throughHeads(host)).toEqual([['Heart rate', 'highest 178\u00a0bpm'], ['Speed', 'highest 32.4\u00a0km/h at 14:00']])
    expect(throughCharts(host)[1]!.yAxis[0]!.inverse).toBe(false)
    expect(text(host, '.workout-through-note')).toBe('The speed comes from the times of the 4 route points.')
    expect(text(host.querySelector('.workout-through')!.closest('.card')!, '.workout-through ~ .dash-caption')).toContain('speed smoothed over three minutes')
  })

  it('heads a ride\'s speed in Dutch', async () => {
    tracePoints = [reading(minute(1), 120)]
    const host = await mount(ridePageFixture(), rideSessionFixture(), 'nl')
    expect(throughHeads(host)[1]).toEqual(['Snelheid', 'hoogste 32,4\u00a0km/u na 14:00'])
    expect(text(host, '.workout-through-note')).toBe('De snelheid komt uit de tijden van de 4 routepunten.')
  })

  it('sets a ride\'s speed on the loop against the earlier ones, labelled as speed', async () => {
    const card = cardLabelled(await mount(ridePageFixture(), rideSessionFixture()), 'This route')!
    expect(rowsIn(card)).toEqual([
      ['Speed', '27.4\u00a0km/h', 'within your usual 24.8 – 28.1\u00a0km/h'],
      ['Moving time', '28:04', 'faster than your usual 28:20 – 30:00'],
    ])
    // A higher speed already sits higher; only the time, where less is faster, is drawn upside down.
    const inverse = [...card.querySelectorAll<HTMLDivElement>('[role="img"]')]
      .map((chart) => (echarts.getInstanceByDom(chart)!.getOption() as { yAxis: { inverse?: boolean }[] }).yAxis[0]!.inverse === true)
    expect(inverse).toEqual([false, true])
  })

  it('leads a swim with its pace per 100 m, and sets no pace per km beside the previous one', async () => {
    const host = await mount(swimPageFixture(), swimSession())
    expect(heroLabel(host)).toBe('Swim pace')
    expect(text(host, '.detail-hero-value')).toBe('2:05\u00a0/100\u202fm')
    expect(text(host, '.workout-hero-previous')).toBe('4\u00a0s/100 m faster than the previous one, Tuesday, September 1')
    expect(compared(host).map((row) => row[0])).toEqual(['Swim pace', 'Distance', 'Avg heart rate'])
    expect(compared(host)[0]!.slice(0, 3)).toEqual(['Swim pace', '2:05\u00a0/100\u202fm', '2:09\u00a0/100\u202fm -4\u00a0s/100 m'])
  })

  it('reads the swim in Dutch', async () => {
    const host = await mount(swimPageFixture(), swimSession(), 'nl')
    expect(heroLabel(host)).toBe('Zwemtempo')
    expect(text(host, '.workout-hero-previous')).toBe('4\u00a0s/100 m sneller dan de vorige, dinsdag 1 september')
    expect(text(host, '.detail-verdict')).toBe('binnen je gebruikelijke bereik 2:02 – 2:14\u00a0/100\u202fm')
  })
})

// A phone-only workout Google has not summarised yet (core's fillFromSamples.ts): the server says
// it is pending and names the figures the phone's samples filled; the page words both.
describe('a workout still waiting for the watch\'s figures', () => {
  const pending = (filled: WorkoutPageData['filled'] = []): WorkoutPageData => ({ ...workoutPageFixture(), pending: true, filled })
  const about = (host: ParentNode) => cardLabelled(host, 'About this workout')!
  const syncButton = (host: ParentNode) => about(host).querySelector<HTMLButtonElement>('.workout-sync-now')
  async function press(host: ParentNode, until: () => boolean, what: string): Promise<void> {
    await act(async () => { syncButton(host)!.click() })
    await pumpUntil(() => fetched.includes('/api/sync/run') && until(), what)
  }

  it('says nothing about a sync on a workout the watch has summarised', async () => {
    const host = await mount(workoutPageFixture())
    expect(text(about(host), '.detail-about-line')).toBe('Recorded by watch · exclude or add a note')
    expect(syncButton(host)).toBeNull()
  })

  it('says in the About line that the figures arrive with the next sync, with a button to sync now', async () => {
    const host = await mount(pending())
    expect(text(about(host), '.detail-about-line'))
      .toBe('Recorded by watch · your watch’s figures arrive with the next sync Sync now · exclude or add a note')
    expect(syncButton(host)!.disabled).toBe(false)
    // A state line, not a hero line: the hero says nothing about it.
    expect(host.querySelector('.detail-hero')!.textContent).not.toContain('next sync')
  })

  it('starts a sync from the button, and says it is syncing while the run goes', async () => {
    const host = await mount(pending())
    // What the status says once the press has started the run, read again after the 202.
    statusAnswer = { sync: { running: true, lastFinishedAtMs: null, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 } }
    await press(host, () => syncButton(host)!.textContent === 'Syncing…', 'the button to say it is syncing')
    expect(syncButton(host)!.disabled).toBe(true)
    expect(text(about(host), '.workout-sync-outcome')).toBe('')
  })

  // A run with little to fetch is over before the status is re-read; useRunSync then refreshes
  // this person's data, the workout page with it, and a page the watch has now summarised drops
  // the note. A longer run is seen ending by the shell's status poll (useRefreshOnSyncFinish),
  // which refreshes the same data.
  it('reads the page again when the run it started is over', async () => {
    const host = await mount(pending(), workoutSessionFixture(), 'en', { status: 200, body: workoutPageFixture() })
    statusAnswer = { sync: { running: false, lastFinishedAtMs: Date.now(), lastRowsWritten: 3, lastFailed: 0, cooldownRemainingMs: 0 } }
    fetched = []
    await press(host, () => fetched.some((url) => url.includes('/workout/')), 'the workout page to be read again')
    await pumpUntil(() => syncButton(host) === null, 'the summarised page to drop the note')
  })

  // A 429 is the server's minute after a run. The button says so for as long as the status reports
  // the cooldown, and comes back once it reports the minute over, never held by the refusal itself.
  it('says it synced just now through the cooldown a refused press re-reads, and comes back after it', async () => {
    syncAnswer = { status: 429, body: { error: { kind: 'transient', code: 'cooldown', message: 'wait' } } }
    // A status already past its last run's minute when the page opened, so no run starts or ends
    // below and nothing but the cooldown itself can bring the button back.
    statusAnswer = { sync: { running: false, lastFinishedAtMs: 1_000, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 } }
    const host = await mount(pending())
    statusAnswer = { sync: { running: false, lastFinishedAtMs: 1_000, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 40_000 } }
    await press(host, () => syncButton(host)!.textContent === 'Synced just now', 'the button to say it synced just now')
    expect(syncButton(host)!.disabled).toBe(true)
    expect(text(about(host), '.workout-sync-outcome')).toBe('')
    // The shell's poll lands once the minute is over.
    statusAnswer = { sync: { running: false, lastFinishedAtMs: 1_000, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 } }
    await act(async () => { await mounted!.invalidateQueries({ queryKey: statusKey('p1') }) })
    await pumpUntil(() => syncButton(host)!.textContent === 'Sync now', 'the button to come back')
    expect(syncButton(host)!.disabled).toBe(false)
  })

  it('says a sync is already running when the server answers busy', async () => {
    syncAnswer = { status: 409, body: { error: { kind: 'config', code: 'busy', message: 'busy' } } }
    const host = await mount(pending())
    await press(host, () => text(about(host), '.workout-sync-outcome') !== '', 'the refusal to be worded')
    expect(text(about(host), '.workout-sync-outcome')).toBe('A sync is already running.')
    expect(syncButton(host)!.textContent).toBe('Sync now')
    // That run ending forgets the refusal: the line does not outlive the run it spoke of.
    statusAnswer = { sync: { running: false, lastFinishedAtMs: Date.now(), lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 } }
    await act(async () => { await mounted!.invalidateQueries({ queryKey: statusKey('p1') }) })
    await pumpUntil(() => text(about(host), '.workout-sync-outcome') === '', 'the refusal to be forgotten')
  })

  it('says the sync did not start on any other refusal', async () => {
    syncAnswer = { status: 500, body: { error: { kind: 'internal', code: 'boom', message: 'boom' } } }
    const host = await mount(pending())
    await press(host, () => text(about(host), '.workout-sync-outcome') !== '', 'the refusal to be worded')
    expect(text(about(host), '.workout-sync-outcome')).toBe('The sync did not start.')
  })

  it('marks every filled figure as from your readings, and a filled pace as over the elapsed time', async () => {
    const host = await mount(pending(['pace', 'distance', 'averageHeartRate', 'cardioLoad', 'calories', 'steps', 'hardZoneMinutes']), fullSession())
    // The hero: its own line under the verdict, and the previous line says which of the two it is.
    expect(text(host, '.workout-hero-filled')).toBe('from your readings, over the elapsed time')
    // A pace over the elapsed time beside one over moving time: the previous value alone, no difference.
    expect(text(host, '.workout-hero-previous')).toBe('The previous one: 5:36\u00a0/km, Tuesday, September 1 · this one measured over the elapsed time')
    // The strip's own dot for it, and its row in the screen reader's table, say the same.
    const heroRow = [...host.querySelectorAll('.detail-hero tr')].find((row) => row.textContent!.includes('from your readings'))
    expect(heroRow?.textContent).toContain('from your readings, over the elapsed time')
    // The four figures under it, each filled one with the note and the one the watch gave without.
    const notes = [...host.querySelectorAll('.detail-minis .figure-row')].map((row) => [
      text(row, '.figure-row-label'), text(row, '.figure-row-note') ?? null,
    ])
    expect(notes).toEqual([
      ['Distance', 'from your readings'], ['Moving time', null], ['Avg heart rate', 'from your readings'], ['Cardio load', 'from your readings'],
    ])
    const more = cardLabelled(host, 'More about this workout')!
    const moreNotes = Object.fromEntries([...more.querySelectorAll('.figure-row')].map((row) => [text(row, '.figure-row-label'), text(row, '.figure-row-note') ?? null]))
    expect(moreNotes).toMatchObject({ Calories: 'from your readings', Steps: 'from your readings', 'Highest heart rate': null })
    // The comparison table says it once, in its footnote, and no cell repeats it.
    const compared = host.querySelector('.workout-compared')!
    expect(compared.textContent).not.toContain('from your readings')
    expect(text(host, '.workout-compared-footnote'))
      .toBe('This type only · your best from Records · this workout from your readings, its pace over the elapsed time')
    // The previous pace alone, with no difference beside it; the other rows keep theirs.
    const previousCells = [...compared.querySelectorAll('tbody tr')].map((row) => row.querySelectorAll('td')[1]!)
    expect(previousCells[0]!.textContent).toBe('5:36\u00a0/km')
    expect(previousCells[0]!.querySelector('.workout-diff')).toBeNull()
    expect(previousCells.slice(1).every((cell) => cell.querySelector('.workout-diff') !== null)).toBe(true)
    expect(text(host, '.workout-zones-verdict')).toBe('15\u00a0min vigorous or peak · above your usual 8 – 14\u00a0min · from your readings')
    // The same route's rate row.
    expect(text(cardLabelled(host, 'This route')!, '.figure-row-note')).toBe('from your readings, over the elapsed time')
  })

  // The cardio load is computed from the zones (workoutPage.ts: heartRateZoneDurations feeds both),
  // so zones from the formula make the load an estimate too, and the zones card's caption does
  // not reach the mini or the comparison table.
  it('says the cardio load rests on the formula when the zones do, and only then', async () => {
    const filled: WorkoutPageData['filled'] = ['cardioLoad', 'hardZoneMinutes']
    const cardioNote = (host: ParentNode) => {
      const row = [...host.querySelectorAll('.detail-minis .figure-row')].find((r) => text(r, '.figure-row-label') === 'Cardio load')!
      return text(row, '.figure-row-note')
    }
    const estimated = await mount({ ...pending(filled), zoneFormula: true }, fullSession())
    expect(cardioNote(estimated)).toBe('from your readings, on zones estimated from your age and resting heart rate')
    expect(text(estimated, '.workout-compared-footnote'))
      .toBe('This type only · your best from Records · this workout from your readings · cardio load on zones estimated from your age and resting heart rate')

    act(() => { root!.unmount() })
    root = createRoot(container!)
    const measured = await mount({ ...pending(filled), zoneFormula: false }, fullSession())
    expect(cardioNote(measured)).toBe('from your readings')
    expect(text(measured, '.workout-compared-footnote')).not.toContain('estimated')

    act(() => { root!.unmount() })
    root = createRoot(container!)
    const nl = await mount({ ...pending(filled), zoneFormula: true }, fullSession(), 'nl')
    const nlRow = [...nl.querySelectorAll('.detail-minis .figure-row')].find((r) => text(r, '.figure-row-label') === 'Cardiobelasting')!
    expect(text(nlRow, '.figure-row-note')).toBe('uit je metingen, op zones geschat uit je leeftijd en rusthartslag')
    expect(text(nl, '.workout-compared-footnote')).toContain('cardiobelasting op zones geschat uit je leeftijd en rusthartslag')
  })

  it('marks nothing the watch recorded itself', async () => {
    const host = await mount(pending(), fullSession())
    expect(host.querySelector('.workout-hero-filled')).toBeNull()
    expect(text(host, '.workout-compared-footnote')).toBe('This type only · your best from Records')
    expect(host.textContent).not.toContain('from your readings')
    expect(host.textContent).not.toContain('elapsed time')
    expect(text(host, '.workout-hero-previous')).toBe('12\u00a0s/km faster than the previous one, Tuesday, September 1')
  })

  it('words the note, the button and the marks in Dutch', async () => {
    const host = await mount(pending(['pace', 'distance']), workoutSessionFixture(), 'nl')
    const card = cardLabelled(host, 'Over deze training')!
    expect(text(card, '.detail-about-line'))
      .toBe('Opgenomen door watch · de cijfers van je horloge komen met de volgende synchronisatie Nu synchroniseren · uitsluiten of een notitie toevoegen')
    expect(text(host, '.workout-hero-filled')).toBe('uit je metingen, over de verstreken tijd')
    expect(text(host, '.workout-hero-previous')).toBe('De vorige: 5:36\u00a0/km, dinsdag 1 september · deze gemeten over de verstreken tijd')
    expect(text(host.querySelector('.detail-minis .figure-row')!, '.figure-row-note')).toBe('uit je metingen')
    expect(text(host, '.workout-compared-footnote'))
      .toBe('Alleen dit type · je beste uit Records · deze training uit je metingen, het tempo over de verstreken tijd')
  })

  it('says only what was filled in the footnote: no rate clause when the rate was recorded', async () => {
    const host = await mount(pending(['distance', 'averageHeartRate']), fullSession())
    expect(text(host, '.workout-compared-footnote')).toBe('This type only · your best from Records · this workout from your readings')
    // The pace is the watch's own, so its difference from the previous one stands.
    expect(text(host, '.workout-hero-previous')).toBe('12\u00a0s/km faster than the previous one, Tuesday, September 1')
    const nl = await mount(pending(['distance']), fullSession(), 'nl')
    expect(text(nl, '.workout-compared-footnote')).toBe('Alleen dit type · je beste uit Records · deze training uit je metingen')
  })

  it('names a filled speed in the footnote as the speed, in both languages', async () => {
    const ride = (): WorkoutPageData => {
      const page = pending(['speed', 'distance'])
      const pace = page.figures.pace!
      const speed = { ...pace, key: 'speed' as const, unit: 'meters_per_second', direction: 'up' as const, value: 7.5, precision: 2 }
      const figures = { ...page.figures, speed }
      delete figures.pace
      return { ...page, exerciseType: 'BIKING', hero: 'speed', figures, previous: { ...page.previous!, values: { speed: 7, distance: 5000 } } }
    }
    const en = await mount(ride(), fullSession())
    expect(text(en, '.workout-compared-footnote')).toContain('this workout from your readings, its speed over the elapsed time')
    const nl = await mount(ride(), fullSession(), 'nl')
    expect(text(nl, '.workout-compared-footnote')).toContain('deze training uit je metingen, de snelheid over de verstreken tijd')
  })

  // Two runs on one day: the strip's dot for the other one is not this workout's, and was not filled.
  it('marks this workout\'s own dot on the strip, never a same-day sibling\'s', async () => {
    const page = pending(['pace'])
    const pace = page.figures.pace!
    const last = pace.strip.length - 1
    const strip = pace.strip.map((point, i) => (i === last - 1 ? { ...point, localDate: page.localDate, sessionId: 'same-day-sibling' } : point))
    const host = await mount({ ...page, figures: { ...page.figures, pace: { ...pace, strip } } }, fullSession())
    const rows = [...host.querySelectorAll('.detail-hero tbody tr')]
    const marked = rows.filter((row) => row.textContent!.includes('from your readings'))
    expect(marked).toHaveLength(1)
    expect(marked[0]).toBe(rows[last])
  })
})

describe('the page of a session that is not a workout', () => {
  // Zones, kilometres and a distance without a route, each of which a workout's page would say something about.
  const sauna = (): WorkoutSessionDetail => {
    const full = fullSession()
    return { ...full, route: [], attrs: { ...(full.attrs as object), exerciseType: 'SAUNA', displayName: 'Sauna', notes: null } }
  }
  const page = (): WorkoutPageData => {
    const whole = saunaPageFixture()
    return { ...whole, figures: { ...whole.figures, distance: workoutPageFixture().figures.distance! } }
  }
  const everyWord = (host: HTMLElement) =>
    [host.textContent, ...[...host.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'))].join(' | ')

  it.each([
    ['en', /workout|training/i, 'Duration', 'All activities', 'Previous activity'],
    ['nl', /training|workout/i, 'Duur', 'Alle activiteiten', 'Vorige activiteit'],
  ] as const)('never calls it a workout, in %s', async (lng, word, lead, back, previous) => {
    tracePoints = [0, 1, 2].map((m) => ({ sourceId: 'watch', utcMs: sauna().startMs + m * 60_000, min: 100, mean: 104, max: 108, n: 1, excluded: false }))
    const host = await mount(page(), sauna(), lng)
    expect(everyWord(host)).not.toMatch(word)
    expect(host.querySelector('.detail-hero')!.closest('.card')!.querySelector('.label')!.textContent).toBe(lead)
    expect(text(host, '.detail-hero-value')).toBe('48:00')
    expect(text(host, 'a.day-nav-back')).toBe(back)
    expect(button(host, previous)).not.toBeNull()
  })

  it('leaves out the zones, the kilometres and a second telling of its length, and keeps the heart rate', async () => {
    tracePoints = [0, 1, 2].map((m) => ({ sourceId: 'watch', utcMs: sauna().startMs + m * 60_000, min: 100, mean: 104, max: 108, n: 1, excluded: false }))
    const host = await mount(page(), sauna())
    expect(cardLabelled(host, 'Heart-rate zones')).toBeUndefined()
    expect(host.querySelector('.workout-map')).toBeNull()
    expect(host.textContent).not.toContain('no pace line')
    expect(cardLabelled(host, 'More about this activity')!.textContent).not.toContain('Elapsed')
    expect(cardLabelled(host, 'During the activity')).toBeDefined()
    expect(minis(host).map(([label]) => label)).toEqual(['Distance', 'Avg heart rate'])
  })

  it('names the annotate panel for it', async () => {
    const host = await mount(page(), sauna())
    act(() => { host.querySelector<HTMLButtonElement>('.workout-actions button')!.click() })
    expect(document.querySelector('dialog h2')!.textContent).toBe('This activity, Sep 4, 2026')
  })

  it('heads the day\'s other sessions with a word that covers them all once one is no workout', async () => {
    const onDay = (exerciseType: string): WorkoutPageData => {
      const run = workoutPageFixture()
      return { ...run, day: { ...run.day, otherWorkouts: [{ ...workoutSessionFixture(), id: 'other', attrs: { exerciseType } }] } }
    }
    expect(text(await mount(onDay('SAUNA')), '.today-workouts .label')).toBe('Activities')
    act(() => { root!.unmount() })
    root = createRoot(container!)
    expect(text(await mount(onDay('RUNNING')), '.today-workouts .label')).toBe('Workouts')
  })
})
