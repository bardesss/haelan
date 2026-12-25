import { useCallback, useMemo } from 'react'
import type { ECElementEvent, EChartsOption } from 'echarts'
import { useChart } from './useChart.js'
import { ANNOTATION_JOIN, chartBase, dayMarks, dayPointDate, escapeHtml, STROKE, SYMBOL, tip } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { periodAxisMedia, type PeriodAxis } from './barAxis.js'
import { pointName } from './pointName.js'
import type { LinePoint } from '../data/periodTypes.js'
import { useTranslation } from '../i18n/index.js'
import { formatNumber, kg as kgText } from '../format.js'
import { useIsPhone } from '../ui/breakpoint.js'

type Props = {
  /** Every day of the period, so a day without a weigh-in keeps its place. */
  dates: string[]
  /** The days with a reading, oldest first, in grams. */
  points: LinePoint[]
  /** The same period a year earlier under its own dates, or null when it is not compared. */
  lastYear: LinePoint[] | null
  annotations: { date: string, text: string }[]
  excluded: string[]
  label: string
  axis: PeriodAxis
  onPointClick: (localDate: string) => void
}

const HEIGHT = { wide: 250, phone: 200 } as const

// Smaller where the days are closer together than a circle is wide.
const CIRCLE = { size: 8, dense: 5, denseFrom: 60 } as const
/** A last year's point with no neighbour to draw a line to: filled and small, unlike a weigh-in, so it also shows inside one. */
const LONE_DOT = 4

/** Around the lines, which echarts draws at 3. The lone dot is silent, so a circle under it still opens. */
const Z = { under: 2, over: 4, loneDot: 5 } as const

/** The y axis' steps in grams, times ten as often as needed: never under the 0.1 kg a tick prints. */
const AXIS_STEPS = [100, 200, 500] as const
const AXIS_INTERVALS = 5
/** The least the axis spans, so a constant weight is a line in the middle rather than a range of nothing. */
const AXIS_SPAN = 1000

/** The smoothed line as one array per unbroken stretch, each with a slot for every one of `dates`. */
export function lineSegments(points: LinePoint[], dates: string[]): (number | null)[][] {
  const indexOf = new Map(dates.map((date, index) => [date, index]))
  const segments: (number | null)[][] = []
  let broken = true
  for (const point of points) {
    // Kept until a point is drawn: the line is just as broken when the restart itself has no slot.
    broken ||= point.restart
    const index = indexOf.get(point.localDate)
    if (index === undefined) continue
    if (broken) segments.push(dates.map(() => null))
    segments.at(-1)![index] = point.line
    broken = false
  }
  return segments
}

/** Last year's points under this year's dates, by month and day; one without such a day keeps its own date. */
function onThisYear(points: LinePoint[], dates: string[]): LinePoint[] {
  const byDay = new Map(dates.map((date) => [date.slice(5), date]))
  return points.map((point) => ({ ...point, localDate: byDay.get(point.localDate.slice(5)) ?? point.localDate }))
}

/** A line needs two points; a stretch of one paints none. */
const drawable = (segment: (number | null)[]) => segment.filter((value) => value !== null).length > 1

/**
 * The y axis around every value drawn. Set here rather than left to echarts, which gives a constant
 * weight an axis from half of it to one and a half times it.
 */
export function weightAxis(values: number[]): { min: number, max: number, interval: number } | null {
  if (values.length === 0) return null
  let low = Math.min(...values)
  let high = Math.max(...values)
  if (high - low < AXIS_SPAN) {
    const middle = (low + high) / 2
    low = middle - AXIS_SPAN / 2
    high = middle + AXIS_SPAN / 2
  }
  for (let scale = 1; ; scale *= 10) {
    for (const step of AXIS_STEPS) {
      const interval = step * scale
      const min = Math.floor(low / interval) * interval
      const max = Math.ceil(high / interval) * interval
      if ((max - min) / interval <= AXIS_INTERVALS) return { min, max, interval }
    }
  }
}

