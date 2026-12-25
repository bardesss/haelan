// @vitest-environment happy-dom
//
// The option is read off the real echarts instance, and drawn again at a real size by echarts' own
// string renderer where the question is what is painted, since happy-dom gives a chart no width.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { WeightChart, lineSegments } from '../src/charts/WeightChart.js'
import { periodAxisLabels } from '../src/charts/barAxis.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { LinePoint } from '../src/data/periodTypes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { weightPeriod } from './fixtures/weightPeriod.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
const SERIES = '#0000aa'
const MUTED = '#777777'
document.documentElement.style.setProperty('--chart-series', SERIES)
document.documentElement.style.setProperty('--text-muted', MUTED)

let container: HTMLDivElement
let root: Root
const realMatchMedia = window.matchMedia
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia
})

function pretendPhone(): void {
  window.matchMedia = ((query: string) => (query !== PHONE_MEDIA_QUERY ? realMatchMedia.call(window, query) : {
    matches: true, media: query, addEventListener() {}, removeEventListener() {},
  })) as typeof window.matchMedia
}

const datesFrom = (from: string, count: number) => Array.from({ length: count },
  (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10))
const point = (localDate: string, reading: number, line = reading, restart = false): LinePoint =>
  ({ localDate, reading, line, restart })

const DECEMBER = datesFrom('2026-12-01', 31)
const MONTH = weightPeriod()
const POINTS = MONTH.weight!.points
type Props = Parameters<typeof WeightChart>[0]
const AXIS = periodAxisLabels(DECEMBER, 'month', 'en')
const BASE: Props = {
  dates: DECEMBER, points: POINTS, lastYear: null, annotations: [], excluded: [],
  label: 'Weight in December', axis: AXIS, onPointClick: () => {},
}

function mount(props: Partial<Props> = {}, lng = 'en'): void {
  act(() => { root.render(<I18nProvider lng={lng}><WeightChart {...BASE} {...props} /></I18nProvider>) })
}

const host = () => container.querySelector<HTMLDivElement>('div[role="img"]')!
const instance = () => echarts.getInstanceByDom(host())!
type Series = {
  type: string, data: unknown[], silent?: boolean, connectNulls?: boolean, symbol?: string
  lineStyle?: { type?: string, color?: string }
  markPoint?: { data: { xAxis: number, yAxis: number }[] }, markLine?: { data: { name: string, xAxis: number }[] }
}
type Option = {
  series: Series[]
  yAxis: { min: number, max: number, interval: number, scale: boolean, axisLabel: { formatter: (value: number) => string } }[]
  tooltip: { formatter: (params: unknown) => string }[]
}
const option = () => instance().getOption() as unknown as Option
const values = (series: Series) => series.data
  .map((entry) => (typeof entry === 'object' && entry !== null ? (entry as { value: number | null }).value : entry as number | null))
const circles = () => values(option().series.find((s) => s.type === 'scatter')!)
const lines = () => option().series.filter((s) => s.type === 'line' && s.lineStyle?.type !== 'dashed')
const lastYearLines = () => option().series.filter((s) => s.type === 'line' && s.lineStyle?.type === 'dashed')
/** What a reader sees: the no-break spaces are asserted once, on their own. */
const seen = (text: string) => text.replaceAll('\u00a0', ' ')
const rawTooltip = (dataIndex: number, componentType = 'series') => option().tooltip[0]!.formatter([{ componentType, dataIndex }])
const tooltip = (dataIndex: number, componentType = 'series') => seen(rawTooltip(dataIndex, componentType))
const click = (event: { componentType: string, dataIndex: number }) =>
  act(() => { (instance() as unknown as { trigger: (name: string, event: unknown) => void }).trigger('click', event) })
const headers = () => [...container.querySelectorAll('thead th')].map((cell) => cell.textContent)
const cells = () => [...container.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
const rows = () => cells().map((row) => row.map(seen))

function draw(width = 900, height = 250): string {
  const drawn = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width, height })
  drawn.setOption({ ...instance().getOption(), animation: false } as unknown as EChartsOption)
  const svg = drawn.renderToSVGString()
  drawn.dispose()
  return svg
}
const paths = (svg: string, colour: string) =>
  [...svg.matchAll(/<path [^>]*>/g)].map(([path]) => path).filter((path) => path.includes(`stroke="${colour}"`))
const texts = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(([, said]) => said!)

/** Every value drawn is inside the axis, whose printed ticks are all different. */
function expectFittedAxis(drawnValues: number[]): void {
  const [axis] = option().yAxis
  const { min, max, interval, axisLabel } = axis!
  expect(max).toBeGreaterThan(min)
  expect(Math.min(...drawnValues)).toBeGreaterThanOrEqual(min)
  expect(Math.max(...drawnValues)).toBeLessThanOrEqual(max)
  const ticks = Array.from({ length: Math.round((max - min) / interval) + 1 }, (_, i) => axisLabel.formatter(min + i * interval))
  expect(new Set(ticks).size).toBe(ticks.length)
  const printed = texts(draw())
  for (const tick of ticks) expect(printed.filter((said) => said === tick)).toHaveLength(1)
}

