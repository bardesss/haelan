// @vitest-environment happy-dom
//
// happy-dom and a stubbed echarts, for the reasons chart-tooltip-escaping.test.tsx's header gives:
// the tooltip's formatter and the click listener are read off the stub, the table off the page.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act, cloneElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { ActivityHeatmap } from '../src/charts/ActivityHeatmap.js'
import { BalanceBars } from '../src/charts/BalanceBars.js'
import { DailyBarChart } from '../src/charts/DailyBarChart.js'
import type { DailyBar } from '../src/charts/DailyBarChart.js'
import { HeartRateRange } from '../src/charts/HeartRateRange.js'
import { SleepSchedule } from '../src/charts/SleepSchedule.js'
import { Sparkline } from '../src/charts/Sparkline.js'
import { Spo2Range } from '../src/charts/Spo2Range.js'
import { StackedDailyBars } from '../src/charts/StackedDailyBars.js'
import { WeightChart } from '../src/charts/WeightChart.js'
import { WeightMonths } from '../src/charts/WeightMonths.js'
import { weekNames } from '../src/charts/pointName.js'
import type { PeriodAxis } from '../src/charts/barAxis.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { tooltipPosition } from '../src/charts/tooltipPosition.js'
import { I18nProvider } from '../src/i18n/index.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

type Option = { tooltip: { formatter: (params: unknown) => string, position?: unknown }, xAxis: { data: unknown[] } }
let option: Option
let click: ((event: unknown) => void) | undefined
const init = vi.fn()
vi.mock('echarts/core', async (importOriginal) => ({
  ...(await importOriginal()) as Record<string, unknown>,
  init: () => {
    init()
    return { on: (name: string, fn: (event: unknown) => void) => { if (name === 'click') click = fn },
      setOption: (built: Option) => { option = built }, dispose: vi.fn(), resize: vi.fn(), getZr: () => ({ on: vi.fn() }) }
  },
}))

let container: HTMLDivElement
let root: Root
const realMatchMedia = window.matchMedia

beforeEach(() => {
  init.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia
})

const mount = (chart: ReactNode, lng: string) => act(() => { root.render(<I18nProvider lng={lng}>{chart}</I18nProvider>) })
const tooltip = (params: unknown) => option.tooltip.formatter(params).split('<br/>')[0]
const firstCells = () => [...container.querySelectorAll('tbody th')].map((cell) => cell.textContent)

const DATES = ['2026-07-24', '2026-07-25']
const WEEKS = [{ from: '2026-07-20', to: '2026-07-26' }, { from: '2026-07-27', to: '2026-08-02' }]
const FROMS = WEEKS.map((week) => week.from)
const NOTE = [{ date: '2026-07-25', text: 'ill' }]
const AXIS: PeriodAxis = { data: ['24', '25'], shown: [true, true] }
const heart = (date: string) => ({ date, steps: 4000, hrMin: 55, hrMean: 62, hrMax: 90, sleepMinutes: 420, worn: true })
const oxygen = (date: string) => ({ date, min: 94, mean: 96, max: 99, count: 400 })
const bar = (from: string, to: string): DailyBar => ({ from, to, value: 2000, striped: false, note: null })
const point = (localDate: string) => ({ localDate, reading: 80_900, line: 81_000, restart: false })
const BANDS = [{ key: 'deep', name: 'Deep', values: [60, 70] }]
const noop = () => {}

/** Every chart with a day on it, and where its second point's tooltip is asked for. */
const DAILY: { name: string, chart: ReactElement, second: unknown, mark?: unknown }[] = [
  { name: 'ActivityHeatmap', chart: <ActivityHeatmap days={DATES.map(heart)} max={9000} label="x" annotations={NOTE} />,
    second: { componentType: 'series', value: [0, 5, 4000] }, mark: { componentType: 'markPoint', dataIndex: 0 } },
  { name: 'BalanceBars', chart: <BalanceBars values={[10, 20]} labels={DATES} label="x" unit="u" annotations={NOTE} />,
    second: { componentType: 'series', dataIndex: 1 }, mark: { componentType: 'markLine', dataIndex: 0 } },
  { name: 'DailyBarChart', chart: <DailyBarChart bars={DATES.map((date) => bar(date, date))} band={null} lastYear={null} axis={AXIS}
    format={String} label="x" height={200} onOpen={null} />, second: { componentType: 'series', dataIndex: 1 } },
  { name: 'HeartRateRange', chart: <HeartRateRange days={DATES.map(heart)} annotations={NOTE} excluded={[]} label="x" />,
    second: { componentType: 'series', dataIndex: 1 }, mark: { componentType: 'markLine', dataIndex: 0 } },
  { name: 'SleepSchedule', chart: <SleepSchedule nights={DATES.map((date) => ({ date, bed: 1380, wake: 1860, naps: [] }))} label="x" />,
    second: { value: [1, 1380, 1860] } },
  { name: 'Sparkline', chart: <Sparkline values={[1, 2]} labels={DATES} label="x" unit="u" metric="steps" annotations={NOTE} />,
    second: { componentType: 'series', dataIndex: 1 }, mark: { componentType: 'markLine', dataIndex: 0 } },
  { name: 'Spo2Range', chart: <Spo2Range days={DATES.map(oxygen)} annotations={NOTE} excluded={[]} label="x" />,
    second: { componentType: 'series', dataIndex: 1 }, mark: { componentType: 'markLine', dataIndex: 0 } },
  { name: 'StackedDailyBars', chart: <StackedDailyBars series={BANDS} labels={DATES} label="x" unit="u" axisUnit="u" metric="steps" />,
    second: { dataIndex: 1 } },
  { name: 'WeightChart', chart: <WeightChart dates={DATES} points={DATES.map(point)} lastYear={null} annotations={NOTE} excluded={[]}
    label="x" axis={AXIS} onPointClick={noop} />, second: { componentType: 'series', dataIndex: 1 }, mark: { componentType: 'markLine', dataIndex: 0 } },
]

