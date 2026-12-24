import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { CustomSeriesRenderItem, ECElementEvent, EChartsOption } from 'echarts'
import * as echarts from 'echarts/core'
import { useChart } from './useChart.js'
import { ANNOTATION_JOIN, chartBase, dayMarks, dayPointDate, escapeHtml, OPACITY, STROKE } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { periodAxisMedia, zeroAxis } from './barAxis.js'
import type { PeriodAxis } from './barAxis.js'
import { useTranslation } from '../i18n/index.js'
import { formatLocalDate, formatLocalDateRange } from '../format.js'

/** One slot of the chart: a day, or a week from its first day to its last. */
export interface DailyBar {
  from: string
  to: string
  /** Null draws a gap; a 0 is a measured nothing, a bar of no height. */
  value: number | null
  /** Looks partly logged: drawn as a pattern, and said in words in the table and the tooltip. */
  striped: boolean
  /** The person's own words about the day. */
  note: string | null
  /** Why there is no value, where "nothing logged" would be untrue: an excluded day, today, a week with too few days. */
  absent?: string
  /** Opens without a value or a note: a day whose every entry was excluded one by one. */
  opens?: true
  /** Still to come: in the table and the tooltip only beside a last year's value, where `absent` has to say so. */
  future?: boolean
}

type Props = {
  /** One for every slot of `axis`, oldest first. Memoise it, and `band`, `lastYear` and `axis`: a fresh one rebuilds the chart. */
  bars: DailyBar[]
  /** The usual, shaded behind the bars, or null for none. */
  band: { low: number, high: number } | null
  /** Last year's values under this year's dates (a week by its first day), or null when it is not compared. */
  lastYear: { localDate: string, value: number }[] | null
  axis: PeriodAxis
  format: (value: number) => string
  /** The value axis' own words, where `format`'s are too long for it. */
  formatAxis?: (value: number) => string
  label: string
  height: number
  /** Opens a bar by its first day; null for a chart that opens nothing. */
  onOpen: ((from: string) => void) | null
}

const canOpen = (bar: DailyBar) => bar.value !== null || bar.note !== null || bar.opens === true

const CORNER = 2
/** A last year's value with no neighbour to draw a line to. */
const LONE_DOT = 4
const NONE: string[] = []

/** Diagonal lines in the muted tone on the card's own colour, with an edge: told apart without its colour. */
const stripes = (tokens: ChartTokens) => ({
  color: tokens.surface, borderColor: tokens.muted, borderWidth: 1,
  decal: { symbol: 'rect', color: tokens.muted, dashArrayX: [1, 0], dashArrayY: [1, 5], rotation: -Math.PI / 4 },
})

/** A slot's whole column, unseen: what a pointer opens it by, since a 0 has no bar to hit. */
const column: CustomSeriesRenderItem = (params, api) => {
  if (Number.isNaN(api.value(1))) return null
  const plot = params.coordSys as unknown as { y: number, height: number }
  const [width] = api.size!([1, 0]) as number[]
  const [middle] = api.coord([api.value(0), 0])
  return { type: 'rect', shape: { x: middle! - width! / 2, y: plot.y, width: width!, height: plot.height }, style: { fill: 'transparent' } }
}

