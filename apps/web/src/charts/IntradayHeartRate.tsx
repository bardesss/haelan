import { useCallback, useMemo } from 'react'
import type { ECElementEvent, EChartsOption } from 'echarts'
import { useChart } from './useChart.js'
import { chartBase, OPACITY, STROKE, SYMBOL, tip } from './base.js'
import type { ChartTokens } from './tokens.js'
import { ChartFigure } from './ChartFigure.js'
import { useTranslation } from '../i18n/index.js'
import { formatMetricValue, formatRecordedClock } from '../format.js'
import type { Translate } from '../format.js'
import type { IntradayPoint, IntradayResult } from '../data/useIntraday.js'
import { useSession } from '../auth/session.js'
import { useSourceNames } from '../data/useSourceNames.js'
import { METRICS } from '@haelan/core/metrics'
import { elapsedInterval, formatElapsed } from './elapsed.js'

// This component's name predates M8c: it was heart-rate-only until the night page reused it for
// spo2 and hrv (NightTraces.tsx), the same three - and only three - metrics
// packages/core/src/derive/metrics.ts's own "Intraday series" comment names as the continuous
// samples a card shows min/mean/max of. `metric` therefore defaults to 'heart_rate' so Dashboard's
// existing caller, which never names one, keeps drawing exactly what it always drew.
//
// A lookup from METRICS[metric].unit to a catalogue key, not the raw unit id interpolated
// directly: 'bpm', 'percent' and 'milliseconds' are METRICS' own internal vocabulary
// (metrics.ts's own doc comment on `unit`), not display text in any language, the same reason
// formatMetricValue takes a metric id and reads precision off the catalogue rather than being
// handed a number the caller already rounded.
const UNIT_LABEL_KEYS: Record<string, string> = {
  bpm: 'charts.units.bpm',
  percent: 'charts.units.percent',
  milliseconds: 'charts.units.milliseconds',
}

/** One zone band: its bpm edges, its name, and the chart token it is shaded in. */
export interface ZoneBand { low: number | null, high: number, label: string, token: keyof ChartTokens }

// Air above and below the readings on a zoned plot, and the step its edges are rounded out to.
const ZONE_AXIS_PAD = 5
const ZONE_AXIS_STEP = 10

/**
 * The y axis a zoned trace is drawn on, and the bands cut to it. The axis is fitted to the
 * readings (and a usual band, when there is one), rounded out to whole tens, rather than stretched
 * to every zone: a run that never left the vigorous zone would otherwise spend half its height on
 * an empty light zone. Null without a reading, when there is nothing to fit.
 */
export function fitZoneBands(
  points: readonly IntradayPoint[],
  bands: readonly ZoneBand[],
  usualBand?: { low: number, high: number },
): { min: number, max: number, bands: { low: number, high: number, label: string, token: keyof ChartTokens }[] } | null {
  const values = points.flatMap((p) => [p.min, p.mean, p.max].filter((v): v is number => v !== null))
  if (usualBand !== undefined) values.push(usualBand.low, usualBand.high)
  if (values.length === 0) return null
  const min = Math.floor((Math.min(...values) - ZONE_AXIS_PAD) / ZONE_AXIS_STEP) * ZONE_AXIS_STEP
  const max = Math.ceil((Math.max(...values) + ZONE_AXIS_PAD) / ZONE_AXIS_STEP) * ZONE_AXIS_STEP
  return {
    min,
    max,
    bands: bands.flatMap((band) => {
      const low = Math.max(band.low ?? min, min)
      const high = Math.min(band.high, max)
      return high > low ? [{ ...band, low, high }] : []
    }),
  }
}

