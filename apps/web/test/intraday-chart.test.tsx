// @vitest-environment happy-dom
//
// happy-dom, not the default node environment: the option-capture tests below need a real mount
// (createRoot + act) so useChart's own useEffect actually runs and calls echarts.init, the same
// reason spo2-range.test.tsx and chart-marks.test.tsx give for their own files. The existing
// renderToStaticMarkup tests above run no effects and so never touch echarts at all regardless of
// which environment the file runs under.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { EChartsOption } from 'echarts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { IntradayHeartRate, intradayBasis, seriesBySource } from '../src/charts/IntradayHeartRate.js'
import type { IntradayPoint } from '../src/data/useIntraday.js'
import type { Translate } from '../src/format.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { I18nProvider } from '../src/i18n/index.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { sourceNamesKey } from '../src/data/useSourceNames.js'
import type { NamedSource } from '../src/data/useSourceNames.js'

// happy-dom applies no stylesheet, so echarts.init's effect throws "missing chart token" without
// this, the same reason spo2-range.test.tsx and chart-marks.test.tsx set them. Needed even though
// echarts.init itself is mocked below: build(currentChartTokens()) still runs before the mocked
// setOption ever sees its argument.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

/**
 * Sets custom properties for one test and hands back what undoes it: each property restored to
 * the value it had before (the file-level stub's, when it set one), or removed when it had none,
 * so a later test never inherits a value this one invented.
 */
function overrideVars(values: Record<string, string>): () => void {
  const style = document.documentElement.style
  const before = Object.keys(values).map((variable) => [variable, style.getPropertyValue(variable)] as const)
  for (const [variable, value] of Object.entries(values)) style.setProperty(variable, value)
  return () => {
    for (const [variable, value] of before) {
      if (value === '') style.removeProperty(variable)
      else style.setProperty(variable, value)
    }
  }
}

/**
 * Stands in for the real echarts instance useChart.ts creates, the same stub spo2-range.test.tsx
 * and chart-marks.test.tsx use for their own wiring tests, so `setOption`'s own argument (the
 * option this chart actually built) can be captured without a real canvas.
 */
function chartStub() {
  return { on: vi.fn(), setOption: vi.fn(), dispose: vi.fn(), resize: vi.fn(), getZr: () => ({ on: vi.fn() }) }
}
type ChartStub = ReturnType<typeof chartStub>
const chartStubs: ChartStub[] = []

vi.mock('echarts/core', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    init: () => {
      const stub = chartStub()
      chartStubs.push(stub)
      return stub
    },
  }
})

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  chartStubs.length = 0
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
})

/**
 * Mounts IntradayHeartRate inside a QueryClientProvider whose client has the session and
 * sourceNamesKey('p1') seeded (the latter with `namedSources`, mirroring how control-row.test.tsx
 * seeds the same query so an unmocked fetch never runs in this environment), and returns the
 * ECharts option the mount actually built.
 *
 * `eventMarks` defaults to none: every existing caller of this helper wants the plain per-source
 * option, and only the series-order test below needs the appended events series at all.
 *
 * `metric` defaults to unset, matching every existing caller of this helper - Dashboard's own
 * heart_rate call site - so the component falls back to its own default; NightTraces.tsx's
 * spo2/hrv cards are the only reason this parameter exists at all (the "metric-specific
 * formatting" tests below).
 */
/** One source. This file asserts series names and tooltips, nothing about activity. */
const namedSource = (): NamedSource => ({
  id: 'src-hex-id', externalId: 'x', displayName: 'Pixel Watch 4', alias: 'My watch',
  name: 'My watch', kind: 'device', createdAtMs: 0,
})

function optionForPoints(
  points: IntradayPoint[],
  namedSources: NamedSource[],
  eventMarks: readonly { atMs: number }[] = [],
  metric?: string,
): EChartsOption {
  const session: Session = {
    personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'UTC', effectiveTimezone: 'UTC', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
    sleepTargetMinutes: 480,
    sleepUseBaseline: true,
    quickLogEnabled: true,
    connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), session)
  client.setQueryData(sourceNamesKey('p1'), { items: namedSources })
  act(() => {
    root!.render(
      <I18nProvider lng="en">
        <QueryClientProvider client={client}>
          <IntradayHeartRate points={points} reduction={null} label="Heart rate"
            eventMarks={eventMarks} metric={metric} />
        </QueryClientProvider>
      </I18nProvider>,
    )
  })
  const stub = chartStubs.at(-1)!
  return stub.setOption.mock.calls[0]![0] as EChartsOption
}

