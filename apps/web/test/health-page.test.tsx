// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import * as echarts from 'echarts/core'
import type { ComponentProps } from 'react'
import { Health } from '../src/pages/Health.js'
import type { Sparkline } from '../src/charts/Sparkline.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'
import { formatLocalDateRange } from '../src/format.js'
import type { HealthPeriodData, PeriodFigure } from '../src/data/periodTypes.js'
import { HEALTH_PERIOD_MONTH, HEALTH_PERIOD_YEAR } from './fixtures/healthPeriod.js'
import { PERSON, WATCH, withQuery } from './sleepPageStub.js'
import { chartNamed, expectFocusRoundTrip, pressDot } from './noteDialog.js'
import { flush } from './flush.js'
import { seriesPoint } from './metricCoverage.js'

// The real strips, wrapped so a test can read what each was handed and click a dot the way the
// chart would. Keyed by the chart's label.
type SparklineProps = ComponentProps<typeof Sparkline>
const { sparklines } = vi.hoisted(() => ({ sparklines: new Map<string, SparklineProps>() }))
vi.mock('../src/charts/Sparkline.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/charts/Sparkline.js')>()
  return {
    ...actual,
    Sparkline: (props: SparklineProps) => {
      sparklines.set(props.label, props)
      return <actual.Sparkline {...props} />
    },
  }
})

// The charts draw for real, and echarts.init throws "missing chart token" without these.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

const NO_REBUILD_NEWS = { quarantined: false, droppedPages: 0, lastError: null, drops: [] }

interface Stub { status?: number, spo2?: 'day' | 'none' | 'error', overrides?: unknown[] }

/** Stubs every route the page calls; every URL asked is pushed to `urls`. Returns the restore. */
function stubHealth(urls: string[], period: HealthPeriodData, stub: Stub): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const json = (body: unknown, code = 200) =>
      new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/health/period')) return stub.status === undefined ? json(period) : json({ error: 'refused' }, stub.status)
    // The oxygen range card's own four reads, one day each.
    if (url.includes('/series')) {
      if (stub.spo2 === 'error') return json({ error: 'refused' }, 400)
      const points = stub.spo2 === 'none' ? [] : [seriesPoint('spo2', '2026-08-15', 96)]
      return json({ spo2: { points, reduction: null } })
    }
    if (url.includes('/sources')) return json({ items: [WATCH] })
    if (url.includes('/overrides')) return json({ items: stub.overrides ?? [] })
    if (url.includes('/notes') || url.includes('/events') || url.includes('/data-types')) return json({ items: [] })
    if (url.includes('/api/sync/status')) return json({ running: false, lastFinishedAtMs: null, rebuild: NO_REBUILD_NEWS })
    return json({})
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}

let container: HTMLDivElement | null = null
let root: Root | null = null
let restore: () => void = () => {}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  sparklines.clear()
})

afterEach(() => {
  act(() => { root?.unmount() })
  restore()
  restore = () => {}
  container?.remove()
  container = null
  root = null
})

const MONTH_URL = '/health?range=month&on=2026-08-15'
const YEAR_URL = '/health?range=year&on=2026-06-01'
const HERO = 'Vitals outside your usual'
const HERO_NL = 'Waarden buiten je gebruikelijke bereik'
const VITALS = ['Resting heart rate', 'HRV', 'Breathing rate', 'Oxygen (SpO2)', 'Skin temperature']

/** Mounts the page at `path` over `period`, settled; returns every URL it asked for. */
async function renderAt(path: string, period: HealthPeriodData, lng = 'en', stub: Stub = {}): Promise<string[]> {
  act(() => { root?.unmount() })
  root = createRoot(container!)
  sparklines.clear()
  window.history.replaceState(null, '', path)
  const urls: string[] = []
  restore()
  restore = stubHealth(urls, period, stub)
  const { client, tree } = withQuery(<Health />)
  act(() => { root?.render(<I18nProvider lng={lng}>{tree}</I18nProvider>) })
  await flush(client, () => container!.innerHTML)
  return urls
}

const cards = (): HTMLElement[] => [...container!.querySelectorAll<HTMLElement>('section.card')]
const cardFor = (label: string): HTMLElement | undefined => cards()
  .find((card) => card.querySelector(':scope > .label')?.textContent === label)
const heroLines = (label = HERO): string[] => [...cardFor(label)!.querySelectorAll('.workout-hero-line')].map((line) => line.textContent ?? '')
const heroValue = (label = HERO): string | null => cardFor(label)!.querySelector('.detail-hero-value')?.textContent ?? null
const heroVerdict = (label = HERO): string | null => cardFor(label)!.querySelector('.detail-verdict')?.textContent ?? null
const captions = (label = HERO): string | null => cardFor(label)!.querySelector('.period-hero-captions')?.textContent ?? null
/** A text with its no-break and thin spaces (figureText's, Intl's date ranges) read as plain ones. */
const spaced = (text: string | null | undefined): string | undefined => text?.replace(/[\u00a0\u2009\u202f]/g, ' ')
const panelRows = (): (string | undefined)[][] => [...container!.querySelectorAll('.point-panel .point-panel-row')]
  .map((row) => [...row.querySelectorAll('dt, dd')].map((cell) => spaced(cell.textContent)))
const tableRow = (label: string, date: string): (string | null)[] => {
  const host = [...container!.querySelectorAll('figure')].find((figure) => figure.querySelector('caption')?.textContent === label)!
  const row = [...host.querySelectorAll('tbody tr')].find((tr) => tr.querySelector('th')?.textContent === date)!
  return [...row.querySelectorAll('td')].map((cell) => cell.textContent)
}

