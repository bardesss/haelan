import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ECElementEvent, EChartsOption } from 'echarts'
import * as echarts from 'echarts/core'
import { useChart } from './useChart.js'
import { chartBase, escapeHtml } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { moveAlongKeys } from './chartKeys.js'
import { valueParts } from '../components/FigureRow.js'
import { useTranslation } from '../i18n/index.js'

export interface PacePoint {
  key: string
  meters: number
  /** Seconds a kilometre, or metres a second. */
  rate: number
  name: string
  time: string
}

type Props = {
  /** Shortest first. Memoise it: a fresh one rebuilds the chart. */
  points: PacePoint[]
  /** Which rate is the faster one; faster is drawn higher either way. */
  faster: 'lower' | 'higher'
  /** A rate with its unit after a no-break space. */
  format: (rate: number) => string
  label: string
  height: number
  onOpen: (key: string) => void
}

const DOT = 14
const WASH = 0.12
const LABEL_ASIDE = 12
/** A round step of the axis: seconds of a pace, or metres a second that make whole or half km/h. */
const STEPS = { lower: [5, 10, 15, 30, 60, 120, 300, 600], higher: [0.5, 1, 2, 5, 10, 20].map((kmh) => kmh / 3.6) }
const MOST_STEPS = 4
/** Beside the outer points, as a share of what lies between them: room for a distance's name. */
const SIDE = 0.07

/** What stands beside the plot: the rates on its left, a little air on its right. */
const LEFT = 44
const RIGHT = 12
const BOTTOM = 28
const LINE = 15
/** A letter's width as a share of its size, on the wide side, and the least air between two names. */
const LETTER = 0.6
const AIR = 8

/** The least chart width at which the names of two neighbouring distances do not meet. */
function widthForNames(names: string[], places: number[], fontSize: number): number {
  const all = (places.at(-1)! - places[0]!) * (1 + 2 * SIDE)
  const plots = names.slice(1).map((name, index) =>
    ((name.length + names[index]!.length) / 2 * LETTER * fontSize + AIR) * all / (places[index + 1]! - places[index]!))
  return Math.ceil(Math.max(0, ...plots)) + LEFT + RIGHT
}

function rateAxis(rates: number[], steps: number[]) {
  const low = Math.min(...rates)
  const high = Math.max(...rates)
  const fit = (step: number) => ({ min: Math.floor(low / step) * step, max: Math.ceil(high / step) * step, interval: step })
  const step = steps.find((each) => (fit(each).max - fit(each).min) / each <= MOST_STEPS + 0.01) ?? steps.at(-1)!
  const { min, max, interval } = fit(step)
  return { min, max: max > min ? max : min + step, interval }
}