describe('lineSegments', () => {
  const dates = datesFrom('2026-12-01', 6)

  it('breaks at a restart, and keeps every day in its place', () => {
    expect(lineSegments([point(dates[0]!, 80000), point(dates[2]!, 80200), point(dates[4]!, 81000, 81000, true), point(dates[5]!, 81100)], dates))
      .toEqual([[80000, null, 80200, null, null, null], [null, null, null, null, 81000, 81100]])
  })

  it('does not count a restart on the first point as a break', () => {
    expect(lineSegments([point(dates[1]!, 80000, 80000, true), point(dates[2]!, 80200)], dates))
      .toEqual([[null, 80000, 80200, null, null, null]])
  })

  it('still breaks when the restart itself falls on a day it does not draw', () => {
    expect(lineSegments([point(dates[0]!, 80000), point('2025-01-01', 81000, 81000, true), point(dates[3]!, 81100)], dates))
      .toHaveLength(2)
  })

  it('has no stretch without points', () => {
    expect(lineSegments([], dates)).toEqual([])
  })
})

describe('the weigh-ins and their line', () => {
  it('draws a circle on every day with a reading and joins the line straight across the empty days', () => {
    mount()
    expect(circles()).toHaveLength(31)
    expect(circles().filter((v) => v !== null)).toEqual(POINTS.map((p) => p.reading))
    expect(lines()).toHaveLength(1)
    expect(lines()[0]!.connectNulls).toBe(true)
    const svg = draw()
    expect(paths(svg, MUTED)).toHaveLength(POINTS.length)
    // Opaque, or the line shows through a circle; a scatter is see-through by default in echarts.
    for (const circle of paths(svg, MUTED)) expect(circle).not.toContain('opacity')
    // One pen-down: the line is unbroken.
    expect(paths(svg, SERIES)).toHaveLength(1)
    expect(paths(svg, SERIES)[0]!.match(/M/g)).toHaveLength(1)
    // Painted over the line, or one on it would be struck through.
    expect(svg.indexOf(paths(svg, MUTED)[0]!)).toBeGreaterThan(svg.indexOf(paths(svg, SERIES)[0]!))
  })

  it('draws one series per unbroken stretch', () => {
    mount({ points: POINTS.map((p, i) => ({ ...p, restart: i === 0 || i === 6 })) })
    expect(lines()).toHaveLength(2)
  })

  it('draws one reading as one circle and no line', () => {
    mount({ points: [point('2026-12-09', 80800)] })
    expect(circles().filter((v) => v !== null)).toHaveLength(1)
    expect(lines()).toHaveLength(0)
    const svg = draw()
    expect(paths(svg, MUTED)).toHaveLength(1)
    expect(paths(svg, SERIES)).toHaveLength(0)
    expectFittedAxis([80800])
  })

  it('draws every one of a year\'s 365 readings', () => {
    const dates = datesFrom('2026-01-01', 365)
    mount({ dates, axis: periodAxisLabels(dates, 'year', 'en'), points: dates.map((date, i) => point(date, 80000 + (i % 9) * 100)) })
    expect(circles().filter((v) => v !== null)).toHaveLength(365)
    const svg = draw()
    expect(paths(svg, MUTED)).toHaveLength(365)
    // Under the line here: side by side they would cover it.
    expect(svg.indexOf(paths(svg, MUTED)[0]!)).toBeLessThan(svg.indexOf(paths(svg, SERIES)[0]!))
  })

  it('keeps the chart when the page renders again with the same data', () => {
    mount()
    const before = instance()
    mount({ onPointClick: () => {} })
    expect(instance()).toBe(before)
  })
})