const month = (patch: Partial<HealthPeriodData>): HealthPeriodData => ({ ...HEALTH_PERIOD_MONTH, ...patch })
const MONTH_VITALS: PeriodFigure[] = HEALTH_PERIOD_MONTH.vitals
/** The month's vitals with some patched, by metric. */
const vitals = (patches: Record<string, Partial<PeriodFigure>>): PeriodFigure[] =>
  MONTH_VITALS.map((figure) => ({ ...figure, ...patches[figure.metric] }))
const unjudged = (reason: 'too-few-days' | 'thin-usual'): Partial<PeriodFigure> => ({ reason, standing: null, judged: null })
const every = (patch: Partial<PeriodFigure>): PeriodFigure[] => MONTH_VITALS.map((figure) => ({ ...figure, ...patch }))
/** No day has a count: a source with fewer vitals than a day needs. */
const UNCOUNTED: Partial<HealthPeriodData> = {
  hero: {
    ...HEALTH_PERIOD_MONTH.hero, value: null, days: 0, usual: null, standing: null, reason: 'no-data',
    counts: { within: 0, above: 0, below: 0, unjudged: 0 },
    daily: HEALTH_PERIOD_MONTH.hero.daily.map((point) => ({ ...point, value: null, band: null, standing: null, days: 0 })),
  },
  high: null, days: [],
  previous: { ...HEALTH_PERIOD_MONTH.previous, value: null, delta: null },
  yearEarlier: { ...HEALTH_PERIOD_MONTH.yearEarlier, value: null, delta: null },
}
const NOTHING: HealthPeriodData = month({ ...UNCOUNTED, summary: { outside: 0, of: 0, reason: 'no-data' }, vitals: [], other: [] })

describe('the Health page: header and requests', () => {
  it('names the period and the source in the header line, and exports the vitals\' daily readings', async () => {
    const urls = await renderAt(`${MONTH_URL}&source=watch`, HEALTH_PERIOD_MONTH)
    expect(container!.querySelector('h1')?.textContent).toBe('Health')
    expect(spaced(container!.querySelector('.dash-date')?.textContent)).toBe('Aug 1 – 31, 2026 · My watch')
    expect(urls.some((url) => url.includes('/health/period') && url.includes('source=watch'))).toBe(true)
    const exported = new URLSearchParams(container!.querySelector('a[href*="/export?"]')!.getAttribute('href')!.split('?')[1])
    expect(exported.getAll('metric')).toEqual([
      'resting_heart_rate', 'daily_hrv', 'respiratory_rate', 'sleep_respiratory_rate', 'daily_spo2', 'sleep_temperature',
    ])
    expect([exported.get('agg'), exported.get('from'), exported.get('to')]).toEqual(['last', '2026-08-01', '2026-08-31'])
  })

  it('makes no insight or daily tile request', async () => {
    const urls = await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(urls.filter((url) => url.includes('/health/period'))).toHaveLength(1)
    expect(urls.filter((url) => url.includes('/insights') || url.includes('/baselines'))).toEqual([])
    const series = urls.filter((url) => url.includes('/series'))
    expect(series.filter((url) => url.includes('daily_spo2'))).toEqual([])
    // The page's own question about oxygen shares the range card's mean read.
    expect(series.map((url) => new URLSearchParams(url.split('?')[1]).get('agg')).sort()).toEqual(['count', 'max', 'mean', 'min'])
  })

  it('opens the dashboard for the Day tab', async () => {
    const urls = await renderAt('/health?range=day&on=2026-08-15&source=watch', HEALTH_PERIOD_MONTH)
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toBe('?day=2026-08-15')
    expect(urls.filter((url) => url.includes('/health/period') && url.includes('anchor=2026-08-15'))).toEqual([])
  })

  it('keeps the header over an error', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH, 'en', { status: 400 })
    expect(container!.querySelector('h1')?.textContent).toBe('Health')
    expect(cardFor(HERO)).toBeUndefined()
    expect(container!.querySelector('.empty .button')?.textContent).toBe('Try again')
  })
})

