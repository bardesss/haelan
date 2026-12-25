// @vitest-environment happy-dom
//
// As daily-bar-chart.test.tsx does: the option read off the real echarts instance, since happy-dom gives a chart no width.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import * as echarts from 'echarts'
import { BusiestDays } from '../src/charts/BusiestDays.js'
import { PaceByDistance } from '../src/charts/PaceByDistance.js'
import { RecordSteps } from '../src/charts/RecordSteps.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'
import { DayBars } from '../src/pages/records/DayBars.js'
import { MiniSteps } from '../src/pages/records/MiniSteps.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { TODAY } from './fixtures/allTime.js'

let container: HTMLDivElement
let root: Root
const realMatchMedia = window.matchMedia
beforeEach(() => {
  for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia
})
const mount = (node: ReactNode, lng = 'en') => act(() => { root.render(<I18nProvider lng={lng}>{node}</I18nProvider>) })

const CLIMB = [{ localDate: '2025-09-14', value: 44 }, { localDate: '2025-10-05', value: 79 }, { localDate: '2026-08-25', value: 309 }]
const KILOMETRE = [{ localDate: '2025-09-14', value: 298 }, { localDate: '2025-12-25', value: 291 }]
const metres = (value: number) => `${value} m`

const host = () => container.querySelector<HTMLDivElement>('div[role="img"]')!
const instance = () => echarts.getInstanceByDom(host())!
type Point = { value: [number, number], symbol?: string, label?: { show?: boolean, formatter?: string }, itemStyle?: { opacity?: number } }
type Option = {
  xAxis: { min: number, max: number, data?: string[], axisLabel: { customValues: number[], formatter: (value: number) => string } }[]
  yAxis: { min: number, max: number, axisLabel: { formatter: (value: number) => string } }[]
  series: { type: string, step?: string, data: Point[], markLine?: { lineStyle: { type: string }, data: { yAxis: number }[] } }[]
  tooltip: { formatter: (params: unknown) => string }[]
}
const option = () => instance().getOption() as unknown as Option
const rows = () => [...container.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
const circles = () => [...container.querySelectorAll('circle')]
const heights = () => circles().map((dot) => Number(dot.getAttribute('cy')))
const click = (event: object) =>
  act(() => { (instance() as unknown as { trigger: (name: string, event: unknown) => void }).trigger('click', event) })

describe('the small charts of a record', () => {
  it('draws a step for each time the record was beaten, and none for one value', () => {
    mount(<MiniSteps history={CLIMB} lower={false} from="2025-09-01" today={TODAY} />)
    expect(container.querySelectorAll('.mini-steps-rise')).toHaveLength(2)
    expect(circles()).toHaveLength(3)
    expect(container.querySelectorAll('.mini-steps-record')).toHaveLength(1)
    mount(<MiniSteps history={CLIMB.slice(-1)} lower={false} from="2025-09-01" today={TODAY} />)
    expect(container.querySelectorAll('.mini-steps-rise')).toHaveLength(0)
    expect(circles()).toHaveLength(1)
  })

  it('draws a faster time higher', () => {
    mount(<MiniSteps history={KILOMETRE} lower from="2025-09-01" today={TODAY} />)
    const [first, record] = heights()
    expect(record).toBeLessThan(first!)
    mount(<MiniSteps history={CLIMB} lower={false} from="2025-09-01" today={TODAY} />)
    expect(heights()).toEqual([...heights()].sort((a, b) => b - a))
  })

  it('draws a history of one day set today without a zero width', () => {
    mount(<MiniSteps history={[{ localDate: TODAY, value: 5 }]} lower={false} from={TODAY} today={TODAY} />)
    expect(container.innerHTML).not.toContain('NaN')
    expect(container.querySelector('.mini-steps-level')!.getAttribute('x2')).toBe('100%')
    expect(circles()[0]!.getAttribute('cx')).toBe('0%')
  })

  it('draws a record dated after today inside its chart', () => {
    mount(<MiniSteps history={[...CLIMB, { localDate: '2026-09-07', value: 400 }]} lower={false} from="2025-09-01" today={TODAY} />)
    expect(circles().at(-1)!.getAttribute('cx')).toBe('100%')
  })

  it('marks the bar that holds the record', () => {
    mount(<DayBars bars={{ size: 1, values: [50, 100, 0, 25], record: 1 }} />)
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    const record = container.querySelector('.day-bars-record')!
    // The middle of the second of four.
    expect(record.getAttribute('x1')).toBe('37.5%')
    mount(<DayBars bars={{ size: 1, values: [0], record: 0 }} />)
    expect(container.innerHTML).not.toContain('NaN')
  })
})

describe('a record\'s history', () => {
  const steps = (history = CLIMB, lower = false, today = TODAY) =>
    <RecordSteps history={history} lower={lower} today={today} label="History of Most climb" format={metres} height={200} />
  const at = (date: string) => Date.parse(`${date}T00:00:00Z`)

  it('steps up on each day it was beaten and runs on to today, only the first and last value labelled', () => {
    mount(steps())
    const [line] = option().series
    expect(line!.step).toBe('end')
    expect(line!.data.map((point) => point.value)).toEqual([[at('2025-09-14'), 44], [at('2025-10-05'), 79], [at('2026-08-25'), 309], [at(TODAY), 309]])
    expect(line!.data.map((point) => (point.label?.show === true ? point.label.formatter : null))).toEqual(['44 m', null, '309 m', null])
  })

  it('draws a faster time higher', () => {
    mount(steps(KILOMETRE, true))
    const [first, record] = option().series[0]!.data
    expect(record!.value[1]).toBeGreaterThan(first!.value[1])
  })

  it('draws a history of one day set today without a zero width', () => {
    mount(steps([{ localDate: TODAY, value: 5 }]))
    const { min, max } = option().xAxis[0]!
    expect(max).toBeGreaterThan(min)
    expect(option().yAxis[0]!.max).toBeGreaterThan(option().yAxis[0]!.min)
    expect(option().series[0]!.data.filter((point) => point.label?.show === true)).toHaveLength(1)
  })

  it('lists every step in the table, newest last', () => {
    mount(steps())
    expect(rows()).toEqual([['Sep 14, 2025', '44 m'], ['Oct 5, 2025', '79 m'], ['Aug 25, 2026', '309 m']])
  })

  it('says each step in its tooltip, and the record at today', () => {
    mount(steps())
    const said = (dataIndex: number) => option().tooltip[0]!.formatter([{ dataIndex }])
    expect(said(0)).toBe('Sep 14, 2025<br/>44 m')
    expect(said(3)).toBe('Aug 25, 2026<br/>309 m')
  })

  it('says every step of a day that beat its own record', () => {
    const today = { localDate: '2026-09-06', value: 400 }
    mount(<RecordSteps history={[...CLIMB, { ...today, value: 350 }, today]} lower={false} today={TODAY} label="History" format={metres} height={190} />)
    // The axis tooltip is handed every point at that date: both steps, and the level that runs on to today.
    expect(option().tooltip[0]!.formatter([{ dataIndex: 3 }, { dataIndex: 4 }, { dataIndex: 5 }])).toBe('Sep 6, 2026<br/>350 m<br/>400 m')
  })
})

describe('the fastest by distance', () => {
  const POINTS = [
    { key: 'run:fastest-1k', meters: 1000, rate: 291, name: '1 km', time: '4:51' },
    { key: 'run:fastest-mile', meters: 1609.344, rate: 306, name: '1 mile', time: '8:13' },
    { key: 'run:fastest-5k', meters: 5000, rate: 309, name: '5 km', time: '25:47' },
  ]
  const pace = (onOpen: (key: string) => void) =>
    <PaceByDistance points={POINTS} faster="lower" format={(rate) => `${rate}\u00a0/km`} label="Your fastest" height={210} onOpen={onOpen} />

  it('labels each distance with its time and opens it by click and by Enter', () => {
    const onOpen = vi.fn()
    mount(pace(onOpen))
    expect(option().series[0]!.data.map((point) => point.label!.formatter)).toEqual(['4:51', '8:13', '25:47'])
    // The logarithm of the distance, so a kilometre and a mile stand apart.
    expect(option().series[0]!.data[0]!.value[0]).toBe(3)
    click({ componentType: 'series', seriesIndex: 0, dataIndex: 1 })
    expect(onOpen).toHaveBeenLastCalledWith('run:fastest-mile')
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.chart-keys button')]
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['1 km: 4:51', '1 mile: 8:13', '5 km: 25:47'])
    expect(buttons.map((button) => button.tabIndex)).toEqual([-1, 0, -1])
    act(() => { buttons[2]!.click() })
    expect(onOpen).toHaveBeenLastCalledWith('run:fastest-5k')
    expect(rows()).toEqual([['1 km', '4:51', '291\u00a0/km'], ['1 mile', '8:13', '306\u00a0/km'], ['5 km', '25:47', '309\u00a0/km']])
  })

  it('puts every second distance a line lower where their names would meet', () => {
    const named = (width: number) => {
      act(() => { instance().resize({ width }) })
      const { customValues, formatter } = option().xAxis[0]!.axisLabel
      return customValues.map(formatter)
    }
    const far = [...POINTS, { key: 'half', meters: 21097.5, rate: 330, name: 'halve marathon', time: '1:56:02' }, { key: 'whole', meters: 42195, rate: 340, name: 'marathon', time: '3:59:06' }]
    mount(<PaceByDistance points={far} faster="lower" format={String} label="x" height={210} onOpen={() => {}} />)
    expect(named(1000)).toEqual(['1 km', '1 mile', '5 km', 'halve marathon', 'marathon'])
    expect(named(320)).toEqual(['1 km', '\n1 mile', '5 km', '\nhalve marathon', 'marathon'])
    mount(pace(() => {}))
    expect(named(320)).toEqual(['1 km', '1 mile', '5 km'])
  })

  it('opens at one tap on a phone', () => {
    window.matchMedia = ((query: string) => (query !== PHONE_MEDIA_QUERY ? realMatchMedia.call(window, query) : {
      matches: true, media: query, addEventListener() {}, removeEventListener() {},
    })) as typeof window.matchMedia
    const onOpen = vi.fn()
    mount(pace(onOpen))
    click({ componentType: 'series', seriesIndex: 0, dataIndex: 0 })
    expect(onOpen).toHaveBeenCalledWith('run:fastest-1k')
    expect(container.querySelector('.chart-annotate')).toBeNull()
  })

  it('puts the faster one higher, for a pace and for a speed, and prints the axis without its unit', () => {
    mount(pace(() => {}))
    const [first, , last] = option().series[0]!.data
    expect(first!.value[1]).toBeGreaterThan(last!.value[1])
    expect(option().yAxis[0]!.axisLabel.formatter(-300)).toBe('300')
    mount(<PaceByDistance points={POINTS.map((point, i) => ({ ...point, rate: 8 - i }))} faster="higher" format={String} label="x" height={210} onOpen={() => {}} />)
    const [quick, , slow] = option().series[0]!.data
    expect(quick!.value[1]).toBeGreaterThan(slow!.value[1])
  })
})

describe('the busiest days', () => {
  it('draws the number as a dashed line over the busiest days', () => {
    mount(<BusiestDays values={[10050, 10000, 9000, 8000, 3000, 2000, 1000, 500]} e={4} label="your 8 busiest days" height={170} />)
    const [bars] = option().series
    expect(bars!.markLine!.data).toMatchObject([{ yAxis: 4000 }])
    expect(bars!.markLine!.lineStyle.type).toBe('dashed')
    // The days that make the number are solid, the rest faint.
    const faint = bars!.data.map((bar) => (bar.itemStyle?.opacity ?? 1) < 1)
    expect(faint).toEqual([false, false, false, false, true, true, true, true])
    expect(rows()[0]).toEqual(['1', '10,050\u00a0steps'])
  })
})