describe('the weight axis', () => {
  it('keeps a 160 kg reading among 80 kg ones inside', () => {
    mount({ points: POINTS.map((p, i) => (i === 4 ? { ...p, reading: 160000 } : p)) })
    expectFittedAxis([160000, ...POINTS.flatMap((p) => [p.line, p.reading])])
    expect(paths(draw(), MUTED)).toHaveLength(POINTS.length)
  })

  it('gives a constant weight a readable range close around it', () => {
    mount({ points: POINTS.map((p) => ({ ...p, reading: 84700, line: 84700 })) })
    expectFittedAxis([84700])
    expect(option().yAxis[0]!.max - option().yAxis[0]!.min).toBeLessThanOrEqual(2000)
  })

  it('fits the data rather than starting at zero, in kg with one decimal', () => {
    mount()
    expectFittedAxis(POINTS.flatMap((p) => [p.reading, p.line]))
    expect(option().yAxis[0]!.min).toBeGreaterThan(80000)
    expect(option().yAxis[0]!.scale).toBe(true)
    expect(option().yAxis[0]!.axisLabel.formatter(84500)).toBe('84.5')
  })

  it('writes a decimal comma in Dutch, on the axis, in the tooltip and in the table', () => {
    mount({}, 'nl')
    expect(option().yAxis[0]!.axisLabel.formatter(84500)).toBe('84,5')
    expect(tooltip(0)).toContain('Weging: 85,4 kg')
    expect(tooltip(0)).toContain('Afgevlakt gewicht: 85,5 kg')
    expect(rows()[0]).toEqual(['1 dec 2026', '85,4 kg', '85,5 kg', ''])
    expect(rawTooltip(0)).toContain('85,4\u00a0kg')
    expect(cells()[0]![1]).toBe('85,4\u00a0kg')
  })

  it('draws without a single weigh-in', () => {
    mount({ points: [], excluded: ['2026-12-05'] })
    expect(lines()).toHaveLength(0)
    expect(texts(draw())).toContain('excluded')
  })
})

describe('last year', () => {
  it('moves each point to the same day and month, across a new year', () => {
    const dates = datesFrom('2026-12-28', 7)
    mount({ dates, axis: periodAxisLabels(dates, 'week', 'en'), points: [point('2026-12-28', 80000), point('2026-12-30', 80100)],
      lastYear: [point('2025-12-27', 70000), point('2025-12-29', 81000), point('2026-01-02', 81500)] })
    expect(lastYearLines().map(values)).toEqual([[null, 81000, null, null, null, 81500, null]])
  })

  it('drops a leap day this year does not have', () => {
    const dates = datesFrom('2025-02-26', 5)
    mount({ dates, axis: periodAxisLabels(dates, 'week', 'en'), points: [point('2025-02-26', 80000)],
      lastYear: [point('2024-02-28', 81000), point('2024-02-29', 60000), point('2024-03-01', 81500)] })
    expect(lastYearLines().map(values)).toEqual([[null, null, 81000, 81500, null]])
    expectFittedAxis([80000, 81000, 81500])
    expect(option().yAxis[0]!.min).toBeGreaterThan(70000)
  })

  it('is dashed, muted, without circles, broken at a restart and inside the axis', () => {
    const lastYear = MONTH.yearAgo.points.map((p, i) => ({ ...p, line: p.line + 9000, restart: i === 5 }))
    mount({ lastYear })
    expect(lastYearLines()).toHaveLength(2)
    for (const series of lastYearLines()) {
      expect(series).toMatchObject({ silent: true, symbol: 'none', lineStyle: { color: MUTED } })
    }
    expect(circles().filter((v) => v !== null)).toHaveLength(POINTS.length)
    expectFittedAxis(lastYear.map((p) => p.line))
  })

  // A filled dot, where a weigh-in is a hollow circle in the card's colour.
  const lastYearDots = (svg: string) => [...svg.matchAll(/<path [^>]*>/g)].map(([path]) => path)
    .filter((path) => path.includes(`fill="${MUTED}"`))

  it('draws a single point as a small filled dot, and lists it', () => {
    mount({ lastYear: [point('2025-12-09', 91000, 90000)] })
    const svg = draw()
    expect(lastYearDots(svg)).toHaveLength(1)
    expect(paths(svg, MUTED).filter((path) => path.includes('fill="#000000"'))).toHaveLength(POINTS.length)
    expectFittedAxis([90000, ...POINTS.map((p) => p.reading)])
    expect(headers()).toContain('Last year')
    expect(rows().find(([date]) => date === 'Dec 9, 2026')).toEqual(['Dec 9, 2026', 'no reading', 'no reading', '90.0 kg', ''])
    expect(tooltip(8)).toContain('Last year: 90.0 kg')
  })

  it('paints that dot over a weigh-in of nearly the same weight on the same day', () => {
    mount({ lastYear: [point(`2025${POINTS[4]!.localDate.slice(4)}`, POINTS[4]!.reading)] })
    const svg = draw()
    const [dot] = lastYearDots(svg)
    const hollow = paths(svg, MUTED).filter((path) => path.includes('fill="#000000"'))
    expect(hollow).toHaveLength(POINTS.length)
    for (const circle of hollow) expect(svg.indexOf(dot!)).toBeGreaterThan(svg.indexOf(circle))
  })

  it('draws and lists a lone stretch beside a longer one', () => {
    mount({ lastYear: [point('2025-12-01', 84000), point('2025-12-03', 84100), point('2025-12-20', 90000, 90000, true)] })
    expect(lastYearLines()).toHaveLength(2)
    const svg = draw()
    expect(lastYearDots(svg)).toHaveLength(1)
    expectFittedAxis([84000, 84100, 90000])
    expect(rows().find(([date]) => date === 'Dec 20, 2026')).toEqual(['Dec 20, 2026', '84.4 kg', '84.9 kg', '90.0 kg', ''])
    expect(tooltip(19)).toContain('Last year: 90.0 kg')
  })

  it('has a column in the table and a line in the tooltip only when it is drawn', () => {
    mount()
    expect(headers()).toEqual(['Date', 'Weigh-in', 'Smoothed weight', 'Note'])
    expect(tooltip(0)).not.toContain('Last year')
    mount({ lastYear: MONTH.yearAgo.points })
    expect(headers()).toEqual(['Date', 'Weigh-in', 'Smoothed weight', 'Last year', 'Note'])
    expect(rows()[0]).toEqual(['Dec 1, 2026', '85.4 kg', '85.5 kg', '84.8 kg', ''])
    // A day only last year has keeps its value.
    expect(rows().find(([date]) => date === 'Dec 31, 2026')).toEqual(['Dec 31, 2026', 'no reading', 'no reading', '85.3 kg', ''])
    expect(tooltip(0)).toContain('Last year: 84.8 kg')
  })
})