describe('the Health page: the hero', () => {
  it('leads with how many are outside, which, and the usual it is judged by', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(heroValue()).toBe('2 of 4')
    expect(heroVerdict()).toBe('outside your usual for a month, last 12 months')
    expect(heroLines().slice(0, 2)).toEqual(['Resting heart rate, above your usual', 'HRV, below your usual'])
    // Each vital takes its own tone; the total, its average and its most take none.
    expect(cardFor(HERO)!.querySelector('.detail-verdict')?.className).toBe('detail-verdict')
    expect([...cardFor(HERO)!.querySelectorAll('.workout-hero-line')].map((line) => line.className)).toEqual([
      'workout-hero-line worse', 'workout-hero-line worse', 'workout-hero-line', 'workout-hero-line', 'workout-hero-line', 'workout-hero-line',
    ])
    expect(captions()).toBe('every day this monthtap a day for its vitals')
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH, 'nl')
    expect(heroValue(HERO_NL)).toBe('2 van 4')
    expect(heroVerdict(HERO_NL)).toBe('buiten je gebruikelijke bereik voor een maand, afgelopen 12 maanden')
    expect(heroLines(HERO_NL)).toEqual([
      'Rusthartslag, boven je gebruikelijke bereik',
      'HRV, onder je gebruikelijke bereik',
      'Nog geen gebruikelijke waarde: Zuurstof (SpO2)',
      'Gemiddeld 2,6 per dag, boven je gebruikelijke bereik',
      'Meeste: 5 van 5 op ma 17 aug',
      '+1,0 per dag tegenover juli',
    ])
    expect(captions(HERO_NL)).toBe('elke dag deze maandtik op een dag voor de waarden')
  })

  it('tones a vital on the better side as better, and a neutral one as outside', async () => {
    await renderAt(MONTH_URL, month({
      summary: { outside: 2, of: 4, reason: null },
      vitals: vitals({
        resting_heart_rate: { standing: 'below', judged: 'better' }, daily_hrv: { standing: 'within', judged: null },
        sleep_temperature: { standing: 'above', judged: null },
      }),
    }))
    const lines = [...cardFor(HERO)!.querySelectorAll('.workout-hero-line')].slice(0, 2)
    expect(lines.map((line) => [line.textContent, line.className])).toEqual([
      ['Resting heart rate, below your usual', 'workout-hero-line better'],
      ['Skin temperature, above your usual', 'workout-hero-line is-out'],
    ])
  })

  it('names the vitals without a usual, and those with too few days, apart', async () => {
    const mixed = month({
      summary: { outside: 0, of: 2, reason: null },
      vitals: vitals({
        resting_heart_rate: { standing: 'within', judged: null }, daily_hrv: unjudged('thin-usual'), sleep_temperature: unjudged('too-few-days'),
      }),
    })
    await renderAt(MONTH_URL, mixed)
    expect(heroValue()).toBe('0 of 2')
    expect(heroLines().slice(0, 2)).toEqual(['No usual yet: HRV, Oxygen (SpO2)', 'Too few days so far: Skin temperature'])
    await renderAt(MONTH_URL, mixed, 'nl')
    expect(heroLines(HERO_NL).slice(0, 2)).toEqual(['Nog geen gebruikelijke waarde: HRV, Zuurstof (SpO2)', 'Nog te weinig dagen: Huidtemperatuur'])
  })

  it('says too few days so far, not no usual, on the first two days', async () => {
    const early = month({ summary: { outside: 0, of: 0, reason: 'too-few-days' }, vitals: every(unjudged('too-few-days')) })
    await renderAt(MONTH_URL, early)
    expect(heroValue()).toBeNull()
    expect(heroVerdict()).toBe('too few days so far for a verdict')
    expect(cardFor(HERO)!.textContent).not.toContain('not enough history')
    // Said once: no vital is listed for the headline's own reason. The count and its strip stay.
    expect(heroLines()).toEqual(['On average 2.6 a day, above your usual', 'Most: 5 of 5 on Mon, Aug 17', '+1.0 a day against July'])
    expect(sparklines.has(HERO)).toBe(true)
    await renderAt(MONTH_URL, early, 'nl')
    expect(heroVerdict(HERO_NL)).toBe('nog te weinig dagen voor een oordeel')
  })

  it('names only the vitals whose reason is not the headline\'s when none is judged', async () => {
    await renderAt(MONTH_URL, month({
      summary: { outside: 0, of: 0, reason: 'too-few-days' },
      vitals: MONTH_VITALS.map((figure) => ({ ...figure, ...unjudged(figure.metric === 'daily_spo2' ? 'thin-usual' : 'too-few-days') })),
    }))
    expect(heroLines()[0]).toBe('No usual yet: Oxygen (SpO2)')
    expect(cardFor(HERO)!.textContent).not.toContain('Too few days so far')
    await renderAt(MONTH_URL, month({ summary: { outside: 0, of: 0, reason: 'thin-usual' }, vitals: every(unjudged('thin-usual')) }))
    expect(heroVerdict()).toBe('not enough history for a usual yet')
    expect(cardFor(HERO)!.textContent).not.toContain('No usual yet')
  })

  it('says how the average compares, the day with the most, and the changes', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(heroLines().slice(2)).toEqual([
      'No usual yet: Oxygen (SpO2)',
      'On average 2.6 a day, above your usual',
      'Most: 5 of 5 on Mon, Aug 17',
      '+1.0 a day against July',
    ])
    await renderAt(`${MONTH_URL}&compare=year`, HEALTH_PERIOD_MONTH)
    expect(heroLines().slice(-2)).toEqual(['+1.0 a day against July', '+1.6 a day against last year'])
    await renderAt(`${MONTH_URL}&compare=year`, HEALTH_PERIOD_MONTH, 'nl')
    expect(heroLines(HERO_NL).at(-1)).toBe('+1,6 per dag tegenover vorig jaar')
    // No usual count yet, and no day with any outside.
    const plain = month({ high: null, hero: { ...HEALTH_PERIOD_MONTH.hero, usual: null, standing: null, reason: 'thin-usual' } })
    await renderAt(MONTH_URL, plain)
    expect(heroLines().slice(3)).toEqual(['On average 2.6 a day', '+1.0 a day against July'])
    await renderAt(MONTH_URL, plain, 'nl')
    expect(heroLines(HERO_NL)[3]).toBe('Gemiddeld 2,6 per dag')
  })

  it('leads a year against the year before, over weekly averages', async () => {
    await renderAt(`${YEAR_URL}&compare=year`, HEALTH_PERIOD_YEAR)
    expect(heroVerdict()).toBe('outside your usual for a year, from 2025')
    // Both changes name 2025, so it is said once.
    expect(heroLines().slice(3)).toEqual(['On average 1.4 a day, above your usual', 'Most: 5 of 5 on Mon, Aug 17', '+0.3 a day against 2025'])
    expect(captions()).toBe('every week, as its averagetap a week for its averages')
  })

  it('keeps the verdict without a strip for a source with two vitals', async () => {
    await renderAt(MONTH_URL, month({ ...UNCOUNTED, summary: { outside: 2, of: 2, reason: null }, vitals: MONTH_VITALS.slice(0, 2) }))
    expect(heroValue()).toBe('2 of 2')
    expect(heroVerdict()).toBe('outside your usual for a month, last 12 months')
    expect(heroLines()).toEqual(['Resting heart rate, above your usual', 'HRV, below your usual'])
    expect(cardFor(HERO)!.querySelector('.period-hero-strip')).toBeNull()
    expect(container!.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('2')
  })

  // A new device can raise the count, so a day's count never stands without what it is out of.
  it('says out of how many a day\'s count is, in the strip\'s table and its tooltip\'s text, and a week\'s average alone', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(tableRow(HERO, 'Aug 13, 2026')[0]).toBe('4 of 5')
    expect(tableRow(HERO, 'Aug 8, 2026')[0]).toBe('no reading')
    const index = HEALTH_PERIOD_MONTH.hero.daily.findIndex((point) => point.from === '2026-08-13')
    expect(sparklines.get(HERO)!.formatValue!(4, '-', index)).toBe('4 of 5')
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH, 'nl')
    expect(tableRow(HERO_NL, '13 aug 2026')[0]).toBe('4 van 5')
    await renderAt(YEAR_URL, HEALTH_PERIOD_YEAR)
    const week = HEALTH_PERIOD_YEAR.hero.weekly!.find((point) => !Number.isInteger(point.value))!
    const row = () => tableRow(HERO, formatLocalDateRange(week.from, week.to, 'en'))[0]
    expect(row()).toBe(String(week.value))
    // Somebody's first days come along on a year, and a week starts on one of them.
    await renderAt(YEAR_URL, { ...HEALTH_PERIOD_YEAR, days: [{ localDate: week.from, outside: 4, of: 5 }] })
    expect(row()).toBe(String(week.value))
  })

  it('names the oxygen chart\'s period to a screen reader as the app writes dates', async () => {
    const named = () => container!.querySelector('[role="img"][aria-label*="2026"]')?.getAttribute('aria-label')
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(named()).toBe('Daily oxygen saturation minimum, mean and maximum, Aug 1\u2009–\u200931, 2026')
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH, 'nl')
    expect(named()).toBe('Dagelijks minimum, gemiddelde en maximum van de zuurstofsaturatie, 1–31 aug 2026')
  })

  it('marks no day as a good one', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(container!.textContent).not.toContain('✦')
    expect(sparklines.get(HERO)!.pointMarks!.every((mark) => mark === undefined)).toBe(true)
  })
})