const WEEKLY: { name: string, chart: (lng: string) => ReactNode }[] = [
  { name: 'BalanceBars', chart: (lng) => <BalanceBars values={[10, 20]} labels={FROMS} names={weekNames(WEEKS, lng)} label="x" unit="u" /> },
  { name: 'DailyBarChart', chart: () => <DailyBarChart bars={WEEKS.map(({ from, to }) => bar(from, to))} band={null} lastYear={null} axis={AXIS}
    format={String} label="x" height={200} onOpen={null} /> },
  { name: 'HeartRateRange', chart: () => <HeartRateRange days={WEEKS.map(({ from, to }) => ({ ...heart(from), to }))} annotations={[]} excluded={[]} label="x" /> },
  { name: 'Sparkline', chart: (lng) => <Sparkline values={[1, 2]} labels={FROMS} names={weekNames(WEEKS, lng)} label="x" unit="u" metric="steps" /> },
  { name: 'Spo2Range', chart: () => <Spo2Range days={WEEKS.map(({ from, to }) => ({ ...oxygen(from), to }))} annotations={[]} excluded={[]} label="x" /> },
  { name: 'StackedDailyBars', chart: (lng) => <StackedDailyBars series={BANDS} labels={FROMS} names={weekNames(WEEKS, lng)} label="x" unit="u" axisUnit="u" metric="steps" /> },
]

describe.each([
  { lng: 'en', days: ['Jul 24, 2026', 'Jul 25, 2026'], weeks: ['Jul 20 – 26, 2026', 'Jul 27 – Aug 2, 2026'], column: 'Week', monthColumn: 'Month', month: 'July 2026' },
  { lng: 'nl', days: ['24 jul 2026', '25 jul 2026'], weeks: ['20–26 jul 2026', '27 jul – 2 aug 2026'], column: 'Week', monthColumn: 'Maand', month: 'juli 2026' },
])('a chart\'s dates in $lng', ({ lng, days, weeks, column, monthColumn, month }) => {
  // Intl puts a thin space around an English range's dash.
  const plain = (text: string | null | undefined) => text?.replace(/\u2009/g, ' ')

  it.each(DAILY)('$name writes a day alike in its table, its tooltip and a mark', ({ chart, second, mark }) => {
    mount(chart, lng)
    expect(firstCells()).toEqual(days)
    expect(tooltip(second)).toBe(days[1])
    if (mark !== undefined) expect(tooltip(mark)).toBe(days[1])
    // The longer date stays on a phone's screen (day-tooltip.test.ts says where).
    expect(option.tooltip.position).toBe(tooltipPosition)
  })

  it.each(WEEKLY)('$name writes a week as its range in both', ({ chart }) => {
    mount(chart(lng), lng)
    expect(container.querySelector('thead th')!.textContent).toBe(column)
    expect(firstCells().map(plain)).toEqual(weeks)
    expect(plain(tooltip({ componentType: 'series', dataIndex: 1 }))).toBe(weeks[1])
  })

  it('heads a strip of months with what they are', () => {
    mount(<Sparkline values={[34.4]} labels={['2026-07-31']} names={{ column: 'month', words: [month] }} label="x" unit="u" metric="steps" />, lng)
    expect(container.querySelector('thead th')!.textContent).toBe(monthColumn)
    expect(firstCells()).toEqual([month])
  })

  it('writes the weight\'s months alike in both', () => {
    mount(<WeightMonths months={[{ month: '2026-07', mean: 80_900, readings: 3 }]} label="x" />, lng)
    expect(firstCells()).toEqual([month])
    expect(tooltip({ dataIndex: 0 })).toBe(month)
  })
})

describe('a change of language', () => {
  it('writes the dates anew, and drops the day a phone\'s control named in the old one', () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener: noop, removeEventListener: noop })) as unknown as typeof window.matchMedia
    const values = [1, 2]
    const chart = <Sparkline values={values} labels={DATES} label="x" unit="u" metric="steps" onPointClick={noop} />
    mount(chart, 'en')
    act(() => { click!({ componentType: 'series', dataIndex: 1 }) })
    expect(container.querySelector('.chart-annotate')!.textContent).toBe('Annotate Jul 25, 2026')
    mount(chart, 'nl')
    expect(container.querySelector('.chart-annotate')!.textContent).toBe('Tik een punt aan om te annoteren')
    expect(firstCells()).toEqual(['24 jul 2026', '25 jul 2026'])
    expect(tooltip({ componentType: 'series', dataIndex: 0 })).toBe('24 jul 2026')
  })

  it('names a tapped week by its range, and hands its first day on', () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener: noop, removeEventListener: noop })) as unknown as typeof window.matchMedia
    const opened = vi.fn()
    mount(<Sparkline values={[1, 2]} labels={FROMS} names={weekNames(WEEKS, 'nl')} label="x" unit="u" metric="steps" onPointClick={opened} />, 'nl')
    act(() => { click!({ componentType: 'series', dataIndex: 0 }) })
    const control = container.querySelector<HTMLButtonElement>('.chart-annotate')!
    expect(control.textContent).toBe('20–26 jul 2026 annoteren')
    act(() => { control.click() })
    expect(opened).toHaveBeenCalledWith('2026-07-20')
  })
})

describe('a render that changes nothing', () => {
  it.each(DAILY)('leaves $name standing', ({ chart }) => {
    mount(chart, 'en')
    // A copy, since React skips an element it has already rendered.
    mount(cloneElement(chart), 'en')
    expect(init).toHaveBeenCalledTimes(1)
  })
})