/**
 * Task 9's own helper, alongside optionForPoints rather than folded into it: this one takes the
 * session/night-bounding props (`startMs`, `endMs`, `axis`, `usualBand`) that no other test in this
 * file needs, and optionForPoints' own positional parameters (`eventMarks`, `metric`) are already
 * order-sensitive enough without adding four more. Session and query-client wiring copied from
 * optionForPoints on purpose - the two are independent mounts, not a shared fixture, so a change to
 * one's session shape cannot silently affect the other's assertions.
 */
function optionFor(props: {
  points: IntradayPoint[]
  startMs?: number
  endMs?: number
  axis?: 'clock' | 'elapsed'
  usualBand?: { low: number, high: number }
  compact?: boolean
  zoneBands?: readonly { low: number | null, high: number, label: string, token: 'stageRem' | 'stageLight' | 'stageAwake' | 'negative' }[]
  spans?: readonly { startMs: number, endMs: number }[]
  eventMarks?: readonly { atMs: number }[]
}): EChartsOption {
  const session: Session = {
    personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'UTC', effectiveTimezone: 'UTC', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
    sleepTargetMinutes: 480,
    sleepUseBaseline: true,
    quickLogEnabled: true,
    connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), session)
  client.setQueryData(sourceNamesKey('p1'), { items: [] })
  act(() => {
    root!.render(
      <I18nProvider lng="en">
        <QueryClientProvider client={client}>
          <IntradayHeartRate points={props.points} reduction={null} label="Heart rate"
            startMs={props.startMs} endMs={props.endMs} axis={props.axis} usualBand={props.usualBand} compact={props.compact}
            zoneBands={props.zoneBands} spans={props.spans} eventMarks={props.eventMarks} />
        </QueryClientProvider>
      </I18nProvider>,
    )
  })
  const stub = chartStubs.at(-1)!
  return stub.setOption.mock.calls[0]![0] as EChartsOption
}

const at = (utcMs: number, sourceId: string, mean: number): IntradayPoint =>
  ({ sourceId, utcMs, min: mean - 5, mean, max: mean + 5, n: 1, excluded: false })

describe('seriesBySource', () => {
  // readIntraday pivots on source and minute together, because two devices can report the same
  // minute. A day with two devices must draw two lines: averaging them would invent a reading
  // neither device reported, and picking one would silently drop the other.
  it('splits a two source day into one series per source, keeping every point', () => {
    const points = [
      at(0, 'watch', 60), at(60000, 'watch', 62),
      at(0, 'phone', 70), at(60000, 'phone', 71),
    ]
    const series = seriesBySource(points)
    expect(series).toHaveLength(2)
    expect(series.flatMap((s) => s.points)).toHaveLength(4)
    const watch = series.find((s) => s.sourceId === 'watch')
    expect(watch?.points.map((p) => p.mean)).toEqual([60, 62])
  })

  // The single source case goes through the same code rather than a shortcut, so the two cases
  // cannot diverge.
  it('gives a one source day one series rather than a bare list', () => {
    const series = seriesBySource([at(0, 'watch', 60), at(60000, 'watch', 62)])
    expect(series).toHaveLength(1)
    expect(series[0]!.sourceId).toBe('watch')
  })

  // Points arrive ordered by minute per source, but the two sources interleave in the response.
  // A series whose points are out of order draws a line that doubles back on itself.
  it('keeps each series ordered by time when the sources interleave', () => {
    const points = [
      at(0, 'watch', 60), at(0, 'phone', 70),
      at(120000, 'watch', 64), at(60000, 'phone', 71), at(60000, 'watch', 62),
    ]
    const watch = seriesBySource(points).find((s) => s.sourceId === 'watch')!
    expect(watch.points.map((p) => p.utcMs)).toEqual([0, 60000, 120000])
  })

  it('answers an empty list for a day with no points, rather than one empty series', () => {
    expect(seriesBySource([])).toEqual([])
  })
})

// A stub, not a real i18n instance:
// intradayBasis only needs something call-shaped like `t`, and pinning one language's prose here
// would test a translator's wording rather than what intradayBasis itself decided to ask for.
function stubT(): { t: Translate, calls: [string, Record<string, unknown> | undefined][] } {
  const calls: [string, Record<string, unknown> | undefined][] = []
  const t: Translate = (key: string, options?: Record<string, unknown>) => {
    calls.push([key, options])
    return `t(${key})`
  }
  return { t, calls }
}

