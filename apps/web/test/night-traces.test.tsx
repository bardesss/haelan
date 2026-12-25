// @vitest-environment happy-dom
//
// happy-dom, not the default node environment: NightTraces mounts IntradayHeartRate, whose own
// useChart effect calls echarts.init, the same reason workout-trace-card.test.tsx (the file this
// one is modelled on) gives for its own file. echarts.init itself is mocked below so this file
// never touches a real canvas.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { I18nProvider } from '../src/i18n/index.js'
import type { Session } from '../src/auth/session.js'
import type { Night } from '../src/data/useNights.js'
import { NightTraces, NIGHT_TRACE_METRICS } from '../src/pages/sleep/NightTraces.js'
import type { NightTracesFigures } from '../src/pages/sleep/NightTraces.js'
import { nightPageFixture } from './fixtures/nightPage.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { flush, pumpUntil } from './flush.js'

// happy-dom applies no stylesheet, so echarts.init's effect throws "missing chart token" without
// this, the same reason workout-trace-card.test.tsx sets them.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

/**
 * Stands in for the real echarts instance, the same stub workout-trace-card.test.tsx uses, so a
 * card that actually has points to draw does not reach a real canvas.
 */
interface ChartStub { on: Mock, setOption: Mock, dispose: Mock, resize: Mock, getZr: () => { on: Mock } }

/** Every chart instance init handed out, so a test can read the option a card drew with. */
const charts: ChartStub[] = []

function chartStub(): ChartStub {
  const stub = { on: vi.fn(), setOption: vi.fn(), dispose: vi.fn(), resize: vi.fn(), getZr: () => ({ on: vi.fn() }) }
  charts.push(stub)
  return stub
}

vi.mock('echarts/core', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, init: () => chartStub() }
})

let container: HTMLDivElement | null = null
let root: Root | null = null
let requested: string[] = []

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  requested = []
  charts.length = 0
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false,
  baseUrl: 'http://localhost:4235',
}

const NIGHT: Night = {
  localDate: '2026-08-03', sourceId: 'watch', sessionIds: ['s1'],
  startMs: Date.UTC(2026, 7, 2, 21, 15), endMs: Date.UTC(2026, 7, 3, 5, 2),
  startOffsetMinutes: 120, endOffsetMinutes: 120, naps: [], segments: [], excludedSessions: [],
}

const point = (sourceId: string) => ({
  sourceId, utcMs: Date.UTC(2026, 7, 2, 23, 0), min: 48, mean: 52, max: 58, n: 1, excluded: false,
})

/**
 * The page's three traces (the shared night page fixture's figures), with their extremes moved
 * into this file's night: heart rate's lowest at 03:00Z, HRV's highest at 23:30Z.
 */
function traces(): NightTracesFigures {
  const { heartRate, hrv, spo2 } = nightPageFixture().traces
  return {
    heart_rate: { ...heartRate, stat: { ...heartRate.stat, lowest: { value: 56, atMs: Date.UTC(2026, 7, 3, 3, 0) } } },
    hrv: { ...hrv, stat: { ...hrv.stat, highest: { value: 62, atMs: Date.UTC(2026, 7, 2, 23, 30) } } },
    spo2,
  }
}

/** The option the first chart that drew was last handed. */
function drawnOption(): { series: { markArea?: { data: unknown[] } }[] } {
  return charts.find((c) => c.setOption.mock.calls.length > 0)!.setOption.mock.calls.at(-1)![0] as {
    series: { markArea?: { data: unknown[] } }[]
  }
}

/** The usual band's shading, the one markArea spanning the y axis rather than the x. */
function usualBandOf(option: { series: { markArea?: { data: unknown[] } }[] }): unknown[] | undefined {
  return option.series.find((s) => JSON.stringify(s.markArea?.data ?? []).includes('yAxis'))?.markArea?.data
}

/** Keyed by `<metric>|<source>`, where an absent `source` parameter is the empty string. */
function stub(answers: Record<string, unknown[]>): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    requested.push(url)
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/intraday/window')) {
      const params = new URLSearchParams(url.split('?')[1] ?? '')
      const key = `${params.get('metric') ?? ''}|${params.get('source') ?? ''}`
      return json({ points: answers[key] ?? [], reduction: null })
    }
    if (url.includes('/sources')) return json({ items: [] })
    return json({})
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}

function mount(node: ReactNode): { client: QueryClient, html: () => string } {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  act(() => {
    root?.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng="en">{node}</I18nProvider>
      </QueryClientProvider>,
    )
  })
  return { client, html: () => container?.innerHTML ?? '' }
}

