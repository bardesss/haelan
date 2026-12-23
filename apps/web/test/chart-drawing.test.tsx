// @vitest-environment happy-dom
//
// What a chart paints rather than what its option says: the option a component hands ECharts, drawn
// again at a real size by ECharts' own string renderer, since happy-dom gives a chart no width.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { ReactNode } from 'react'
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Sparkline } from '../src/charts/Sparkline.js'
import { IntradayHeartRate } from '../src/charts/IntradayHeartRate.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
const SERIES = '#0000aa'
const MUTED = '#777777'
document.documentElement.style.setProperty('--chart-series', SERIES)
document.documentElement.style.setProperty('--text-muted', MUTED)

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

function draw(node: ReactNode, width: number, height: number): string {
  // No session: neither chart's drawing needs one, and an unseeded query would reach the network.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, enabled: false } } })
  client.setQueryData(queryKeys.session(), null)
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng="en">{node}</I18nProvider></QueryClientProvider>)
  })
  const option = echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('div[role="img"]')!)!.getOption()
  const drawn = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width, height })
  drawn.setOption({ ...option, animation: false } as unknown as EChartsOption)
  const svg = drawn.renderToSVGString()
  drawn.dispose()
  return svg
}

/** Each text's vertical centre, by what it says. */
function textRows(svg: string): Record<string, number> {
  return Object.fromEntries([...svg.matchAll(/<text[^>]*translate\([\d.-]+ ([\d.-]+)\)[^>]*>([^<]*)<\/text>/g)]
    .map(([, y, said]) => [said!, Number(y)]))
}

// A dot is drawn as a path of arcs; a line through one point is a lone "M x y", which paints nothing.
const dots = (svg: string) => [...svg.matchAll(/<path d="[^"]*A[^"]*"[^>]*>/g)].map(([path]) => path)

const DAYS = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06', '2026-09-07']
const HEIGHT = 64
const TYPE = 12

function strip(values: number[], low: number, high: number, inverse = false): ReactNode {
  return <Sparkline values={values} labels={DAYS} label="strip" unit="u" metric="sleep_asleep_minutes" height={HEIGHT} dots
    inverse={inverse} baseline={{ low, high }} bandLabels={{ low: 'low', high: 'high' }} />
}

describe('a strip\'s usual labels', () => {
  // One short night stretches the axis, and the usual shrinks to a few pixels under it.
  it.each([
    ['in the middle of the strip', [420, 400, 130, 430, 415, 540, 425], 400, 455],
    ['at its top edge', [420, 400, 60, 430, 415, 430, 425], 400, 432],
    ['at its bottom edge', [420, 400, 1400, 430, 415, 430, 425], 398, 432],
  ])('never print over each other, nor off the strip, with a narrow usual %s', (_, values, low, high) => {
    const rows = textRows(draw(strip(values, low, high), 400, HEIGHT))
    expect(rows['low']! - rows['high']!).toBeGreaterThanOrEqual(TYPE)
    expect(rows['high']!).toBeGreaterThanOrEqual(TYPE / 2)
    expect(rows['low']!).toBeLessThanOrEqual(HEIGHT - TYPE / 2)
  })

  it('keep the high label under the low one on an upside-down strip', () => {
    const rows = textRows(draw(strip([420, 400, 130, 430, 415, 540, 425], 400, 455, true), 400, HEIGHT))
    expect(rows['high']! - rows['low']!).toBeGreaterThanOrEqual(TYPE)
  })

  it('stay on the usual\'s own edges when there is room for both', () => {
    // 53 px of plot over 300 to 500: the edges at 350 and 450 are 26.5 px apart.
    const rows = textRows(draw(strip([300, 400, 420, 430, 415, 500, 425], 350, 450), 400, HEIGHT))
    expect(rows['high']!).toBeCloseTo(5.5 + 53 / 4, 1)
    expect(rows['low']!).toBeCloseTo(5.5 + (53 * 3) / 4, 1)
  })
})

describe('the readings under a trend line', () => {
  it('are drawn in the chart\'s own colour, not the chart library\'s', () => {
    const values = [80_000, null, 80_100, null, 80_200, null, null]
    const svg = draw(<Sparkline values={values} trend={values} labels={DAYS} label="weight" unit="kg" metric="weight" episodic />, 400, 34)
    expect(dots(svg)).toHaveLength(3)
    for (const dot of dots(svg)) expect(dot).toContain(SERIES)
  })
})

describe('a single reading', () => {
  const lone = [null, null, 80_000, null, null, null, null]

  it('is drawn as a dot on a strip that otherwise draws a plain line', () => {
    const drawn = dots(draw(<Sparkline values={lone} labels={DAYS} label="weight" unit="kg" metric="weight" episodic />, 400, 34))
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toContain(SERIES)
  })

  it('is drawn for the year before as well, in its own tone', () => {
    const drawn = dots(draw(<Sparkline values={[80_000, 80_100, 80_200, null, null, null, null]} lastYear={lone} labels={DAYS}
      label="weight" unit="kg" metric="weight" episodic />, 400, 34))
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toContain(MUTED)
  })

  it('leaves two or more readings the plain line they were', () => {
    expect(dots(draw(<Sparkline values={[80_000, null, 80_100, null, null, null, null]} labels={DAYS}
      label="weight" unit="kg" metric="weight" episodic />, 400, 34))).toEqual([])
  })

  const at = Date.UTC(2026, 8, 6, 1)
  const reading = (utcMs: number) => ({ sourceId: 'watch', utcMs, min: 40, mean: 40, max: 40, n: 1, excluded: false })
  const trace = (points: ReturnType<typeof reading>[]) => (
    <IntradayHeartRate points={points} reduction={null} label="HRV" metric="hrv" compact offsetMinutes={0}
      startMs={at - 3_600_000} endMs={at + 7_200_000} />
  )

  it('is drawn as a dot on a trace', () => {
    expect(dots(draw(trace([reading(at)]), 400, 84))).toHaveLength(1)
  })

  it('leaves a trace of two readings a line', () => {
    expect(dots(draw(trace([reading(at), reading(at + 600_000)]), 400, 84))).toEqual([])
  })
})