describe('the Health page: the tap panel', () => {
  it('opens a day with every vital, the dashboard link and a note', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-13') })
    const panel = container!.querySelector('.point-panel')!
    expect(panel.querySelector('.point-panel-title')?.textContent).toBe('Thursday, August 13')
    expect(panel.querySelector('.point-panel-subtitle')?.textContent).toBe('4 of 5 outside your usual')
    expect(panelRows()).toEqual([
      ['Resting heart rate', '63 bpm', 'above your usual'],
      ['HRV', '30 ms', 'below your usual'],
      ['Breathing rate', '14.0 breaths/min', 'within your usual'],
      ['Oxygen (SpO2)', '96.8 %', 'above your usual'],
      ['Skin temperature', '33.8 °C', 'below your usual'],
    ])
    expect([...panel.querySelectorAll('.point-panel-verdict')].map((verdict) => verdict.className)).toEqual([
      'point-panel-verdict worse', 'point-panel-verdict worse', 'point-panel-verdict', 'point-panel-verdict better', 'point-panel-verdict is-out',
    ])
    expect(panel.querySelector('a.card-link')?.getAttribute('href')).toBe('/?day=2026-08-13')
    expect(panel.querySelector('a.card-link')?.textContent).toBe('View day')
    const annotate = panel.querySelector<HTMLButtonElement>('.point-panel-actions .button')!
    expect(annotate.textContent).toBe('Add a note or an event')
    act(() => { annotate.click() })
    expect(container!.querySelector('.point-panel')).toBeNull()
    // The day itself: a count is worked out, so there is no reading to exclude.
    const dialog = document.querySelector('.annotate-panel')!
    expect(dialog.querySelector('h2')?.textContent).toBe('This day, Aug 13, 2026')
    expect([...dialog.querySelectorAll('.segment')].map((segment) => segment.textContent)).toEqual(['Add a note', 'Add an event'])
  })

  it('gives the focus to the note dialog and back to the chart it came from', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expectFocusRoundTrip(() => {
      act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-13') })
      act(() => { container!.querySelector<HTMLButtonElement>('.point-panel-actions .button')!.click() })
    }, () => chartNamed(HERO))
    expectFocusRoundTrip(() => pressDot(chartNamed('Oxygen (SpO2)'), () => sparklines.get('Oxygen (SpO2)')!.onPointClick!('2026-08-03')), () => chartNamed('Oxygen (SpO2)'))
  })

  it('says the same day panel in Dutch', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH, 'nl')
    act(() => { sparklines.get(HERO_NL)!.onPointClick!('2026-08-13') })
    const panel = container!.querySelector('.point-panel')!
    expect(panel.querySelector('.point-panel-subtitle')?.textContent).toBe('4 van 5 buiten je gebruikelijke bereik')
    expect(panelRows()[4]).toEqual(['Huidtemperatuur', '33,8 °C', 'onder je gebruikelijke bereik'])
    expect(panel.querySelector('a.card-link')?.textContent).toBe('Bekijk dag')
    expect(panel.querySelector('.point-panel-actions .button')?.textContent).toBe('Notitie of gebeurtenis toevoegen')
  })

  it('leaves out a vital without a reading that day', async () => {
    const quiet = MONTH_VITALS.map((figure) => (figure.metric !== 'daily_hrv' ? figure : {
      ...figure, daily: figure.daily.map((point) => (point.from === '2026-08-13' ? { ...point, value: null, standing: null, judged: null } : point)),
    }))
    await renderAt(MONTH_URL, month({ vitals: quiet }))
    act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-13') })
    expect(panelRows().map((row) => row[0])).toEqual(VITALS.filter((name) => name !== 'HRV'))
  })

  /** The month with the breathing rate one day counts in place of its row's; null for none. */
  const counting = (breathing: HealthPeriodData['days'][number]['breathing']): HealthPeriodData => month({
    days: HEALTH_PERIOD_MONTH.days.map((day) => (day.localDate === '2026-08-13' ? { ...day, breathing } : day)),
  })
  const ASLEEP = { metric: 'sleep_respiratory_rate', value: 19.2, standing: 'above', judged: null } as const
  const actions = () => [...container!.querySelectorAll('.point-panel-actions > *')].map((action) => action.textContent)

  it.each([
    ['en', HERO, ['Breathing in sleep', '19.2 breaths/min', 'above your usual'], ['View day', 'Exclude breathing in sleep', 'Add a note or an event']],
    ['nl', HERO_NL, ['Ademhaling in slaap', '19,2 ademh./min', 'boven je gebruikelijke bereik'], ['Bekijk dag', 'Ademhaling in slaap uitsluiten', 'Notitie of gebeurtenis toevoegen']],
  ] as const)('lists the rate asleep under its own name on a day that counts it (%s)', async (lng, hero, row, buttons) => {
    await renderAt(MONTH_URL, counting(ASLEEP), lng)
    act(() => { sparklines.get(hero)!.onPointClick!('2026-08-13') })
    expect(panelRows()).toHaveLength(5)
    expect(panelRows()[2]).toEqual(row)
    expect(container!.querySelectorAll('.point-panel-verdict')[2]!.className).toBe('point-panel-verdict is-out')
    expect(actions()).toEqual(buttons)
    // The next day counts its row's own rate, which has a dot to be excluded from.
    act(() => { sparklines.get(hero)!.onPointClick!('2026-08-12') })
    expect(panelRows()[2]![0]).toBe(lng === 'en' ? 'Breathing rate' : 'Ademhalings\u00adfrequentie')
    expect(actions()).toHaveLength(2)
  })

  it('excludes the rate asleep from that panel, and gives the focus back to the chart', async () => {
    await renderAt(MONTH_URL, counting(ASLEEP))
    expectFocusRoundTrip(() => {
      act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-13') })
      act(() => { container!.querySelector<HTMLButtonElement>('.point-panel-actions .button')!.click() })
      expect(container!.querySelector('.point-panel')).toBeNull()
      const dialog = document.querySelector('.annotate-panel')!
      expect(dialog.querySelector('h2')?.textContent).toBe('Breathing in sleep on Aug 13, 2026')
      expect(dialog.querySelector('.segment[aria-pressed="true"]')?.textContent).toBe('Exclude')
    }, () => chartNamed(HERO))
  })

  it('lists no breathing rate on a day that counts none', async () => {
    await renderAt(MONTH_URL, counting(null))
    act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-13') })
    expect(panelRows().map((row) => row[0])).toEqual(VITALS.filter((name) => name !== 'Breathing rate'))
    expect(actions()).toEqual(['View day', 'Add a note or an event'])
  })

  it('lists the rate asleep in its place when the row has no reading that day', async () => {
    const gap = MONTH_VITALS.map((figure) => (figure.metric !== 'respiratory_rate' ? figure : {
      ...figure, daily: figure.daily.map((point) => (point.from === '2026-08-13' ? { ...point, value: null, standing: null, judged: null } : point)),
    }))
    await renderAt(MONTH_URL, { ...counting(ASLEEP), vitals: gap })
    act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-13') })
    expect(panelRows().map((row) => row[0])).toEqual(VITALS.map((name) => (name === 'Breathing rate' ? 'Breathing in sleep' : name)))
  })

  it('opens a week with every vital and no link', async () => {
    await renderAt(YEAR_URL, HEALTH_PERIOD_YEAR)
    act(() => { sparklines.get(HERO)!.onPointClick!('2026-08-10') })
    const panel = container!.querySelector('.point-panel')!
    expect(spaced(panel.querySelector('.point-panel-title')?.textContent)).toBe('Aug 10 – 16, 2026')
    expect(panel.querySelector('.point-panel-subtitle')?.textContent).toBe('on average 3 a day outside your usual')
    expect(panelRows()).toEqual([
      ['Resting heart rate', '62 bpm', 'above your usual'],
      ['HRV', '34 ms', 'below your usual'],
      ['Breathing rate', '13.9 breaths/min', 'within your usual'],
      ['Oxygen (SpO2)', '95.9 %', 'within your usual'],
      ['Skin temperature', '34.0 °C', 'within your usual'],
    ])
    expect(panel.querySelector('a.card-link')).toBeNull()
    expect(panel.querySelector('.point-panel-actions')).toBeNull()
    await renderAt(YEAR_URL, HEALTH_PERIOD_YEAR, 'nl')
    act(() => { sparklines.get(HERO_NL)!.onPointClick!('2026-08-10') })
    expect(container!.querySelector('.point-panel-subtitle')?.textContent).toBe('gemiddeld 3 per dag buiten je gebruikelijke bereik')
  })

  // The strips' own words for a reading estimated from the intraday average, on the row it is about.
  const estimated = (data: HealthPeriodData, points: 'daily' | 'weekly', from: string, filledDays: number): HealthPeriodData => ({
    ...data,
    vitals: data.vitals.map((figure) => (!['daily_hrv', 'daily_spo2'].includes(figure.metric) ? figure
      : { ...figure, [points]: figure[points]!.map((point) => (point.from === from ? { ...point, filledDays } : point)) })),
  })

  it.each([
    ['en', HERO, "Estimated from the intraday average, not the device's own daily summary"],
    ['nl', HERO_NL, 'Geschat op basis van het gemiddelde over de dag, niet het eigen dagoverzicht van het apparaat'],
  ])('says which vitals of a day are estimated, after their verdict (%s)', async (lng, hero, words) => {
    await renderAt(MONTH_URL, estimated(HEALTH_PERIOD_MONTH, 'daily', '2026-08-13', 1), lng)
    act(() => { sparklines.get(hero)!.onPointClick!('2026-08-13') })
    expect(panelRows().map((row) => row[3])).toEqual([undefined, words, undefined, words, undefined])
    act(() => { sparklines.get(hero)!.onPointClick!('2026-08-12') })
    expect(panelRows().map((row) => row.length)).toEqual([3, 3, 3, 3, 3])
  })

  it.each([
    ['en', HERO, '2 of 7 days estimated from the intraday average'],
    ['nl', HERO_NL, '2 van 7 dagen geschat op basis van het gemiddelde over de dag'],
  ])('says how many days of a week are estimated (%s)', async (lng, hero, words) => {
    await renderAt(YEAR_URL, estimated(HEALTH_PERIOD_YEAR, 'weekly', '2026-08-10', 2), lng)
    act(() => { sparklines.get(hero)!.onPointClick!('2026-08-10') })
    expect(panelRows().map((row) => row[3])).toEqual([undefined, words, undefined, words, undefined])
  })
})

