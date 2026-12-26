import { useCallback, useMemo } from 'react'
import type { ECElementEvent, EChartsOption } from 'echarts'
import { useChart } from './useChart.js'
import { ANNOTATION_JOIN, chartBase, dayMarks, markClickDate, OPACITY, STROKE, SYMBOL, tip } from './base.js'
import type { DayMarks } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { useTranslation } from '../i18n/index.js'
import { formatMetricValue, formatNumber } from '../format.js'
import { periodAxisMedia, type PeriodAxis } from './barAxis.js'
import { pointName } from './pointName.js'
import { pointsThrough } from './weekGroups.js'

/**
 * A second copy of HeartRateRange's shape, not a rename of it. HeartRateRange names its own
 * fields hrMin/hrMean/hrMax, carries an optional baseline band this chart has no equivalent of,
 * and it is the chart a Critical was fixed in during M3c: a mark positioned with `date.slice(8)`,
 * a day-of-month label that repeats the moment a range spans two months, landed on the wrong day
 * at another day's height while the accessible table correctly disagreed. This file avoids that
 * by resolving every mark's index through `dayMarks` (base.ts), never through a label.
 *
 * Two copies of one shape is what this project's own rule allows, cheap at two and a refactor at
 * four; two range charts (this one and HeartRateRange) are still on the cheap side of that line.
 */
export type Spo2Day = {
  date: string
  min: number | null
  mean: number | null
  max: number | null
  count: number | null
}

/** A point of the range: a day, or on 3 months and Year a week, which carries its last day in `to`. */
type RangePoint = Spo2Day & { to?: string }

type Props = {
  /** The points, one per category: days, or weeks on 3 months and Year. */
  days: RangePoint[]
  annotations: { date: string; text: string }[]
  excluded: string[]
  label: string
  /** The last day there can be a reading of (historicalTo): no later point is named or opened. Every point is when left out. */
  through?: string
  onPointClick?: (localDate: string) => void
  /** The x labels an overview page prints (periodAxisLabels), in place of the day numbers; keep it stable. */
  axis?: PeriodAxis
}

/**
 * Which local date a click on this chart landed on. The same device HeartRateRange's own
 * heartRateRangePointDate is, for the same reason: a click on one of the min/range/mean series
 * reads `days` by dataIndex (the three series share one category axis, by position), and a click
 * on an overlay mark reads the mark it actually hit, whose dataIndex counts into that overlay's
 * own data array instead.
 */
export function spo2RangePointDate(
  days: Spo2Day[], marks: DayMarks, event: Pick<ECElementEvent, 'componentType' | 'dataIndex'>,
): string | undefined {
  if (event.componentType !== 'series') return markClickDate(marks, event)
  return days[event.dataIndex]?.date
}

