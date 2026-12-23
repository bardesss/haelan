// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import * as echarts from 'echarts'
import { Hypnogram, clockHours } from '../src/charts/Hypnogram.js'
import { hypnogramTooltip } from '../src/charts/hypnogramTooltip.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'

// happy-dom applies no stylesheet, so echarts.init's effect throws "missing chart token" without
// this, the same reason chart-lifecycle.test.tsx sets them.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

let container: HTMLDivElement | null = null
let root: Root | null = null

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
})

const MIN = 60_000
// A night from 00:40 (bed minute 40 of the wake date) running 6h 20m, in three pieces.
const SEGMENTS = [
  { stage: 'light' as const, startMs: 0, endMs: 90 * MIN },
  { stage: 'deep' as const, startMs: 90 * MIN, endMs: 170 * MIN },
  { stage: 'rem' as const, startMs: 170 * MIN, endMs: 380 * MIN },
]

type Axis = {
  min?: number, max?: number,
  axisTick?: { customValues?: number[] },
  axisLabel?: { customValues?: number[], formatter?: (v: number) => string, hideOverlap?: boolean },
}

type Segments = { stage: 'light' | 'deep' | 'rem' | 'awake', startMs: number, endMs: number }[]

function xAxisOf(startClock: number | null, lng = 'en', segments: Segments = SEGMENTS, endMs?: number): Axis {
  act(() => {
    root!.render(<I18nProvider lng={lng}>
      <Hypnogram segments={segments} endMs={endMs} startLabel="Bed 00:40" label="stages" startClock={startClock} />
    </I18nProvider>)
  })
  const host = container!.querySelector<HTMLDivElement>('div[role="img"]')
  expect(host, container!.innerHTML).not.toBeNull()
  const option = echarts.getInstanceByDom(host!)?.getOption() as { xAxis?: Axis[] } | undefined
  return option!.xAxis![0]!
}

// The old axis plotted minutes since bed and let ECharts choose its ticks, so a 00:40 bed time
// printed "0h 1h 3h 5h 6h": ticks every 100 minutes, floored to hours. On clock time the ticks
// must fall on whole hours of the clock and read as clock times.
describe('the hypnogram axis', () => {
  // The ticks are handed over explicitly rather than left to an interval. An interval counts from
  // the axis minimum, which is what the first version of this change got wrong on a real night:
  // a 22:54 bed time ticked 23:54, 00:54, 01:54.
  it('plots clock minutes from the bed time, ticking on whole hours', () => {
    const axis = xAxisOf(40)
    expect(axis.min).toBe(40)
    expect(axis.max).toBe(40 + 380)
    expect(axis.axisTick!.customValues).toEqual([60, 120, 180, 240, 300, 360])
    expect(axis.axisLabel!.customValues).toEqual(axis.axisTick!.customValues)
    expect(axis.axisLabel!.customValues!.map((v) => axis.axisLabel!.formatter!(v)))
      .toEqual(['01:00', '02:00', '03:00', '04:00', '05:00', '06:00'])
  })

  // A piece nested inside a longer one starts last and ends first (sleepNights.ts orders segments by
  // start), and the axis cut off at it drew the longer piece's block past the plot's edge.
  it('runs to the latest end, not to the end of the segment that started last', () => {
    const nested: Segments = [
      { stage: 'light', startMs: 0, endMs: 480 * MIN },
      { stage: 'deep', startMs: 390 * MIN, endMs: 420 * MIN },
    ]
    expect(xAxisOf(0, 'en', nested).max).toBe(480)
  })

  // The night page says its traces share the stages' time axis, and those run to the night's end.
  it('runs to the night\'s own end when it is given one', () => {
    expect(xAxisOf(40, 'en', SEGMENTS, 400 * MIN).max).toBe(40 + 400)
  })

  // On a phone the night's seven or eight hour labels ran into each other ("00:0001:00"): the
  // chart drops a label that would overlap the one before it, so the hours left are spaced by the
  // width the chart actually has, and still fall on whole hours.
  it('drops an hour label that would overlap its neighbour, at any width', () => {
    expect(xAxisOf(40).axisLabel!.hideOverlap).toBe(true)
  })

  it('reads a bed time before midnight across it, still on the hour', () => {
    // 23:54, in the convention where a bed time before the wake date's midnight is negative.
    const axis = xAxisOf(-6)
    expect(axis.min).toBe(-6)
    expect(axis.axisLabel!.customValues!.map((v) => axis.axisLabel!.formatter!(v)))
      .toEqual(['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00'])
  })

  it('falls back to elapsed hours when the bed time was never recorded', () => {
    const axis = xAxisOf(null)
    expect(axis.min).toBe(0)
    expect(axis.axisLabel!.formatter!(120)).toBe('2h')
  })

  it('writes the elapsed hour as "u" in Dutch', () => {
    expect(xAxisOf(null, 'nl').axisLabel!.formatter!(120)).toBe('2u')
  })
})

describe('clockHours', () => {
  it('lists the whole hours strictly inside the span', () => {
    expect(clockHours(40, 420)).toEqual([60, 120, 180, 240, 300, 360])
    // A night starting on the hour does not tick its own start; the bed label names it.
    expect(clockHours(60, 240)).toEqual([120, 180])
  })

  it('handles a start before midnight', () => {
    expect(clockHours(-50, 130)).toEqual([0, 60, 120])
  })

  it('steps every second hour past ten hours, so the labels keep their room', () => {
    expect(clockHours(-120, 600)).toEqual([0, 120, 240, 360, 480])
  })
})