describe('the overnight traces', () => {
  // Slept in New York (UTC-4): the 23:00Z reading reads 19:00, the night's own clock, not 01:00 in
  // the reader's zone.
  it('reads each trace at the offset the night began under', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const night = { ...NIGHT, startOffsetMinutes: -240, endOffsetMinutes: -240 }
      const { client, html } = mount(<NightTraces night={night} chosenSource={null} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('table tbody tr') !== null, 'the trace table to render')
      expect(container!.querySelector('table tbody tr td, table tbody tr th')?.textContent).toBe('19:00')
    } finally { restore() }
  })

  it('asks for each metric across the night\'s own window, not its local date', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} />)
      await flush(client, html)
      const hr = requested.find((url) => url.includes('metric=heart_rate'))
      expect(hr).toContain(`startMs=${NIGHT.startMs}`)
      expect(hr).toContain(`endMs=${NIGHT.endMs}`)
    } finally { restore() }
  })

  // The request above asks for the night's window; this is the chart drawing it. A night whose one
  // reading falls at 01:00 would otherwise span only that reading, and its axis would not say
  // where the night began and ended.
  it('bounds each chart\'s axis to the night itself, not to the readings inside it', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} />)
      await flush(client, html)
      await pumpUntil(() => charts.some((c) => c.setOption.mock.calls.length > 0), 'the heart rate chart to draw')
      const option = charts.find((c) => c.setOption.mock.calls.length > 0)!.setOption.mock.calls.at(-1)![0] as {
        xAxis: { min?: number, max?: number }
      }
      expect(option.xAxis.min).toBe(NIGHT.startMs)
      expect(option.xAxis.max).toBe(NIGHT.endMs)
    } finally { restore() }
  })

  it('renders a row only for the metrics something actually recorded', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} />)
      await flush(client, html)
      // spo2 and hrv both pin to `watch`, find nothing, and need a second, unpinned request
      // before either can render as absent (useSourceTrace's own fallback rule) - three concurrent
      // traces mean up to three such second-stage requests in flight together, each
      // resolving through react-query's own setTimeout(0)-scheduled notification
      // (notifyManager's default scheduler). Windows' coarse timer granularity (this repo's own
      // measured ~10-14ms per setTimeout, see the flush()/pumpUntil budget comments) can land that
      // notification a poll or two after flush() already reads "nothing in flight", so a second
      // wait on the actual condition - not flush()'s own "stopped changing" heuristic - is what
      // this assertion needs to be reliable here.
      await pumpUntil(
        () => (container?.querySelectorAll('.night-trace').length ?? -1) <= 1,
        'the metrics with nothing recorded to finish falling back and disappear',
      )
      expect(container?.querySelectorAll('.night-trace')).toHaveLength(1)
    } finally { restore() }
  })

  it('falls back to every other source when the night\'s own device recorded nothing, and says so', async () => {
    // The same 5-in-198 case the workout page's rule was measured against: a night assembled per
    // (localDate, sourceId) can be as silent as a watch that recorded no heart rate.
    const restore = stub({ 'heart_rate|watch': [], 'heart_rate|': [point('phone')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} />)
      await flush(client, html)
      // No source names are stubbed, so nameOf('watch') falls back to the raw id itself
      // (useSourceNames.ts's own fallback rule) - this is the sentence a reader with no alias set
      // for `watch` actually sees. The metric is named in words ("heart rate"), not by its raw
      // catalogue id: this is the exact defect a review found in an earlier version of this card -
      // toContain('recorded no') passed identically whether the sentence said "heart rate" or
      // "heart_rate", so it could not catch a wording regression, only presence. Asserting the
      // full sentence, the same idiom workout-trace-card.test.tsx's own ".basis" assertion uses,
      // is what actually pins the wording.
      const expected = 'watch recorded no heart rate for this night, so this is every other device '
        + 'instead; this 1 point is the reading'
      // All three metrics need the second, unpinned request here, which is exactly the shape the
      // previous test's own comment on Windows timer granularity describes - flush() can settle a
      // poll early on the cached "nothing in flight" state while the component's own re-render is
      // still queued behind it.
      //
      // The wait is for the line to EXIST, not for it to already say the sentence: waiting on the
      // sentence and then asserting the same sentence is a condition that can only ever time out,
      // never fail, and a timeout says "the fallback basis line to render" whatever the line
      // actually said. Existence and wording are two different claims, and the card carries no
      // basis at all until the fallback has answered - there is no state where this returns on a
      // line that is still going to change.
      await pumpUntil(
        () => container?.querySelector('.night-traces-basis') !== null,
        'the fallback basis line to render',
      )
      expect(container?.querySelector('.night-traces-basis')?.textContent).toBe(expected)
    } finally { restore() }
  })

  // NightTraces.tsx's own comment on NIGHT_TRACE_METRICS admits the metric list is written out
  // twice - the exported constant and the three literal useSourceTrace calls - with nothing at the
  // type level holding the two copies in step. This is what actually catches that drift: adding a
  // fourth metric to one without the other would either leave a row this test never sees drawn
  // (NIGHT_TRACE_METRICS grew but the calls did not) or fail count-mismatched the other way around.
  it('renders one row per metric in NIGHT_TRACE_METRICS when every one of them recorded something', async () => {
    const restore = stub({
      'heart_rate|watch': [point('watch')], 'spo2|watch': [point('watch')], 'hrv|watch': [point('watch')],
    })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} />)
      await flush(client, html)
      expect(container?.querySelectorAll('.night-trace')).toHaveLength(NIGHT_TRACE_METRICS.length)
    } finally { restore() }
  })

  // M10a-2: the night page hands each trace what the server made of it, and the row says the
  // night's extreme in words, at the night's own clock, above the chart.
  it('says the night\'s lowest heart rate and when', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace-summary') !== null, 'the summary to render')
      // 03:00Z read at the night's +02:00 is 05:00.
      expect(container!.querySelector('.night-trace-summary')?.textContent).toBe('lowest 56\u00a0bpm at 05:00')
    } finally { restore() }
  })

  // The night page's heart-rate dip, already worded, as a second line under the lowest.
  it('says how far the heart rate dipped below resting, under its lowest', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} heartRateDip={'13 %'} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace-summary') !== null, 'the summary to render')
      expect([...container!.querySelectorAll('.night-trace-summary')].map((p) => p.textContent))
        .toEqual(['lowest 56 bpm at 05:00', '13 % below your resting heart rate'])
    } finally { restore() }
  })

  it('says the dip on the heart-rate row only, and nothing without one', async () => {
    const restore = stub({
      'heart_rate|watch': [point('watch')], 'spo2|watch': [point('watch')], 'hrv|watch': [point('watch')],
    })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} heartRateDip={'13 %'} />)
      await flush(client, html)
      await pumpUntil(() => container!.querySelectorAll('.night-trace [role="img"]').length === 3, 'all three rows to draw')
      const rows = [...container!.querySelectorAll('.night-trace')]
      expect(rows.map((row) => row.querySelectorAll('.night-trace-summary').length)).toEqual([2, 1, 1])
    } finally { restore() }
  })

  it('says no dip when the night page has none', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} heartRateDip={null} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace-summary') !== null, 'the summary to render')
      expect(container!.querySelectorAll('.night-trace-summary')).toHaveLength(1)
    } finally { restore() }
  })

  it('says the night\'s highest HRV rather than its lowest', async () => {
    const restore = stub({ 'hrv|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace-summary') !== null, 'the summary to render')
      expect(container!.querySelector('.night-trace-summary')?.textContent).toBe('highest 62\u00a0ms at 01:30')
    } finally { restore() }
  })

  // The approved mockup's rows: heart rate, HRV, blood oxygen, each a short label over its summary
  // beside the chart, and one caption under the three.
  it('draws the three as rows in the mockup\'s order, under one caption', async () => {
    const restore = stub({
      'heart_rate|watch': [point('watch')], 'spo2|watch': [point('watch')], 'hrv|watch': [point('watch')],
    })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} />)
      await flush(client, html)
      await pumpUntil(() => container!.querySelectorAll('.night-trace [role="img"]').length === 3, 'all three rows to draw')
      expect([...container!.querySelectorAll('.night-trace .label')].map((label) => label.textContent))
        .toEqual(['Heart rate', 'HRV', 'Blood oxygen'])
      expect(container!.querySelector('.night-traces > .dash-caption')?.textContent)
        .toBe('band = your usual range · same time axis as the stages')
    } finally { restore() }
  })

  // A row has no basis line, so its chart is described by the row's own label and summary.
  it('describes each chart by its row\'s label and summary', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace [role="img"]') !== null, 'the heart rate row to draw')
      const describedBy = container!.querySelector('.night-trace [role="img"]')!.getAttribute('aria-describedby')
      expect(describedBy).not.toBeNull()
      expect(document.getElementById(describedBy!)?.textContent).toBe('Heart ratelowest 56\u00a0bpm at 05:00')
    } finally { restore() }
  })

  it('shades the usual range of the night\'s mean behind the trace', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} />)
      await flush(client, html)
      await pumpUntil(() => charts.some((c) => c.setOption.mock.calls.length > 0), 'the heart rate chart to draw')
      expect(usualBandOf(drawnOption())).toEqual([[{ yAxis: 56 }, { yAxis: 64 }]])
    } finally { restore() }
  })

  it('shades nothing when the usual range of the mean is thin', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const thin = traces()
      thin.heart_rate = { ...thin.heart_rate!, meanFigure: { ...thin.heart_rate!.meanFigure, baseline: { center: 60, low: 56, high: 64, thin: true } } }
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={thin} />)
      await flush(client, html)
      await pumpUntil(() => charts.some((c) => c.setOption.mock.calls.length > 0), 'the heart rate chart to draw')
      expect(usualBandOf(drawnOption())).toBeUndefined()
    } finally { restore() }
  })

  // The caption explains the band; with no band drawn on any row there is nothing for it to explain.
  it('leaves the caption off when no row draws a usual band', async () => {
    const restore = stub({ 'heart_rate|watch': [point('watch')] })
    try {
      const thin = traces()
      thin.heart_rate = { ...thin.heart_rate!, meanFigure: { ...thin.heart_rate!.meanFigure, baseline: { center: 60, low: 56, high: 64, thin: true } } }
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={thin} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace [role="img"]') !== null, 'the heart rate row to draw')
      expect(container!.querySelector('.night-traces > .dash-caption')).toBeNull()
    } finally { restore() }
  })

  // The morning card draws an HRV chart of its own, so this one is named for when it was measured.
  it('names the HRV chart for the night, keeping the short label on its row', async () => {
    const restore = stub({ 'hrv|watch': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource={null} traces={traces()} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('.night-trace [role="img"]') !== null, 'the HRV row to draw')
      expect(container!.querySelector('.night-trace [role="img"]')?.getAttribute('aria-label')).toBe('HRV through the night')
      expect(container!.querySelector('.night-trace .label')?.textContent).toBe('HRV')
    } finally { restore() }
  })

  it('never falls back from a source the reader named', async () => {
    const restore = stub({ 'heart_rate|phone': [], 'heart_rate|': [point('watch')] })
    try {
      const { client, html } = mount(<NightTraces night={NIGHT} chosenSource="phone" />)
      await flush(client, html)
      expect(container?.querySelectorAll('.night-trace')).toHaveLength(0)
      // Nothing recorded draws nothing, the caption included.
      expect(container?.querySelector('.night-traces')).toBeNull()
      expect(requested.some((url) => url.includes('metric=heart_rate') && !url.includes('source='))).toBe(false)
    } finally { restore() }
  })
})