export function Spo2Range({ days, annotations, excluded, label, through, onPointClick, axis }: Props) {
  const { t, i18n } = useTranslation()
  // Weeks are named as weeks in the table's first column.
  const weekly = days[0]?.to !== undefined

  // Memoised, and read by both `build` and `onClick`, for the reason DayMarks' own doc comment
  // gives: the echarts entries and the click lookup have to come off the one list or they can
  // disagree about which mark a dataIndex names.
  const marks = useMemo(() => dayMarks({
    dates: days.map((d) => d.date), values: days.map((d) => d.mean),
    excluded, annotations, excludedText: t('charts.absence.excluded'),
  }), [days, excluded, annotations, t])

  // The start of `days`, so a dataIndex reads the same point in both.
  const told = useMemo(() => (through === undefined ? days : pointsThrough(days, through)), [days, through])

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    return {
      ...periodAxisMedia(axis),
      grid: base.grid({ top: 18 }),
      tooltip: {
        ...base.tooltip,
        trigger: 'axis' as const,
        // A mark's own tooltip.trigger defaults to 'item' (MarkPointModel/MarkLineModel both set
        // it in their own defaultOption), which overrides this chart's 'axis' trigger above, so a
        // markPoint/markLine hover reaches this formatter as a single params object rather than
        // the array an axis hover passes. Its dataIndex counts into that mark's own data array
        // (marks.atValue / marks.atDate), never into `days`; resolving through `marks` first, the
        // same list `build` drew the marks from, keeps the two from disagreeing. See
        // HeartRateRange.tsx's own identical comment for the full account.
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p) return ''
          if (p.componentType === 'markPoint') {
            const mark = marks.atValue[p.dataIndex]
            return mark ? tip`${pointName(mark, i18n.language)}<br/>${t('charts.absence.excluded')}` : ''
          }
          if (p.componentType === 'markLine') {
            const mark = marks.atDate[p.dataIndex]
            return mark ? tip`${pointName(mark, i18n.language)}<br/>${mark.text}` : ''
          }
          const day = told[p.dataIndex]
          if (!day) return ''
          if (day.mean === null || day.min === null || day.max === null) {
            return tip`${pointName(day, i18n.language)}<br/>${t('charts.absence.noReading')}`
          }
          // Every number here goes through formatMetricValue/formatNumber before it ever reaches
          // t(), the same rule hrTooltip.ts states: a raw /series float reaching a reader
          // unrounded, and the words around it staying English regardless of the app's language,
          // is exactly the bug that rule closes.
          const mean = formatMetricValue(day.mean, 'spo2', i18n.language, '')
          const min = formatMetricValue(day.min, 'spo2', i18n.language, '')
          const max = formatMetricValue(day.max, 'spo2', i18n.language, '')
          // Two options for one number. `count` is the name i18next reads to pick between
          // charts.spo2Tooltip.count_one and _other, and only when it is a genuine number: a
          // preformatted "1" would always fall through to _other ("1 readings"). `amount` is what
          // is printed, grouped as the table and the caption group it, since a week's readings run
          // to thousands. ?? 0 only guards the type (min/max/mean gate null above, but count is not
          // itself part of that guard) and is never expected to fire in practice.
          const count = day.count ?? 0
          return tip`${pointName(day, i18n.language)}<br/>${t('charts.spo2Tooltip.mean', { value: mean })}`
            + tip`<br/>${t('charts.spo2Tooltip.range', { min, max })}`
            + tip`<br/>${t('charts.spo2Tooltip.count', { count, amount: formatNumber(count, 0, i18n.language, '') })}`
        },
      },
      xAxis: {
        type: 'category' as const, data: axis?.data ?? days.map((d) => d.date.slice(8)), ...base.labelledAxis,
        ...(axis && { axisLabel: { ...base.axisLabel, interval: (index: number) => axis.shown[index] === true } }),
      },
      yAxis: { type: 'value' as const, scale: true, splitLine: base.splitLine, axisLabel: base.axisLabel },
      series: [
        { name: 'min', type: 'line' as const, data: days.map((d) => d.min), symbol: 'none' as const, connectNulls: false,
          lineStyle: { opacity: 0 }, stack: 'range', areaStyle: { opacity: 0 } },
        { name: 'range', type: 'line' as const, data: days.map((d) => (d.max !== null && d.min !== null ? d.max - d.min : null)),
          symbol: 'none' as const, connectNulls: false, lineStyle: { opacity: 0 }, stack: 'range',
          areaStyle: { color: tokens.stageLight, opacity: OPACITY.rangeBand } },
        { name: 'mean', type: 'line' as const, data: days.map((d) => d.mean), showSymbol: false, connectNulls: false,
          itemStyle: { color: tokens.series }, lineStyle: { width: STROKE.series, color: tokens.series },
          markPoint: { symbolSize: SYMBOL.excluded, itemStyle: { color: tokens.excluded },
            // markPoint's explicit coordinates skip axis extent calculation, so a placeholder y lands off the fitted range.
            // Anchor each marker at the day's actual mean instead. dayMarks has already moved an excluded day whose mean
            // is gone to `atDate`, where it is drawn by position and needs no y, so everything left here is a day whose
            // mean is still drawn under its mark.
            //
            // xAxis is the day's own array position, never `date.slice(8)`: a category axis's
            // markPoint/markLine `xAxis` resolves a string against the axis labels by name, and
            // both sets repeat: day numbers once a range crosses a month boundary, `axis`'s month
            // names from one week to the next. See this file's own top comment and HeartRateRange's
            // identical note for the incident that made this the rule.
            data: marks.atValue.map((mark) => ({ name: 'excluded', xAxis: mark.index, yAxis: mark.value })) },
          markLine: { symbol: 'circle', lineStyle: { color: tokens.stageAwake, type: 'dashed' as const },
            label: { color: tokens.stageAwake, fontSize: base.axisLabel.fontSize, formatter: (p: { name: string }) => p.name },
            // Same index-not-label positioning as the markPoint above, and the same reason.
            //
            // dayMarks groups by date first: an override reason, a note and an event can share one
            // date, and one markLine entry per annotation put every one of them at the same xAxis
            // with a label echarts anchors at the identical point, overlapping rather than reading
            // apart. One mark per date, its texts joined with ANNOTATION_JOIN, the same separator
            // the accessible table beside this chart uses.
            data: marks.atDate.map((mark) => ({ name: mark.text, xAxis: mark.index,
              ...(mark.excluded && { lineStyle: { color: tokens.excluded, type: 'solid' as const } }) })) } },
      ],
    }
  }, [days, told, marks, t, i18n.language, axis])

  const onClick = useCallback((event: ECElementEvent) => {
    const date = spo2RangePointDate(told, marks, event)
    if (date !== undefined) onPointClick?.(date)
  }, [told, marks, onPointClick])

  // The same resolver as onClick, so the annotate control below the breakpoint names exactly the
  // point a click would have opened.
  const describe = useCallback((event: ECElementEvent) => {
    const date = spo2RangePointDate(told, marks, event)
    return date === undefined ? undefined : pointName({ date }, i18n.language)
  }, [told, marks, i18n.language])

  // Conditional on the caller having somewhere to send a click, not unconditional: `onClick`
  // above bottoms out in `onPointClick?.(...)`, so handing useChart a pair it can never act on
  // renders an annotate control that names a point and then does nothing when pressed. See
  // useChart's ChartPointHandlers doc comment; chart-annotate-handlers.test.tsx pins it.
  const { host, style, tap } = useChart(build, 170, onPointClick ? { onClick, describe } : undefined)
  return (
    <ChartFigure label={label} host={host} style={style} tap={tap}
      table={{
        columns: [
          t(weekly ? 'charts.columns.week' : 'charts.columns.date'),
          { name: t('charts.columns.minimum'), short: t('charts.columns.minimumShort') },
          { name: t('charts.columns.mean'), short: t('charts.columns.meanShort') },
          { name: t('charts.columns.maximum'), short: t('charts.columns.maximumShort') },
          t('charts.columns.count'), t('charts.columns.note'),
        ],
        rows: told.map((d) => {
          const isExcluded = excluded.includes(d.date)
          // "excluded", not "no reading", in every value cell of a day the reader threw out:
          // there were readings, and they are gone because of something the reader did. All four
          // at once (min, mean, max, count) because a day_metric exclusion names the metric, so
          // every agg on it leaves together. See HeartRateRange.tsx's own copy of this rule.
          const absent = t(isExcluded ? 'charts.absence.excluded' : 'charts.absence.noReading')
          return [
            pointName(d, i18n.language),
            formatMetricValue(d.min, 'spo2', i18n.language, absent),
            formatMetricValue(d.mean, 'spo2', i18n.language, absent),
            formatMetricValue(d.max, 'spo2', i18n.language, absent),
            formatNumber(d.count, 0, i18n.language, absent),
            [isExcluded ? t('charts.absence.excluded') : '',
              // filter, not find: several annotations (an override reason, a note, an event) can
              // land on the same date, and a single find() here would silently show only the
              // first and drop the rest. See HeartRateRange.tsx's own identical comment.
              annotations.filter((a) => a.date === d.date).map((a) => a.text).join(ANNOTATION_JOIN)]
              .filter(Boolean).join(ANNOTATION_JOIN),
          ]
        }),
      }} />
  )
}
