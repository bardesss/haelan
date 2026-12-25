// @vitest-environment happy-dom
//
// Taps and clicks go through zrender's own hit test on a chart of a real size, so what is found
// under the pointer, what the tooltip shows and what the control names all come from echarts.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, useCallback } from 'react'
import * as echarts from 'echarts/core'
import type { ECElementEvent, EChartsOption } from 'echarts'
import { useChart } from '../src/charts/useChart.js'
import { ChartFigure } from '../src/charts/ChartFigure.js'
import { WeightChart } from '../src/charts/WeightChart.js'
import { periodAxisLabels } from '../src/charts/barAxis.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { pointName } from '../src/charts/pointName.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

const WIDTH = 340
const realMatchMedia = window.matchMedia.bind(window)
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia as typeof window.matchMedia
  vi.restoreAllMocks()
})

function pretendPhone(): void {
  window.matchMedia = ((query: string) => (query !== PHONE_MEDIA_QUERY ? realMatchMedia(query) : {
    matches: true, media: query, addEventListener() {}, removeEventListener() {},
  })) as typeof window.matchMedia
}

const datesFrom = (from: string, count: number) => Array.from({ length: count },
  (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10))
const draw = (chart: React.ReactNode) => act(() => { root.render(<I18nProvider lng="en">{chart}</I18nProvider>) })
const host = () => container.querySelector<HTMLElement>('[role="img"]')!
const chart = () => echarts.getInstanceByDom(host())!
/** Where the slot or time `x` stands at the height of `value`. */
const at = (x: number, value: number) => chart().convertToPixel('grid', [x, value]) as [number, number]
/** A press as echarts sees one: the pointer arrives, and then clicks. */
async function press(x: number, y: number): Promise<void> {
  const { handler } = chart().getZr() as unknown as { handler: { dispatch: (name: string, event: object) => void } }
  await act(async () => {
    for (const name of ['mousemove', 'mousedown', 'mouseup', 'click']) handler.dispatch(name, { zrX: x, zrY: y, offsetX: x, offsetY: y })
    // The chart puts the tooltip back on a zero timer (useChart), set before this one and so run first.
    await new Promise((done) => { setTimeout(done, 0) })
  })
}
const tooltip = () => {
  const box = [...host().children].find((el): el is HTMLElement => el instanceof HTMLElement && el.style.pointerEvents === 'none')
  return box === undefined || box.style.visibility === 'hidden' || box.style.opacity === '0' ? '' : box.innerHTML.split('<br')[0]!
}
const control = () => container.querySelector<HTMLButtonElement>('.chart-annotate')!

describe('the day a weigh-in opens and the day its tooltip names', () => {
  const YEAR = datesFrom('2026-01-01', 365)
  // Weighed every other day for the first half, a hair apart, so that the circles overlap.
  const weights = new Map(YEAR.flatMap((date, i) => (i < 180 && i % 2 === 0 ? [[date, 80_000 + (i % 4) * 20] as const] : [])))
  const opened: string[] = []
  const weight = (props: Partial<Parameters<typeof WeightChart>[0]> = {}) => {
    opened.length = 0
    draw(<WeightChart dates={YEAR} points={[...weights].map(([localDate, reading]) => ({ localDate, reading, line: reading, restart: false }))}
      lastYear={null} annotations={[]} excluded={[]} label="Weight" axis={periodAxisLabels(YEAR, 'year', 'en')}
      onPointClick={(date) => opened.push(date)} {...props} />)
  }
  /** Every pixel across the first circles, at their own height. */
  const across = () => { const [from, y] = at(20, 80_000); return Array.from({ length: 16 }, (_, i) => [from + i, y] as const) }

  it('are the same for a click anywhere on overlapping circles', async () => {
    weight()
    let clicks = 0
    for (const [x, y] of across()) {
      opened.length = 0
      await press(x, y)
      if (opened.length === 0) continue
      clicks++
      expect(opened).toHaveLength(1)
      expect(weights.has(opened[0]!)).toBe(true)
      expect(tooltip()).toBe(pointName({ date: opened[0]! }, 'en'))
    }
    expect(clicks).toBeGreaterThan(10)
  })

  it('are the same for a tap, and pressing the control opens that day', async () => {
    pretendPhone()
    weight()
    for (const [x, y] of across()) for (const beside of [0, 12]) {
      await press(x, y - beside)
      if (tooltip() === '') continue
      expect(control().textContent).toContain(tooltip())
    }
    await press(...at(20, 80_000))
    act(() => { control().click() })
    expect(opened).toEqual(['2026-01-21'])
  })

  it.each([['shows last year alone', '2026-08-01'], ['shows nothing', '']])(
    'leave no earlier choice beside a tapped day that %s', async (_name, shown) => {
      pretendPhone()
      weight({ lastYear: [{ localDate: '2025-08-01', reading: 80_000, line: 80_000, restart: false }] })
      await press(...at(20, 80_000))
      expect(control().textContent).toContain('Jan 21')
      // Beside the plot, over the axis' labels, no day is tapped.
      await press(at(300, 80_000)[0], 199)
      expect(control().textContent).toContain('Jan 21')
      await press(at(shown === '' ? 300 : YEAR.indexOf(shown), 80_000)[0], 150)
      expect(tooltip()).toBe(shown === '' ? '' : pointName({ date: shown }, 'en'))
      expect(control().getAttribute('aria-disabled')).toBe('true')
    })

  it('leaves the mark of an excluded day its own day', async () => {
    weight({ excluded: ['2026-01-22'], annotations: [] })
    // Between two weigh-ins, and wider than a day.
    const [x] = at(21, 80_000)
    await press(x + 0.9, 60)
    expect(opened).toEqual(['2026-01-22'])
    expect(tooltip()).toBe('Jan 22, 2026')
  })
})

