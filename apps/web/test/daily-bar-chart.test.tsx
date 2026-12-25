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
import { DailyBarChart } from '../src/charts/DailyBarChart.js'
import { periodAxisLabels } from '../src/charts/barAxis.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { datesBetween } from '../src/data/pageShell.js'
import { formatNumber } from '../src/format.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { NUTRITION_MONTH, NUTRITION_QUARTER } from './fixtures/nutritionPeriod.js'

const LIGHT = { '--chart-series': '#0000aa', '--text-muted': '#777777', '--chart-band-baseline': '#aaccee' }
const DARK = { '--chart-series': '#6688ff', '--text-muted': '#bbbbbb', '--chart-band-baseline': '#112244' }
const style = document.documentElement.style
const paint = (tokens: Record<string, string>) => {
  for (const [variable, colour] of Object.entries(tokens)) style.setProperty(variable, colour)
}

let container: HTMLDivElement
let root: Root
const realMatchMedia = window.matchMedia
beforeEach(() => {
  for (const variable of CHART_VARS) style.setProperty(variable, '#000000')
  paint(LIGHT)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia
  document.documentElement.removeAttribute('data-theme')
})

function pretendPhone(): void {
  window.matchMedia = ((query: string) => (query !== PHONE_MEDIA_QUERY ? realMatchMedia.call(window, query) : {
    matches: true, media: query, addEventListener() {}, removeEventListener() {},
  })) as typeof window.matchMedia
}

type Props = Parameters<typeof DailyBarChart>[0]
type Bar = Props['bars'][number]
const DECEMBER = datesBetween('2026-12-01', '2026-12-31')
const { figure, partly, lastYear } = NUTRITION_MONTH.calories
const bar = (from: string, value: number | null, more: Partial<Bar> = {}): Bar => ({ from, to: from, value, striped: false, note: null, ...more })
/** The month as the page draws it: counted days, striped ones, and the 11th excluded. */
const MONTH: Bar[] = DECEMBER.map((date) => {
  const left = partly.find((day) => day.localDate === date)
  if (left !== undefined) return bar(date, left.value, { striped: true })
  if (date === '2026-12-11') return bar(date, null, { note: 'Birthday <b>dinner</b>', absent: 'excluded' })
  if (date > '2026-12-23') return bar(date, null, { future: true, absent: 'still to come' })
  return bar(date, figure.daily.find((day) => day.from === date)?.value ?? null)
})
const BASE: Props = {
  bars: MONTH, band: null, lastYear: null, axis: periodAxisLabels(DECEMBER, 'month', 'en'),
  format: (value) => `${formatNumber(value, 0, 'en', '')} kcal`, label: 'Calories eaten', height: 260, onOpen: null,
}

function mount(props: Partial<Props> = {}, lng = 'en'): void {
  act(() => { root.render(<I18nProvider lng={lng}><DailyBarChart {...BASE} {...props} /></I18nProvider>) })
}
const week = (values: (number | null)[]): Partial<Props> => {
  const dates = datesBetween('2026-12-14', '2026-12-20')
  return { bars: dates.map((date, i) => bar(date, values[i] ?? null)), axis: periodAxisLabels(dates, 'week', 'en') }
}

const host = () => container.querySelector<HTMLDivElement>('div[role="img"]')!
const instance = () => echarts.getInstanceByDom(host())!
type Item = { value: number | null, itemStyle?: { color: string, borderColor: string, decal?: { color: string } } }
type Series = {
  type: string, data: Item[], silent?: boolean, itemStyle?: { color: string }, lineStyle?: { type: string, color: string }
  markArea?: { silent: boolean, itemStyle: { color: string }, data: { yAxis: number }[][] }
  markLine?: { data: { name: string, xAxis: number }[] }
}
type Option = {
  series: Series[]
  yAxis: { min: number, max: number, interval: number, axisLabel: { formatter: (value: number) => string } }[]
  tooltip: { formatter: (params: unknown) => string }[]
}
const option = () => instance().getOption() as unknown as Option
const bars = () => option().series.find((s) => s.type === 'bar')!
const line = () => option().series.find((s) => s.type === 'line')
const ticks = () => {
  const { min, max, interval, axisLabel } = option().yAxis[0]!
  return Array.from({ length: Math.round((max - min) / interval) + 1 }, (_, i) => axisLabel.formatter(min + i * interval))
}
const tooltip = (dataIndex: number, componentType = 'series') => option().tooltip[0]!.formatter([{ componentType, dataIndex }])
const click = (event: { componentType: string, dataIndex: number }) =>
  act(() => { (instance() as unknown as { trigger: (name: string, event: unknown) => void }).trigger('click', event) })
