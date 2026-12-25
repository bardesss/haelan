// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import * as echarts from 'echarts/core'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { Spo2RangeCard, spo2Weeks } from '../src/pages/health/Spo2RangeCard.js'
import type { Spo2Day } from '../src/charts/Spo2Range.js'
import { ALL_SOURCES } from '../src/controls/source.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'
import { flush } from './flush.js'
import { seriesPoint } from './metricCoverage.js'

// Spo2Range draws for real here, and echarts.init's effect throws "missing chart token" without it.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

let container: HTMLDivElement | null = null
let root: Root | null = null
let restoreFetch: (() => void) | null = null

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
  restoreFetch?.()
  restoreFetch = null
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: true, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

/** Every date from `from` to `to`, both included. */
function datesFrom(from: string, to: string): string[] {
  const dates: string[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) {
    dates.push(new Date(at).toISOString().slice(0, 10))
  }
  return dates
}

const AUGUST = datesFrom('2026-08-01', '2026-08-31')
const YEAR = datesFrom('2025-01-01', '2025-12-31')

// A value of its own per agg, so a series drawn in another's place shows.
const VALUES: Record<string, number> = { min: 93, mean: 96, max: 99, count: 100 }

/** Answers the session and /series, whose spo2 rows are chosen by the agg on the URL. */
function stubFetch(dates: string[], o: { coverage?: number, count?: number, urls?: string[], fail?: string } = {}): void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    o.urls?.push(url)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/series')) {
      const agg = new URLSearchParams(url.split('?')[1] ?? '').get('agg')!
      if (agg === o.fail) return json({ error: 'internal' }, 500)
      const value = agg === 'count' ? o.count ?? VALUES.count! : VALUES[agg]!
      const extra = o.coverage === undefined ? {} : { coverage: o.coverage }
      return json({ spo2: { points: dates.map((date) => seriesPoint('spo2', date, value, extra)), reduction: null } })
    }
    return json({})
  }) as typeof fetch
  restoreFetch = () => { globalThis.fetch = original }
}

const MONTH_PROPS = {
  from: '2026-08-01', to: '2026-08-31', historicalTo: '2026-08-31', source: ALL_SOURCES, rangeDates: AUGUST, range: 'month' as const,
  period: '2026-08-01 to 2026-08-31', periodWords: 'this month',
  annotations: [], excluded: [], onDayClick: () => {}, span: 12,
}
const YEAR_PROPS = {
  ...MONTH_PROPS, from: '2025-01-01', to: '2025-12-31', historicalTo: '2025-12-31', rangeDates: YEAR, range: 'year' as const,
  period: '2025-01-01 to 2025-12-31', periodWords: 'this year',
}

async function show(node: ReactNode, lng: 'en' | 'nl' = 'en'): Promise<void> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  act(() => {
    root!.render(<I18nProvider lng={lng}><QueryClientProvider client={client}>{node}</QueryClientProvider></I18nProvider>)
  })
  await flush(client, () => container!.innerHTML)
}

type DrawnOption = {
  xAxis: { data: string[], axisLabel: { interval: (index: number) => boolean } }[]
  series: { name: string, data: (number | null)[] }[]
}
const chart = () => echarts.getInstanceByDom(container!.querySelector<HTMLDivElement>('.card div[role="img"]')!)!
const drawn = () => chart().getOption() as unknown as DrawnOption
const meanDrawn = () => drawn().series.find((series) => series.name === 'mean')!.data
const xLabels = (): string[] => {
  // A desktop width: with no layout echarts takes the chart as 100px wide, where a year prints every second month.
  act(() => chart().resize({ width: 740, height: 170 }))
  const axis = drawn().xAxis[0]!
  return axis.data.filter((_, index) => axis.axisLabel.interval(index))
}
const clickMean = (dataIndex: number) => act(() => {
  (chart() as unknown as { trigger: (name: string, event: unknown) => void })
    .trigger('click', { componentType: 'series', seriesIndex: 2, dataIndex })
})
const table = () => container!.querySelector('.card table')!
const tableRows = (): string[][] => [...table().querySelectorAll('tbody tr')]
  .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''))
const caption = () => container!.querySelector('.card .dash-caption')?.textContent

describe('spo2Weeks', () => {
  const day = (date: string, min: number | null, mean: number | null, max: number | null, count: number | null): Spo2Day =>
    ({ date, min, mean, max, count })

  it('takes each week\'s lowest minimum, mean of daily means, highest maximum and summed count, clipped to the days', () => {
    // Saturday 1 August to Sunday 16 August: a clipped week, a silent one, and one with two days in it.
    const days = datesFrom('2026-08-01', '2026-08-16').map((date) => day(date, null, null, null, null))
    days[0] = day('2026-08-01', 94, 97, 99, 10)
    days[1] = day('2026-08-02', 92, 95, 98, 20)
    days[9] = day('2026-08-10', 95, 96, 97, 300)
    days[15] = day('2026-08-16', 90, 98, 100, 5)
    expect(spo2Weeks(days)).toEqual([
      { date: '2026-08-01', to: '2026-08-02', min: 92, mean: 96, max: 99, count: 30 },
      { date: '2026-08-03', to: '2026-08-09', min: null, mean: null, max: null, count: null },
      { date: '2026-08-10', to: '2026-08-16', min: 90, mean: 97, max: 100, count: 305 },
    ])
  })
})