describe('the Health page: the vitals', () => {
  const rows = () => [...container!.querySelectorAll('.detail-minis .figure-row')]
  const rowsCaption = () => container!.querySelector('.detail-minis')!.parentElement!.querySelector(':scope > .dash-caption')?.textContent

  it('lists the five vitals five across, skin temperature as a deviation, under one caption', async () => {
    // A reading below its usual's centre, so the deviation has a sign and a size to get wrong.
    const usual = { ...MONTH_VITALS[4]!.usual!, center: 34, low: 33.8, high: 34.2 }
    await renderAt(MONTH_URL, month({ vitals: vitals({ sleep_temperature: { value: 33.6, usual, standing: 'below', judged: null } }) }))
    expect(rows().map((row) => row.querySelector('.figure-row-label')?.textContent)).toEqual(VITALS)
    expect(container!.querySelector('.detail-minis .detail-rows')?.getAttribute('data-columns')).toBe('5')
    expect(spaced(rows()[4]!.querySelector('.figure-row-value')?.textContent)).toBe('-0.4 °C')
    expect(spaced(rows()[4]!.querySelector('.figure-row-verdict')?.textContent)).toBe('average below your usual ±0.2 °C for a month')
    expect(rowsCaption()).toBe('each line: every day this month · band = your usual day')
    await renderAt(YEAR_URL, HEALTH_PERIOD_YEAR, 'nl')
    expect(rowsCaption()).toBe('elk lijntje: elke week, het gemiddelde van haar dagen · band = je gebruikelijke week')
  })

  it('names breathing in sleep when that is the reading the server sent', async () => {
    await renderAt(MONTH_URL, month({ vitals: vitals({ respiratory_rate: { metric: 'sleep_respiratory_rate' } }) }))
    expect(rows()[2]!.querySelector('.figure-row-label')?.textContent).toBe('Breathing in sleep')
    expect(rows()[2]!.querySelector('a')?.getAttribute('href')).toBe('/recovery?range=month&on=2026-08-15')
  })

  it('sends each row to its page with the period kept', async () => {
    const links = () => rows().map((row) => {
      const link = row.querySelector('a.card-link')
      return link === null ? null : [link.getAttribute('href'), link.textContent, link.getAttribute('aria-label')]
    })
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    const recovery = '/recovery?range=month&on=2026-08-15'
    expect(links()).toEqual([
      [recovery, 'Recovery', 'Resting heart rate, on Recovery'],
      [recovery, 'Recovery', 'HRV, on Recovery'],
      [recovery, 'Recovery', 'Breathing rate, on Recovery'],
      null,
      ['/sleep?range=month&on=2026-08-15', 'Sleep', 'Skin temperature, on Sleep'],
    ])
    await renderAt(`${MONTH_URL}&source=watch&compare=year`, HEALTH_PERIOD_MONTH, 'nl')
    expect(links()[4]).toEqual(['/sleep?range=month&on=2026-08-15&source=watch&compare=year', 'Slaap', 'Huidtemperatuur, op Slaap'])
  })

  it("opens a vital's own reading from its strip on Month, and nothing on Year", async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    act(() => { sparklines.get('Oxygen (SpO2)')!.onPointClick!('2026-08-03') })
    const dialog = document.querySelector('.annotate-panel')!
    expect(dialog.querySelector('h2')?.textContent).toBe('Oxygen (SpO2) on Aug 3, 2026')
    expect(dialog.querySelector('.segment[aria-pressed="true"]')?.textContent).toBe('Exclude')
    await renderAt(YEAR_URL, HEALTH_PERIOD_YEAR)
    expect(VITALS.map((label) => sparklines.get(label)?.onPointClick)).toEqual(VITALS.map(() => undefined))
    expect(sparklines.get('HRV')!.values.length).toBeGreaterThan(0)
  })

  it('draws the oxygen range across the row after them, with its own exclusion', async () => {
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH, 'en', {
      overrides: [{ id: 'o1', scope: 'day_metric', targetKey: JSON.stringify({ localDate: '2026-08-15', metric: 'spo2' }), action: 'exclude', correctedValue: null, reason: 'Loose strap' }],
    })
    const range = cardFor('Oxygen saturation range')!
    expect(range.dataset.span).toBe('12')
    expect(cards().indexOf(range)).toBe(2)
    expect(range.querySelector('table')?.textContent).toContain('Loose strap')
    // Its minimum, mean and maximum have no usual to be shaded by; every strip above it has one.
    expect(range.querySelector('[data-baseline-band]')).toBeNull()
    expect(cardFor(HERO)!.querySelector('[data-baseline-band]')).not.toBeNull()
  })
})