type Props = {
  points: IntradayPoint[]
  // Unread by this component: the chart draws `points` regardless of how they got here. Named and
  // typed to match `IntradayResult` field for field anyway, so a caller wiring this chart to
  // `useIntraday` can spread the query's own result (`{points, reduction}`) onto this component
  // directly, the same object it separately hands `intradayBasis` below to build the card's basis.
  reduction: IntradayResult['reduction']
  label: string
  /**
   * Which catalogue entry `points`' min/mean/max are stored under - read for both the display
   * precision (`formatMetricValue`) and the tooltip/table's unit text. Defaults to 'heart_rate',
   * this component's only metric before NightTraces.tsx became its second caller, so Dashboard's
   * own call site needs no change.
   */
  metric?: string
  // Handed the clicked point's own sourceId, utcMs and n, the three fields a sample scoped target
  // needs (AnnotatePanel.tsx's own AnnotateTarget), rather than a single localDate the way the
  // day_metric charts' onPointClick reports: a click here names one (source, minute) bucket, not
  // a day, and the panel's Correct guard needs n to decide whether that bucket is one stored row.
  onPointClick?: (point: { sourceId: string, utcMs: number, n: number }) => void
  /**
   * Markers at an instant, not shading. A workout's exerciseEvents are the only caller today, and
   * the archive supplies one end of a pause and never the other: 44 PAUSE events across 197
   * measured sessions and zero RESUME, zero AUTO_PAUSE, zero AUTO_RESUME. An interval needs two
   * ends, so a band's right-hand edge would be one this project made up. A tick makes no claim
   * about when the person started again. Since M10a-3 the workout page shades a pause that a later
   * START, RESUME or AUTO_RESUME closes (`spans`, workoutText.ts's pausesOf), draws nothing for the
   * finish sequence's PAUSE that only STOP follows, and marks only a mid-session pause nothing closes.
   *
   * No `label` field: the markLine below draws with `label: { show: false }` (ECharts never
   * renders one) and carries no `name` per entry either, so a caller-supplied label would be
   * computed and then silently dropped. The excluded-point marker this same chart already draws
   * (`markPoint` below) is visual-only for the same reason - a shape at a position, not a caption -
   * and review on this task found the equivalent field on eventMarks was reachable but never read.
   */
  eventMarks?: readonly { atMs: number }[]
  /**
   * The dashboard's form (spec amendment 2026-09-24): a slim line with no axes, gridlines or range
   * band, and no visible "show numbers" control (the table stays for a screen reader). False, the
   * default, is the chart every other page draws, unchanged.
   */
  compact?: boolean
  /**
   * Where the x axis starts, as an instant - the local midnight of the day drawn in compact mode,
   * or a workout's or night's own start in full mode, so a session with one reading ten minutes in
   * still draws an axis the width of the session rather than whatever its samples happen to cover
   * (the bug this prop's full-mode reading fixes: a single reading at 18:10 in a session running
   * 18:00-18:34 used to draw an axis from that reading's own minute to the same clock time the next
   * day). Unset, the axis fits the readings themselves.
   */
  startMs?: number
  /**
   * Where the x axis ends, as an instant - the next local midnight on a finished day in compact
   * mode, or a workout's or night's own end in full mode. Unset, the axis ends at the last reading
   * (compact mode: the day so far; full mode: unchanged from before this prop applied to it).
   */
  endMs?: number
  /**
   * Full mode only: how the axis labels and the tooltip read time. 'elapsed' reads time into the
   * session (`formatElapsed(utcMs - startMs)`) rather than a clock time - a workout's own choice,
   * since a session that crosses midnight should still read 0:00 to 0:34, not 23:58 to 00:32.
   * 'elapsed' without `startMs` falls back to clock labels, the same as the default: there is
   * nothing to measure elapsed time from. Compact mode never shows axis labels or a tooltip, so this
   * has nothing to affect there.
   */
  axis?: 'clock' | 'elapsed'
  /**
   * A shaded y range drawn behind the lines, the same visual device `spans` uses on the x axis
   * (NightTraces.tsx passes the usual range of the night's mean; WorkoutTrace.tsx passes none), and
   * the y axis stretches to keep it on the plot. Unset by default, which draws exactly what the chart drew before
   * this existed. A caller that does pass one must memoise it: like `eventMarks` and `spans` above,
   * this object sits in `build`'s own dependency list, and a fresh `{low, high}` literal on every
   * render would dispose and reinitialise the chart every time (chart-lifecycle.test.tsx's own
   * case for eventMarks, the same failure mode).
   */
  usualBand?: { low: number, high: number }
  /**
   * Intervals shaded behind the trace, each a start and an end the caller has both of: today's
   * workouts on the dashboard, whose sessions carry both ends (unlike `eventMarks` above, which has
   * only one). Empty by default, which draws exactly what the chart drew before this existed.
   */
  spans?: readonly { startMs: number, endMs: number }[]
  /**
   * Heart rate zones as labelled y bands behind the line, full mode only: a workout's four, from
   * the provider's own ceilings (WorkoutThrough.tsx). `low: null` is a zone open below, the light
   * zone, whose floor the provider never states; it runs to the bottom of the plot. With bands the
   * y axis is fitted to the readings and each band is cut to it (fitZoneBands), so a zone the
   * readings never come near is not drawn and no label sits on a band that runs off the plot.
   * Memoise it, for the same reason as `usualBand`.
   */
  zoneBands?: readonly ZoneBand[]
  /**
   * The offset, in minutes, the points were recorded under, when they belong to something already
   * recorded: a finished day (the glance's and the intraday route's `offsetMinutes`), a workout, a
   * night. Every clock time the chart prints - axis labels, the tooltip, the table, the annotate
   * control - is then read under it, so a day lived in Amsterdam still reads 00:00 to 24:00 from
   * Tokyo. One offset for the whole chart, never one per point, so the labels stay in order.
   * Unset or null, clock times are read in the person's effective zone: today, still running.
   */
  offsetMinutes?: number | null
  /**
   * With `offsetMinutes`, the offset clock times are read under from an instant on: a night the
   * clocks changed in, whose two sides each keep their own time. Memoise it, for the same reason as
   * `usualBand`.
   */
  offsetChange?: { atMs: number, offsetMinutes: number } | null
  /**
   * The zone clock times are read in when `offsetMinutes` is unset: a finished day a real zone
   * explains (recordedDayClock), which keeps a daylight saving change's hour. Unset, the person's
   * effective zone.
   */
  timeZone?: string | null
  /**
   * A series of one value a minute rather than readings with a spread: a workout's pace and
   * cadence under its heart rate (WorkoutThrough.tsx), whose points carry the one value as min,
   * mean and max alike, so the band behind the line has no width. The tooltip and the table print
   * that value through `formatValue` (its unit included) under the one `column`, the y axis labels
   * through `formatAxis`; `inverse` turns the axis upside down, for a pace, where a faster minute
   * is a smaller number and should sit higher; `reference` draws one dashed line across at a value,
   * its words at the left (the workout's own average). Unset, the chart is the heart-rate chart it
   * always was. Memoise it, for the same reason as `usualBand`.
   */
  single?: {
    column: string
    formatValue: (value: number) => string
    formatAxis: (value: number) => string
    inverse?: boolean
    reference?: { value: number, label: string }
  }
  /**
   * False leaves the x axis's labels off: a chart stacked over another on the same axis (a
   * workout's heart rate over its pace) lets the lowest one label the time for all of them.
   */
  xLabels?: boolean
  /** Full mode's height in px; 170 unset. */
  height?: number
  /** ChartFigure's own: set, the table is shown by one control for several charts, not this chart's. */
  tableShown?: boolean
  tableId?: string
}