describe('the oxygen saturation range card', () => {
  it('draws a point a day on a month, and a click opens that day', async () => {
    stubFetch(AUGUST)
    const opened: string[] = []
    await show(<Spo2RangeCard {...MONTH_PROPS} onDayClick={(date) => opened.push(date)} />)
    expect(meanDrawn()).toEqual(AUGUST.map(() => 96))
    expect(xLabels()).toEqual(['1', '8', '15', '22', '29'])
    expect(tableRows()[0]).toEqual(['Aug 1, 2026', '93.0', '96.0', '99.0', '100', ''])
    clickMean(3)
    expect(opened).toEqual(['2026-08-04'])
  })

  it('names an excluded day on a month', async () => {
    stubFetch(AUGUST.filter((date) => date !== '2026-08-04'))
    await show(<Spo2RangeCard {...MONTH_PROPS} excluded={['2026-08-04']} annotations={[{ date: '2026-08-04', text: 'Loose strap' }]} />)
    expect(tableRows()[3]).toEqual(['Aug 4, 2026', 'excluded', 'excluded', 'excluded', 'excluded', 'excluded, Loose strap'])
  })

  it('draws a point a week on a year, which opens nothing and carries no exclusion', async () => {
    stubFetch(YEAR)
    const opened: string[] = []
    // A Monday, so a leaked exclusion would name the week that starts on it.
    await show(<Spo2RangeCard {...YEAR_PROPS} onDayClick={(date) => opened.push(date)}
      excluded={['2025-03-03']} annotations={[{ date: '2025-03-03', text: 'Loose strap' }]} />)
    expect(meanDrawn()).toHaveLength(53)
    expect(xLabels()).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
    expect(tableRows()[1]).toEqual(['Jan 6\u2009–\u200912, 2025', '93.0', '96.0', '99.0', '700', ''])
    expect(table().textContent).not.toContain('excluded')
    expect(table().textContent).not.toContain('Loose strap')
    clickMean(3)
    expect(opened).toEqual([])
  })

  it('draws a point a week on 3 months too', async () => {
    const quarter = datesFrom('2026-07-01', '2026-09-30')
    stubFetch(quarter)
    await show(<Spo2RangeCard {...MONTH_PROPS} from="2026-07-01" to="2026-09-30" historicalTo="2026-09-30" rangeDates={quarter} range="3months" />)
    expect(meanDrawn()).toHaveLength(14)
    expect(xLabels()).toEqual(['Jul', 'Aug', 'Sep'])
  })

  it.each([
    ['en', 'this month', 'daily minimum, mean and maximum, every day this month · 3,100 readings'],
    ['nl', 'deze maand', 'dagelijks minimum, gemiddelde en maximum, elke dag deze maand · 3.100 metingen'],
  ] as const)('captions the lines, the period and the reading count under the chart in %s', async (lng, periodWords, words) => {
    stubFetch(AUGUST)
    await show(<Spo2RangeCard {...MONTH_PROPS} periodWords={periodWords} />, lng)
    expect(caption()).toBe(words)
    expect(container!.querySelector('.basis')).toBeNull()
    const image = container!.querySelector('.card [role="img"]')!
    const line = container!.querySelector('.card .dash-caption')!
    expect(image.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each([
    ['en', 'this year', 'every week this year: its lowest daily minimum, the average of its days and its highest daily maximum · 36,500 readings'],
    ['nl', 'dit jaar', 'elke week dit jaar: het laagste dagminimum, het gemiddelde van haar dagen en het hoogste dagmaximum · 36.500 metingen'],
  ] as const)('captions the weeks of a year in %s', async (lng, periodWords, words) => {
    stubFetch(YEAR)
    await show(<Spo2RangeCard {...YEAR_PROPS} periodWords={periodWords} />, lng)
    expect(caption()).toBe(words)
  })

  it('says one reading in the singular', async () => {
    stubFetch(['2026-08-14'], { count: 1 })
    await show(<Spo2RangeCard {...MONTH_PROPS} />)
    expect(caption()).toBe('daily minimum, mean and maximum, every day this month · 1 reading')
  })

  // /series takes one agg per request, so a merged request would answer all four lines with one
  // agg's numbers.
  it('asks for spo2 under four separate aggs, not one merged request', async () => {
    const urls: string[] = []
    stubFetch(AUGUST, { urls })
    await show(<Spo2RangeCard {...MONTH_PROPS} />)
    const asked = urls.filter((url) => url.includes('/series')).map((url) => new URLSearchParams(url.split('?')[1]))
    expect(asked.map((params) => params.get('agg')).sort()).toEqual(['count', 'max', 'mean', 'min'])
    expect(asked.every((params) => params.getAll('metric').join() === 'spo2')).toBe(true)
  })

  // 1/24 is the lowest coverage a real row can carry, and reads as the device never having been worn.
  it('says the device was not worn when every spo2 reading has the lowest possible coverage', async () => {
    stubFetch(['2026-08-14'], { coverage: 1 / 24 })
    await show(<Spo2RangeCard {...MONTH_PROPS} />)
    expect(container!.textContent).toContain('Device not worn')
  })

  it('says it did not load when any one of the four requests fails', async () => {
    stubFetch(AUGUST, { fail: 'count' })
    await show(<Spo2RangeCard {...MONTH_PROPS} />)
    expect(container!.textContent).toContain('This did not load.')
    expect(container!.querySelector('.dash-caption')).toBeNull()
  })
})
