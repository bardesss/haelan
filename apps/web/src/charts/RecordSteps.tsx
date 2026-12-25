import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { EChartsOption } from 'echarts'
import { useChart } from './useChart.js'
import { chartBase, escapeHtml } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { formatLocalDate } from '../format.js'
import type { RecordMark } from '../data/useAllTime.js'
import { useTranslation } from '../i18n/index.js'

type Props = {
  /** Every time the record was set or beaten, oldest first. Memoise it: a fresh one rebuilds the chart. */
  history: RecordMark[]
  /** Whether a lower value is the better one; better is drawn higher either way. */
  lower: boolean
  today: string
  label: string
  format: (value: number) => string
  /** What a step's date is called, where it stands for more than its day: a best week, by the Monday it began on. */
  dateText?: (localDate: string) => string
  height: number
}

const DAY_MS = 86_400_000
/** The least it spans, so that a record of today is no chart of no width. */
const LEAST_DAYS = 7
const DOT = 8
const RECORD_DOT = 14
const WASH = 0.13
/** Past these shares of the width a label's words run back over the chart rather than off it. */
const NEAR_START = 0.15
const NEAR_END = 0.8
/** Months between two labels: January is one of them in each, which is where the year is said. */
const MONTH_STEPS = [1, 2, 3, 4, 6, 12, 24, 60, 120]
/** A chart this narrow has room for half the labels. */
const NARROW = 460
const MOST_LABELS = { narrow: 4, wide: 7 }

const timeOf = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** The first days of months between two times, as few as `most`, with what each is called. */
function monthTicks(from: number, to: number, most: number, language: string): Map<number, string> {
  const named = (time: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, { timeZone: 'UTC', ...options }).format(time)
  const start = new Date(from)
  const months: { time: number, count: number }[] = []
  for (let month = start.getUTCMonth(); ; month += 1) {
    const time = Date.UTC(start.getUTCFullYear(), month, 1)
    if (time > to) break
    if (time >= from) months.push({ time, count: start.getUTCFullYear() * 12 + month })
  }
  for (const step of MONTH_STEPS) {
    const kept = months.filter(({ count }) => count % step === 0)
    if (kept.length > most) continue
    // Too short for two months: its own first and last day.
    if (kept.length < 2) break
    return new Map(kept.map(({ time, count }) => [time, step >= 12 ? named(time, { year: 'numeric' })
      : named(time, count % 12 === 0 ? { month: 'short', year: 'numeric' } : { month: 'short' })]))
  }
  return new Map([from, to].map((time) => [time, named(time, { day: 'numeric', month: 'short' })]))
}

/** The best so far through time, a step up each time it was beaten and on to today. */
export function RecordSteps({ history, lower, today, label, format, dateText, height }: Props) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const drawn = useMemo(() => {
    const last = history.at(-1)!
    const end = Math.max(timeOf(today), timeOf(last.localDate))
    // The level runs on to today, as a point of its own with no dot.
    return { end, start: Math.min(timeOf(history[0]!.localDate), end - LEAST_DAYS * DAY_MS), marks: [...history, last] }
  }, [history, today])

  // A ref rather than a `build` dependency: a caller's formatter is a fresh arrow on every render.
  const dated = dateText ?? ((localDate: string) => formatLocalDate(localDate, language))
  const formatRef = useRef({ format, dated })
  useLayoutEffect(() => { formatRef.current = { format, dated } })

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const print = (value: number) => formatRef.current.format(value)
    const { start, end, marks } = drawn
    const last = history.length - 1
    const up = (value: number) => (lower ? -value : value)
    const levels = history.map((mark) => up(mark.value))
    const low = Math.min(...levels)
    const span = Math.max(...levels) - low
    const label = (time: number, index: number) => {
      if (index !== last && index !== 0) return { show: false }
      const share = (time - start) / (end - start)
      return {
        show: true, formatter: print(marks[index]!.value),
        position: index === last ? 'top' as const : 'bottom' as const,
        align: share > NEAR_END ? 'right' as const : share < NEAR_START ? 'left' as const : 'center' as const,
        ...(index === last && { color: tokens.primary, fontWeight: 'bold' as const }),
      }
    }
    const axis = (most: number) => {
      const ticks = monthTicks(start, end, most, language)
      const times = [...ticks.keys()]
      const near = (time: number) => Math.min(time - start, end - time) / (end - start) < 0.05
      return { xAxis: { axisLabel: {
        customValues: times, formatter: (time: number) => ticks.get(time) ?? '',
        alignMinLabel: near(times[0]!) ? 'left' as const : null, alignMaxLabel: near(times.at(-1)!) ? 'right' as const : null,
      } } }
    }
    return {
      grid: base.grid({ left: 8, right: 8, top: 34 }),
      tooltip: {
        ...base.tooltip, trigger: 'axis' as const, confine: true,
        formatter: (params) => {
          // Every point at the date: a day that beat its own record has more than one step.
          const steps = new Set([params].flat().map(({ dataIndex }) => marks[dataIndex]).filter((mark) => mark !== undefined))
          const [first] = steps
          return first === undefined ? '' : [formatRef.current.dated(first.localDate), ...[...steps].map((mark) => print(mark.value))].map(escapeHtml).join('<br/>')
        },
      },
      xAxis: { type: 'value' as const, min: start, max: end, splitLine: { show: false }, axisTick: { show: false },
        // Along the bottom, not across the chart where a value of 0 would be.
        axisLabel: { ...base.axisLabel, color: tokens.muted }, axisLine: { ...base.axisLine, onZero: false } },
      // Under the lowest step, room for its label; one value alone stands at seven tenths.
      yAxis: { type: 'value' as const, show: false, min: span === 0 ? low - 0.7 : low - span * 0.45, max: span === 0 ? low + 0.3 : low + span },
      series: [{
        type: 'line' as const, step: 'end' as const, showAllSymbol: true, symbol: 'circle', z: 3,
        lineStyle: { color: tokens.series, width: 2.5 }, areaStyle: { color: tokens.series, opacity: WASH, origin: 'start' as const },
        label: { color: tokens.muted, fontSize: base.axisLabel.fontSize + 1, distance: 8 },
        // The dots of the first and last day reach over the plot's edge.
        clip: false,
        data: marks.map((mark, index) => {
          const time = index > last ? end : timeOf(mark.localDate)
          return {
            value: [time, up(mark.value)], label: label(time, index),
            ...(index > last ? { symbol: 'none' } : {
              symbolSize: index === last ? RECORD_DOT : DOT,
              itemStyle: index === last ? { color: tokens.series, borderColor: tokens.surface, borderWidth: 2 }
                : { color: tokens.surface, borderColor: tokens.series, borderWidth: 2 },
            }),
          }
        }),
      }],
      media: [{ query: { maxWidth: NARROW }, option: axis(MOST_LABELS.narrow) }, { option: axis(MOST_LABELS.wide) }],
    }
  }, [history, drawn, lower, language])

  const { host, style } = useChart(build, height)
  return (
    <ChartFigure label={label} host={host} style={style} tableToggle={false}
      table={{
        columns: [t('records.chart.date'), t('records.chart.value')],
        rows: history.map((mark) => [dated(mark.localDate), format(mark.value)]),
      }} />
  )
}
