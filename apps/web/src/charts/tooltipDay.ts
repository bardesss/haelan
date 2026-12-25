import type { ECElementEvent, EChartsType } from 'echarts'

/**
 * What a press on a chart with an axis tooltip chooses, so that it is the day the tooltip shows.
 *
 * ECharts answers "which day" in two ways. The tooltip takes the one nearest along the axis. A click
 * takes the item under the pointer, and under a finger the closest within 22px in any direction, so
 * between circles a few pixels apart the two name different days, and beside every item only the
 * tooltip moves on.
 */
export type Press = {
  event: ECElementEvent
  /** Where the tooltip has to go to show the chosen one, or null where it already does. */
  tooltipAt: { x: number, y: number } | null
}

/** `cleared`: a day in the plot that opens nothing, which the tooltip can still name, so an earlier choice cannot stand beside it. */
export type Chosen = Press | 'cleared' | null

type Series = { data?: unknown[], silent?: boolean }
type Option = { tooltip?: { trigger?: string }[], xAxis?: { type?: string }[], series?: Series[] }

/** An entry's own value, or its [x, y]. */
const entryOf = (entry: unknown): unknown =>
  (typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as { value?: unknown }).value : entry)
const hasValue = (entry: unknown): boolean => {
  const value = entryOf(entry)
  return Array.isArray(value) ? value[1] != null : value != null
}
const xOf = (entry: unknown): number => {
  const value = entryOf(entry)
  return Array.isArray(value) ? Number(value[0]) : NaN
}

/** The entry of a series nearest to `x`: a slot by its index, a reading by its time. */
function nearestIn(data: unknown[], x: number, slots: boolean): number {
  if (slots) return Math.round(x)
  let best = -1
  data.forEach((entry, index) => {
    if (hasValue(entry) && (best < 0 || Math.abs(xOf(entry) - x) < Math.abs(xOf(data[best]) - x))) best = index
  })
  return best
}

const seriesEvent = (seriesIndex: number, dataIndex: number): ECElementEvent =>
  ({ componentType: 'series', seriesIndex, dataIndex }) as ECElementEvent

/**
 * `hit` is what ECharts found under the pointer, or null. It moves to the tooltip's day when that day
 * has something in the same series. Otherwise it stands, and the tooltip comes to it: a day too narrow
 * to press exactly has to stay within reach. So does a mark, whose day can have nothing else to press.
 *
 * Returns the hit as it is for a chart whose tooltip belongs to the item itself.
 */
export function chooseByTooltip(
  chart: EChartsType, at: { x: number, y: number }, hit: ECElementEvent | null, names: (event: ECElementEvent) => boolean,
): Chosen {
  const stands = hit === null ? null : { event: hit, tooltipAt: null }
  const option = chart.getOption() as Option
  if (option.tooltip?.[0]?.trigger !== 'axis') return stands
  const inPlot = chart.containPixel('grid', [at.x, at.y])
  if (hit === null && !inPlot) return null
  const x = chart.convertFromPixel({ xAxisIndex: 0 }, at.x) as unknown as number
  const slots = option.xAxis?.[0]?.type === 'category'
  const series = option.series ?? []

  if (hit === null) {
    let chosen: { event: ECElementEvent, distance: number } | null = null
    series.forEach(({ data = [], silent }, seriesIndex) => {
      const index = nearestIn(data, x, slots)
      if (!hasValue(data[index])) return
      const event = seriesEvent(seriesIndex, index)
      const distance = slots ? 0 : Math.abs(xOf(data[index]) - x)
      if (silent !== true && names(event) && (chosen === null || distance < chosen.distance)) chosen = { event, distance }
    })
    const found = chosen as { event: ECElementEvent } | null
    return found === null ? 'cleared' : { event: found.event, tooltipAt: null }
  }

  const data = series[hit.seriesIndex ?? -1]?.data ?? []
  const isMark = hit.componentType !== 'series'
  const index = nearestIn(data, x, slots)
  if (!isMark && inPlot && hasValue(data[index])) return { event: { ...hit, dataIndex: index }, tooltipAt: null }

  const own = isMark ? (hit.data as { xAxis?: number } | undefined)?.xAxis : slots ? hit.dataIndex : xOf(data[hit.dataIndex])
  if (own === undefined || Number.isNaN(own)) return stands
  if (inPlot && slots && own === index) return stands
  const value = isMark ? undefined : entryOf(data[hit.dataIndex])
  const height = Array.isArray(value) ? value[1] : value
  const point = chart.convertToPixel('grid', [own, typeof height === 'number' ? height : 0]) as unknown as number[]
  return { event: hit, tooltipAt: { x: point[0]!, y: inPlot ? at.y : point[1]! } }
}