/** The fastest times against their distance, by their rate; a point opens its record. */
export function PaceByDistance({ points, faster, format, label, height, onOpen }: Props) {
  const { t, i18n } = useTranslation()
  const language = i18n.language

  // A ref rather than a `build` dependency: a caller's formatter is a fresh arrow on every render.
  const formatRef = useRef(format)
  useLayoutEffect(() => { formatRef.current = format })

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const up = (rate: number) => (faster === 'lower' ? -rate : rate)
    const places = points.map((point) => Math.log10(point.meters))
    // On two lines where one is too narrow for them, a kilometre and a mile most of all.
    const names = (lines: 1 | 2) => {
      const said = new Map(points.map((point, index) => [places[index], `${lines === 2 && index % 2 === 1 ? '\n' : ''}${point.name}`]))
      return {
        grid: base.grid({ left: LEFT, right: RIGHT, top: 34, bottom: BOTTOM + (lines - 1) * LINE }),
        xAxis: { axisLabel: { lineHeight: LINE, formatter: (place: number) => said.get(place) ?? '' } },
      }
    }
    const comesDown = (index: number) => index > 0 && index < points.length - 1 && up(points[index - 1]!.rate) > up(points[index]!.rate)
    const narrow = widthForNames(points.map((point) => point.name), places, base.axisLabel.fontSize) - 1
    const side = (places.at(-1)! - places[0]!) * SIDE
    return {
      tooltip: {
        ...base.tooltip, trigger: 'item' as const, confine: true,
        formatter: (params) => {
          const point = points[(Array.isArray(params) ? params[0] : params)?.dataIndex ?? -1]
          return point === undefined ? '' : [point.name, point.time, formatRef.current(point.rate)].map(escapeHtml).join('<br/>')
        },
      },
      xAxis: {
        type: 'value' as const, min: places[0]! - side, max: places.at(-1)! + side, splitLine: { show: false }, axisTick: { show: false }, axisLine: { ...base.axisLine, onZero: false },
        axisLabel: { ...base.axisLabel, customValues: places },
      },
      yAxis: {
        type: 'value' as const, ...base.hiddenAxis, splitLine: base.splitLine, ...rateAxis(points.map((point) => up(point.rate)), STEPS[faster]),
        axisLabel: { ...base.axisLabel, formatter: (value: number) => valueParts(formatRef.current(up(value))).number.trim() },
      },
      series: [{
        type: 'line' as const, showAllSymbol: true, symbol: 'circle', symbolSize: DOT, clip: false,
        lineStyle: { color: tokens.series, width: 2.5 }, areaStyle: { color: tokens.series, opacity: WASH, origin: 'start' as const },
        itemStyle: { color: tokens.series, borderColor: tokens.surface, borderWidth: 2 },
        label: { show: true, position: 'top' as const, distance: 6, color: tokens.primary, fontWeight: 'bold' as const, fontSize: base.axisLabel.fontSize + 1 },
        // Two alike times on a phone: one printed is better than both unreadable, and the tiles name every one.
        // And a line coming down from the left would cross its own label, so that one stands to the right of it.
        labelLayout: ({ dataIndex }) => ({ hideOverlap: true, dx: comesDown(dataIndex ?? 0) ? LABEL_ASIDE : 0 }),
        data: points.map((point, index) => ({ value: [places[index]!, up(point.rate)], label: { formatter: point.time } })),
      }],
      media: [{ query: { maxWidth: narrow }, option: names(2) }, { option: names(1) }],
    }
    // `language` for the printed rates, which come through the ref.
  }, [points, faster, language])

  const pointAt = (event: ECElementEvent) => (event.componentType === 'series' ? points[event.dataIndex] : undefined)
  const { host, style } = useChart(build, height, {
    direct: true,
    onClick: (event) => { const point = pointAt(event); if (point !== undefined) { setStoodOn(point.key); onOpen(point.key) } },
    describe: (event) => pointAt(event)?.name,
  })

  // The point the keyboard stands on, or was pressed last, which is where the focus comes back to.
  const [stoodOn, setStoodOn] = useState<string | null>(null)
  const current = points.find((point) => point.key === stoodOn) ?? points[0]
  const chart = () => (host.current === null ? undefined : echarts.getInstanceByDom(host.current))

  return (
    <ChartFigure label={label} host={host} style={style} tableToggle={false}
      keys={(
        <div role="group" className="chart-keys" aria-label={label} style={{ height }}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) chart()?.dispatchAction({ type: 'hideTip' }) }}>
          {points.map((point, index) => (
            <button key={point.key} type="button" tabIndex={point === current ? 0 : -1}
              aria-label={t('charts.tooltip.line', { label: point.name, value: point.time })} onKeyDown={moveAlongKeys}
              onFocus={() => { setStoodOn(point.key); chart()?.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: index }) }}
              onClick={() => { setStoodOn(point.key); onOpen(point.key) }} />
          ))}
        </div>
      )}
      table={{
        columns: [t('records.chart.distance'), t('records.chart.time'), t(`activity.workout.page.figures.${faster === 'lower' ? 'pace' : 'speed'}`)],
        rows: points.map((point) => [point.name, point.time, format(point.rate)]),
      }} />
  )
}