/** Every weigh-in as a hollow circle, and the smoothed weight as a line from reading to reading. */
export function WeightChart({ dates, points, lastYear, annotations, excluded, label, axis, onPointClick }: Props) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const isPhone = useIsPhone()

  const segments = useMemo(() => lineSegments(points, dates).filter(drawable), [points, dates])
  const lastYearSegments = useMemo(
    () => (lastYear === null ? [] : lineSegments(onThisYear(lastYear, dates), dates)), [lastYear, dates])
  const comparing = lastYearSegments.length > 0

  // One entry per day, read by the circles, the tooltip and the table alike.
  const days = useMemo(() => {
    const byDate = new Map(points.map((point) => [point.localDate, point]))
    return dates.map((date, index) => {
      const isExcluded = excluded.includes(date)
      return {
        date,
        isExcluded,
        reading: byDate.get(date)?.reading ?? null,
        line: byDate.get(date)?.line ?? null,
        lastYear: lastYearSegments.find((segment) => segment[index] !== null)?.[index] ?? null,
        note: [isExcluded ? t('charts.absence.excluded') : '', ...annotations.filter((a) => a.date === date).map((a) => a.text)]
          .filter(Boolean).join(ANNOTATION_JOIN),
      }
    })
  }, [dates, points, lastYearSegments, annotations, excluded, t])

  const marks = useMemo(() => dayMarks({
    dates, values: days.map((day) => day.reading), excluded, annotations, excludedText: t('charts.absence.excluded'),
  }), [dates, days, excluded, annotations, t])

  const kg = useCallback((grams: number | null, absent: string) => (grams === null ? absent : kgText(grams, language)), [language])

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const drawn = days.flatMap((day) => [day.reading, day.line, day.lastYear])
      .filter((value): value is number => value !== null)
    const fitted = weightAxis(drawn)
    const dense = dates.length > CIRCLE.denseFrom
    const line = (text: string, value: string) => t('charts.tooltip.line', { label: text, value })
    return {
      ...periodAxisMedia(axis),
      grid: base.grid({ top: 18 }),
      tooltip: {
        ...base.tooltip,
        trigger: 'axis' as const,
        // Its lines are wide enough to run off a phone's screen otherwise.
        confine: true,
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p) return ''
          // A mark's dataIndex counts into its own list, never into the days.
          if (p.componentType === 'markPoint' || p.componentType === 'markLine') {
            const atValue = p.componentType === 'markPoint'
            const mark = atValue ? marks.atValue[p.dataIndex] : marks.atDate[p.dataIndex]
            return mark ? tip`${pointName(mark, language)}<br/>${'text' in mark ? mark.text : t('charts.absence.excluded')}` : ''
          }
          const day = days[p.dataIndex]
          if (day === undefined || (day.reading === null && day.lastYear === null && day.note === '')) return ''
          const absent = t(day.isExcluded ? 'charts.absence.excluded' : 'charts.absence.noReading')
          return [
            pointName(day, language),
            line(t('weight.period.columns.weighIn'), kg(day.reading, absent)),
            ...(day.line !== null ? [line(t('weight.period.columns.smoothed'), kg(day.line, absent))] : []),
            ...(day.lastYear !== null ? [line(t('charts.columns.lastYear'), kg(day.lastYear, absent))] : []),
            ...(day.reading !== null ? [t('period.tap.tail')] : []),
          ].map(escapeHtml).join('<br/>')
        },
      },
      xAxis: {
        type: 'category' as const, data: axis.data, ...base.labelledAxis,
        axisLabel: { ...base.axisLabel, interval: (index: number) => axis.shown[index] === true },
      },
      yAxis: {
        type: 'value' as const, scale: true, splitLine: base.splitLine, ...fitted,
        axisLabel: { ...base.axisLabel, show: fitted !== null, formatter: (value: number) => formatNumber(value / 1000, 1, language, '') },
      },
      series: [
        // No symbol on a line: hovering a day would otherwise draw a dot that is no weigh-in.
        ...lastYearSegments.map((data) => ({ type: 'line' as const, data, connectNulls: true, silent: true,
          ...(drawable(data) ? { symbol: 'none' } : { symbol: 'circle', symbolSize: LONE_DOT, showAllSymbol: true, itemStyle: { color: tokens.muted }, z: Z.loneDot }),
          lineStyle: { width: STROKE.sparkline, color: tokens.muted, type: 'dashed' as const } })),
        ...segments.map((data) => ({ type: 'line' as const, data, symbol: 'none', connectNulls: true, silent: true,
          lineStyle: { width: STROKE.series, color: tokens.series } })),
        // A scatter, since a line series leaves symbols out once its category axis is crowded. Over the
        // lines, so a circle stays hollow; under them where circles this close would hide them.
        { type: 'scatter' as const, data: days.map((day) => day.reading), symbol: 'circle',
          symbolSize: dense ? CIRCLE.dense : CIRCLE.size, z: dense ? Z.under : Z.over,
          // Filled with the card's own colour, which also makes its middle clickable.
          itemStyle: { color: tokens.surface, borderColor: tokens.muted, borderWidth: STROKE.sparkline, opacity: 1 },
          markPoint: { symbolSize: SYMBOL.excluded, itemStyle: { color: tokens.excluded },
            data: marks.atValue.map((mark) => ({ name: 'excluded', xAxis: mark.index, yAxis: mark.value })) },
          markLine: { symbol: 'circle', lineStyle: { color: tokens.stageAwake, type: 'dashed' as const },
            label: { color: tokens.stageAwake, fontSize: base.axisLabel.fontSize, formatter: (p: { name: string }) => p.name },
            data: marks.atDate.map((mark) => ({ name: mark.text, xAxis: mark.index,
              ...(mark.excluded && { lineStyle: { color: tokens.excluded, type: 'solid' as const } }) })) } },
      ],
    }
  }, [dates, days, segments, lastYearSegments, marks, axis, kg, language, t])

  const onClick = useCallback((event: ECElementEvent) => {
    const date = dayPointDate(dates, marks, event)
    if (date !== undefined) onPointClick(date)
  }, [dates, marks, onPointClick])

  // The same resolver as onClick, so a phone's control names the day it opens.
  const describe = useCallback((event: ECElementEvent) => {
    const date = dayPointDate(dates, marks, event)
    return date === undefined ? undefined : pointName({ date }, language)
  }, [dates, marks, language])

  const { host, style, tap } = useChart(build, isPhone ? HEIGHT.phone : HEIGHT.wide, { onClick, describe })
  return (
    <ChartFigure label={label} host={host} style={style} tap={tap}
      tapWords={{ idle: t('period.tap.idle'), named: (date) => t('period.tap.named', { date }) }}
      table={{
        columns: [t('charts.columns.date'), t('weight.period.columns.weighIn'), t('weight.period.columns.smoothed'),
          ...(comparing ? [t('charts.columns.lastYear')] : []), t('charts.columns.note')],
        rows: days
          .filter((day) => day.reading !== null || day.lastYear !== null || day.note !== '')
          .map((day) => {
            const absent = t(day.isExcluded ? 'charts.absence.excluded' : 'charts.absence.noReading')
            return [pointName(day, language), kg(day.reading, absent), kg(day.line, absent),
              ...(comparing ? [kg(day.lastYear, t('charts.absence.noReading'))] : []), day.note]
          }),
      }} />
  )
}