const headers = () => [...container.querySelectorAll('thead th')].map((cell) => cell.textContent)
const rows = () => [...container.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
const row = (name: string) => rows().find(([first]) => first === name)

function draw(width = 900, height = 260): string {
  const drawn = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width, height })
  drawn.setOption({ ...instance().getOption(), animation: false } as unknown as EChartsOption)
  const svg = drawn.renderToSVGString()
  drawn.dispose()
  return svg
}
const paths = (svg: string) => [...svg.matchAll(/<(?:path|polygon) [^>]*>/g)].map(([path]) => path)
const filled = (svg: string, colour: string) => paths(svg).filter((path) => path.includes(`fill="${colour}"`))
const patterned = (svg: string) => paths(svg).filter((path) => path.includes('fill="url(#'))

describe('the bars', () => {
  it('draws a bar for a value, a gap for none, and a bar of no height for a 0', () => {
    mount(week([2000, null, 0, 1500]))
    expect(bars().data.map((item) => item.value)).toEqual([2000, null, 0, 1500, null, null, null])
    // The 0 is there, without a height.
    expect(filled(draw(), LIGHT['--chart-series'])).toHaveLength(3)
    expect(rows().slice(0, 4).map((cells) => cells[1])).toEqual(['2,000 kcal', 'nothing logged', '0 kcal', '1,500 kcal'])
  })

  it('sets a partly logged day apart by a pattern and not only by its colour', () => {
    mount()
    const svg = draw()
    expect(patterned(svg)).toHaveLength(partly.length)
    expect(svg).toContain('<pattern')
    expect(filled(svg, LIGHT['--chart-series'])).toHaveLength(figure.days)
    expect(row('Dec 9, 2026')).toEqual(['Dec 9, 2026', '670 kcal', 'looks partly logged'])
    expect(row('Dec 8, 2026')![2]).toBe('')
    expect(tooltip(8)).toBe('Dec 9, 2026<br/>Calories eaten: 670 kcal<br/>looks partly logged')
  })

  it('keeps the chart when the page renders again with the same data', () => {
    mount({ onOpen: () => {} })
    const before = instance()
    mount({ format: (value) => `${value} kcal`, onOpen: () => {} })
    expect(instance()).toBe(before)
    expect(tooltip(8)).toContain('670 kcal')
  })

  it('takes its height from the page', () => {
    mount({ height: 150 })
    expect(host().style.height).toBe('150px')
  })
})

describe('the value axis', () => {
  it('starts at 0 and ends on a round number over everything drawn', () => {
    mount()
    expect(option().yAxis[0]).toMatchObject({ min: 0, max: 2500, interval: 500 })
    mount({ band: { low: 2600, high: 2700 } })
    expect(option().yAxis[0]).toMatchObject({ min: 0, max: 3000 })
    mount({ lastYear: [{ localDate: '2026-12-31', value: 4100 }] })
    expect(option().yAxis[0]).toMatchObject({ min: 0, max: 5000, interval: 1000 })
  })

  it('has fewer steps in a lower chart, each printed once', () => {
    mount({ ...week([1800, 2600, 1900]), height: 160, format: (value) => `${formatNumber(value / 1000, 1, 'en', '')} L` })
    expect(ticks()).toEqual(['0.0 L', '1.0 L', '2.0 L', '3.0 L'])
    mount({ ...week([100, 100]), height: 160, format: (value) => `${formatNumber(value / 1000, 1, 'en', '')} L` })
    expect(ticks()).toEqual(['0.0 L', '0.1 L'])
  })

  it('prints its own words where the page gives them', () => {
    mount({ formatAxis: (value) => formatNumber(value, 0, 'en', '') })
    expect(ticks()).toEqual(['0', '500', '1,000', '1,500', '2,000', '2,500'])
    expect(row('Dec 9, 2026')![1]).toBe('670 kcal')
  })

  it('prints only its 0 with nothing above it', () => {
    mount(week([]))
    expect(ticks()).toEqual(['0 kcal', ''])
    mount(week([0]))
    expect(ticks()).toEqual(['0 kcal', ''])
  })
})