describe('intradayBasis', () => {
  // downsample.ts's own comment: reduction is null "so a client can tell 400 points that are the
  // whole series from 400 points standing in for 130,000". An object here is the other half of
  // that distinction: these points stand in for more than what is drawn, and the card has to say
  // how many samples were thinned and to what, not just that some thinning happened.
  it('states how many samples were thinned and to what, when reduction is an object', () => {
    const { t, calls } = stubT()
    intradayBasis(t, { method: 'minmax', from: 5700, to: 720 }, 720)
    expect(calls).toEqual([['charts.intradayBasis.thinned', { from: 5700, to: 720 }]])
  })

  // The other half: null means nothing was thinned, so the card has to say these points ARE the
  // readings, not stay silent about the one distinction reduction exists to draw.
  it('states these points are the readings, when reduction is null', () => {
    const { t, calls } = stubT()
    intradayBasis(t, null, 42)
    expect(calls).toEqual([['charts.intradayBasis.full', { count: 42 }]])
  })
})

describe('IntradayHeartRate time of day', () => {
  const SESSION: Session = {
    personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
    sleepTargetMinutes: 480,
    sleepUseBaseline: true,
    quickLogEnabled: true,
    connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
  }
  // 20:00 UTC on an August day is 22:00 in Europe/Amsterdam (CEST, UTC+2). Picked to match the
  // exact case a UTC axis gets wrong: a two hour shift on a chart whose whole purpose is showing
  // when in the day something happened.
  const POINT: IntradayPoint =
    { sourceId: 'watch', utcMs: Date.UTC(2026, 7, 14, 20, 0, 0), min: 70, mean: 72, max: 75, n: 1, excluded: false }

  function renderTable(session: Session | undefined): string {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    // Mirrors page-controls.test.tsx's own withQuery: setQueryData seeds the cache synchronously,
    // so useSession() resolves without a real fetch or an effect ever running, which is what
    // renderToStaticMarkup needs (it runs no effects at all).
    if (session !== undefined) client.setQueryData(queryKeys.session(), session)
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <I18nProvider lng="en">
          <IntradayHeartRate points={[POINT]} reduction={null} label="Heart rate" />
        </I18nProvider>
      </QueryClientProvider>,
    )
    return html.match(/<table class="sr-only">[\s\S]*?<\/table>/)![0]
  }

  // The point of this task's fix: IntradayPoint carries no recording offset (readIntraday.ts's own
  // reason not to try to recover one), but the reader's own configured zone is a different, known
  // quantity, the same one usePageControls already reads off the session to compute "the person's
  // today, not the browser's". A chart that ignored it and rendered UTC unconditionally would be
  // wrong by the reader's own offset, all day, on the one axis and table this chart exists to draw.
  it("renders a point's time of day in the session's own timezone, not UTC", () => {
    const table = renderTable(SESSION)
    expect(table).toContain('22:00')
    expect(table).not.toContain('20:00')
  })

  // The other half of the same fix: a reader has an instant to show regardless of whether
  // /api/auth/me has answered yet, and UTC is a real, statable zone to fall back to rather than a
  // guess (unlike the runtime's own machine zone, which is what usePageControls itself falls back
  // to for a different question - "the person's today" - and is not this chart's own choice to
  // repeat here on purpose: see timeOfDay's own comment).
  it('falls back to UTC rather than throwing while the session has not loaded yet', () => {
    const table = renderTable(undefined)
    expect(table).toContain('20:00')
  })
})