describe('the Health page: what else it draws', () => {
  it('lists what was also measured: the latest reading, its date and the days with one', async () => {
    const other: HealthPeriodData['other'] = [
      { metric: 'blood_glucose', unit: 'mg_dl', precision: 0, latest: { localDate: '2026-08-12', value: 95 }, days: 1 },
      { metric: 'core_body_temperature', unit: 'celsius', precision: 1, latest: { localDate: '2026-08-14', value: 37.2 }, days: 6 },
    ]
    const texts = (label: string) => [...cardFor(label)!.querySelectorAll('.figure-row')].map((row) =>
      [...row.children].map((cell) => spaced(cell.textContent)))
    await renderAt(MONTH_URL, month({ other }))
    expect(texts('Also measured')).toEqual([
      ['Blood glucose', '95 mg/dL', 'Wed, Aug 12 · 1 day with a reading'],
      ['Body temperature', '37.2 °C', 'Fri, Aug 14 · 6 days with a reading'],
    ])
    await renderAt(MONTH_URL, month({ other }), 'nl')
    expect(texts('Ook gemeten')).toEqual([
      ['Bloedglucose', '95 mg/dL', 'wo 12 aug · 1 dag met een meting'],
      ['Lichaams\u00adtemperatuur', '37,2 °C', 'vr 14 aug · 6 dagen met een meting'],
    ])
  })

  it('hides also measured without readings', async () => {
    await renderAt(MONTH_URL, month({ other: [] }))
    expect(cardFor('Also measured')).toBeUndefined()
    expect(cardFor(HERO)).toBeDefined()
  })

  it('shows glucose alone with no hero', async () => {
    await renderAt(MONTH_URL, { ...NOTHING, other: HEALTH_PERIOD_MONTH.other }, 'en', { spo2: 'none' })
    expect(cards()).toHaveLength(1)
    expect(cardFor('Also measured')).toBeDefined()
    expect(container!.querySelector('.empty')).toBeNull()
  })

  it('says the page is empty when nothing is there', async () => {
    await renderAt(MONTH_URL, NOTHING, 'en', { spo2: 'none' })
    expect(container!.querySelector('h1')?.textContent).toBe('Health')
    expect(cards()).toHaveLength(1)
    expect(container!.querySelector('.empty')?.textContent).toBe('No health readings for this period'
      + 'This page fills in once a device or an app sends resting heart rate, HRV, breathing rate, blood oxygen, skin temperature, blood glucose, body temperature, ECG results or rhythm alerts.')
    await renderAt(MONTH_URL, NOTHING, 'nl', { spo2: 'none' })
    expect(container!.querySelector('.empty')?.textContent).toBe('Geen gezondheidsmetingen in deze periode'
      + 'Deze pagina vult zich zodra een apparaat of app rusthartslag, HRV, ademhaling, zuurstof, huidtemperatuur, bloedglucose, lichaamstemperatuur, ECG-uitslagen of ritmemeldingen doorgeeft.')
  })

  it('lists ECGs and rhythm alerts after what was also measured, and leaves the hero as it was', async () => {
    const events = HEALTH_PERIOD_YEAR.events
    await renderAt(MONTH_URL, HEALTH_PERIOD_MONTH)
    expect(cardFor('ECG and rhythm alerts')).toBeUndefined()
    const hero = cardFor(HERO)!.textContent
    await renderAt(MONTH_URL, month({ events }))
    expect(cards().slice(-3)).toEqual([cardFor('Also measured'), cardFor('ECG and rhythm alerts'), cardFor('How this check works')])
    expect(cardFor(HERO)!.textContent).toBe(hero)
  })

  it('shows an ECG alone with no hero, and not the empty state', async () => {
    await renderAt(MONTH_URL, { ...NOTHING, events: HEALTH_PERIOD_YEAR.events.slice(0, 1) }, 'en', { spo2: 'none' })
    expect(cards()).toEqual([cardFor('ECG and rhythm alerts')])
    expect(container!.querySelector('.empty')).toBeNull()
  })

  it('opens the whole list of events', async () => {
    const events = Array.from({ length: 8 }, (_, i) => ({ ...HEALTH_PERIOD_YEAR.events[0]!, id: `ecg-${i}` }))
    await renderAt(MONTH_URL, month({ events }))
    const shown = () => cardFor('ECG and rhythm alerts')!.querySelectorAll('.night-row').length
    expect(shown()).toBe(7)
    act(() => { cardFor('ECG and rhythm alerts')!.querySelector<HTMLButtonElement>('.period-list-toggle')!.click() })
    expect(shown()).toBe(8)
  })

  it('is not empty while oxygen has readings, or when their read failed', async () => {
    await renderAt(MONTH_URL, NOTHING)
    expect(cards()).toHaveLength(1)
    expect(cardFor('Oxygen saturation range')).toBeDefined()
    await renderAt(MONTH_URL, NOTHING, 'en', { spo2: 'error' })
    expect(cardFor('Oxygen saturation range')?.querySelector('.empty .button')?.textContent).toBe('Try again')
    expect(container!.textContent).not.toContain('No health readings for this period')
  })

  // Numbers no shipped constant has, so a sentence that typed one in would fail here.
  it('closes on how the check works, every number from the read, and the way to Body age', async () => {
    const paragraphs = (label: string) => [...cardFor(label)!.querySelectorAll('.prose-measured > p')].map((p) => p.textContent)
    const method = { baselineDays: 45, minVitals: 4 }
    await renderAt(MONTH_URL, month({ method }))
    expect(paragraphs('How this check works')).toEqual([
      'It counts five readings: resting heart rate, HRV, breathing rate, blood oxygen and skin temperature. Your usual is your own, from the 45 days before each day. A day counts once at least 4 of them can be compared. The number at the top compares the whole period with earlier periods of the same length.',
      'Being outside your usual is common: it holds only about two in three ordinary days, and a reading can be outside on the good side too. That is why the number per day is compared with your own usual number.',
      'This is not a medical assessment.',
    ])
    expect(cards().at(-1)).toBe(cardFor('How this check works'))
    const link = cardFor('How this check works')!.querySelector('a.card-link')
    expect([link?.getAttribute('href'), link?.textContent]).toEqual(['/body-age', 'Body age'])
    await renderAt(MONTH_URL, month({ method }), 'nl')
    expect(paragraphs('Hoe deze controle werkt')).toEqual([
      'Dit telt vijf metingen: rusthartslag, HRV, ademhaling, zuurstof en huidtemperatuur. Je gebruikelijke bereik is van jezelf, uit de 45 dagen vóór elke dag. Een dag telt mee zodra er minstens 4 te vergelijken zijn. Het aantal bovenaan vergelijkt de hele periode met eerdere periodes van dezelfde lengte.',
      'Buiten je gebruikelijke bereik vallen is heel gewoon: ongeveer twee op de drie gewone dagen vallen erbinnen, en een meting kan er ook aan de goede kant buiten vallen. Daarom wordt het aantal per dag vergeleken met jouw gebruikelijke aantal.',
      'Dit is geen medische beoordeling.',
    ])
    expect(cardFor('Hoe deze controle werkt')!.querySelector('a.card-link')?.textContent).toBe('Lichaamsleeftijd')
  })
})