describe('the hypnogram tooltip', () => {
  const t = ((key: string, options?: Record<string, unknown>) =>
    key === 'charts.hypnogramTooltip.span' ? `${String(options?.from)} to ${String(options?.to)}`
      : `${String(options?.label)}: ${String(options?.value)}`) as never

  it('says clock times when the axis does', () => {
    expect(hypnogramTooltip(SEGMENTS, 1, t, 'en', 40)).toContain('02:10 to 03:30')
  })

  it('keeps elapsed time without a known start', () => {
    expect(hypnogramTooltip(SEGMENTS, 1, t, 'en')).toContain('1h 30m to 2h 50m')
  })
})

// The nights the clocks change. The axis stays linear in real time, so an hour is always as wide as
// an hour, and each label is the clock's own reading at that instant: the hour that happens twice is
// labelled twice, and the one that does not happen is not labelled at all.
describe('the hypnogram on a night the clocks change', () => {
  // 23:00 to 07:00 with the clocks going back at 03:00: nine hours, the change four hours in.
  const AUTUMN = { atMs: 240 * MIN, shiftMinutes: -60 }
  const AUTUMN_NIGHT: Segments = [
    { stage: 'light', startMs: 0, endMs: 210 * MIN },
    { stage: 'rem', startMs: 210 * MIN, endMs: 270 * MIN },
    { stage: 'deep', startMs: 270 * MIN, endMs: 540 * MIN },
  ]
  // 23:00 to 07:00 with the clocks going forward at 02:00: seven hours, the change three hours in.
  const SPRING = { atMs: 180 * MIN, shiftMinutes: 60 }
  const SPRING_NIGHT: Segments = [
    { stage: 'light', startMs: 0, endMs: 150 * MIN },
    { stage: 'rem', startMs: 150 * MIN, endMs: 210 * MIN },
    { stage: 'deep', startMs: 210 * MIN, endMs: 420 * MIN },
  ]
  type Change = { atMs: number, shiftMinutes: number } | null

  function draw(segments: Segments, clockChange: Change, startClock = -60): Axis {
    act(() => {
      root!.render(<I18nProvider lng="en">
        <Hypnogram segments={segments} startLabel="Bed 23:00" label="stages" startClock={startClock} clockChange={clockChange} />
      </I18nProvider>)
    })
    const host = container!.querySelector<HTMLDivElement>('div[role="img"]')!
    return (echarts.getInstanceByDom(host)!.getOption() as { xAxis: Axis[] }).xAxis[0]!
  }
  const labels = (axis: Axis) => axis.axisLabel!.customValues!.map((v) => axis.axisLabel!.formatter!(v))
  const table = () => [...container!.querySelectorAll('table tbody tr')]
    .map((row) => [...row.children].map((cell) => cell.textContent))

  it('labels the repeated hour twice in autumn, an hour apart', () => {
    const axis = draw(AUTUMN_NIGHT, AUTUMN)
    expect(labels(axis)).toEqual(['00:00', '01:00', '02:00', '02:00', '03:00', '04:00', '05:00', '06:00'])
    expect(axis.axisLabel!.customValues).toEqual([0, 60, 120, 180, 240, 300, 360, 420])
    expect(axis.axisTick!.customValues).toEqual(axis.axisLabel!.customValues)
    expect([axis.min, axis.max]).toEqual([-60, 480])
  })

  it('leaves the missing hour out in spring, the hours either side an hour apart', () => {
    const axis = draw(SPRING_NIGHT, SPRING)
    expect(labels(axis)).toEqual(['00:00', '01:00', '03:00', '04:00', '05:00', '06:00'])
    expect(axis.axisLabel!.customValues).toEqual([0, 60, 120, 180, 240, 300])
    expect([axis.min, axis.max]).toEqual([-60, 360])
  })

  // Bed times carry seconds, so the change sits at a fraction of a minute from the axis's own start.
  it('labels the change itself on its later side for a bed time that is not a whole minute', () => {
    const early = 20_000
    const axis = draw(SPRING_NIGHT, { ...SPRING, atMs: SPRING.atMs + early }, -60 - early / MIN)
    expect(labels(axis)).toEqual(['23:00', '00:00', '01:00', '03:00', '04:00', '05:00', '06:00'])
  })

  it('ends the autumn night at its wake time, with every duration the real one', () => {
    draw(AUTUMN_NIGHT, AUTUMN)
    expect(table()).toEqual([
      ['23:00', '02:30', 'Light', '3h 30m'],
      ['02:30', '02:30', 'REM', '1h 00m'],
      ['02:30', '07:00', 'Deep', '4h 30m'],
    ])
    expect(container!.querySelector('.hypnogram-totals')!.textContent).toContain('REM 1h 00m')
  })

  it('ends the spring night at its wake time, with every duration the real one', () => {
    draw(SPRING_NIGHT, SPRING)
    expect(table()).toEqual([
      ['23:00', '01:30', 'Light', '2h 30m'],
      ['01:30', '03:30', 'REM', '1h 00m'],
      ['03:30', '07:00', 'Deep', '3h 30m'],
    ])
  })

  it('says in the tooltip what the table says', () => {
    const t = ((key: string, options?: Record<string, unknown>) =>
      key === 'charts.hypnogramTooltip.span' ? `${String(options?.from)} to ${String(options?.to)}`
        : `${String(options?.label)}: ${String(options?.value)}`) as never
    expect(hypnogramTooltip(SPRING_NIGHT, 1, t, 'en', -60, SPRING)).toContain('01:30 to 03:30')
    expect(hypnogramTooltip(AUTUMN_NIGHT, 2, t, 'en', -60, AUTUMN)).toContain('02:30 to 07:00')
  })

  it('draws a night with no change exactly as before', () => {
    const without = draw(AUTUMN_NIGHT, null)
    expect(labels(without)).toEqual(['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00'])
    expect(table().at(-1)).toEqual(['03:30', '08:00', 'Deep', '4h 30m'])
  })
})
