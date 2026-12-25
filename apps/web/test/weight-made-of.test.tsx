// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { BodyFigure, LinePoint, PeriodHeader } from '../src/data/periodTypes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { formatLocalDate } from '../src/format.js'
import { MadeOf } from '../src/pages/weight/MadeOf.js'
import { weightPeriod } from './fixtures/weightPeriod.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
const SERIES = '#0000aa'
document.documentElement.style.setProperty('--chart-series', SERIES)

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

const MONTH = weightPeriod()
const QUARTER: PeriodHeader = { ...MONTH.period, range: '3months', from: '2026-10-01', periodDays: 92, daysSoFar: 84 }
const point = (localDate: string, line: number, restart = false): LinePoint => ({ localDate, reading: line + 200, line, restart })
const BEFORE = [point('2026-10-02', 25000), point('2026-10-12', 24900), point('2026-10-20', 24700)]
const AFTER = [point('2026-11-25', 24000, true), point('2026-12-05', 23800), point('2026-12-20', 23700)]
const labelOf = (metric: string) => metric

/** The strip's paths in its line's colour and its table's rows, drawn for real at a row's size. */
function strip(points: LinePoint[]): { lines: string[], dots: string[], rows: (string | null)[][] } {
  const part: BodyFigure = { ...MONTH.parts[1]!, since: '2026-11-25', points }
  act(() => {
    root.render(<I18nProvider lng="en"><MadeOf parts={[part]} range="3months" period={QUARTER} labelOf={labelOf} /></I18nProvider>)
  })
  const chart = echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('[role="img"]')!)!
  const drawn = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 300, height: 30 })
  drawn.setOption({ ...chart.getOption(), animation: false } as unknown as EChartsOption)
  const paths = [...drawn.renderToSVGString().matchAll(/<path [^>]*>/g)].map(([path]) => path)
  drawn.dispose()
  return {
    lines: paths.filter((path) => path.includes(`stroke="${SERIES}"`) && path.includes('L') && !path.includes('stroke-opacity="0"')),
    dots: paths.filter((path) => path.includes(`fill="${SERIES}"`)),
    rows: [...container.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent)),
  }
}
const printed = (points: LinePoint[]) => points.map(({ localDate, line }) => [formatLocalDate(localDate, 'en'), `${(line / 1000).toFixed(1)}\u00a0kg`, ''])

describe('a part whose line restarts within the period', () => {
  it('draws both stretches, not joined, and lists every reading day once', () => {
    const { lines, rows } = strip([...BEFORE, ...AFTER])
    expect(lines).toHaveLength(2)
    expect(rows).toEqual(printed([...BEFORE, ...AFTER]))
  })

  it('draws one line without a restart after the first point', () => {
    const { lines, dots } = strip([{ ...BEFORE[0]!, restart: true }, ...BEFORE.slice(1)])
    expect(lines).toHaveLength(1)
    expect(dots).toHaveLength(0)
  })

  it('shows a stretch of a single point', () => {
    const { lines, dots, rows } = strip([...BEFORE, AFTER[0]!])
    expect(lines).toHaveLength(1)
    expect(dots).toHaveLength(1)
    expect(rows).toHaveLength(4)
  })
})

describe('a part\'s row', () => {
  const draw = (part: BodyFigure, lng: string, period = MONTH.period) => act(() => {
    root.render(<I18nProvider lng={lng}><MadeOf parts={[part]} range={period.range} period={period} labelOf={labelOf} /></I18nProvider>)
  })
  const note = () => container.querySelector('.figure-row-note')?.textContent

  it.each([['en', 'as of March 12'], ['nl', 'per 12 maart']])('dates a value whose last reading is old (%s)', (lng, said) => {
    draw({ ...MONTH.parts[0]!, stale: true, lastDate: '2026-03-12' }, lng)
    expect(note()).toBe(said)
  })

  it('has no note for a current value', () => {
    draw(MONTH.parts[0]!, 'en')
    expect(note()).toBeUndefined()
  })

  it('joins a month\'s line straight, in the long ranges\' colour', () => {
    const lineOf = () => {
      const { series } = echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('[role="img"]')!)!
        .getOption() as unknown as { series: { smooth?: unknown, lineStyle: { color: string } }[] }
      return series[0]!
    }
    draw(MONTH.parts[0]!, 'en')
    expect(lineOf().smooth).toBe(false)
    expect(lineOf().lineStyle.color).toBe(SERIES)
    draw(MONTH.parts[0]!, 'en', QUARTER)
    expect(lineOf().lineStyle.color).toBe(SERIES)
  })
})