describe('the usual', () => {
  it('is shaded only when it is given', () => {
    mount()
    expect(bars().markArea).toBeUndefined()
    expect(filled(draw(), LIGHT['--chart-band-baseline'])).toHaveLength(0)
    mount({ band: { low: 2140, high: 2180 } })
    expect(bars().markArea).toMatchObject({ silent: true, data: [[{ yAxis: 2140 }, { yAxis: 2180 }]] })
    const svg = draw()
    const [band, ...others] = filled(svg, LIGHT['--chart-band-baseline'])
    expect(band).toBeDefined()
    expect(others).toEqual([])
    // Behind the bars.
    expect(svg.indexOf(band!)).toBeLessThan(svg.indexOf(filled(svg, LIGHT['--chart-series'])[0]!))
    // A usual of a few kcal is under a pixel high, so it is its edge that shows; solid, as last year's line is dashed.
    expect(band).toContain(`stroke="${LIGHT['--chart-series']}"`)
    expect(band).not.toContain('stroke-width="0"')
    expect(band).not.toContain('stroke-dasharray')
  })
})

describe('last year', () => {
  it('is drawn, listed and named only when it is given', () => {
    mount()
    expect(line()).toBeUndefined()
    expect(headers()).toEqual(['Date', 'Calories eaten', 'Note'])
    mount({ lastYear: [] })
    expect(line()).toBeUndefined()
    mount({ lastYear })
    expect(line()).toMatchObject({ silent: true, lineStyle: { type: 'dashed', color: LIGHT['--text-muted'] } })
    expect(headers()).toEqual(['Date', 'Calories eaten', 'Last year', 'Note'])
    expect(row('Dec 1, 2026')).toEqual(['Dec 1, 2026', '2,440 kcal', '2,270 kcal', ''])
    expect(tooltip(0)).toBe('Dec 1, 2026<br/>Calories eaten: 2,440 kcal<br/>Last year: 2,270 kcal')
  })

  it('runs to the end of the period, past the last bar', () => {
    mount({ lastYear })
    const drawn = line()!.data.map((item) => item.value)
    expect(drawn).toHaveLength(31)
    expect(drawn[30]).toBe(lastYear.at(-1)!.value)
    const earlier = `${formatNumber(drawn[30]!, 0, 'en', '')} kcal`
    expect(row('Dec 31, 2026')).toEqual(['Dec 31, 2026', 'still to come', earlier, ''])
    expect(tooltip(30)).toBe(`Dec 31, 2026<br/>Calories eaten: still to come<br/>Last year: ${earlier}`)
  })

  it('lists a day still to come only when it has a value', () => {
    expect(lastYear.some((day) => day.localDate === '2026-12-30')).toBe(false)
    mount({ lastYear })
    expect(row('Dec 30, 2026')).toBeUndefined()
    expect(tooltip(29)).toBe('')
    mount()
    expect(rows().at(-1)![0]).toBe('Dec 23, 2026')
    expect(tooltip(30)).toBe('')
  })

  it('breaks on a day without one, and still shows a day on its own', () => {
    mount({ ...week([2000]), lastYear: [{ localDate: '2026-12-14', value: 1000 }, { localDate: '2026-12-15', value: 1100 }, { localDate: '2026-12-18', value: 1200 }] })
    expect(line()!.data.map((item) => item.value)).toEqual([1000, 1100, null, null, 1200, null, null])
    expect(filled(draw(), LIGHT['--text-muted'])).toHaveLength(1)
    expect(row('Dec 16, 2026')).toEqual(['Dec 16, 2026', 'nothing logged', 'none', ''])
  })
})