/**
 * One series per source, each ordered by time.
 *
 * readIntraday pivots on source and minute together (packages/core/src/query/intraday.ts), because
 * two devices can report the same minute. Merging them here would invent a reading neither device
 * reported; picking a winner would drop one silently. A one source day takes this same path rather
 * than a shortcut, so the common case and the two device case cannot drift apart.
 */
export function seriesBySource(
  points: readonly IntradayPoint[],
): { sourceId: string, points: IntradayPoint[] }[] {
  const bySource = new Map<string, IntradayPoint[]>()
  for (const point of points) {
    const existing = bySource.get(point.sourceId)
    if (existing === undefined) bySource.set(point.sourceId, [point])
    else existing.push(point)
  }
  return [...bySource.entries()].map(([sourceId, ownPoints]) => ({
    sourceId,
    // The response interleaves sources, so a series taken in arrival order draws a line that
    // doubles back on itself.
    points: [...ownPoints].sort((a, b) => a.utcMs - b.utcMs),
  }))
}

/**
 * The card's basis line for this chart, kept out of the chart itself: `Card` (components/Card.tsx)
 * renders the basis, not the figure it describes, so a chart that tried to render its own would
 * either duplicate that text or fight it for the one `aria-describedby` slot ChartFigure publishes.
 *
 * The two cases say different things on purpose. `downsample.ts`'s own comment on `reduction`
 * spells out why the field is nullable at all: "so a client can tell 400 points that are the whole
 * series from 400 points standing in for 130,000". An object means these `count` points are not the
 * readings, they stand in for `from` of them, thinned down to `to`; null means nothing was thinned
 * and `count` points on the chart are `count` readings, no substitution to disclose. Collapsing the
 * two into one sentence, or treating null as "unknown", would throw away the one fact this field
 * exists to carry.
 */
export function intradayBasis(t: Translate, reduction: IntradayResult['reduction'], count: number): string {
  if (reduction === null) return t('charts.intradayBasis.full', { count })
  return t('charts.intradayBasis.thinned', { from: reduction.from, to: reduction.to })
}

/**
 * A point's time of day, rendered in `timeZone` rather than wherever this code happens to run.
 *
 * Used for the day still running, where a reader wants their OWN zone (`session.effectiveTimezone`:
 * the phone's zone when the person follows it), the same zone usePageControls reads to compute "the
 * person's today, not the browser's". Something already recorded is read under the one offset its
 * caller passes as `offsetMinutes` instead (formatRecordedClock), never a per-point offset, which a
 * point does not carry: readIntraday returns one offset per day, its first reading's. `timeZone`
 * is always passed in explicitly, never defaulted here, so this function cannot quietly fall back
 * to the runtime's own machine zone the way `Intl.DateTimeFormat` does when the option is omitted:
 * the same reason periodLabel.ts pins `timeZone: 'UTC'` on every one of its own formatters rather
 * than leaving it implicit. `hourCycle: 'h23'` for the same reason: 'en' has no region attached
 * here to imply a clock convention, and Node's ICU data defaults a bare 'en' to a 12 hour clock
 * (confirmed by this file's own now-fixed test, which read "08:00 PM" before this was added), which
 * every other clock rendered by this app (formatClock, OverrideList's own timeStyle) already avoids.
 */
