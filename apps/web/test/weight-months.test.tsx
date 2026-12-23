// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import * as echarts from 'echarts'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { WeightMonths, monthSlots, monthsAxis } from '../src/charts/WeightMonths.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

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

const month = (name: string, mean: number, readings = 4) => ({ month: name, mean, readings })
// A lone month between two gaps, then two that join.
const GAPPED = [month('2025-11', 84400), month('2026-02', 85000, 1), month('2026-04', 84800), month('2026-05', 84600)]

type Option = {
  series: { type: string, data: (number | null)[], connectNulls?: boolean, showAllSymbol?: boolean, symbol?: string }[]
  yAxis: { min: number, max: number }[]
  tooltip: { formatter: (params: unknown) => string }[]
}
function mount(months = GAPPED, lng = 'en'): Option {
  act(() => { root.render(<I18nProvider lng={lng}><WeightMonths months={months} label="All years" /></I18nProvider>) })
  return echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('[role="img"]')!)!.getOption() as unknown as Option
}
const seen = (text: string | null) => text?.replaceAll('\u00a0', ' ')

describe('the all years chart', () => {
  it('keeps a month without weigh-ins in its place and breaks the line there', () => {
    expect(monthSlots(GAPPED).map((slot) => [slot.month, slot.mean])).toEqual([
      ['2025-11', 84400], ['2025-12', null], ['2026-01', null], ['2026-02', 85000], ['2026-03', null], ['2026-04', 84800], ['2026-05', 84600],
    ])
    const [line] = mount().series
    expect(line!.data).toEqual([84400, null, null, 85000, null, 84800, 84600])
    expect(line!.connectNulls).not.toBe(true)
  })

  it('draws a point for every month, a lone one too, however many there are', () => {
    const points = (months: typeof GAPPED) => {
      const option = mount(months)
      const drawn = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 300, height: 160 })
      drawn.setOption({ ...option, animation: false } as unknown as echarts.EChartsOption)
      const found = drawn.renderToSVGString().match(/<path [^>]*transform="matrix/g) ?? []
      drawn.dispose()
      return found.length
    }
    expect(points(GAPPED)).toBe(4)
    const long = Array.from({ length: 130 }, (_, i) => month(`${2015 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, 84000 + i * 10))
    expect(points(long)).toBe(130)
  })

  it('fits the scale to the weights', () => {
    const { min, max } = mount().yAxis[0]!
    expect(min).toBeGreaterThan(80000)
    expect(max).toBeLessThan(90000)
  })

  it('names its axis by year, and by month where there is room', () => {
    const shown = (from: string, to: string, lng = 'en') => {
      const axis = monthsAxis(monthSlots([month(from, 1), month(to, 1)]).map((slot) => slot.month), lng)
      return axis.data.filter((_, index) => axis.shown[index])
    }
    expect(shown('2024-12', '2026-12')).toEqual(['2025', 'Jul', '2026', 'Jul'])
    expect(shown('2024-12', '2026-12', 'nl')).toEqual(['2025', 'jul', '2026', 'jul'])
    expect(shown('2015-03', '2026-12')).toEqual(['2016', '2018', '2020', '2022', '2024', '2026'])
    expect(shown('2021-06', '2026-12')).toEqual(['2022', '2023', '2024', '2025', '2026'])
    // Without a January to carry it, the first label says the year.
    expect(shown('2026-03', '2026-05')).toEqual(['Mar 2026', 'Apr', 'May'])
    expect(shown('2026-02', '2026-11')).toEqual(['Apr 2026', 'Jul', 'Oct'])
  })

  it.each([
    ['en', ['Month', 'Average', 'Weigh-ins'], ['February 2026', '85.0 kg', '1']],
    ['nl', ['Maand', 'Gemiddelde', 'Wegingen'], ['februari 2026', '85,0 kg', '1']],
  ])('puts the months in a table that can be shown (%s)', (lng, columns, row) => {
    mount(GAPPED, lng)
    expect([...container.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(columns)
    const rows = [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((cell) => seen(cell.textContent)))
    expect(rows).toHaveLength(4)
    expect(rows[1]).toEqual(row)
    expect(container.querySelector('.chart-table-toggle')).not.toBeNull()
  })

  it('says a month\'s average and its weigh-ins in the tooltip, and nothing on a month without', () => {
    const { formatter } = mount().tooltip[0]!
    expect(seen(formatter([{ dataIndex: 3 }]))).toBe('February 2026<br/>Average: 85.0 kg<br/>Weigh-ins: 1')
    expect(formatter([{ dataIndex: 1 }])).toBe('')
  })
})