/** An amount a day, or a week's average a day, as bars from 0. */
export function DailyBarChart({ bars, band, lastYear, axis, format, formatAxis = format, label, height, onOpen }: Props) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const weekly = bars.some((bar) => bar.to !== bar.from)
  const comparing = lastYear !== null && lastYear.length > 0
  const opens = onOpen !== null

  // One entry per slot, read by the bars, the tooltip, the table and the keyboard alike.
  const slots = useMemo(() => {
    const earlier = new Map((lastYear ?? []).map((day) => [day.localDate, day.value]))
    return bars.map((bar) => ({ ...bar, lastYear: earlier.get(bar.from) ?? null }))
  }, [bars, lastYear])
  const dates = useMemo(() => bars.map((bar) => bar.from), [bars])
  const marks = useMemo(() => dayMarks({
    dates, values: bars.map((bar) => bar.value), excluded: NONE, excludedText: '',
    annotations: bars.flatMap((bar) => (bar.note === null ? [] : [{ date: bar.from, text: bar.note }])),
  }), [bars, dates])

  type Slot = typeof slots[number]
  const valueText = (slot: Slot) => (slot.value === null ? slot.absent ?? t('charts.absence.notLogged') : format(slot.value))
  // "none" and not "nothing logged": last year's partly logged and excluded days are left out as well.
  const lastYearText = (slot: Slot) => (slot.lastYear === null ? t('charts.absence.none') : format(slot.lastYear))
  const words = (slot: Slot) => [slot.striped ? t('charts.bars.partlyLogged') : null, slot.note].filter((said) => said !== null)
  const slotName = (slot: Slot) => (slot.to === slot.from ? formatLocalDate(slot.from, language) : formatLocalDateRange(slot.from, slot.to, language))
  // The table's and the tooltip's first line: a day as every chart prints it.
  const rowName = (slot: Slot) => (weekly ? slotName(slot) : slot.from)
  const listed = (slot: Slot) => slot.future !== true || slot.lastYear !== null

  const tooltipOf = (slot: Slot): string => {
    if (!listed(slot)) return ''
    if (slot.value === null && slot.lastYear === null && slot.note === null && slot.absent === undefined) return ''
    const line = (name: string, value: string) => t('charts.tooltip.line', { label: name, value })
    return [
      rowName(slot), line(label, valueText(slot)), ...words(slot),
      ...(slot.lastYear !== null ? [line(t('charts.columns.lastYear'), lastYearText(slot))] : []),
      ...(opens && canOpen(slot) ? [t('period.tap.tail')] : []),
    ].map(escapeHtml).join('<br/>')
  }

  // A ref rather than `build` dependencies: a caller's formatter is a fresh arrow on every render, and
  // would rebuild the chart each time.
  const wordsRef = useRef({ tooltipOf, formatAxis })
  useLayoutEffect(() => { wordsRef.current = { tooltipOf, formatAxis } })

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const highest = Math.max(0, band?.high ?? 0, ...slots.flatMap((slot) => [slot.value ?? 0, slot.lastYear ?? 0]))
    const print = (value: number) => wordsRef.current.formatAxis(value)
    const striped = stripes(tokens)
    const alone = (index: number) => slots[index - 1]?.lastYear == null && slots[index + 1]?.lastYear == null
    return {
      ...periodAxisMedia(axis),
      // Room for a note's words over the plot.
      grid: base.grid({ top: 22 }),
      tooltip: {
        ...base.tooltip,
        trigger: 'axis' as const,
        // Its lines are wide enough to run off a phone's screen otherwise.
        confine: true,
        formatter: (params) => {
          const p = Array.isArray(params) ? params[0] : params
          if (!p) return ''
          // A mark's dataIndex counts into its own list, never into the slots.
          const slot = slots[p.componentType === 'markLine' ? marks.atDate[p.dataIndex]?.index ?? -1 : p.dataIndex]
          return slot === undefined ? '' : wordsRef.current.tooltipOf(slot)
        },
      },
      xAxis: {
        type: 'category' as const, data: axis.data, ...base.labelledAxis,
        axisLabel: { ...base.axisLabel, interval: (index: number) => axis.shown[index] === true },
      },
      yAxis: {
        type: 'value' as const, splitLine: base.splitLine, ...zeroAxis(highest, height, print),
        // With nothing above 0 the axis still needs a top, which is no amount to print.
        axisLabel: { ...base.axisLabel, formatter: (value: number) => (value > highest && highest === 0 ? '' : print(value)) },
      },
      series: [
        {
          type: 'bar' as const,
          data: slots.map((slot) => ({ value: slot.value, ...(slot.striped && { itemStyle: striped }) })),
          itemStyle: { color: tokens.series, borderRadius: CORNER },
          // An edge, as a usual of a few kcal is under a pixel high; solid, since last year's line is dashed.
          ...(band !== null && { markArea: { silent: true,
            itemStyle: { color: tokens.band, borderColor: tokens.series, borderWidth: 1, opacity: OPACITY.baselineBand },
            data: [[{ yAxis: band.low }, { yAxis: band.high }]] } }),
          ...(marks.atDate.length > 0 && { markLine: { symbol: 'circle', lineStyle: { color: tokens.excluded, type: 'solid' as const },
            label: { distance: 2, color: tokens.muted, fontSize: base.axisLabel.fontSize, formatter: (p: { name: string }) => p.name },
            data: marks.atDate.map((mark) => ({ name: mark.text, xAxis: mark.index })) } }),
        },
        ...(comparing ? [{
          type: 'line' as const, silent: true, symbol: 'circle', symbolSize: LONE_DOT, showAllSymbol: true,
          data: slots.map((slot, index) => ({ value: slot.lastYear, ...(!alone(index) && { symbol: 'none' }) })),
          itemStyle: { color: tokens.muted }, lineStyle: { width: STROKE.sparkline, color: tokens.muted, type: 'dashed' as const },
        }] : []),
        ...(opens ? [{
          type: 'custom' as const, renderItem: column,
          // One for every slot, so that its index is the slot's; null draws no column.
          data: slots.map((slot, index) => (canOpen(slot) ? [index, 0] : [index, null])),
        }] : []),
      ],
    }
    // `language` for the axis' printed amounts, which come through the ref.
  }, [slots, marks, band, comparing, opens, axis, height, language])

  const slotAt = (event: ECElementEvent) => {
    const date = dayPointDate(dates, marks, event)
    return slots.find((slot) => slot.from === date)
  }
  // The same resolver for both, so a phone's control names the bar it opens.
  const { host, style, tap } = useChart(build, height, onOpen === null ? undefined : {
    onClick: (event) => { const slot = slotAt(event); if (slot !== undefined) onOpen(slot.from) },
    describe: (event) => { const slot = slotAt(event); return slot === undefined ? undefined : slotName(slot) },
  })

  // The bar the keyboard stands on, by its date so that it survives a refetch; the newest until it moves.
  const [stoodOn, setStoodOn] = useState<string | null>(null)
  const reachable = opens ? slots.filter(canOpen) : []
  const current = reachable.find((slot) => slot.from === stoodOn) ?? reachable.at(-1)

  // The tooltip is what shows where the keyboard stands.
  const chart = () => (host.current === null ? undefined : echarts.getInstanceByDom(host.current))
  const point = (slot: Slot) => {
    const at = chart()?.convertToPixel({ gridIndex: 0 }, [dates.indexOf(slot.from), 0])
    if (at !== undefined) chart()?.dispatchAction({ type: 'showTip', x: at[0], y: height / 2 })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (by === 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    // Claimed at the ends too, or the page would step its period on the same key (useShortcutKeys).
    event.preventDefault()
    const button = event.currentTarget
    const next = by < 0 ? button.previousElementSibling : button.nextElementSibling
    if (next instanceof HTMLElement) next.focus({ preventScroll: true })
  }

  return (
    <ChartFigure label={label} host={host} style={style} tap={tap}
      tapWords={{ idle: t('period.tap.idleBar'), named: (date) => t('period.tap.named', { date }) }}
      keys={onOpen !== null && reachable.length > 0 && (
        // A button a bar and one tab stop, as GlanceCalendar's days: a screen reader finds them all.
        <div role="group" className="chart-keys" aria-label={label} style={{ height }}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) chart()?.dispatchAction({ type: 'hideTip' }) }}>
          {reachable.map((slot) => (
            <button key={slot.from} type="button" tabIndex={slot === current ? 0 : -1}
              aria-label={[t('charts.tooltip.line', { label: t('period.tap.named', { date: slotName(slot) }), value: valueText(slot) }),
                ...words(slot)].join(ANNOTATION_JOIN)}
              onKeyDown={onKeyDown} onFocus={() => { setStoodOn(slot.from); point(slot) }} onClick={() => onOpen(slot.from)} />
          ))}
        </div>
      )}
      table={{
        columns: [t(weekly ? 'charts.columns.week' : 'charts.columns.date'), label,
          ...(comparing ? [t('charts.columns.lastYear')] : []), t('charts.columns.note')],
        rows: slots.filter(listed).map((slot) => [rowName(slot), valueText(slot), ...(comparing ? [lastYearText(slot)] : []), words(slot).join(ANNOTATION_JOIN)]),
      }} />
  )
}
