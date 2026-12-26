// The gap echarts keeps between the pointer and a tooltip, on both axes, and the two pixels it adds to the width.
const TOOLTIP_GAP = 20
const TOOLTIP_SLACK = 2

/**
 * Where a tooltip goes, in pixels from the chart's top left. echarts flips a tooltip to the
 * pointer's other side when it runs past the chart's own right edge; on a phone a week's dates or a
 * note are wider than what is left there, so it flipped off the screen's left edge. This is
 * echarts' own placement, moved sideways no further than keeps the whole tooltip on the screen.
 * Above or below it is echarts' side of the pointer while that is on the screen, else the other
 * side, and only when neither has room is it moved over the pointer, its first line kept in sight.
 */
export function onScreenPosition(o: {
  point: readonly [number, number], content: readonly [number, number], view: readonly [number, number]
  chartLeft: number, screenWidth: number, chartTop: number, screenHeight: number
}): [number, number] {
  const [x, y] = o.point
  const [width, height] = o.content
  const left = x + width + TOOLTIP_GAP + TOOLTIP_SLACK > o.view[0] ? x - width - TOOLTIP_GAP : x + TOOLTIP_GAP
  const above = y - height - TOOLTIP_GAP
  const below = y + TOOLTIP_GAP
  const sides = below + height > o.view[1] ? [above, below] : [below, above]
  const top = sides.find((side) => o.chartTop + side >= 0 && o.chartTop + side + height <= o.screenHeight)
    ?? Math.max(0, Math.min(o.chartTop + sides[0]!, o.screenHeight - height)) - o.chartTop
  const onScreen = Math.max(0, Math.min(o.chartLeft + left, o.screenWidth - width))
  return [onScreen - o.chartLeft, top]
}

/** echarts' `tooltip.position`, for every chart (chartBase). */
export function tooltipPosition(point: number | string | (number | string)[], _params: unknown, el: unknown, _rect: unknown,
  size: { contentSize: [number, number], viewSize: [number, number] }): [number, number] {
  const chart = (el as HTMLElement | null)?.parentElement?.getBoundingClientRect()
  return onScreenPosition({
    point: point as [number, number], content: size.contentSize, view: size.viewSize,
    chartLeft: chart?.left ?? 0, screenWidth: document.documentElement.clientWidth,
    chartTop: chart?.top ?? 0, screenHeight: document.documentElement.clientHeight,
  })
}