function timeOfDay(utcMs: number, timeZone: string, language: string): string {
  return new Date(utcMs).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
}

// A module-level constant, not an inline `[]` default: a fresh array literal is a new reference on
// every render, and `build`'s useCallback below lists `eventMarks` in its own dependency array, so
// a caller that never passes eventMarks (Dashboard's IntradayHeartRate, still the common case)
// would otherwise see that dependency change on every render, disposing and reinitialising the
// chart each time - exactly the defect chart-lifecycle.test.tsx's Day-tab case exists to catch,
// caused here the same way useSourceNames' own nameOf memo comment describes for a different prop.
const NO_EVENT_MARKS: readonly { atMs: number }[] = []
// The same device for `spans`, for the same reason.
const NO_SPANS: readonly { startMs: number, endMs: number }[] = []

// The compact form's height: a slim trace under its label, the approved mockup's 80-90px.
const COMPACT_HEIGHT = 84
// A source's only reading, drawn as a dot this wide: a line through one point paints nothing.
const LONE_DOT = 6

const LINE_TYPES = ['solid', 'dashed', 'dotted'] as const

export function IntradayHeartRate({
  points, label, metric = 'heart_rate', onPointClick, eventMarks = NO_EVENT_MARKS,
  compact = false, startMs, endMs, spans = NO_SPANS, offsetMinutes = null, offsetChange = null, timeZone,
  axis = 'clock', usualBand, zoneBands, single, xLabels = true, height = 170, tableShown, tableId,
}: Props) {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const { namesOf } = useSourceNames()
  // UTC while /api/auth/me is still pending (this component's first render, always, since the
  // session query starts unresolved) or has failed, rather than throwing: every point already has
  // a real instant regardless of whether the reader's own zone is known yet, and UTC is a real,
  // statable zone to show it in meanwhile, not a guess the way the runtime's own machine zone would
  // be (timeOfDay's own comment on why that guess is never used here, loaded or not).
  const timezone = timeZone ?? session.data?.effectiveTimezone ?? 'UTC'
  const clock = useCallback((utcMs: number) => offsetMinutes === null
    ? timeOfDay(utcMs, timezone, i18n.language)
    : formatRecordedClock(utcMs, offsetChange !== null && utcMs >= offsetChange.atMs ? offsetChange.offsetMinutes : offsetMinutes),
  [offsetMinutes, offsetChange, timezone, i18n.language])

  // The axis labels' and the tooltip's shared reading of time, so a workout's tooltip never says a
  // clock time while its axis says elapsed (or the reverse). Falls back to `clock` whenever
  // `axis` is left at its default, or when 'elapsed' is asked for without a `startMs` to measure
  // from - there is no session start to read time into.
  const tick = useCallback((utcMs: number) => axis === 'elapsed' && startMs !== undefined
    ? formatElapsed(utcMs - startMs)
    : clock(utcMs), [axis, startMs, clock])

  // Read once per render, not per formatMetricValue call: METRICS[metric] is the same lookup
  // formatMetricValue itself does internally for precision, and translating a unit key is not free
  // enough to repeat six times over. The `?? ''` fallback is unreachable for the three metrics this
  // component is actually asked to draw (heart_rate, spo2, hrv, all present in UNIT_LABEL_KEYS via
  // METRICS' own unit field), and it does not stand in as a guard for some fourth, unrecognised
  // metric either: formatMetricValue throws for any metric absent from METRICS (its own doc
  // comment explains why), and this component's own `rows` a few dozen lines below calls it once
  // per point in the same render, with no gate of its own. Whenever `points` is non-empty, a metric
  // unrecognised enough to actually need this fallback would already have thrown building that
  // table before "no unit" was ever the answer a reader saw; when `points` is empty there is no
  // table cell, and hence no reader, for the fallback's answer to reach either. Left as `?? ''`
  // rather than removed anyway, because an object index returning undefined is not something the
  // type checker can see is dead the way it can see formatMetricValue's own throw.
  const unitKey = UNIT_LABEL_KEYS[METRICS[metric]?.unit ?? '']
  const unit = unitKey ? t(unitKey) : ''

  const series = useMemo(() => seriesBySource(points), [points])
  const nameOf = useMemo(() => namesOf(series.map((s) => s.sourceId)), [namesOf, series])

  /**
   * Keyed by the series index of each source's mean line, not by its name.
   *
   * Three series per source in the order built below, mean last, so source i's mean line is
   * series 3i+2. The lookup used to key on `seriesName` and match the bare source id, which was
   * only safe while a series was named by its id: a name is a label, two sources can share one
   * (one person's alias can equal another source's provider name), and a tooltip that resolves a
   * hovered point by label would then report the wrong source's readings. An index cannot
   * collide.
   */
  const pointsBySeriesIndex = useMemo(
    () => new Map(series.map((s, i) => [i * 3 + 2, s.points])),
    [series],
  )

  // The excluded subset of each source's own points, keyed the same way and for the same reason
  // as pointsBySeriesIndex above: a click on the excluded marker itself reports the mean series'
  // own index but a dataIndex counting into that marker's own markPoint.data array, not into
  // `points`, so resolving it needs this second lookup rather than the first one indexed
  // differently (the same split Sparkline/HeartRateRange draw between a series click and an
  // overlay click, in base.ts's own dayMarks/markClickDate).
  const excludedBySeriesIndex = useMemo(
    () => new Map(series.map((s, i) => [i * 3 + 2, s.points.filter((p) => p.excluded)])),
    [series],
  )

  // The newest reading, where the compact axis ends unless the caller names an end (a finished
  // day's next midnight): the day so far, and not a moment past it.
  const lastReadingMs = useMemo(() => points.reduce<number | null>((last, p) => (last === null || p.utcMs > last ? p.utcMs : last), null), [points])
  const lastMs = endMs ?? lastReadingMs

  // Full mode on an elapsed axis draws on a value axis over time into the session, not on a time
  // axis: a time axis puts its ticks on clock boundaries, so a run started at 18:02 read 3:00,
  // 8:00, 13:00 (M10a-1's final review). Every x the chart places - readings, pause marks, pause
  // shading, the excluded marker - goes through `x`, so they all sit on the one axis. The tooltip,
  // the table and the annotate control still read each point's own instant through `tick`.
  const elapsedFrom = !compact && axis === 'elapsed' && startMs !== undefined ? startMs : null
  const x = useCallback((utcMs: number) => (elapsedFrom === null ? utcMs : utcMs - elapsedFrom), [elapsedFrom])

  const zoned = useMemo(
    () => (compact || zoneBands === undefined || zoneBands.length === 0 ? null : fitZoneBands(points, zoneBands, usualBand)),
    [compact, zoneBands, points, usualBand],
  )

  const build = useCallback((tokens: ChartTokens): EChartsOption => {
    const base = chartBase(tokens)
    const elapsedSpan = elapsedFrom === null || lastMs === null ? null : lastMs - elapsedFrom
    const interval = elapsedSpan === null ? null : elapsedInterval(elapsedSpan)
    // Three colours that stand out from the card and from each other however the reader sees colour
    // (accessibility.test.ts measures them). There is no fourth, so further sources get a dash.
    const colors = [tokens.series, tokens.seriesAlt, tokens.balanceUnder]
    const styleOf = (index: number) => ({
      color: colors[index % colors.length]!,
      type: LINE_TYPES[Math.floor(index / colors.length) % LINE_TYPES.length]!,
    })
    return {
      // Without its time labels a stacked chart keeps no room for them, so the row under it sits
      // close, as the approved mockup stacks them.
      grid: compact ? { left: 0, right: 0, top: 4, bottom: 4 } : base.grid({ top: 18, ...(!xLabels && { bottom: 6 }) }),
      tooltip: {
        ...base.tooltip,
        trigger: 'axis' as const,
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params]
          const lines = list
            // Only a source's mean line has anything to report: the min and range series exist to
            // draw the band and carry no readings of their own.
            .filter((p): p is typeof p & { seriesIndex: number, dataIndex: number } =>
              typeof p.seriesIndex === 'number' && pointsBySeriesIndex.has(p.seriesIndex))
            .map((p) => {
              const point = pointsBySeriesIndex.get(p.seriesIndex)![p.dataIndex]
              if (!point) return ''
              if (single !== undefined) return point.mean === null ? '' : tip`${tick(point.utcMs)}<br/>${single.formatValue(point.mean)}`
              const mean = formatMetricValue(point.mean, metric, i18n.language, '')
              const min = formatMetricValue(point.min, metric, i18n.language, '')
              const max = formatMetricValue(point.max, metric, i18n.language, '')
              // The key of a legend (.detail-legend-key), round for a line, or a piece of a dashed one.
              const { color, type } = styleOf((p.seriesIndex - 2) / 3)
              const mark = series.length < 2 ? '' : type === 'solid'
                ? tip`<span class="detail-legend-key" aria-hidden="true" style="display:inline-block;margin-right:6px;border-radius:50%;background:${color}"></span>`
                : tip`<span aria-hidden="true" style="display:inline-block;margin-right:6px;width:16px;vertical-align:middle;border-top:2px ${type} ${color}"></span>`
              const head = mark + tip`${tick(point.utcMs)} ${nameOf(point.sourceId)}`
              // One line for several sources, so the tooltip of five still fits on a phone.
              if (min !== max && series.length > 1) return head + tip`<br/>${t('charts.hrTooltip.meanAndRange', { value: mean, min, max, unit })}`
              return head + tip`<br/>${t('charts.hrTooltip.mean', { value: mean, unit })}`
                + (min === max ? '' : tip`<br/>${t('charts.hrTooltip.range', { min, max, unit })}`)
            })
            .filter((line) => line !== '')
          return lines.join('<br/><br/>')
        },
      },
      xAxis: compact
        ? { type: 'time' as const, show: false,
            ...(startMs !== undefined && { min: startMs }), ...(lastMs !== null && { max: lastMs }) }
        : elapsedFrom !== null
          ? {
              // Time into the session, from 0:00 to its end, ticked every whole `interval`. The end
              // is labelled only when it is itself a whole step, so 34:00 never crowds 30:00.
              type: 'value' as const,
              min: 0,
              ...(endMs !== undefined && { max: endMs - elapsedFrom }),
              ...(interval !== null && { interval }),
              axisLabel: {
                ...base.axisLabel,
                show: xLabels,
                formatter: (value: number) => formatElapsed(value),
                showMaxLabel: interval !== null && elapsedSpan !== null && elapsedSpan % interval === 0,
              },
              axisLine: base.labelledAxis.axisLine,
              // A value axis, unlike a time one, draws a gridline at every tick by default and in
              // echarts' own grey: the app's soft split line instead, the one the y axis uses.
              splitLine: base.splitLine,
            }
          : {
            type: 'time' as const,
            // Bounds the axis to the session or night itself, not just whatever `points` happen to
            // cover: a single reading ten minutes into a 34 minute session used to draw an axis
            // spanning that minute to the same clock time the next day. `max` stays tied to `endMs`
            // specifically (not `lastMs`, which falls back to the last reading) so a full-mode
            // caller that passes neither, like HeartRateCard, still gets an axis fit to its data,
            // unchanged from before this existed.
            ...(startMs !== undefined && { min: startMs }),
            ...(lastMs !== null && endMs !== undefined && { max: lastMs }),
            axisLabel: { ...base.axisLabel, show: xLabels, formatter: (value: number) => tick(value) },
            axisLine: base.labelledAxis.axisLine,
          },
      // Either form reaches both ends of the usual band as well as the readings: scaled to the
      // readings alone, a night that sat wholly above or below its usual drew the band off the plot
      // (M10a-1's final review). ECharts hands each bound the data's own extent. Without a band,
      // both forms are exactly what they were before this existed.
      yAxis: {
        ...(compact
          ? { type: 'value' as const, scale: true, show: false }
          : { type: 'value' as const, scale: true, splitLine: base.splitLine, axisLabel: base.axisLabel }),
        ...(!compact && single !== undefined && {
          // A slim row under the heart rate: two steps (three labels), as the approved mockup
          // draws it, where echarts' default five crowded a 120px row into overlapping labels.
          splitNumber: 2,
          axisLabel: { ...base.axisLabel, formatter: (value: number) => single.formatAxis(value) },
          inverse: single.inverse === true,
        }),
        ...(usualBand !== undefined && zoned === null && {
          min: (extent: { min: number }) => Math.min(extent.min, usualBand.low),
          max: (extent: { max: number }) => Math.max(extent.max, usualBand.high),
        }),
        // Zoned: fixed bounds, the ones the bands were cut to (fitZoneBands), usual band included.
        ...(zoned !== null && { min: zoned.min, max: zoned.max }),
      },
      series: [...series.flatMap(({ sourceId, points: ownPoints }, index) => {
        const { color, type } = styleOf(index)
        const label = nameOf(sourceId)
        const lone = ownPoints.filter((p) => p.mean !== null).length === 1
        // The stack key stays the id. It is not a label: it is what keeps two sources' bands from
        // being drawn on top of each other, and two sources can share a label.
        return [
          { name: `${label} min`, type: 'line' as const,
            data: ownPoints.map((p) => [x(p.utcMs), p.min]),
            symbol: 'none' as const, connectNulls: false, lineStyle: { opacity: 0 },
            stack: `range-${sourceId}`, areaStyle: { opacity: 0 } },
          { name: `${label} range`, type: 'line' as const,
            data: ownPoints.map((p) => [x(p.utcMs), p.max !== null && p.min !== null ? p.max - p.min : null]),
            symbol: 'none' as const, connectNulls: false, lineStyle: { opacity: 0 },
            // Compact draws the line alone: the band stays in the series (the lookups above count
            // three per source) but paints nothing, and its min and max stay in the table.
            stack: `range-${sourceId}`, areaStyle: { color: tokens.stageLight, opacity: compact ? 0 : OPACITY.rangeBand } },
          { name: label, type: 'line' as const,
            data: ownPoints.map((p) => [x(p.utcMs), p.mean]),
            showSymbol: lone, connectNulls: false,
            ...(lone && { symbol: 'circle', symbolSize: LONE_DOT }),
            itemStyle: { color },
            lineStyle: { width: compact ? STROKE.sparkline : STROKE.series, color, type },
            // Same marker Sparkline and HeartRateRange draw over an excluded value (SYMBOL.excluded,
            // tokens.excluded): unlike their day scoped exclusion, a sample scoped one does not
            // remove the point from readIntraday's own aggregation (readIntraday's own comment on
            // `excluded` says why: the reading is still folded into min/mean/max), so the point is
            // always still here to anchor a marker on, never moved to a by-position mark the way
            // dayMarks moves a day with no value left.
            markPoint: { symbolSize: SYMBOL.excluded, itemStyle: { color: tokens.excluded },
              data: ownPoints.filter((p) => p.excluded).map((p) => ({
                name: 'excluded', coord: [x(p.utcMs), p.mean ?? p.max ?? p.min ?? 0],
              })) } },
        ]
      }),
        // Appended last on purpose: pointsBySeriesIndex and excludedBySeriesIndex above key a
        // source's mean line as series 3i+2, counting from the front, so a series added at the end
        // cannot shift either lookup. A series added anywhere before them would.
        ...(eventMarks.length === 0 ? [] : [{
          name: t('activity.workout.trace.events'),
          type: 'line' as const,
          data: [],
          markLine: {
            symbol: 'none' as const,
            silent: true,
            label: { show: false },
            lineStyle: { color: tokens.axis, type: 'dashed' as const },
            data: eventMarks.map((mark) => ({ xAxis: x(mark.atMs) })),
          },
        }]),
        // Last for the same reason as the events series above. A markArea per span, unbounded on
        // y, in the baseline band's colour: the shaded interval the charts already use for "this
        // stretch is set apart", behind the trace rather than over it.
        ...(spans.length === 0 ? [] : [{
          type: 'line' as const,
          // Below the line series' default z of 2, so the shading sits behind the trace although
          // this series is appended after it.
          z: 1,
          data: [],
          markArea: {
            silent: true,
            itemStyle: { color: tokens.band, opacity: OPACITY.baselineBand },
            data: spans.map((span) => [{ xAxis: x(span.startMs) }, { xAxis: x(span.endMs) }] as [{ xAxis: number }, { xAxis: number }]),
          },
        }]),
        // Last of all, for the same series-index-stability reason as the events and spans series
        // above: pointsBySeriesIndex and excludedBySeriesIndex count from the front (3i+2), so
        // nothing appended after them can shift either lookup.
        ...(usualBand === undefined ? [] : [{
          type: 'line' as const,
          // Behind both the trace (z 2) and the spans shading (z 1): the usual range is context for
          // the reading, not something that should sit on top of a span that already marks a
          // stretch as set apart.
          z: 0,
          data: [],
          markArea: {
            silent: true,
            itemStyle: { color: tokens.band, opacity: OPACITY.baselineBand },
            data: [[{ yAxis: usualBand.low }, { yAxis: usualBand.high }] as [{ yAxis: number }, { yAxis: number }]],
          },
        }]),
        // The zones, appended after everything for the same index-stability reason, and at the
        // same z as the usual band: context behind the reading. Each band in its own zone token,
        // faint, with its name at its left edge in the muted text colour.
        ...(zoned === null || zoned.bands.length === 0 ? [] : [{
          id: 'zones',
          type: 'line' as const,
          z: 0,
          data: [],
          markArea: {
            silent: true,
            label: { show: true, position: 'insideLeft' as const, color: tokens.muted, fontSize: base.axisLabel.fontSize },
            data: zoned.bands.map((band) => [
              { name: band.label, yAxis: band.low, itemStyle: { color: tokens[band.token], opacity: OPACITY.zoneBand } },
              { yAxis: band.high },
            ] as [{ name: string, yAxis: number, itemStyle: { color: string, opacity: number } }, { yAxis: number }]),
          },
        }]),
        // A single series' reference, last for the same index-stability reason: a dashed line
        // across the plot at the value, its words over its left end.
        ...(single?.reference === undefined ? [] : [{
          id: 'reference',
          type: 'line' as const,
          data: [],
          markLine: {
            symbol: 'none' as const,
            silent: true,
            lineStyle: { color: tokens.axis, type: 'dashed' as const },
            label: { show: true, position: 'insideStartTop' as const, color: tokens.muted, fontSize: base.axisLabel.fontSize, formatter: single.reference.label },
            data: [{ yAxis: single.reference.value }],
          },
        }]),
      ],
    }
  }, [series, pointsBySeriesIndex, tick, t, i18n.language, nameOf, eventMarks, metric, unit, compact, startMs, endMs, lastMs, spans, axis, usualBand, zoned, elapsedFrom, x, single, xLabels])

  // Shared by onClick and describe below, so the annotate control acts on precisely the point a
  // click would have opened rather than on a second reading of the same event.
  const pointAt = useCallback((event: ECElementEvent) => {
    const seriesIndex = event.seriesIndex
    if (seriesIndex === undefined) return undefined
    return event.componentType === 'markPoint'
      ? excludedBySeriesIndex.get(seriesIndex)?.[event.dataIndex]
      : pointsBySeriesIndex.get(seriesIndex)?.[event.dataIndex]
  }, [pointsBySeriesIndex, excludedBySeriesIndex])

  const onClick = useCallback((event: ECElementEvent) => {
    const point = pointAt(event)
    if (point !== undefined) onPointClick?.({ sourceId: point.sourceId, utcMs: point.utcMs, n: point.n })
  }, [pointAt, onPointClick])

  // A time of day rather than a date: this chart draws one day, and the point a reader tapped is a
  // minute inside it. The source is left out on purpose - two sources reporting the same minute
  // are two points, but the panel this opens is about the reading, and the card already names
  // which sources it drew. Reads `tick`, not `clock`, for the same reason the axis labels and the
  // tooltip do: a workout's announce must say what its axis says (elapsed), not a clock time it
  // draws nowhere else on the chart.
  const describe = useCallback((event: ECElementEvent) => {
    const point = pointAt(event)
    return point === undefined ? undefined : tick(point.utcMs)
  }, [pointAt, tick])

  // Conditional on the caller having somewhere to send a click, not unconditional: `onClick`
  // above bottoms out in `onPointClick?.(...)`, so handing useChart a pair it can never act on
  // renders an annotate control that names a point and then does nothing when pressed. See
  // useChart's ChartPointHandlers doc comment; chart-annotate-handlers.test.tsx pins it.
  const { host, style, tap } = useChart(build, compact ? COMPACT_HEIGHT : height, onPointClick ? { onClick, describe } : undefined)
  const absent = t('charts.absence.noReading')
  return (
    <ChartFigure label={label} host={host} style={style} tap={tap} tableToggle={!compact} tableShown={tableShown} tableId={tableId}
      table={single !== undefined ? {
        columns: [t('charts.columns.time'), single.column],
        rows: points.map((p) => [tick(p.utcMs), p.mean === null ? absent : single.formatValue(p.mean)]),
      } : {
        columns: [
          t('charts.columns.time'), t('charts.columns.source'),
          { name: t('charts.columns.minimum'), short: t('charts.columns.minimumShort') },
          { name: t('charts.columns.mean'), short: t('charts.columns.meanShort') },
          { name: t('charts.columns.maximum'), short: t('charts.columns.maximumShort') },
          t('charts.columns.note'),
        ],
        // The note column carries only "excluded", never a reason: unlike a day_metric exclusion
        // (whose reason reaches this chart's own annotations prop on the day_metric charts), a
        // sample override's reason lives with the row itself, on the corrections list
        // (Settings' own OverrideList), not threaded through readIntraday onto each point.
        //
        // The time cell reads `tick`, not `clock`: this table is the only way the data reaches a
        // screen-reader user (ChartFigure's own sr-only table), so on a workout (axis='elapsed') it
        // must read the same elapsed time the visible axis and tooltip do, not a clock time drawn
        // nowhere else on the chart. Fix round 1 review finding.
        rows: points.map((p) => [
          tick(p.utcMs),
          nameOf(p.sourceId),
          formatMetricValue(p.min, metric, i18n.language, absent),
          formatMetricValue(p.mean, metric, i18n.language, absent),
          formatMetricValue(p.max, metric, i18n.language, absent),
          p.excluded ? t('charts.absence.excluded') : '',
        ]),
      }} />
  )
}
