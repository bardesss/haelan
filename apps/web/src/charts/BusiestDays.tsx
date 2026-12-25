import { useCallback } from 'react'
import type { EChartsOption } from 'echarts'
import { useChart } from './useChart.js'
import { chartBase, tip } from './base.js'
import { zeroAxis } from './barAxis.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { formatNumber } from '../format.js'
import { stepsText } from '../pages/records/recordsText.js'
import { useTranslation } from '../i18n/index.js'

type Props = {
  /** Step counts, highest first. Memoise it: a fresh one rebuilds the chart. */
  values: number[]
  /** The Eddington number: as many days as this of at least this many thousand steps. */
  e: number
  label: string
  height: number
}

const FAINT = 0.28

/** The busiest days in order, those that make the number solid and the number itself across them. */
export function BusiestDays({ values, e, label, height }: Props) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const said = useCallback((value: number) => stepsText(value, { t, language }), [t, language])

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const compact = new Intl.NumberFormat(language, { notation: 'compact' })
    const print = (value: number) => compact.format(value)
    return {
      grid: base.grid({ left: 38, right: 0, top: 8, bottom: 6 }),
      tooltip: {
        ...base.tooltip, trigger: 'axis' as const, confine: true,
        formatter: (params) => {
          const value = values[(Array.isArray(params) ? params[0] : params)?.dataIndex ?? -1]
          return value === undefined ? '' : tip`${said(value)}`
        },
      },
      xAxis: { type: 'category' as const, data: values.map((_, index) => String(index + 1)), ...base.hiddenAxis, axisLabel: { show: false } },
      yAxis: { type: 'value' as const, splitLine: base.splitLine, ...zeroAxis(Math.max(0, ...values), height, print), axisLabel: { ...base.axisLabel, formatter: print } },
      series: [{
        type: 'bar' as const, barCategoryGap: '18%', itemStyle: { color: tokens.series, borderRadius: [2, 2, 0, 0] },
        data: values.map((value, index) => ({ value, itemStyle: { opacity: index < e ? 1 : FAINT } })),
        markLine: {
          silent: true, symbol: 'none', label: { show: false }, data: [{ yAxis: e * 1000 }],
          lineStyle: { type: 'dashed' as const, color: tokens.primary, width: 2 },
        },
      }],
    }
  }, [values, e, height, language, said])

  const { host, style } = useChart(build, height)
  return (
    <ChartFigure label={label} host={host} style={style} tableToggle={false}
      table={{
        columns: [t('records.chart.rank'), t('charts.columns.steps')],
        rows: values.map((value, index) => [formatNumber(index + 1, 0, language, ''), said(value)]),
      }} />
  )
}
