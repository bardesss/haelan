import { useCallback, useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import { useChart } from './useChart.js'
import { chartBase, escapeHtml, STROKE } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import type { PeriodAxis } from './barAxis.js'
import { weightAxis } from './WeightChart.js'
import type { WeightPeriodData } from '../data/periodTypes.js'
import { useTranslation } from '../i18n/index.js'
import { formatNumber, formatWithUnit } from '../format.js'
import { useIsPhone } from '../ui/breakpoint.js'

type Months = WeightPeriodData['months']

const HEIGHT = { wide: 200, phone: 160 } as const
// Smaller where the months are closer together than a dot is wide.
const DOT = { size: 5, dense: 3, denseFrom: 60 } as const
/** Year labels at most, however long the archive. */
const MAX_YEARS = 6

/** Every calendar month from the first with a weigh-in to the last, null on one without. */
export function monthSlots(months: Months): { month: string, mean: number | null, readings: number }[] {
  const byMonth = new Map(months.map((month) => [month.month, month]))
  const last = months.at(-1)?.month ?? ''
  const slots = []
  for (let month = months[0]?.month; month !== undefined && month <= last; month = nextMonth(month)) {
    const found = byMonth.get(month)
    slots.push({ month, mean: found?.mean ?? null, readings: found?.readings ?? 0 })
  }
  return slots
}

function nextMonth(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number]
  return index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, '0')}`
}

const monthText = (month: string, language: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString(language, { ...options, timeZone: 'UTC' })

/** The x labels: a January by its year, and other months by name while the archive is short enough. */
export function monthsAxis(months: readonly string[], language: string): Pick<PeriodAxis, 'data' | 'shown'> {
  const januaries = months.filter((month) => month.endsWith('-01'))
  const every = Math.ceil(januaries.length / MAX_YEARS)
  const step = months.length <= 6 ? 1 : months.length <= 12 ? 3 : 6
  const shown = months.map((month) => (months.length > 36
    ? month.endsWith('-01') && januaries.indexOf(month) % every === 0
    : (Number(month.slice(5)) - 1) % step === 0))
  const first = shown.indexOf(true)
  const yearSaid = months.some((month, index) => shown[index] === true && month.endsWith('-01'))
  return {
    data: months.map((month, index) => (month.endsWith('-01') ? month.slice(0, 4)
      : monthText(month, language, { month: 'short', ...(index === first && !yearSaid ? { year: 'numeric' } : {}) }))),
    shown,
  }
}

/** The whole archive, a point per calendar month at the average of its weigh-ins; a month without one breaks the line. */
export function WeightMonths({ months, label }: { months: Months, label: string }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const isPhone = useIsPhone()
  const slots = useMemo(() => monthSlots(months), [months])
  const axis = useMemo(() => monthsAxis(slots.map((slot) => slot.month), language), [slots, language])

  const kg = useCallback((grams: number | null) => formatWithUnit(
    grams, '', (value) => formatNumber(value / 1000, 1, language, ''), t('weight.units.kg')), [language, t])
  const monthName = useCallback((month: string) => monthText(month, language, { month: 'long', year: 'numeric' }), [language])

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const line = (key: string, value: string) => t('charts.tooltip.line', { label: t(`weight.period.allYears.columns.${key}`), value })
    return {
      grid: base.grid({ top: 18 }),
      tooltip: {
        ...base.tooltip, trigger: 'axis' as const, confine: true,
        formatter: (params) => {
          const slot = slots[(Array.isArray(params) ? params[0] : params)?.dataIndex ?? -1]
          if (slot === undefined || slot.mean === null) return ''
          return [monthName(slot.month), line('average', kg(slot.mean)), line('weighIns', String(slot.readings))].map(escapeHtml).join('<br/>')
        },
      },
      xAxis: {
        type: 'category' as const, data: axis.data, ...base.labelledAxis,
        axisLabel: { ...base.axisLabel, interval: (index: number) => axis.shown[index] === true },
      },
      yAxis: {
        type: 'value' as const, scale: true, splitLine: base.splitLine, ...weightAxis(months.map((month) => month.mean)),
        axisLabel: { ...base.axisLabel, formatter: (value: number) => formatNumber(value / 1000, 1, language, '') },
      },
      series: [{
        type: 'line' as const, data: slots.map((slot) => slot.mean),
        // Every symbol, or echarts thins them on a crowded axis and a lone month, which has no line, is gone.
        symbol: 'circle', symbolSize: slots.length > DOT.denseFrom ? DOT.dense : DOT.size, showAllSymbol: true,
        itemStyle: { color: tokens.series }, lineStyle: { width: STROKE.series, color: tokens.series },
      }],
    }
  }, [months, slots, axis, kg, monthName, language, t])

  const { host, style } = useChart(build, isPhone ? HEIGHT.phone : HEIGHT.wide)
  return (
    <ChartFigure label={label} host={host} style={style} table={{
      columns: [t('weight.period.allYears.columns.month'), t('weight.period.allYears.columns.average'), t('weight.period.allYears.columns.weighIns')],
      rows: months.map((month) => [monthName(month.month), kg(month.mean), month.readings]),
    }} />
  )
}
