import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { ECElementEvent, EChartsOption } from 'echarts'
import * as echarts from 'echarts/core'
import { BarChart, CustomChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts'
import {
  GraphicComponent, GridComponent, MarkAreaComponent, MarkLineComponent,
  MarkPointComponent, TooltipComponent, VisualMapComponent,
} from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { LabelLayout } from 'echarts/features'
import { currentChartTokens, type ChartTokens } from './tokens.js'
import { withMotionPreference } from './base.js'
import { chooseByTooltip } from './tooltipDay.js'
import { useIsPhone } from '../ui/breakpoint.js'

// Registers only what's used, not the echarts barrel, so the bundle stays proportional; add new
// chart types here deliberately.
//
// A series type missing from this list does not throw and does not degrade: echarts logs
// "[ECharts] Series <type> is used but not imported." and draws nothing at all, leaving the grid
// and the axes in place around an empty plot. `ZoneBar` drew `type: 'bar'` for a whole release
// against a list that had no `BarChart` in it, and the workout page's zone chart was an empty box
// the entire time -- with its accessible table listing the zones correctly beside it, which is
// what made it invisible to both the suite and a casual look. `chart-series-registered.test.ts`
// now reads this list against every series type in src/charts, so the next one cannot be silent.
echarts.use([
  // For `labelLayout`, which PaceByDistance hides colliding labels with.
  LabelLayout,
  BarChart, CustomChart, HeatmapChart, LineChart, ScatterChart,
  GraphicComponent, GridComponent, MarkAreaComponent, MarkLineComponent,
  MarkPointComponent, TooltipComponent, VisualMapComponent,
  SVGRenderer,
])

/**
 * What a chart knows about the points it draws: how to act on the one that was clicked, and how
 * to name it.
 *
 * One argument rather than two, because neither half is usable alone. Below the breakpoint a click
 * does not act, so the only way back to the annotate panel is a control that says which point it
 * will open - and a control that cannot name its point is the "enabled but says nothing" case the
 * spec rules out. Taking them together makes a chart that can act but cannot name unrepresentable
 * rather than merely discouraged.
 *
 * What the pairing does NOT make unrepresentable is the opposite shape - a chart that offers a
 * control it cannot act through - and that is the one that shipped. All six charts carrying an
 * OPTIONAL `onPointClick` built this object unconditionally, so `onClick` was a closure over
 * `onPointClick?.(...)` with nothing behind it whenever a page left the prop off. On
 * `/activity/:sessionId` and `/sleep/night/:localDate`, neither of which passes one, the control
 * rendered, armed itself on a tap, said "18:00 annoteren", and did nothing at all when pressed -
 * exactly the "enabled control that does nothing" the spec rules out, arrived at from the other
 * side. A type cannot see whether a caller's own prop is defined at runtime, so the rule lives at
 * the call sites (`onPointClick ? { onClick, describe } : undefined`, on all six) and is pinned by
 * chart-annotate-handlers.test.tsx, which renders each of the six both ways.
 */
export type ChartPointHandlers = {
  /** Opens the annotate panel for this point. Above the breakpoint a click runs it directly. */
  onClick: (event: ECElementEvent) => void
  /**
   * The point in the reader's own words - a formatted date, a time of day - or undefined when the
   * click landed on something that is not a point (an axis, the grid, empty space). Undefined
   * means "not a selection", so the previous one stands, exactly as `onClick` does nothing there.
   * Null is a point that opens nothing (canOpen): the tooltip has moved to it, so the previous
   * selection goes.
   */
  describe: (event: ECElementEvent) => string | null | undefined
  /** One tap acts below the breakpoint as well, with no control beside it: what it opens says all the tooltip does, and more. */
  direct?: true
}

/** The last tapped point and the control that acts on it. Below the breakpoint only. */
export type ChartTap = {
  /** `describe`'s answer for the last tap, or null until a tap has landed on a point. */
  name: string | null
  /** Opens the annotate panel for that point. */
  annotate: () => void
}

export function useChart(
  build: (t: ChartTokens) => EChartsOption,
  height: number,
  point?: ChartPointHandlers,
): { host: RefObject<HTMLDivElement | null>; style: { width: string; height: number }; tap?: ChartTap } {
  const host = useRef<HTMLDivElement>(null)
  // A ref, not a `build`-style dependency: a caller's point handlers are a fresh object of fresh
  // closures every render (they capture whatever local date they should report), and folding it into the
  // effect's own dependency array would dispose and reinitialise the chart on every render for a
  // reason that has nothing to do with what the chart draws, the exact defect chart-lifecycle.test.tsx
  // guards on the build side.
  const pointRef = useRef(point)
  useLayoutEffect(() => { pointRef.current = point })

  // The guard lives here, in the one place that binds the one click handler, rather than in the
  // six chart components that pass a handler to it: a chart should know what it draws and not what
  // a phone is. It is a ref for the same reason the handlers are - the click listener is bound once
  // per chart, inside the effect below, and would otherwise read whatever this was at init.
  const isPhone = useIsPhone()
  const isPhoneRef = useRef(isPhone)
  useLayoutEffect(() => { isPhoneRef.current = isPhone })

  // The tapped point survives in state rather than a ref because the control's own label and
  // disabled state are rendered from it: a ref would record the tap and leave the footer showing
  // "tap a point" over a point that had just been tapped.
  const [tapped, setTapped] = useState<ECElementEvent | null>(null)
  const [tappedName, setTappedName] = useState<string | null>(null)

  useEffect(() => {
    if (!host.current) return
    const element = host.current
    const chart = echarts.init(element, undefined, { renderer: 'svg' })
    // Above the breakpoint a click opens the annotate panel, as it always has. Below it, the same
    // gesture is the only way to read a value at all - touch has no hover, so the tap that shows
    // the tooltip is the tap that would open a modal over it - so the click is remembered instead
    // of run, and ChartFigure's own control is what opens the panel for it.
    //
    // Either way it is the day the tooltip shows (tooltipDay.ts), which is not always the item that
    // ECharts found under the pointer.
    let tooltipTimer: ReturnType<typeof setTimeout> | undefined
    const choose = (hit: ECElementEvent | null, at: { x: number, y: number } | null) => {
      const handlers = pointRef.current
      if (!handlers) return
      const names = (event: ECElementEvent) => typeof handlers.describe(event) === 'string'
      if (hit !== null && handlers.describe(hit) === null) { setTapped(null); setTappedName(null); return }
      // Not a point: the axis, an edge label of the band.
      if (hit !== null && !names(hit)) return
      const chosen = at === null ? (hit === null ? null : { event: hit, tooltipAt: null }) : chooseByTooltip(chart, at, hit, names)
      if (chosen === null) return
      if (chosen === 'cleared') { setTapped(null); setTappedName(null); return }
      const { event, tooltipAt } = chosen
      if (tooltipAt !== null) {
        // After ECharts' own answer to the same click, which puts the tooltip back under the pointer.
        clearTimeout(tooltipTimer)
        tooltipTimer = setTimeout(() => { chart.dispatchAction({ type: 'showTip', ...tooltipAt }) })
      }
      if (!isPhoneRef.current || handlers.direct) { handlers.onClick(event); return }
      setTapped(event)
      setTappedName(handlers.describe(event) ?? null)
    }
    let handled: unknown
    chart.on('click', (event) => {
      const press = event.event as { offsetX?: number, offsetY?: number } | undefined
      handled = press
      choose(event, press?.offsetX === undefined || press.offsetY === undefined ? null : { x: press.offsetX, y: press.offsetY })
    })
    // A tap that found no point still moves the tooltip, so on a phone the control goes with it. The
    // same event as above when a point was found, and that one comes first.
    chart.getZr().on('click', (press) => {
      if (press === handled || !isPhoneRef.current) return
      choose(null, { x: press.offsetX, y: press.offsetY })
    })
    // Read per render rather than once: the preference can change while the page is open, and
    // the next redraw is the first chance to honour it.
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const render = () => chart.setOption(withMotionPreference(build(currentChartTokens()), motion.matches), true)
    render()

    // Two ways the effective theme changes, and a chart that watches only one keeps stale
    // colours until something else happens to redraw it. The attribute covers an explicit
    // choice; the media query covers the reader's system flipping while the page is open, which
    // is the default case now that no theme is pinned in the document.
    const observer = new MutationObserver(render)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const scheme = window.matchMedia('(prefers-color-scheme: light)')
    scheme.addEventListener('change', render)
    motion.addEventListener('change', render)
    // The chart's own container, not the window. A `resize` listener runs *during* the resize
    // event, while the document still carries the layout it is about to leave: crossing the
    // breakpoint upward - a tablet rotating portrait to landscape - every chart measured a
    // `.layout-phone` `.main` that was still full-bleed, because useIsPhone's state change had not
    // re-rendered yet, and then kept that width once the 186px rail came back. Every page scrolled
    // sideways afterwards and only a *further* resize corrected it, which a rotation never sends.
    //
    // A ResizeObserver is delivered after layout, carrying the container's settled size, so it
    // cannot read a mode that is already gone. Deliberately not a timeout: a delay long enough
    // today is a race nobody can see being lost tomorrow.
    const sizeObserver = new ResizeObserver(() => chart.resize())
    sizeObserver.observe(element)

    return () => {
      observer.disconnect()
      sizeObserver.disconnect()
      scheme.removeEventListener('change', render)
      motion.removeEventListener('change', render)
      clearTimeout(tooltipTimer)
      chart.dispose()
    }
  }, [build])

  // A new `build` is new data - a different range, a different metric, a refetch that moved a
  // value - and the point the reader tapped belongs to the data that is gone. React bails out when
  // the value is already null, so a chart that was never tapped pays nothing for this.
  //
  // useLayoutEffect, matching pointRef above rather than the init effect below. A passive effect
  // would leave one painted frame carrying the previous data's `tappedName` while `pointRef` has
  // already been swapped for the new data's resolver, so a tap landing inside that frame would run
  // the new resolver against the old event. Nobody can hit a sub-16ms window on purpose; it is
  // closed here by construction rather than argued away.
  useLayoutEffect(() => {
    setTapped(null)
    setTappedName(null)
  }, [build])

  const annotate = useCallback(() => {
    // pointRef, not the `point` this render closed over, for the same reason the click handler
    // reads it: by the time this runs the chart has re-rendered several times and only the current
    // handler knows the current data. `tapped` is the event, kept as echarts delivered it.
    if (tapped) pointRef.current?.onClick(tapped)
  }, [tapped])

  return {
    host,
    style: { width: '100%', height },
    // Only below the breakpoint, and only for a chart that has points to act on: above it a click
    // still opens the panel, so a second control beside the table toggle would be a second way to
    // do a thing the reader can already do, taking up room in a footer that is not getting wider.
    ...(isPhone && point && !point.direct ? { tap: { name: tappedName, annotate } } : {}),
  }
}