describe('a tap that lands on no point', () => {
  const opened: ECElementEvent[] = []
  function Probe({ option, names }: { option: EChartsOption, names: readonly string[] }) {
    const build = useCallback((): EChartsOption => option, [option])
    const { host: ref, style, tap } = useChart(build, 200, {
      onClick: (event) => opened.push(event),
      describe: (event) => (event.componentType === 'series' ? names[event.dataIndex] : undefined),
    })
    return <ChartFigure label="probe" host={ref} style={style} tap={tap} table={{ columns: ['x'], rows: [] }} />
  }
  const named = (params: unknown) => ((p) => NAMES[p.dataIndex] ?? '')((Array.isArray(params) ? params[0] : params) as { dataIndex: number })
  const NAMES = ['one', 'two', 'three', 'four']
  const shared = { animation: false, tooltip: { trigger: 'axis' as const, formatter: named }, yAxis: { min: 0, max: 10 } }
  const BARS: EChartsOption = { ...shared, xAxis: { type: 'category', data: NAMES }, series: [{ type: 'bar', data: [1, 1, null, 1] }] }
  const TIMES: EChartsOption = { ...shared, xAxis: { type: 'time', min: 0, max: 10_000 },
    series: [{ type: 'line', showSymbol: false, data: [[0, 1], [1_000, 1], [6_000, 1], [10_000, 1]] }] }
  beforeEach(() => { opened.length = 0 })

  it('chooses the day of the tooltip on a phone, over a low bar', async () => {
    pretendPhone()
    draw(<Probe option={BARS} names={NAMES} />)
    await press(...at(1, 9))
    expect(tooltip()).toBe('two')
    expect(control().textContent).toContain('two')
    act(() => { control().click() })
    expect(opened.map((event) => event.dataIndex)).toEqual([1])
  })

  it('drops the choice on a day without a value that the tooltip does name', async () => {
    pretendPhone()
    draw(<Probe option={BARS} names={NAMES} />)
    await press(...at(1, 9))
    await press(...at(2, 9))
    expect(tooltip()).toBe('three')
    expect(control().getAttribute('aria-disabled')).toBe('true')
  })

  it('chooses the reading nearest in time where the axis has no days', async () => {
    pretendPhone()
    draw(<Probe option={TIMES} names={NAMES} />)
    await press(...at(5_000, 9))
    expect(tooltip()).toBe('three')
    expect(control().textContent).toContain('three')
  })

  it('opens nothing with a mouse', async () => {
    draw(<Probe option={BARS} names={NAMES} />)
    await press(...at(1, 9))
    expect(opened).toHaveLength(0)
  })
})