describe('weeks', () => {
  const { weeks, lastYear: earlier } = NUTRITION_QUARTER.calories
  const props = {
    bars: weeks.map(({ from, to, value }) => ({ from, to, value, striped: false, note: null, ...(value === null && { absent: 'too few logged days' }) })),
    axis: periodAxisLabels(weeks.map((w) => w.from), '3months', 'en'), lastYear: earlier,
  }

  it('names each by its first and last day, and matches last year by the first', () => {
    mount(props)
    expect(headers()[0]).toBe('Week')
    expect(row('Oct 5 – 11, 2026'.replaceAll(' – ', '\u2009–\u2009'))).toEqual(
      ['Oct 5 – 11, 2026'.replaceAll(' – ', '\u2009–\u2009'), '2,120 kcal', '2,070 kcal', ''])
    expect(tooltip(1)).toContain('11, 2026<br/>Calories eaten: 2,120 kcal')
  })

  it('names a week cut to one day by the period as its neighbours are', () => {
    mount({ ...props, bars: props.bars.map((b, i) => (i === 0 ? { ...b, to: b.from } : b)) })
    expect(rows()[0]![0]).toBe('Oct 1, 2026')
  })

  it("says the page's own words for a week it has no average for", () => {
    mount(props)
    expect(rows().at(-1)![1]).toBe('too few logged days')
    expect(tooltip(weeks.length - 1)).toContain('Calories eaten: too few logged days')
  })
})

describe('what the person wrote', () => {
  it('stands in the table, in the tooltip and at its day, as text', () => {
    mount()
    expect(row('Dec 11, 2026')).toEqual(['Dec 11, 2026', 'excluded', 'Birthday <b>dinner</b>'])
    expect(tooltip(10)).toBe('Dec 11, 2026<br/>Calories eaten: excluded<br/>Birthday &lt;b&gt;dinner&lt;/b&gt;')
    expect(bars().markLine!.data).toMatchObject([{ name: 'Birthday <b>dinner</b>', xAxis: 10 }])
    expect(tooltip(0, 'markLine')).toBe(tooltip(10))
  })

  it('leaves the tooltip out over an empty day', () => {
    mount()
    expect(tooltip(5)).toBe('')
  })
})

describe('the fixtures', () => {
  it('have a month with foods that name no meal, adding up to its calories', () => {
    const { calories, meals } = NUTRITION_MONTH
    const parts = meals.meals.reduce((sum, meal) => sum + meal.figure.value!, 0) + meals.unknownKcal!
    expect(meals.unknownKcal).toBeGreaterThan(0)
    // Each of the six is rounded to 10.
    expect(Math.abs(parts - calories.figure.value!)).toBeLessThanOrEqual(30)
  })
})

describe('the numbers behind the chart', () => {
  it('are shown by the control', () => {
    mount()
    const toggle = container.querySelector<HTMLButtonElement>('.chart-table-toggle')!
    expect(toggle.textContent).toBe('Show numbers')
    expect(container.querySelector('.chart-table')).toBeNull()
    act(() => { toggle.click() })
    expect(container.querySelector('.chart-table tbody')!.children).toHaveLength(23)
  })

  it('are worded in Dutch', () => {
    mount({}, 'nl')
    expect(headers()).toEqual(['Datum', 'Calories eaten', 'Notitie'])
    expect(row('6 dec 2026')![1]).toBe('niets gelogd')
    expect(row('9 dec 2026')![2]).toBe('lijkt deels gelogd')
  })
})