describe('source names in the intraday heart rate chart', () => {
  it('names the mean series with the name, and keeps the stack keyed by id', () => {
    // Two points from one source, rendered with an alias set for it.
    const option = optionForPoints(
      [{ utcMs: 0, sourceId: 'src-hex-id', min: 50, mean: 60, max: 70, n: 1, excluded: false }],
      [namedSource()],
    )
    const series = option.series as { name: string, stack?: string }[]
    expect(series.map((s) => s.name)).toEqual(['My watch min', 'My watch range', 'My watch'])
    // The stack is the part a rename must not touch: two sources' bands are drawn independently
    // because their stack keys differ, and a stack keyed by a name two sources can share would
    // silently pile one source's range on top of another's.
    expect(series.map((s) => s.stack)).toEqual(['range-src-hex-id', 'range-src-hex-id', undefined])
  })

  // Two sources of one phone, which has one name. The rest of the household's sources do not count.
  const phone = (id: string, since: string): NamedSource => ({
    ...namedSource(), id, displayName: `com.android.healthconnect.phone.${id}`, kind: 'app', alias: 'My phone', name: 'My phone',
    deviceName: 'My phone', defaultName: { key: 'healthConnectPhone', since, tag: null },
  })
  const point = (sourceId: string, utcMs = 0) => ({ utcMs, sourceId, min: 50, mean: 60, max: 70, n: 1, excluded: false })
  const phones = [phone('a1', '2020-08-07'), phone('b2', '2021-05-12')]
  const lines = (option: EChartsOption) => (option.series as { name: string }[]).map((s) => s.name).filter((name) => !/ (min|range)$/.test(name))

  it('says which source of one device a line is, when two are drawn', () => {
    const option = optionForPoints([point('a1'), point('b2')], phones)
    expect(lines(option)).toEqual(['My phone (Health Connect, since Aug 7, 2020)', 'My phone (Health Connect, since May 12, 2021)'])
    const formatter = (option.tooltip as { formatter: (p: unknown) => string }).formatter
    expect(formatter([{ seriesIndex: 5, dataIndex: 0 }])).toContain('My phone (Health Connect, since May 12, 2021)')
    expect(container!.querySelector('table')!.textContent).toContain('My phone (Health Connect, since Aug 7, 2020)')
  })

  it('puts the mean and the range of each of several sources on one line, and leaves out a range that is one figure', () => {
    const flat = (sourceId: string) => ({ ...point(sourceId), min: 59.8, max: 60.2 })
    const said = (points: IntradayPoint[]) => {
      const { formatter } = optionForPoints(points, []).tooltip as { formatter: (p: unknown) => string }
      return formatter([{ seriesIndex: 2, dataIndex: 0 }]).replace(/^(<span[^>]*><\/span>)?[^<]*<br\/>/, '')
    }
    expect(said([point('a1'), point('b2')])).toBe('mean 60 bpm · range 50 to 70')
    expect(said([flat('a1'), point('b2')])).toBe('mean 60 bpm')
    expect(said([point('a1')])).toBe('mean 60 bpm<br/>range 50 to 70 bpm')
    expect(said([flat('a1')])).toBe('mean 60 bpm')
  })

  it('gives a line, its dot and its mark in the tooltip one colour, and no mark to a line alone', () => {
    const restore = overrideVars({ '--chart-series': '#111111', '--chart-series-alt': '#222222' })
    try {
      const two = optionForPoints(['a1', 'b2'].flatMap((id) => [point(id), point(id, 300_000)]), phones)
      const colours = (two.series as { lineStyle: { color?: string }, itemStyle?: { color: string } }[])
        .flatMap((s) => (s.lineStyle.color === undefined ? [] : [[s.lineStyle.color, s.itemStyle?.color]]))
      expect(colours).toEqual([['#111111', '#111111'], ['#222222', '#222222']])
      // The edges of a range have no dot at the pointer.
      expect((two.series as { symbol?: string }[]).slice(0, 6).map((s) => s.symbol))
        .toEqual(['none', 'none', undefined, 'none', 'none', undefined])
      const text = (option: EChartsOption, seriesIndex: number) =>
        (option.tooltip as { formatter: (p: unknown) => string }).formatter([{ seriesIndex, dataIndex: 0 }])
      expect(text(two, 5)).toMatch(/^<span [^>]*aria-hidden="true"[^>]*background:#222222[^>]*><\/span>/)
      expect(text(optionForPoints([point('a1')], phones), 2)).not.toContain('<span')
    } finally { restore() }
  })

  it('draws a fourth source in the colour of the first with another line, and shows that line in the tooltip', () => {
    const restore = overrideVars({ '--chart-series': '#111111', '--chart-series-alt': '#222222', '--chart-balance-under': '#333333' })
    try {
      const option = optionForPoints(Array.from({ length: 10 }, (_, i) => point(`s${i}`)), [])
      const drawn = (option.series as { lineStyle: { color?: string, type?: string } }[])
        .flatMap(({ lineStyle }) => (lineStyle.color === undefined ? [] : [`${lineStyle.color} ${lineStyle.type}`]))
      expect(drawn.slice(0, 4)).toEqual(['#111111 solid', '#222222 solid', '#333333 solid', '#111111 dashed'])
      expect(drawn[6]).toBe('#111111 dotted')
      expect(new Set(drawn.slice(0, 9)).size).toBe(9)
      const text = (option.tooltip as { formatter: (p: unknown) => string }).formatter([{ seriesIndex: 11, dataIndex: 0 }])
      expect(text).toMatch(/^<span [^>]*border-top:2px dashed #111111/)
    } finally { restore() }
  })

  it('prints a name with markup in it as text, beside the mark', () => {
    const option = optionForPoints([point('src-hex-id'), point('a1')], [{ ...namedSource(), alias: '<b>x</b>', name: '<b>x</b>' }])
    const text = (option.tooltip as { formatter: (p: unknown) => string }).formatter([{ seriesIndex: 2, dataIndex: 0 }])
    const shown = document.createElement('div')
    shown.innerHTML = text
    expect(shown.querySelector('b')).toBeNull()
    expect(shown.textContent).toContain('<b>x</b>')
  })

  // echarts keeps a tooltip on one line, and on a phone the end of such a name is what tells the two apart.
  it('wraps a name that is wider than the screen', () => {
    const { extraCssText } = optionForPoints([point('a1'), point('b2')], phones).tooltip as { extraCssText: string }
    expect(extraCssText).toContain('white-space: normal')
    expect(extraCssText).toContain('max-width: 100vw')
  })

  it('keeps the plain name of the device when one of its sources is drawn', () => {
    expect(lines(optionForPoints([point('a1'), point('src-hex-id')], [...phones, namedSource()]))).toEqual(['My phone', 'My watch'])
  })

  it('falls back to the id when no names are loaded', () => {
    const option = optionForPoints(
      [{ utcMs: 0, sourceId: 'src-hex-id', min: 50, mean: 60, max: 70, n: 1, excluded: false }],
      [],
    )
    expect((option.series as { name: string }[]).map((s) => s.name))
      .toEqual(['src-hex-id min', 'src-hex-id range', 'src-hex-id'])
  })

  it('still finds the hovered point after a rename', () => {
    const option = optionForPoints(
      [{ utcMs: 0, sourceId: 'src-hex-id', min: 50, mean: 60, max: 70, n: 1, excluded: false }],
      [namedSource()],
    )
    const formatter = (option.tooltip as { formatter: (p: unknown) => string }).formatter
    // seriesIndex 2 is the mean line: three series per source, mean last.
    const html = formatter([{ seriesName: 'My watch', seriesIndex: 2, dataIndex: 0 }])
    expect(html).toContain('My watch')
    expect(html).not.toContain('src-hex-id')
  })
})

// Task 6 review finding: every formatMetricValue call in IntradayHeartRate.tsx and both
// charts.hrTooltip catalogue strings were hardcoded to heart_rate, so an spo2 or hrv trace
// (NightTraces.tsx, the reason this chart takes a `metric` prop at all) rendered at heart rate's
// own precision (0 decimals) and said "bpm" in the tooltip and the accessible table regardless of
// what it was actually showing. spo2's own catalogue entry (packages/core/src/derive/metrics.ts)
// is precision 1, unit percent - the case this section pins.
describe('IntradayHeartRate formats by its own metric, not always heart_rate', () => {
  // Every field given its own non-integer value, rounding in different directions, so a fix that
  // only handled one of the three (or only the tooltip, or only the table) would not pass this.
  const SPO2_POINT: IntradayPoint =
    { sourceId: 'watch', utcMs: 0, min: 94.24, mean: 96.5, max: 98.71, n: 1, excluded: false }

  it("rounds to spo2's own precision and names its own unit in the tooltip, not heart rate's", () => {
    const option = optionForPoints([SPO2_POINT], [], [], 'spo2')
    const formatter = (option.tooltip as { formatter: (p: unknown) => string }).formatter
    const html = formatter([{ seriesIndex: 2, dataIndex: 0 }])
    // spo2's own precision (one decimal) and unit ("%") - heart_rate's own precision (zero
    // decimals) and "bpm" would instead read "mean 97 bpm" and "range 94 to 99 bpm" here.
    expect(html).toContain('mean 96.5 %')
    expect(html).toContain('range 94.2 to 98.7 %')
  })

  it("rounds the accessible table to spo2's own precision too, not just the tooltip", () => {
    optionForPoints([SPO2_POINT], [], [], 'spo2')
    const table = container!.querySelector('table.sr-only')!
    // Row cells after the row header (time, rendered as <th scope="row">): source, minimum, mean,
    // maximum, note, in that order (IntradayHeartRate.tsx's own `rows` builder).
    const cells = [...table.querySelectorAll('td')].map((td) => td.textContent)
    expect(cells[1]).toBe('94.2')
    expect(cells[2]).toBe('96.5')
    expect(cells[3]).toBe('98.7')
  })

  it('still rounds to heart_rate\'s own precision and says "bpm" when no metric is given', () => {
    // Dashboard's own call site never names a metric - this is the default this whole fix must
    // not disturb.
    const option = optionForPoints(
      [{ sourceId: 'watch', utcMs: 0, min: 55, mean: 60.4, max: 65, n: 1, excluded: false }], [],
    )
    const formatter = (option.tooltip as { formatter: (p: unknown) => string }).formatter
    expect(formatter([{ seriesIndex: 2, dataIndex: 0 }])).toContain('mean 60 bpm')
  })
})

// Task 4 review finding: Step 7 of the plan claimed this file and chart-marks.test.tsx already
// proved the appended events series left the 3i+2 lookups alone, but neither actually passed
// eventMarks - both only ever exercised the empty ("no series appended") arm. This is the missing
// non-empty case.
describe('the appended events series does not move the per-source series-index lookups', () => {
  it('still resolves a two source tooltip to the right source and reading after an events series is appended', () => {
    const option = optionForPoints(
      [
        { utcMs: 0, sourceId: 'watch', min: 50, mean: 60, max: 70, n: 1, excluded: false },
        { utcMs: 0, sourceId: 'phone', min: 90, mean: 100, max: 110, n: 1, excluded: false },
      ],
      [],
      [{ atMs: 30_000 }],
    )
    const series = option.series as { name: string, markLine?: unknown }[]
    // Three series per source (min, range, mean) plus one appended events series: 7 total. Mean
    // lines sit at indices 2 (watch) and 5 (phone) - the `3i + 2` contract pointsBySeriesIndex and
    // excludedBySeriesIndex both depend on - and the events series is last, at index 6.
    expect(series).toHaveLength(7)
    expect(series[6]!.markLine).toBeDefined()

    const formatter = (option.tooltip as { formatter: (p: unknown) => string }).formatter
    // seriesIndex 2 is watch's mean line; seriesIndex 5 is phone's. Resolving each must still
    // report its own source and its own mean, not the other's and not nothing, which is exactly
    // what would happen if appending the events series had shifted either index.
    const watchHtml = formatter([{ seriesName: 'watch', seriesIndex: 2, dataIndex: 0 }])
    const phoneHtml = formatter([{ seriesName: 'phone', seriesIndex: 5, dataIndex: 0 }])
    expect(watchHtml).toContain('watch')
    expect(watchHtml).toContain('mean 60 bpm')
    expect(phoneHtml).toContain('phone')
    expect(phoneHtml).toContain('mean 100 bpm')
  })
})

// Task 9: the bug this task fixes. A workout's session (or a night) has both ends, and a chart
// bounded only by its own samples spans whatever the samples happen to cover - one reading ten
// minutes into a 34 minute session drew an axis from 18:00 to 18:00 the next day. Full mode ignored
// startMs/endMs entirely before this; only compact mode read them.
describe('IntradayHeartRate, bounded to its session', () => {
  const START = Date.UTC(2026, 8, 4, 16, 0)
  const END = START + 34 * 60_000
  const ONE = [{ sourceId: 'watch', utcMs: START + 10 * 60_000, min: 140, mean: 150, max: 160, n: 1, excluded: false }]

  // The elapsed axis is a value axis over time into the session (M10a-3), so its bounds are 0 and
  // the session's length rather than two instants.
  it('spans the session, not a day, when the session has a single reading', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END, axis: 'elapsed' })
    expect((option.xAxis as { min: number }).min).toBe(0)
    expect((option.xAxis as { max: number }).max).toBe(END - START)
  })

  it('bounds a clock axis by the two instants, as before', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END })
    expect(option.xAxis).toMatchObject({ type: 'time', min: START, max: END })
  })

  it('labels its ticks as time into the session', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END, axis: 'elapsed' })
    const formatter = (option.xAxis as { axisLabel: { formatter: (v: number) => string } }).axisLabel.formatter
    expect(formatter(5 * 60_000)).toBe('5:00')
  })

  // M10a-1's final review: on a time axis the ticks fell on clock boundaries, so a run started at
  // 18:02 read 3:00, 8:00, 13:00. On a value axis from 0, stepped by elapsedInterval, every tick is a
  // whole five minutes from the start whatever the clock said.
  it('ticks on whole five minutes from the start, whatever minute the session started on', () => {
    const offStart = START + 2 * 60_000 + 17_000
    const points = [{ sourceId: 'watch', utcMs: offStart + 10 * 60_000, min: 140, mean: 150, max: 160, n: 1, excluded: false }]
    const option = optionFor({ points, startMs: offStart, endMs: offStart + 34 * 60_000, axis: 'elapsed' })
    expect(option.xAxis).toMatchObject({ type: 'value', min: 0, interval: 5 * 60_000 })
    // The readings sit on the same axis: ten minutes in, not an instant.
    const mean = (option.series as { name?: string, data?: unknown[] }[])[2]!
    expect(mean.data).toEqual([[10 * 60_000, 150]])
    // 34 minutes is no whole step, so the end is not labelled beside 30:00.
    expect((option.xAxis as { axisLabel: { showMaxLabel: boolean } }).axisLabel.showMaxLabel).toBe(false)
    // A value axis draws a gridline at every tick unless told otherwise, in echarts' own default
    // grey; they take the same soft style as the y axis's, not a heavy line every five minutes.
    const splitLine = (axis: unknown) => (axis as { splitLine?: { lineStyle?: { color?: string } } }).splitLine
    expect(splitLine(option.xAxis)?.lineStyle?.color).toBeDefined()
    expect(splitLine(option.xAxis)).toEqual(splitLine(option.yAxis))
  })

  it('keeps the pause shading and the pause marks on the elapsed axis too', () => {
    const option = optionFor({
      points: ONE, startMs: START, endMs: END, axis: 'elapsed',
      spans: [{ startMs: START + 12 * 60_000, endMs: START + 14 * 60_000 }],
      eventMarks: [{ atMs: START + 20 * 60_000 }],
    })
    const series = option.series as { markArea?: { data: unknown }, markLine?: { data: unknown } }[]
    expect(series.find((s) => s.markLine !== undefined)!.markLine!.data).toEqual([{ xAxis: 20 * 60_000 }])
    expect(series.find((s) => s.markArea !== undefined)!.markArea!.data).toEqual([[{ xAxis: 12 * 60_000 }, { xAxis: 14 * 60_000 }]])
  })

  it('draws the usual band behind the lines', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END, usualBand: { low: 52, high: 58 } })
    const band = (option.series as { markArea?: { data: unknown[] } }[])
      .find((s) => JSON.stringify(s.markArea?.data ?? []).includes('yAxis'))
    expect(band!.markArea!.data).toEqual([[{ yAxis: 52 }, { yAxis: 58 }]])
  })

  // M10a-1 final review: a night whose readings all sit above the usual band scaled the axis to the
  // readings alone and clipped the band off the plot. The axis now reaches both ends of the band,
  // and still reaches the readings wherever they stray past it.
  it('stretches the y axis to keep the usual band on the plot', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END, usualBand: { low: 52, high: 58 } })
    const y = option.yAxis as { min: (extent: { min: number, max: number }) => number, max: (extent: { min: number, max: number }) => number }
    expect(y.min({ min: 140, max: 160 })).toBe(52)
    expect(y.max({ min: 140, max: 160 })).toBe(160)
    expect(y.min({ min: 54, max: 56 })).toBe(52)
    expect(y.max({ min: 54, max: 56 })).toBe(58)
  })

  it('stretches the compact y axis to the usual band too', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END, usualBand: { low: 52, high: 58 }, compact: true })
    const y = option.yAxis as { show: boolean, min: (extent: { min: number }) => number, max: (extent: { max: number }) => number }
    expect(y.show).toBe(false)
    expect(y.min({ min: 140 })).toBe(52)
    expect(y.max({ max: 56 })).toBe(58)
  })

  it('leaves the y axis to the readings when there is no usual band', () => {
    const option = optionFor({ points: ONE, startMs: START, endMs: END })
    const y = option.yAxis as { min?: unknown, max?: unknown }
    expect(y.min).toBeUndefined()
    expect(y.max).toBeUndefined()
  })

  // Fix round 1 review finding: the accessible table (ChartFigure's own sr-only table) is the only
  // way this chart's data reaches a screen-reader user. Before this fix its time column called
  // `clock` unconditionally, so a workout's table read a clock time while the visible axis and
  // tooltip - both already switched to `tick` - read elapsed. A reader using only the table saw a
  // different, and wrong, account of when each reading happened.
  it("reads the table's time column as elapsed on a workout, not a clock time", () => {
    optionFor({ points: ONE, startMs: START, endMs: END, axis: 'elapsed' })
    const table = container!.querySelector('table.sr-only')!
    // ONE's single reading sits ten minutes into the session (START + 10 * 60_000).
    const firstCell = table.querySelector('tbody tr th')
    expect(firstCell?.textContent).toBe('10:00')
  })

  // Minor review finding: 'elapsed' asked for without a `startMs` to measure from has nothing to
  // read time into, so `tick` falls back to `clock` - untested until now.
  it('falls back to clock labels when elapsed axis is asked for without a startMs', () => {
    const option = optionFor({ points: ONE, axis: 'elapsed' })
    const formatter = (option.xAxis as { axisLabel: { formatter: (v: number) => string } }).axisLabel.formatter
    // START + 5 minutes, read as a UTC clock time (the session's own effectiveTimezone in this
    // helper), not '5:00' - there is no session start here for 'elapsed' to measure from.
    expect(formatter(START + 5 * 60_000)).toBe('16:05')
  })
})

