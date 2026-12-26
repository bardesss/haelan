// @vitest-environment happy-dom
import { act } from 'react'
import type { ReactElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { HeartRateRange } from '../src/charts/HeartRateRange.js'
import { Spo2Range } from '../src/charts/Spo2Range.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, variable === '--chart-series' ? '#123456' : '#000000')

type Line = { symbol?: string, itemStyle?: { color: string } }
let series: Line[]
vi.mock('echarts/core', async (importOriginal) => ({
  ...(await importOriginal()) as Record<string, unknown>,
  init: () => ({ on: vi.fn(), setOption: (option: { series: Line[] }) => { series = option.series },
    dispose: vi.fn(), resize: vi.fn(), getZr: () => ({ on: vi.fn() }) }),
}))

let root: Root
afterEach(() => { act(() => { root.unmount() }) })

const DAY = '2026-07-24'
const CHARTS: { name: string, chart: ReactElement }[] = [
  { name: 'HeartRateRange', chart: <HeartRateRange label="x" annotations={[]} excluded={[]}
    days={[{ date: DAY, steps: 4000, hrMin: 55, hrMean: 62, hrMax: 90, sleepMinutes: 420, worn: true }]} /> },
  { name: 'Spo2Range', chart: <Spo2Range label="x" annotations={[]} excluded={[]} days={[{ date: DAY, min: 94, mean: 96, max: 99, count: 400 }]} /> },
]

// intraday-chart.test.tsx asks the same of the chart of one day.
// echarts gives every line a dot at the pointer, in a colour of its own unless the line says otherwise.
it.each(CHARTS)('$name has one dot at the pointer, on the mean and in its colour', ({ chart }) => {
  root = createRoot(document.createElement('div'))
  act(() => { root.render(<I18nProvider lng="en">{chart}</I18nProvider>) })
  expect(series.slice(0, 3).map(({ symbol, itemStyle }) => (symbol === 'none' ? null : itemStyle?.color))).toEqual([null, null, '#123456'])
})
