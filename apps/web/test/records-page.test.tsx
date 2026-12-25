// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as echarts from 'echarts'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { allTimeKey } from '../src/data/useAllTime.js'
import type { AllTime, RecordMark, SessionRecordStory } from '../src/data/useAllTime.js'
import { I18nProvider } from '../src/i18n/index.js'
import { Records } from '../src/pages/Records.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { ALL_TIME, NOTHING, TODAY, WEEK, dayRecord, periodTotal, workoutRecord } from './fixtures/allTime.js'

let container: HTMLDivElement
let root: Root
let client: QueryClient
const realMatchMedia = window.matchMedia

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00Z`) })
  for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true,
  credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

/** Days on record, and nothing else on the page. */
const EMPTY: AllTime = { ...NOTHING, span: { from: '2026-01-01', to: '2026-01-31', days: 31 } }

const render = (lng = 'en') => act(() => {
  root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}><Records /></I18nProvider></QueryClientProvider>)
})
/** The page's own query key pre-seeded: an unseeded query reaches the real network here. */
function mountPage(all: Partial<AllTime>, lng = 'en'): void {
  client.setQueryData(queryKeys.session(), PERSON)
  client.setQueryData(allTimeKey(PERSON.personId), { ...EMPTY, ...all })
  render(lng)
}
/** A new answer to the same read. Its query tells the page in a task of its own. */
const readAgain = (all: Partial<AllTime>) => act(async () => {
  client.setQueryData(allTimeKey(PERSON.personId), { ...EMPTY, ...all })
  await new Promise((resolve) => setTimeout(resolve))
})
const onPhone = () => {
  window.matchMedia = ((query: string) => (query !== PHONE_MEDIA_QUERY ? realMatchMedia.call(window, query) : {
    matches: true, media: query, addEventListener() {}, removeEventListener() {},
  })) as typeof window.matchMedia
}

const clean = (said: string | null | undefined) => (said ?? '').replace(/\u00a0/g, ' ')
const text = (selector: string, within: Element = container) => clean(within.querySelector(selector)?.textContent)
const texts = (selector: string, within: Element = container) => [...within.querySelectorAll(selector)].map((node) => clean(node.textContent))
const cards = () => [...container.querySelectorAll<HTMLElement>('section.card')]
const layout = () => cards().map((card) => [text('h2.label', card), card.dataset.span])
const cardOf = (label: string) => cards().find((card) => text('h2.label', card) === label)!
const tile = (name: string, within: Element = container) =>
  [...within.querySelectorAll<HTMLButtonElement>('.record-tile-button')].find((button) => text('.record-tile-name', button) === name)!
const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')
const click = (node: Element) => act(() => { (node as HTMLElement).focus(); (node as HTMLElement).click() })

const AT: RecordMark[] = [{ localDate: '2026-06-19', value: 3_600_000 }]
const once = (value: number, localDate = '2026-06-19'): RecordMark[] => [{ localDate, value }]
const longest = (category: SessionRecordStory['category']) => workoutRecord(category, 'longest', AT)
const RUNS = [
  workoutRecord('run', 'longest', AT), workoutRecord('run', 'furthest', once(10_400)), workoutRecord('run', 'most-climb', once(309)),
  workoutRecord('run', 'fastest-1k', once(291)), workoutRecord('run', 'fastest-mile', once(493)), workoutRecord('run', 'fastest-5k', once(1547)),
  workoutRecord('run', 'fastest-10k', once(3128)),
]

describe('the Records page', () => {
  it('keeps its header while loading, after a failed read and with nothing synced', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    client.setQueryData(queryKeys.session(), PERSON)
    render()
    expect(text('h1')).toBe('Records')
    expect(layout()).toEqual([['', '12']])
    expect(container.querySelector('.dash-date')!.getAttribute('aria-hidden')).toBe('true')

    act(() => { root.unmount() })
    root = createRoot(container)
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
    client.setQueryData(queryKeys.session(), PERSON)
    render()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(text('h1')).toBe('Records')
    expect(container.querySelector('.card button')).not.toBeNull()

    mountPage(NOTHING)
    await readAgain(NOTHING)
    expect(text('h1')).toBe('Records')
    expect(text('.empty')).toBe('Nothing on record yet.Sync some history and come back.')
  })

  it.each([
    ['en', 372, 'Aug 31, 2025 – Sep 6, 2026 · 372 days'], ['nl', 1234, '31 aug 2025 – 6 sep 2026 · 1.234 dagen'],
  ])('states the span it covers (%s)', (lng, days, line) => {
    mountPage({ span: { from: '2025-08-31', to: '2026-09-06', days } }, lng)
    expect(text('.dash-date').replace(/\u2009/g, ' ')).toBe(line)
    // No control row: a range picker here would either lie or do nothing.
    expect(container.querySelector('.control-row')).toBeNull()
  })

  it('leads with the newest record, its gain in bold, and links straight to its workout or day', async () => {
    mountPage(ALL_TIME)
    const [newest] = cards()
    expect(text('h2.label', newest)).toBe('Newest record')
    expect(text('.records-newest-title', newest)).toBe('Most climb, running')
    expect(newest!.querySelector('.records-newest-title svg')).not.toBeNull()
    expect(text('.dash-headline', newest)).toBe('309 m')
    expect(texts('.workout-hero-line', newest)).toEqual([
      'Aug 25, 2026, 12 days ago · Trail run', '230 m more than your best before it, on Oct 5, 2025', 'Beaten 2 times since September 2025',
    ])
    expect(text('strong', newest)).toBe('230 m more')
    expect(newest!.querySelector('a.card-link')!.getAttribute('href')).toBe('/activity/c3')

    await readAgain({ ...ALL_TIME, newest: { of: 'day', metric: 'steps' } })
    expect(text('.records-newest-title')).toBe('Steps, best day')
    expect(container.querySelector('.records-newest-title svg')).toBeNull()
    expect(container.querySelector('.records-newest a.card-link')!.getAttribute('href')).toBe('/?day=2026-09-01')
  })

  it('starts with the best days when there is no clear record', () => {
    mountPage({ ...ALL_TIME, newest: null })
    expect(layout()[0]).toEqual(['Best days', '12'])
  })

  it('shows only metrics with days, up to five in a row', async () => {
    const metrics = ['steps', 'distance', 'floors', 'active_energy', 'total_calories']
    mountPage({ records: metrics.map((metric) => dayRecord(metric, once(10_000_000))) })
    expect(texts('.record-tile-name')).toEqual(['Steps', 'Distance', 'Floors', 'Active energy', 'Total calories'])
    expect(texts('.record-tile-value')).toEqual(['10,000,000 steps', '10.0 km', '10,000,000', '10,000,000 kcal', '10,000,000 kcal'])
    expect(container.querySelector('.record-tiles')!.getAttribute('data-columns')).toBe('5')
    expect(text('.dash-caption')).toBe('every line is one of your days, the solid one is the record')
    expect(text('.period-hero-hint')).toBe('tap a record for your 3 best')
    // Two of them still leave a third's room, so that no figure stretches over half the page.
    await readAgain({ records: [
      dayRecord('steps', once(9000), { bars: { size: 9, values: [9000], record: 0 } }), dayRecord('floors', once(12), { bars: { size: 2, values: [12], record: 0 } }),
    ] })
    expect(container.querySelector('.record-tiles')!.getAttribute('data-columns')).toBe('3')
    expect(text('.dash-caption')).toBe('every line is the best of 9 days in a row, the solid one is the record')
  })

  const MONTH = periodTotal('distance', 'month', [
    { from: '2026-07-01', to: '2026-07-31', value: 198_000_000, days: 31 }, { from: '2026-08-01', to: '2026-08-31', value: 211_000_000, days: 31 },
  ], { perDay: 6_806_000 })

  it('shows the best week and month with the average a day', () => {
    mountPage({ ...ALL_TIME, newest: null, totals: [WEEK, MONTH] })
    const card = cards()[0]!
    expect(text('h2.label', card)).toBe('Best days, weeks and months')
    const [, row] = card.querySelectorAll<HTMLElement>('.record-tiles')
    expect([row!.dataset.of, row!.dataset.columns]).toEqual(['period', '3'])
    const said = [...row!.querySelectorAll('.record-tile-button')].map((button) => [...button.children].map((part) =>
      (part.tagName === 'svg' ? part.getAttribute('class') : clean(part.textContent).replace(/\u2009/g, ' '))))
    expect(said).toEqual([
      ['Steps, best week', '62,300 steps', 'Aug 31 – Sep 6, 2026', '8,900 a day · so far', 'period-bars'],
      ['Distance, best month', '211 km', 'August 2026', '6.8 km a day', 'period-bars'],
    ])
    expect(texts('.dash-caption', card)).toEqual([
      'every line is one of your days, the solid one is the record', 'tap a record for your 3 best',
      'every bar is a week or a month, the solid one is the record',
    ])
  })

  it('says so when the weeks no longer each have a bar', () => {
    mountPage({ ...ALL_TIME, totals: [{ ...WEEK, bars: { size: 2, values: [62_300], record: 0 } }, MONTH] })
    expect(texts('.dash-caption', cardOf('Best days, weeks and months')).at(-1))
      .toBe('every bar is a week or a month, or the best of a few in a row, the solid one is the record')
  })

  it('leaves the row out without totals, and the card keeps its title', () => {
    mountPage({ ...ALL_TIME, newest: null })
    expect(text('h2.label', cards()[0]!)).toBe('Best days')
    expect(cards()[0]!.querySelectorAll('.record-tiles')).toHaveLength(1)
    expect(cards()[0]!.querySelectorAll('.dash-caption')).toHaveLength(2)
  })

  it('opens a best week at its own tile, and closes it once it is gone', async () => {
    mountPage({ ...ALL_TIME, totals: [WEEK] })
    click(tile('Steps, best week'))
    expect(dialog()!.getAttribute('aria-label')).toBe('Steps, best week')
    await readAgain({ ...ALL_TIME, totals: [{ ...WEEK, value: 62_400 }] })
    expect(dialog()).not.toBeNull()
    await readAgain(ALL_TIME)
    expect(dialog()).toBeNull()
  })

  it('shows a card per sport in the fixed order', () => {
    const sent = ['other', 'swim', 'cardio', 'walk', 'strength', 'ride', 'run'] as const
    mountPage({ sessionRecords: sent.map(longest) })
    expect(layout().map(([label]) => label)).toEqual(['Running', 'Cycling', 'Walking', 'Swimming', 'Strength', 'Cardio', 'Other'])
    // Each with its own glyph and its own address, which a workout page links to.
    expect(cards().map((card) => card.querySelector('h2.label .card-label-icon')?.getAttribute('data-category')))
      .toEqual(['run', 'ride', 'walk', 'swim', 'strength', 'cardio', 'other'])
    expect(cards().map((card) => card.id)).toEqual(['run', 'ride', 'walk', 'swim', 'strength', 'cardio', 'other'])
    for (const card of cards()) expect(card.querySelector('h2.label .card-label-icon svg')).not.toBeNull()
  })

  it('names the cards and their records in Dutch', () => {
    mountPage({ sessionRecords: [
      workoutRecord('run', 'longest', once(264 * 60_000), { exerciseType: 'TREADMILL' }), workoutRecord('run', 'fastest-half', once(6300)),
      workoutRecord('ride', 'fastest-40k', once(4800)), workoutRecord('ride', 'furthest', once(52_300)),
      workoutRecord('walk', 'most-climb', once(1250)), workoutRecord('swim', 'furthest', once(1500), { exerciseType: 'SWIMMING_POOL' }),
    ] }, 'nl')
    expect(layout().map(([label]) => label)).toEqual(['Hardlopen', 'Fietsen', 'Wandelen', 'Zwemmen'])
    const said = [...container.querySelectorAll('.record-tile-button')].map((button) =>
      ['name', 'value', 'more'].map((part) => text(`.record-tile-${part}`, button)))
    expect(said).toEqual([
      ['Langste', '4u 24m', 'Loopband'], ['Snelste halve marathon', '1:45:00', '4:59 /km'], ['Verste', '52,3 km', ''],
      ['Snelste 40 km', '1:20:00', '30,0 km/u'], ['Meeste klim', '1.250 m', ''], ['Verste', '1.500 m', 'Baanzwemmen'],
    ])
  })

  it('puts longest, furthest and most climb before the fastest, four to a row at most', async () => {
    mountPage({ sessionRecords: [...RUNS].reverse() })
    const rows = () => [...container.querySelectorAll<HTMLElement>('.record-tiles')].map((row) => [row.dataset.columns, texts('.record-tile-name', row)])
    expect(rows()).toEqual([
      ['3', ['Longest', 'Furthest', 'Most climb']],
      ['4', ['Fastest kilometre', 'Fastest mile', 'Fastest 5 km', 'Fastest 10 km']],
    ])
    await readAgain({ sessionRecords: RUNS.slice(0, 4) })
    expect(rows()).toEqual([['4', ['Longest', 'Furthest', 'Most climb', 'Fastest kilometre']]])
    // Six distances wrap in their one grid.
    await readAgain({ sessionRecords: [...RUNS, workoutRecord('run', 'fastest-half', once(7000)), workoutRecord('run', 'fastest-marathon', once(15_000))] })
    expect(rows().map(([columns, names]) => [columns, names!.length])).toEqual([['3', 3], ['4', 6]])
  })

  it('pairs two half cards and gives a lone one the row', async () => {
    const full = (category: 'run' | 'ride') => (['longest', 'furthest', 'most-climb'] as const).map((kind) => workoutRecord(category, kind, once(1000)))
    mountPage({ sessionRecords: [...full('run'), longest('swim'), longest('strength')] })
    expect(layout()).toEqual([['Running', '12'], ['Swimming', '6'], ['Strength', '6']])
    // Half a card, so one tile takes half of it at most.
    expect(cardOf('Swimming').querySelector('.record-tiles')!.getAttribute('data-columns')).toBe('2')
    await readAgain({ sessionRecords: [...full('run'), longest('swim')] })
    expect(layout()).toEqual([['Running', '12'], ['Swimming', '12']])
    expect(cardOf('Swimming').querySelector('.record-tiles')!.getAttribute('data-columns')).toBe('3')
    await readAgain({ sessionRecords: [longest('run'), ...full('ride'), longest('swim'), longest('strength'), longest('cardio')] })
    expect(layout()).toEqual([['Running', '12'], ['Cycling', '12'], ['Swimming', '6'], ['Strength', '6'], ['Cardio', '12']])
  })

  it('draws the pace chart from three distances, for a run and a ride only', async () => {
    const fastest = (category: 'run' | 'ride' | 'walk', kinds: string[]) =>
      kinds.map((kind) => workoutRecord(category, kind as SessionRecordStory['kind'], once(3000)))
    mountPage({ sessionRecords: [...fastest('run', ['fastest-1k', 'fastest-mile', 'fastest-5k']), ...fastest('ride', ['fastest-20k', 'fastest-40k']),
      ...fastest('walk', ['fastest-1k', 'fastest-mile', 'fastest-5k'])] })
    expect(cardOf('Running').querySelector('.records-pace')).not.toBeNull()
    expect(text('.records-pace h3')).toBe('Your fastest, by distance')
    expect(text('.records-pace .dash-caption')).toBe('pace per kilometre, higher = faster')
    expect(cardOf('Cycling').querySelector('.records-pace')).toBeNull()
    expect(cardOf('Walking').querySelector('.records-pace')).toBeNull()
    await readAgain({ sessionRecords: fastest('ride', ['fastest-20k', 'fastest-40k', 'fastest-100k']) })
    expect(text('.records-pace .dash-caption')).toBe('speed, higher = faster')
  })

  it('opens the same panel from a pace point as from its tile', () => {
    mountPage({ sessionRecords: RUNS })
    click(tile('Fastest mile'))
    const fromTile = clean(dialog()!.textContent)
    expect(dialog()!.closest('.record-tile')).not.toBeNull()
    click(tile('Fastest mile'))
    expect(dialog()).toBeNull()
    const point = container.querySelectorAll('.records-pace .chart-keys button')[1]!
    click(point)
    expect(clean(dialog()!.textContent)).toBe(fromTile)
    expect(dialog()!.closest('.records-pace')).not.toBeNull()
    expect(tile('Fastest mile').getAttribute('aria-expanded')).toBe('false')
    // Closed from inside, the focus goes back to the point.
    click(container.querySelector('.point-panel-close')!)
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(point)
  })

  it('closes a panel whose record is gone, and does not open it again', async () => {
    mountPage({ sessionRecords: RUNS })
    click(tile('Furthest'))
    expect(dialog()).not.toBeNull()
    await readAgain({ sessionRecords: RUNS.filter((record) => record.kind !== 'furthest') })
    expect(dialog()).toBeNull()
    await readAgain({ sessionRecords: RUNS })
    expect(dialog()).toBeNull()
    // The chart a panel hangs under can go while its record stays.
    click(container.querySelector('.records-pace .chart-keys button')!)
    expect(dialog()).not.toBeNull()
    await readAgain({ sessionRecords: RUNS.slice(0, 5) })
    expect(dialog()).toBeNull()
    await readAgain({ sessionRecords: RUNS })
    expect(dialog()).toBeNull()
  })

  it('says the Eddington number in words that fit it, with its own window', async () => {
    mountPage(ALL_TIME)
    const card = cardOf('Eddington number')
    expect(text('.dash-headline', card)).toBe('4')
    expect(texts('.workout-hero-line', card)).toEqual(['4 days of at least 4,000 steps', 'For 5: 1 more day of 5,000'])
    expect(texts('strong', card)).toEqual(['4 days', '1 more day'])
    // Steps can begin long after the page does, so the number names its own days.
    expect(texts('.dash-caption', card)).toEqual(['your 4 busiest days', 'Over 4 days with a step count, from Aug 30, 2026.'])
    act(() => { root.unmount() })
    root = createRoot(container)
    mountPage({ eddington: { e: 1, from: '2026-01-21', days: 1234, nextNeeds: 1200, busiest: [1500, 1100] } }, 'nl')
    expect(texts('.workout-hero-line')).toEqual(['1 dag met minstens 1.000 stappen', 'Voor 2: nog 1.200 dagen van 2.000'])
    expect(texts('.dash-caption').at(-1)).toContain('1.234 dagen')
  })

  it('shows no Eddington card without steps or at 0, and gives milestones the row', async () => {
    const { milestones } = ALL_TIME
    mountPage({ milestones, eddington: null })
    expect(layout()).toEqual([['Milestones', '12']])
    await readAgain({ milestones, eddington: { e: 0, from: '2026-01-21', days: 3, nextNeeds: 1, busiest: [] } })
    expect(layout()).toEqual([['Milestones', '12']])
    await readAgain({ milestones, eddington: ALL_TIME.eddington })
    expect(layout()).toEqual([['Eddington number', '6'], ['Milestones', '6']])
    await readAgain({ eddington: ALL_TIME.eddington })
    expect(layout()).toEqual([['Eddington number', '12']])
  })

  it('shows five milestones, newest first, then all of them', () => {
    mountPage({ milestones: [
      { kind: 'first', metric: 'exercise', localDate: '2025-09-01' }, { kind: 'first', metric: 'sleep', localDate: '2025-09-02' },
      { kind: 'count', metric: 'steps', count: 1_000_000, localDate: '2026-01-05' }, { kind: 'count', metric: 'exercise', count: 100, localDate: '2026-06-26' },
      { kind: 'count', metric: 'sleep', count: 300, localDate: '2026-06-27' }, { kind: 'run', days: 1371, localDate: '2026-09-06' },
    ] })
    const said = () => texts('.records-milestone')
    expect(said()).toEqual([
      '1,371 days in a row with a step countSep 6, 2026', '300th nightJun 27, 2026', '100th workoutJun 26, 2026',
      '1,000,000 steps in totalJan 5, 2026', 'First recorded nightSep 2, 2025',
    ])
    const button = container.querySelector<HTMLButtonElement>('.period-list-toggle')!
    expect(text('.period-list-toggle')).toBe('Show all 6 milestones')
    click(button)
    expect(said().at(-1)).toBe('First recorded workoutSep 1, 2025')
    expect(text('.period-list-toggle')).toBe('Show fewer')
  })

  it('works with only steps, and with one sport', async () => {
    mountPage({ records: ALL_TIME.records })
    expect(layout()).toEqual([['Best days', '12']])
    await readAgain({ sessionRecords: [longest('strength')] })
    expect(layout()).toEqual([['Strength', '12']])
  })
})

describe('Records on a phone', () => {
  it('shows three records, the pace chart and "Show all 7 records"', () => {
    onPhone()
    mountPage({ sessionRecords: [...RUNS, longest('swim')] })
    const run = cardOf('Running')
    const order = () => [...run.querySelectorAll('.record-tile-name, .records-pace h3, .records-more')].map((node) => clean(node.textContent))
    const first = ['Longest', 'Furthest', 'Most climb', 'Your fastest, by distance']
    expect(order()).toEqual([...first, 'Show all 7 records'])
    const button = run.querySelector<HTMLButtonElement>('.records-more')!
    expect(button.getAttribute('aria-expanded')).toBe('false')
    click(button)
    // The rest comes between the chart and the button, so nothing above it moves.
    expect(order()).toEqual([...first, 'Fastest kilometre', 'Fastest mile', 'Fastest 5 km', 'Fastest 10 km', 'Show fewer'])
    expect(cardOf('Swimming').querySelector('.records-more')).toBeNull()
  })

  it('opens a pace point whose row is still hidden, and gives the focus back to the chart', () => {
    onPhone()
    mountPage({ sessionRecords: RUNS })
    const point = container.querySelectorAll<HTMLButtonElement>('.chart-keys button')[2]!
    click(point)
    expect(dialog()!.getAttribute('aria-label')).toBe('Fastest 5 km, running')
    click(container.querySelector('.point-panel-close')!)
    expect(document.activeElement).toBe(point)
    // One tap, and no second control under the chart.
    expect(container.querySelector('.chart-annotate')).toBeNull()
    const chart = echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('.records-pace div[role="img"]')!)!
    act(() => { (chart as unknown as { trigger: (name: string, event: unknown) => void }).trigger('click', { componentType: 'series', seriesIndex: 0, dataIndex: 0 }) })
    expect(dialog()!.getAttribute('aria-label')).toBe('Fastest kilometre, running')
  })
})

describe('the sport a workout page links to', () => {
  it('lands on it, also when the records arrive late', async () => {
    const landed: string[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { landed.push(this.id) })
    window.history.replaceState(null, '', '/records#ride')
    mountPage({ sessionRecords: [longest('run'), longest('ride')] })
    expect(landed).toEqual(['ride'])

    act(() => { root.unmount() })
    root = createRoot(container)
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    client.setQueryData(queryKeys.session(), PERSON)
    render()
    expect(landed).toEqual(['ride'])
    await readAgain({ sessionRecords: [longest('run'), longest('ride')] })
    expect(landed).toEqual(['ride', 'ride'])
    // Later reads leave the page where the reader is.
    await readAgain({ sessionRecords: [longest('ride')] })
    expect(landed).toEqual(['ride', 'ride'])
  })
})