// M10a-3: the workout's heart rate zones as labelled bands behind the line. The axis is fitted to
// the readings (to whole tens, five bpm of air each side) and each band is cut to it, so a label
// is never placed on a band that runs off the plot; a zone the readings never come near is left out.
describe('IntradayHeartRate, zone bands', () => {
  const START = Date.UTC(2026, 8, 4, 16, 0)
  const END = START + 34 * 60_000
  const POINTS = [
    { sourceId: 'watch', utcMs: START + 5 * 60_000, min: 128, mean: 131, max: 134, n: 1, excluded: false },
    { sourceId: 'watch', utcMs: START + 20 * 60_000, min: 160, mean: 168, max: 171, n: 1, excluded: false },
  ]
  const BANDS = [
    { low: null, high: 113, label: 'Light', token: 'stageRem' as const },
    { low: 113, high: 137, label: 'Moderate', token: 'stageLight' as const },
    { low: 137, high: 162, label: 'Vigorous', token: 'stageAwake' as const },
    { low: 162, high: 187, label: 'Peak', token: 'negative' as const },
  ]

  it('draws each zone the readings reach as a named band in its own colour, cut to the plot', () => {
    // Every chart token is #000000 in this file; give the four their own so the colours are told apart.
    const restore = overrideVars({
      '--chart-stage-rem': '#000001', '--chart-stage-light': '#000002', '--chart-stage-awake': '#000003', '--negative': '#000004',
    })
    try {
      const option = optionFor({ points: POINTS, startMs: START, endMs: END, axis: 'elapsed', zoneBands: BANDS })
      expect(option.yAxis).toMatchObject({ min: 120, max: 180 })
      const zones = (option.series as { id?: string, markArea?: { data: { name?: string, yAxis: number, itemStyle?: { color: string } }[][] } }[])
        .find((s) => s.id === 'zones')!
      expect(zones.markArea!.data.map(([from, to]) => [from!.name, from!.yAxis, to!.yAxis, from!.itemStyle?.color])).toEqual([
        ['Moderate', 120, 137, '#000002'],
        ['Vigorous', 137, 162, '#000003'],
        ['Peak', 162, 180, '#000004'],
      ])
    } finally { restore() }
  })

  it('opens the light band downward, to the bottom of the plot, since light has no floor', () => {
    // Readings 95 to 105 fit an axis of 90 to 110: light from its bottom to its top, nothing else.
    const low = [{ sourceId: 'watch', utcMs: START + 5 * 60_000, min: 95, mean: 100, max: 105, n: 1, excluded: false }]
    const option = optionFor({ points: low, startMs: START, endMs: END, axis: 'elapsed', zoneBands: BANDS })
    const zones = (option.series as { id?: string, markArea?: { data: { name?: string, yAxis: number }[][] } }[])
      .find((s) => s.id === 'zones')!
    expect(zones.markArea!.data.map(([from, to]) => [from!.name, from!.yAxis, to!.yAxis])).toEqual([
      ['Light', 90, 110],
    ])
  })

  it('draws no zone series and leaves the y axis alone without bands', () => {
    const option = optionFor({ points: POINTS, startMs: START, endMs: END, axis: 'elapsed' })
    expect((option.series as { id?: string }[]).some((s) => s.id === 'zones')).toBe(false)
    expect((option.yAxis as { min?: unknown }).min).toBeUndefined()
  })
})