describe('the oxygen range in a period that has not ended', () => {
  // A Thursday, three days into the week.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-09-03T10:00:00Z') }) })
  afterEach(() => { vi.useRealTimers() })
  const range = () => [...container!.querySelectorAll<HTMLElement>('[role="img"]')].find((host) => host.getAttribute('aria-label')?.includes('maximum'))!
  const named = () => [...range().closest('figure')!.querySelectorAll('tbody tr')].map((row) => row.firstElementChild!.textContent?.replace(/\u2009/g, ' '))
  const option = () => echarts.getInstanceByDom(range() as HTMLDivElement)!.getOption() as unknown as {
    xAxis: { data: unknown[] }[], tooltip: { formatter: (params: unknown) => string }[]
  }
  const tooltip = (dataIndex: number) => option().tooltip[0]!.formatter([{ componentType: 'series', dataIndex }]).replace(/\u2009/g, ' ').split('<br/>')[0]

  it('names no week or day still to come, and draws the axis to the period\'s end', async () => {
    await renderAt('/health?range=year&on=2026-09-03', HEALTH_PERIOD_YEAR)
    expect(named().slice(-2)).toEqual(['Aug 24 – 30, 2026', 'Aug 31 – Sep 3, 2026'])
    expect(named()).toHaveLength(36)
    expect(option().xAxis[0]!.data).toHaveLength(53)
    expect(tooltip(35)).toBe('Aug 31 – Sep 3, 2026')
    expect(tooltip(36)).toBe('')
    await renderAt('/health?range=month&on=2026-09-03', HEALTH_PERIOD_MONTH)
    expect(named()).toEqual(['Sep 1, 2026', 'Sep 2, 2026', 'Sep 3, 2026'])
    expect(option().xAxis[0]!.data).toHaveLength(30)
    expect(tooltip(3)).toBe('')
  })
})