describe('the numbers behind the chart', () => {
  it('lists the date, the weigh-in and the smoothed weight of every reading', () => {
    mount()
    expect(rows()).toHaveLength(POINTS.length)
    expect(rows()[1]).toEqual(['Dec 2, 2026', '85.3 kg', '85.5 kg', ''])
    expect(container.querySelector('.chart-table-toggle')!.textContent).toBe('Show numbers')
  })

  it('names the date, the weigh-in and the smoothed weight in the tooltip, and nothing on an empty day', () => {
    mount()
    expect(tooltip(1)).toMatch(/^Dec 2, 2026<br\/>Weigh-in: 85\.3 kg<br\/>Smoothed weight: 85\.5 kg/)
    expect(tooltip(2)).toBe('')
  })

  it('lists excluded and noted days that have no reading', () => {
    mount({ excluded: ['2026-12-05'], annotations: [{ date: '2026-12-05', text: 'with shoes' }, { date: '2026-12-07', text: 'ill <b>' }] })
    expect(rows()).toHaveLength(POINTS.length + 2)
    expect(rows().find(([date]) => date === 'Dec 5, 2026')).toEqual(['Dec 5, 2026', 'excluded', 'excluded', 'excluded, with shoes'])
    expect(rows().find(([date]) => date === 'Dec 7, 2026')).toEqual(['Dec 7, 2026', 'no reading', 'no reading', 'ill <b>'])
    expect(tooltip(1, 'markLine')).toBe('Dec 7, 2026<br/>ill &lt;b&gt;')
  })
})

describe('opening a day', () => {
  it('hands back the date of a clicked circle, an excluded day\'s mark and a noted day\'s mark', () => {
    const onPointClick = vi.fn()
    // 12-05 has no reading left; 12-04 still has one, as before the exclusion is worked in.
    mount({ onPointClick, excluded: ['2026-12-05', '2026-12-04'], annotations: [{ date: '2026-12-07', text: 'ill' }] })
    const marked = option().series.find((s) => s.type === 'scatter')!
    expect(marked.markPoint!.data).toMatchObject([{ xAxis: 3, yAxis: 85300 }])
    expect(marked.markLine!.data).toMatchObject([{ name: 'ill', xAxis: 6 }, { name: 'excluded', xAxis: 4 }])
    click({ componentType: 'series', dataIndex: 3 })
    click({ componentType: 'markLine', dataIndex: 1 })
    click({ componentType: 'markPoint', dataIndex: 0 })
    click({ componentType: 'markLine', dataIndex: 0 })
    expect(onPointClick.mock.calls).toEqual([['2026-12-04'], ['2026-12-05'], ['2026-12-04'], ['2026-12-07']])
  })

  it('names a tapped weigh-in on a phone first, and opens it from the control', () => {
    pretendPhone()
    const onPointClick = vi.fn()
    mount({ onPointClick })
    const control = () => container.querySelector<HTMLButtonElement>('.chart-annotate')!
    expect(control().textContent).toBe('Tap a point for its figures')
    click({ componentType: 'series', dataIndex: 1 })
    expect(onPointClick).not.toHaveBeenCalled()
    expect(control().textContent).toBe('Figures for Dec 2, 2026')
    act(() => { control().click() })
    expect(onPointClick).toHaveBeenCalledExactlyOnceWith('2026-12-02')
  })

  it('is 250px high, and 200px on a phone', () => {
    mount()
    expect(host().style.height).toBe('250px')
    act(() => { root.unmount() })
    root = createRoot(container)
    pretendPhone()
    mount()
    expect(host().style.height).toBe('200px')
  })
})