describe('the overnight traces on a night the clocks change', () => {
  // 23:00 at +120 to 07:00 at +60, the clocks going back at 01:00Z.
  const AUTUMN: Night = {
    ...NIGHT, localDate: '2026-10-25', startMs: Date.UTC(2026, 9, 24, 21, 0), endMs: Date.UTC(2026, 9, 25, 6, 0),
    startOffsetMinutes: 120, endOffsetMinutes: 60, offsetChangeAtMs: Date.UTC(2026, 9, 25, 1, 0),
  }
  const reading = (utcMs: number) => ({ ...point('watch'), utcMs })

  async function read(night: Night): Promise<{ times: (string | null)[], summary: string | null | undefined }> {
    const restore = stub({ 'heart_rate|watch': [reading(Date.UTC(2026, 9, 25, 0, 30)), reading(Date.UTC(2026, 9, 25, 4, 0))] })
    try {
      const figures = traces()
      const lowest = { value: 56, atMs: Date.UTC(2026, 9, 25, 4, 0) }
      const { client, html } = mount(<NightTraces night={night} chosenSource={null}
        traces={{ ...figures, heart_rate: { ...figures.heart_rate!, stat: { ...figures.heart_rate!.stat, lowest } } }} />)
      await flush(client, html)
      await pumpUntil(() => container?.querySelector('table tbody tr') !== null, 'the trace table to render')
      return {
        times: [...container!.querySelectorAll('table tbody tr')].map((row) => row.firstElementChild!.textContent),
        summary: container!.querySelector('.night-trace-summary')?.textContent,
      }
    } finally { restore() }
  }

  it('reads each side of the change in its own time', async () => {
    expect(await read(AUTUMN)).toEqual({ times: ['02:30', '05:00'], summary: 'lowest 56\u00a0bpm at 05:00' })
  })

  it('keeps the whole night at its start offset when the instant is not known', async () => {
    expect(await read({ ...AUTUMN, offsetChangeAtMs: null }))
      .toEqual({ times: ['02:30', '06:00'], summary: 'lowest 56\u00a0bpm at 06:00' })
  })
})