describe('the colours', () => {
  it('come from the tokens of the theme, and follow it', async () => {
    mount({ band: { low: 2140, high: 2180 }, lastYear })
    const uses = (tokens: typeof LIGHT) => {
      const svg = draw()
      expect(filled(svg, tokens['--chart-series'])).toHaveLength(figure.days)
      expect(filled(svg, tokens['--chart-band-baseline'])).toHaveLength(1)
      const striped = bars().data[8]!.itemStyle!
      expect([striped.borderColor, striped.decal!.color, line()!.lineStyle!.color]).toEqual(Array(3).fill(tokens['--text-muted']))
    }
    uses(LIGHT)
    paint(DARK)
    await act(async () => { document.documentElement.setAttribute('data-theme', 'dark') })
    uses(DARK)
  })
})

describe('opening a bar', () => {
  const keys = () => [...container.querySelectorAll<HTMLButtonElement>('.chart-keys button')]
  /** The one the keyboard stands on. */
  const key = () => keys().find((button) => button.tabIndex === 0) ?? null
  const press = (name: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })
    act(() => { key()!.dispatchEvent(event) })
    return event
  }

  it('hands back the first day of a clicked bar and of a noted day without one', () => {
    const onOpen = vi.fn()
    mount({ onOpen })
    click({ componentType: 'series', dataIndex: 3 })
    click({ componentType: 'markLine', dataIndex: 0 })
    expect(onOpen.mock.calls).toEqual([['2026-12-04'], ['2026-12-11']])
    // The keyboard goes on from the bar that was pressed.
    expect(key()!.getAttribute('aria-label')).toContain('Dec 11')
    expect(tooltip(3)).toMatch(/<br\/>Show its figures$/)
    expect(tooltip(5)).toBe('')
  })

  it('opens a day without a value or a note that has something to put back', () => {
    const onOpen = vi.fn()
    const { bars, axis } = week([2000, null, 0]) as Required<ReturnType<typeof week>>
    mount({ bars: bars.map((one, index) => (index === 1 ? { ...one, absent: 'excluded', opens: true } : one)), axis, onOpen })
    const keys = [...container.querySelectorAll<HTMLButtonElement>('.chart-keys button')]
    expect(keys).toHaveLength(3)
    act(() => { keys[1]!.click() })
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(bars[1]!.from)
  })

  it('opens a day from its whole column, so a 0 can be opened as well and an empty day cannot', () => {
    const onOpen = vi.fn()
    mount({ ...week([2000, null, 0]), onOpen })
    const columns = () => option().series.findIndex((s) => s.type === 'custom')
    const drawn = [...draw().matchAll(/ecmeta_series_index="(\d+)" ecmeta_data_index="(\d+)"/g)]
      .filter(([, series]) => Number(series) === columns()).map(([, , index]) => Number(index))
    expect(drawn).toEqual([0, 2])
    click({ componentType: 'series', dataIndex: 2 })
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('2026-12-16')
    expect(tooltip(2)).toBe('Dec 16, 2026<br/>Calories eaten: 0 kcal<br/>Show its figures')
    mount(week([2000, null, 0]))
    expect(columns()).toBe(-1)
  })

  // A screen reader reads page by page and keeps the arrows, so one button that changes its name would show it one day.
  it('has a button for every day to open, one of them in the tab order', () => {
    const onOpen = vi.fn()
    mount({ onOpen })
    expect(container.querySelector('.chart-keys')!.getAttribute('role')).toBe('group')
    expect(container.querySelector('.chart-keys')!.getAttribute('aria-label')).toBe('Calories eaten')
    expect(keys()).toHaveLength(MONTH.filter((b) => b.value !== null || b.note !== null).length)
    expect(keys().filter((button) => button.tabIndex === 0)).toHaveLength(1)
    expect(keys()[0]!.getAttribute('aria-label')).toBe('Figures for Dec 1, 2026: 2,440 kcal')
    act(() => { keys()[0]!.click() })
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('2026-12-01')
  })

  it('moves focus itself, so the day is announced', () => {
    mount({ onOpen: () => {} })
    act(() => { key()!.focus() })
    press('ArrowLeft')
    expect(document.activeElement).toBe(key())
    expect(document.activeElement!.getAttribute('aria-label')).toContain('Dec 21')
  })

  it('offers nothing to open without a handler', () => {
    pretendPhone()
    mount()
    expect(key()).toBeNull()
    expect(container.querySelector('.chart-annotate')).toBeNull()
    expect(tooltip(3)).not.toContain('Show its figures')
  })

  it('names a tapped day on a phone first, and opens it from the control', () => {
    pretendPhone()
    const onOpen = vi.fn()
    mount({ onOpen })
    const control = () => container.querySelector<HTMLButtonElement>('.chart-annotate')!
    expect(control().textContent).toBe('Tap a bar for its figures')
    click({ componentType: 'series', dataIndex: 1 })
    expect(onOpen).not.toHaveBeenCalled()
    expect(control().textContent).toBe('Figures for Dec 2, 2026')
    act(() => { control().click() })
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('2026-12-02')
  })

  it.each([['a desktop', false], ['a phone', true]])('moves with the arrows and opens with Enter on %s', (_, phone) => {
    if (phone) pretendPhone()
    const onOpen = vi.fn()
    mount({ onOpen })
    // A real button, so the browser turns Enter into its click.
    expect(key()!.tagName).toBe('BUTTON')
    // The newest first.
    expect(key()!.getAttribute('aria-label')).toBe('Figures for Dec 22, 2026: 2,270 kcal')
    press('ArrowLeft')
    press('ArrowLeft')
    expect(key()!.getAttribute('aria-label')).toBe('Figures for Dec 20, 2026: 640 kcal, looks partly logged')
    press('ArrowRight')
    act(() => { key()!.click() })
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('2026-12-21')
  })

  it('passes over the empty days, stops at both ends and stops at an excluded one', () => {
    mount({ onOpen: () => {} })
    press('ArrowRight')
    expect(key()!.getAttribute('aria-label')).toContain('Dec 22')
    for (let i = 0; i < 10; i++) press('ArrowLeft')
    expect(key()!.getAttribute('aria-label')).toContain('Dec 12')
    press('ArrowLeft')
    expect(key()!.getAttribute('aria-label')).toBe('Figures for Dec 11, 2026: excluded, Birthday <b>dinner</b>')
    for (let i = 0; i < 4; i++) press('ArrowLeft')
    // The 6th has nothing.
    expect(key()!.getAttribute('aria-label')).toContain('Dec 7')
    press('ArrowLeft')
    expect(key()!.getAttribute('aria-label')).toContain('Dec 5')
    for (let i = 0; i < 9; i++) press('ArrowLeft')
    expect(key()!.getAttribute('aria-label')).toContain('Dec 1,')
  })

  // The page steps its period on the same keys (ControlRow), and skips a key that was used.
  it('claims the plain arrows, at the ends too, and leaves every other key alone', () => {
    mount({ onOpen: () => {} })
    expect(press('ArrowRight').defaultPrevented).toBe(true)
    expect(press('ArrowLeft').defaultPrevented).toBe(true)
    const name = key()!.getAttribute('aria-label')
    expect(press('ArrowLeft', { altKey: true }).defaultPrevented).toBe(false)
    expect(press('ArrowDown').defaultPrevented).toBe(false)
    expect(press('Enter').defaultPrevented).toBe(false)
    expect(key()!.getAttribute('aria-label')).toBe(name)
  })

  it('shows the figures of the day it stands on, and takes them away when it leaves', () => {
    mount({ onOpen: () => {} })
    const dispatch = vi.spyOn(instance(), 'dispatchAction')
    act(() => { key()!.focus() })
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'showTip' }))
    dispatch.mockClear()
    press('ArrowLeft')
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'showTip' }))
    act(() => { key()!.blur() })
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'hideTip' })
  })

  it('starts at the newest day again when the period it stood in is gone', () => {
    mount({ onOpen: () => {} })
    press('ArrowLeft')
    mount({ ...week([2000, 1500]), onOpen: () => {} })
    expect(key()!.getAttribute('aria-label')).toBe('Figures for Dec 15, 2026: 1,500 kcal')
    mount({ ...week([]), onOpen: () => {} })
    expect(key()).toBeNull()
  })
})
