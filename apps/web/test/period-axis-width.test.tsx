// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import * as echarts from 'echarts/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { periodAxisLabels } from '../src/charts/barAxis.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { BalanceBars } from '../src/charts/BalanceBars.js'
import { HeartRateRange } from '../src/charts/HeartRateRange.js'
import { Spo2Range } from '../src/charts/Spo2Range.js'
import { StackedDailyBars } from '../src/charts/StackedDailyBars.js'

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

// A year's Monday weeks, the first clipped to 1 January.
const WEEKS = ['2025-01-01', ...Array.from({ length: 51 }, (_, i) => new Date(Date.UTC(2025, 0, 6 + 7 * i)).toISOString().slice(0, 10))]
const AXIS = periodAxisLabels(WEEKS, 'year', 'en')
const ALL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const EVERY_SECOND = ['Jan', 'Mar', 'May', 'Jul', 'Sep', 'Nov']

let container: HTMLDivElement
let root: Root
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(() => { act(() => root.unmount()); container.remove() })

const chart = () => echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('div[role="img"]')!)!
const printed = (): string[] => {
  const axis = (chart().getOption() as { xAxis: { data: string[], axisLabel: { interval: (i: number) => boolean } }[] }).xAxis[0]!
  return axis.data.filter((_, i) => axis.axisLabel.interval(i))
}

// happy-dom lays nothing out, so each width is handed to echarts rather than measured.
describe('the month names of a year, by the width of the chart', () => {
  const charts: [string, ReactElement][] = [
    ['BalanceBars', <BalanceBars values={WEEKS.map(() => 10)} labels={WEEKS} label="c" unit="min" axis={AXIS} />],
    ['StackedDailyBars', <StackedDailyBars series={[{ key: 'a', name: 'a', token: 'stageLight', values: WEEKS.map(() => 10) }]} labels={WEEKS} label="c" unit="min" axisUnit="min" metric="steps" axis={AXIS} />],
    ['HeartRateRange', <HeartRateRange days={WEEKS.map((date) => ({ date, to: date, hrMin: 50, hrMean: 60, hrMax: 90, worn: true })) as never} annotations={[]} excluded={[]} label="c" axis={AXIS} />],
    ['Spo2Range', <Spo2Range days={WEEKS.map((date) => ({ date, to: date, min: 90, mean: 95, max: 99, count: 5 })) as never} annotations={[]} excluded={[]} label="c" axis={AXIS} />],
  ]
  it.each(charts)('%s prints every second one on a phone, and all of them again once wide', (_, element) => {
    act(() => root.render(<I18nProvider lng="en">{element}</I18nProvider>))
    act(() => chart().resize({ width: 317, height: 170 }))
    expect(printed()).toEqual(EVERY_SECOND)
    act(() => chart().resize({ width: 740, height: 170 }))
    expect(printed()).toEqual(ALL)
  })
})
