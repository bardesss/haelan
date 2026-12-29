// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { dayMetricTarget } from '@haelan/core/target-key'
import { Dashboard } from '../src/pages/Dashboard.js'
import { Activity } from '../src/pages/Activity.js'
import { Recovery } from '../src/pages/Recovery.js'
import { Sleep } from '../src/pages/Sleep.js'
import { SLEEP_PERIOD_MONTH } from './fixtures/sleepPeriod.js'
import { ACTIVITY_PERIOD_MONTH } from './fixtures/activityPeriod.js'
import { RECOVERY_PERIOD_MONTH } from './fixtures/recoveryPeriod.js'
import { HEALTH_PERIOD_MONTH } from './fixtures/healthPeriod.js'
import { weightPeriod } from './fixtures/weightPeriod.js'
import { NUTRITION_MONTH } from './fixtures/nutritionPeriod.js'
import { Health } from '../src/pages/Health.js'
import { Weight } from '../src/pages/Weight.js'
import { Nutrition } from '../src/pages/Nutrition.js'
import { Logbook } from '../src/pages/Logbook.js'
import { dayLogOf, overviewOf, pageOf } from '@haelan/core/logbook'
import type { LogbookSource } from '@haelan/core/logbook'
import { Settings } from '../src/pages/Settings.js'
import { AiPage } from '../src/pages/settings/AiPage.js'
import { AppsPage } from '../src/pages/settings/AppsPage.js'
import { CorrectionsPage } from '../src/pages/settings/CorrectionsPage.js'
import { SourcesPage } from '../src/pages/settings/SourcesPage.js'
import { SyncPage } from '../src/pages/settings/SyncPage.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { formatLocalDate } from '../src/format.js'
import { I18nProvider } from '../src/i18n/index.js'
import { seriesPoint } from './metricCoverage.js'
import { glanceBody } from './glanceFixture.js'
import { activityDayBody } from './activityDayFixture.js'
import { flush } from './flush.js'

// happy-dom applies no stylesheet, so echarts.init's effect throws "missing chart token" without
// this.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

/**
 * Delegates to the real `echarts.init`, so every chart in this file still paints a real SVG into
 * its host div exactly as it would outside a test, and taps only `.on` to remember whichever
 * handler was registered for `'click'`.
 *
 * A full replacement stub (mocking `setOption`/`dispose`/`resize` too, this function's own first
 * version) silently disarmed four of this file's own assertions: `chart.setOption` never running
 * means the host div's `role="img"` element stays empty, so `not.toMatch(/>(null|undefined|NaN)</)`,
 * `not.toContain('NaN')` and "renders no raw message key" all scan zero chart output across all
 * four pages instead of the rendered SVG (including every markLine `name`, which is exactly where
 * this task's own annotation text lands). Measured directly: before this file mocked echarts.init
 * at all, all 35 chart hosts across the four pages contained a rendered `<svg>`; with the full
 * stub, all 35 were empty strings. Delegating restores every one of them while still letting the
 * one test that needs it (`annotate wiring`, below) capture the click handler without asking
 * zrender to resolve a coordinate against a rendered SVG, which chart-marks.test.tsx already
 * established does not work under happy-dom no matter how the click is simulated.
 */
// `dom` is the host `<div role="img">` ChartFigure.tsx renders (useChart.ts's own `echarts.init`
// call passes it as the first argument): captured so a caller with more than one chart-bearing
// card and no other way to tell entries apart can find the one whose host sits inside a specific
// card, rather than trusting capturedCharts' own order. That order is init() call order, not JSX
// order: each card's chart mounts only once ITS OWN query has settled, so two cards fed by
// independent queries (rather than one shared group) can commit in either order depending on
// which settles first, and capturedCharts' order then reflects a race, not the page's declared
// layout. The rendered HTML string is not subject to that race (it always reflects the completed
// tree), which is why every assertion reading the HTML directly (a `.card` lookup, an accessible
// table's position) stays reliable without this.
type CapturedChart = { onClick?: (event: unknown) => void, dom?: Element }
const capturedCharts: CapturedChart[] = []

vi.mock('echarts/core', async (importOriginal) => {
  const actual = (await importOriginal()) as {
    init: (...args: unknown[]) => { on: (...a: unknown[]) => unknown }
  } & Record<string, unknown>
  return {
    ...actual,
    init: (...args: unknown[]) => {
      const chart = actual.init(...args)
      const entry: CapturedChart = { dom: args[0] as Element | undefined }
      capturedCharts.push(entry)
      const originalOn = chart.on.bind(chart)
      chart.on = (eventName: unknown, handler: unknown) => {
        if (eventName === 'click') entry.onClick = handler as (event: unknown) => void
        return originalOn(eventName, handler)
      }
      return chart
    },
  }
})

/** The function useChart.ts actually passed to `chart.on('click', ...)`, i.e. `handleClick`. */
function clickHandlerOf(entry: CapturedChart): (event: unknown) => void {
  if (!entry.onClick) throw new Error('chart.on was never called with "click"')
  return entry.onClick
}

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: true, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

// The glance Dashboard reads no range, so it is mounted on its own path with nothing to anchor.
const DASHBOARD_ROUTE = '/'
// Four of the week's seven days report, so the tables have absences to render and every basis
// line has a denominator larger than its numerator. One heart rate day carries the smallest
// coverage the derivation can write, so the range chart has a day it can honestly call unworn.
// None of that existed in the render this file used to assert against, which resolved nothing.
const DAYS = ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13']
const UNWORN_DAY = '2026-08-11'
// Recovery's and Health's Day tabs, which are no period since their overviews: each opens the
// dashboard on that day. Two pages, so the cases below are a claim about the app, not about one file.
const DAY_ROUTE = '/recovery?range=day&on=2026-08-13'
const HEALTH_DAY_ROUTE = '/health?range=day&on=2026-08-13'

/**
 * A week of real answers. The page used to be asserted against a render that never resolved a
 * single query, which meant every invariant below was checked against four zeroed stat tiles and
 * a heatmap domain of "0 to 0": the one test that named the rule ("never renders absence as a
 * zero") looked only for the presence of a word elsewhere on the page and could not fail.
 *
 * `overrides` defaults to none: the page describes below assert a page without one, and 'annotate
 * wiring' passes its own. Notes and events are empty throughout: no chart draws them, and notes-page.test.tsx lists them.
 */
function stubFetch(overrides: readonly unknown[] = []): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/api/sync/status')) {
      return json({
        running: false, lastFinishedAtMs: Date.now() - 600_000,
        rebuild: { quarantined: false, droppedPages: 0, lastError: null, drops: [] },
      })
    }
    if (url.includes('/overrides')) return json({ items: overrides })
    if (url.includes('/mcp-tokens')) {
      return json({ tokens: [{
        id: 't1', label: 'the laptop', createdAtMs: 1, expiresAtMs: Date.now() + 86_400_000, lastUsedAtMs: null, revokedAtMs: null, revokedReason: null,
      }] })
    }
    if (url.includes('/connector-tokens')) {
      return json({ tokens: [{
        id: 'c1', label: 'the home server', sourceName: 'openGym', createdAtMs: 1, expiresAtMs: Date.now() + 86_400_000, lastUsedAtMs: null, revokedAtMs: null, revokedReason: null,
      }] })
    }
    if (url.includes('/mcp-calls')) return json({ calls: [] })
    // The Logbook's reads: one good day and one event, so its overview has something to draw.
    if (url.includes('/logbook/overview')) return json(overviewOf(LOGGED, '2026-08-13'))
    if (url.includes('/logbook')) return json(pageOf(LOGGED, { before: null, query: '', kinds: [] }, () => true))
    if (url.includes('/quick-log/day/')) return json(dayLogOf(LOGGED, '2026-08-13', '2026-08-13'))
    if (url.includes('/notes')) return json({ items: [] })
    if (url.includes('/events')) return json({ items: [] })
    if (url.includes('/series')) {
      const params = new URLSearchParams(url.split('?')[1] ?? '')
      // Real /series scopes every row to the requested from/to (personQuery's own requireRange),
      // and the Day tab tests below depend on that: a one day request has to come back with the
      // one DAYS entry inside it, not all four regardless of range, or a one day range could never
      // be told apart from a week from the response shape alone. Index (`i`) is kept off DAYS'
      // own position rather than the filtered array's, so a day's stubbed value stays the same
      // number whichever range it is requested under.
      const from = params.get('from') ?? ''
      const to = params.get('to') ?? ''
      const body: Record<string, unknown> = {}
      for (const metric of params.getAll('metric')) {
        body[metric] = {
          points: DAYS
            .map((date, i) => ({ date, i }))
            .filter(({ date }) => date >= from && date <= to)
            .map(({ date, i }) => seriesPoint(
              metric, date, metric.startsWith('sleep_') ? 420 + i * 5 : 60 + i * 7,
              {
                // The one day heart rate is at the derivation's coverage floor, which is what gives
                // Recovery's heart rate range a day its table can honestly call unworn.
                ...(metric === 'heart_rate' && date === UNWORN_DAY ? { coverage: 1 / 24 } : {}),
                sourceMix: JSON.stringify([{ source: 'watch', hours: 24 }]),
                // Null is as real on the wire as a stamp is (personQuery.ts: a row derived before
                // M3b added the column), and this is the one stub that exercises that half.
                updatedAtMs: null,
              },
            )),
          reduction: null,
        }
      }
      return json(body)
    }
    if (url.includes('/intraday')) {
      // Two samples spread across the requested day, real enough that IntradayHeartRate draws a
      // trace rather than folding into its own no-data branch: the day tab tests need a chart to
      // find absent, not a fresh empty state standing in for it.
      const params = new URLSearchParams(url.split('?')[1] ?? '')
      const date = params.get('date') ?? '2026-08-13'
      return json({
        points: [
          { sourceId: 'watch', utcMs: Date.parse(`${date}T08:00:00Z`), min: 58, mean: 62, max: 70 },
          { sourceId: 'watch', utcMs: Date.parse(`${date}T20:00:00Z`), min: 60, mean: 65, max: 74 },
        ],
        reduction: null,
      })
    }
    // The Sleep overview's one read (M10b): its own synthetic fixture rather than DAYS, the way the
    // glance below has its own. A month's body answers the week asked for; nothing here reads its range.
    if (url.includes('/sleep/period')) return json(SLEEP_PERIOD_MONTH)
    // The Activity overview's one read (M10b), the same way.
    if (url.includes('/activity/period')) return json(ACTIVITY_PERIOD_MONTH)
    // The Recovery overview's one read, the same way. Its heart rate range still reads /series.
    if (url.includes('/recovery/period')) return json(RECOVERY_PERIOD_MONTH)
    // The Health overview's one read, the same way. Its oxygen range still reads /series.
    if (url.includes('/health/period')) return json(HEALTH_PERIOD_MONTH)
    // The Weight overview's one read, the same way.
    if (url.includes('/weight/period')) return json(weightPeriod())
    // The Nutrition overview's one read, the same way.
    if (url.includes('/nutrition/period')) return json(NUTRITION_MONTH)
    if (url.includes('/sleep/nights')) {
      const start = Date.parse('2026-08-12T23:00:00Z')
      return json({
        items: [{
          localDate: '2026-08-13', sourceId: 'watch', sessionIds: ['s1'],
          startMs: start, endMs: start + 7 * 3_600_000,
          startOffsetMinutes: 120, endOffsetMinutes: 120, naps: [], excludedSessions: [],
          segments: [
            { stage: 'LIGHT', startMs: start, endMs: start + 3_600_000 },
            { stage: 'DEEP', startMs: start + 3_600_000, endMs: start + 3 * 3_600_000 },
            { stage: 'REM', startMs: start + 3 * 3_600_000, endMs: start + 7 * 3_600_000 },
          ],
        }],
        cursor: null,
      })
    }
    // The glance Dashboard's one read. Its own fixture rather than DAYS: the glance is today's, not
    // a week's, and has no range for this stub's week to be scoped to.
    if (url.includes('/activity/day/')) return json(activityDayBody())
    if (url.includes('/glance')) return json(glanceBody())
    return json({ baseline: { center: 62, spread: 4, n: 40, thin: false } })
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}

// One path and anchor per page, sharing Dashboard's own week and gap (2026-08-10 through -16,
// only four of the seven days answering): the same partial week that gives every basis line on
// Dashboard a denominator bigger than its numerator does the same for whichever cards Activity,
// Recovery and Sleep draw from the identical DAYS array stubFetch answers every /series call with.
const ACTIVITY_ROUTE = '/activity?range=week&on=2026-08-12'
const RECOVERY_ROUTE = '/recovery?range=week&on=2026-08-12'
const SLEEP_ROUTE = '/sleep?range=week&on=2026-08-12'
const HEALTH_ROUTE = '/health?range=week&on=2026-08-12'
const WEIGHT_ROUTE = '/weight?range=week&on=2026-08-12'
const NUTRITION_ROUTE = '/nutrition?range=week&on=2026-08-12'
const LOGBOOK_ROUTE = '/logbook'
const LOGGED: LogbookSource = {
  moods: [{ localDate: '2026-08-12', score: 4 }], notes: [], presets: ['caffeine'],
  events: [{
    id: 'e1', kind: 'caffeine', localDate: '2026-08-12', startedAtMs: Date.parse('2026-08-12T06:10:00Z'), startedAtOffsetMinutes: 120,
    endedAtMs: null, endedAtOffsetMinutes: null, value: null, note: null,
  }],
}
// No range or anchor query params: the page does not call usePageControls.
const SETTINGS_ROUTE = '/settings'

/**
 * Mounts one page for real, waits for every query to settle, and returns the settled markup.
 *
 * Extracted out of what used to be Dashboard's own `settledDashboard`, once Activity, Recovery and
 * Sleep needed byte identical mount/flush/unmount plumbing around three different components: a
 * fourth copy of this function differing only in which component it renders was the same shape
 * pageShell.ts already exists to rule out one level up, just not yet written down at this level.
 */
async function settledPage(Page: () => ReactNode, route: string, lng: string): Promise<string> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  window.history.replaceState(null, '', route)
  const tree: ReactNode = (
    <I18nProvider lng={lng}><QueryClientProvider client={client}><Page /></QueryClientProvider></I18nProvider>
  )
  act(() => { root.render(tree) })
  await flush(client, () => container.innerHTML)
  const html = container.innerHTML
  act(() => { root.unmount() })
  container.remove()
  return html
}

const settledActivity = (lng: string) => settledPage(Activity, ACTIVITY_ROUTE, lng)
const settledRecovery = (lng: string) => settledPage(Recovery, RECOVERY_ROUTE, lng)
const settledSleep = (lng: string) => settledPage(Sleep, SLEEP_ROUTE, lng)
const settledHealth = (lng: string) => settledPage(Health, HEALTH_ROUTE, lng)
const settledWeight = (lng: string) => settledPage(Weight, WEIGHT_ROUTE, lng)
const settledNutrition = (lng: string) => settledPage(Nutrition, NUTRITION_ROUTE, lng)
const settledLogbook = (lng: string) => settledPage(Logbook, LOGBOOK_ROUTE, lng)
const settledSettings = (lng: string) => settledPage(Settings, SETTINGS_ROUTE, lng)

const restore = stubFetch()
// Sleep used to leave this harness once it went off fixtures (M3d2): a review round afterwards
// found that Activity and Recovery, converted off fixtures in the two tasks before Sleep, had
// never been added here either, so three new pages and twenty odd new cards sat outside every
// assertion below. All nine settle for real now through the same stubFetch week,
// rather than excluding a whole page because one of its charts cannot answer every assertion (see
// HAS_ABSENCE_CHART and IS_CHART_PAGE below for the assertions that genuinely do not apply to
// every page). Settings and Logbook are two of them with no chart and no delta at all,
// not a page whose chart happens not to draw absences, which is why both get their own named
// carve-out rather than reusing HAS_ABSENCE_CHART's.
//
// The Dashboard left this battery in M9b, when it became the glance: it draws no delta and no
// range-scoped chart, so half the assertions below would have to be excused by name for it. It is
// settled on its own below (`glance`) and held to the assertions that do apply to it.
const pages = {
  Activity: await settledActivity('en'),
  Recovery: await settledRecovery('en'),
  Sleep: await settledSleep('en'),
  Health: await settledHealth('en'),
  Weight: await settledWeight('en'),
  Nutrition: await settledNutrition('en'),
  Logbook: await settledLogbook('en'),
  Settings: await settledSettings('en'),
  // What moved off Settings, on the pages it moved to: left out of this battery, the split would
  // quietly drop five cards' worth of coverage.
  SettingsSync: await settledPage(SyncPage, '/settings/sync', 'en'),
  SettingsSources: await settledPage(SourcesPage, '/settings/sources', 'en'),
  SettingsCorrections: await settledPage(CorrectionsPage, '/settings/corrections', 'en'),
  SettingsAi: await settledPage(AiPage, '/settings/ai', 'en'),
  SettingsApps: await settledPage(AppsPage, '/settings/apps', 'en'),
}
// Recovery rather than the Dashboard this used to settle in Dutch: it carries the heart rate range
// chart whose table states absence (it moved there from the Dashboard).
const recoveryNl = await settledRecovery('nl')
// Settled inside the same stub window as `pages`/`recoveryNl` above, rather than inside an `it`
// after `restore()` runs below: every other settledPage call in this file happens while stubFetch
// is installed, and the Day tab tests want the same real, resolved render those already get, not
// a fresh mount racing the unstubbed global fetch. Recovery's and Health's Day tabs are read off the
// address they left the reader at.
await settledPage(Recovery, DAY_ROUTE, 'en')
const recoveryDayAddress = `${window.location.pathname}${window.location.search}`
await settledPage(Health, HEALTH_DAY_ROUTE, 'en')
const healthDayAddress = `${window.location.pathname}${window.location.search}`
const glance = await settledPage(Dashboard, DASHBOARD_ROUTE, 'en')
restore()

// Whether a page carries at least one dense, by-position chart that draws an explicit absence
// mark for a calendar day nothing answered (Recovery's HeartRateRange; on Activity since M10b the
// intensity and zone minute bars, whose tables row every day of the period's read). Recovery is true since M9b, when the heart rate range card moved there from the
// Dashboard, and stays true on its overview, whose strips are the server's points. An ordinary Sparkline
// builds its accessible table straight from the points a query actually returned (SeriesPoint.value
// is never null, so there is no gap value to render a word for; see useSeries.ts's own comment),
// not from a dense day-by-day array with a placeholder for the days it left out. Sleep's other two
// charts (Hypnogram, SleepSchedule, added this task) are not Sparklines but are not dense
// by-position calendar charts either: a hypnogram draws the one night a query actually returned,
// and a schedule row exists only for a night a query actually returned, neither drawing a fixed
// calendar position with a placeholder for a day nothing answered. So a gapped week changes how
// many rows any of these charts' tables have, never what a missing one says, and "not worn"/
// "no reading" can never appear in either page's markup no matter what the stub answers. This is
// not a coverage question either: no sleep metric carries a wear signal (emptyState.ts's own
// coverageIsWearSignal), so even a wear-signal-capable metric drawn this way would still say
// nothing, the same reason Activity's own distance and floors cards cannot either despite steps,
// right beside them, being able to through the one chart that draws densely.
//
// Health is true for the same reason Dashboard's heart rate range card is: Spo2Range (health/Spo2RangeCard.tsx)
// is built the same way HeartRateRange is, one day per date in the range looked up by localDate
// with a null left where a request answered nothing, and it draws the same markPoint/markLine
// absence marks HeartRateRange does over that gap. Unlike Weight's metrics, spo2 is also
// an intraday metric (packages/core/src/api/catalogue.ts: tier 'intraday'), so it carries a real
// wear signal too, giving the range card two independent ways to state an absence rather than none.
//
// Weight is false because its charts' tables row the days and months that have a weigh-in and no others:
// a day without one is no gap in something worn, so there is no absence to state.
//
// Every gate built on a map like this one is read as `=== false`, never as `!value`: `!undefined`
// is true, so a page missing from the map would silently skip rather than run, and a page added to
// `pages` without a matching entry here would inherit an exemption nobody wrote down. `=== false`
// requires the exemption to be spelled out; anything absent runs the assertion instead.
//
// Logbook is false for the same structural reason Settings is: it draws no `role="img"` chart host
// at all (its own table is an ordinary list, not a chart's `sr-only` accessible table), so there
// is no dense by-position calendar for an absence mark to land on.
//
// Nutrition is false because a day without food is no gap in something worn: its bar charts row every
// day and say "nothing logged" (daily-bar-chart.test.tsx).
const HAS_ABSENCE_CHART: Record<string, boolean> = {
  Activity: true, Recovery: true, Sleep: false, Health: true, Weight: false,
  Nutrition: false, Logbook: false, Settings: false,
  SettingsSync: false, SettingsSources: false, SettingsCorrections: false, SettingsAi: false, SettingsApps: false,
}

// Whether a page carries any chart at all. Settings has none: it is a table, not a metric page, so
// "names every chart" has nothing to check on it and is gated here by name rather than by
// leaving Settings out of `pages` entirely, the same instinct HAS_ABSENCE_CHART
// above already states for a narrower case (a page with charts that just do not draw absences).
// Read as `=== false` at each call site, not `!value`, for the same reason HAS_ABSENCE_CHART is: an
// unlisted page must run the assertion, not skip it by omission.
const IS_CHART_PAGE: Record<string, boolean> = {
  Activity: true, Recovery: true, Sleep: true, Health: true, Weight: true,
  Nutrition: true, Logbook: true, Settings: false,
  SettingsSync: false, SettingsSources: false, SettingsCorrections: false, SettingsAi: false, SettingsApps: false,
}

// Everything inside the accessible tables, which is where a chart's own numbers and absence words
// live. Asserting against the whole page cannot tell a chart's table apart from a card's basis
// line, which is how "translates absence words" passed while every chart table stayed English.
function tables(html: string): string {
  return [...html.matchAll(/<table class="sr-only">[\s\S]*?<\/table>/g)].map((m) => m[0]).join('\n')
}

describe.each(Object.entries(pages))('%s', (_name, html) => {
  // Gated on IS_CHART_PAGE, not left to run unconditionally: Settings carries no chart at all
  // (a table is not a chart, and draws no role="img" host), so "at least one" would be a false
  // claim about it rather than a broken one.
  it.skipIf(IS_CHART_PAGE[_name] === false)('names every chart and points it at a description', () => {
    const hosts = [...html.matchAll(/<div[^>]*role="img"[^>]*>/g)].map((m) => m[0])
    expect(hosts.length).toBeGreaterThan(0)
    for (const host of hosts) {
      expect(host, host).toMatch(/aria-label="[^"]+"/)
      expect(host, host).toMatch(/aria-describedby="[^"]+"/)
    }
  })

  it('resolves every aria-describedby to an element that exists', () => {
    for (const m of html.matchAll(/aria-describedby="([^"]+)"/g)) {
      expect(html, `no element with id ${m[1]}`).toContain(`id="${m[1]}"`)
    }
  })

  it('gives every chart a table alternative', () => {
    const charts = [...html.matchAll(/role="img"/g)].length
    const tableCount = [...html.matchAll(/<table class="sr-only">/g)].length
    expect(tableCount).toBe(charts)
  })

  it('never renders a null, undefined or NaN into the page', () => {
    expect(html).not.toMatch(/>(null|undefined|NaN)</)
    expect(html).not.toContain('NaN')
  })

  // The Critical MetricCard shipped once it owned the Card shell: giving Card a basis unconditionally
  // on top of a card that already prints it itself put the same sentence on the page twice.
  // Cards do not nest in this markup, so a non-greedy match up to the next closing section stays inside one card's own
  // subtree.
  it('draws at most one basis line per card', () => {
    const cards = [...html.matchAll(/<section [^>]*class="card"[^>]*>[\s\S]*?<\/section>/g)].map((m) => m[0])
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      const basisLines = [...card.matchAll(/<p class="basis"/g)].length
      expect(basisLines, card).toBeLessThanOrEqual(1)
    }
  })

  // The half of the rule every page can be held to regardless of which chart it draws: no
  // headline value is the zero a formatter produces when it is handed nothing to summarise.
  it('never renders a zero for an absent value', () => {
    expect(html).not.toMatch(/<div class="value">0(<|&nbsp;| )/)
  })

  // The other half, only for a page carrying a chart that can actually say it: a day with no row
  // shows a word in that chart's own table alternative. See HAS_ABSENCE_CHART's own comment for
  // why Sleep and Weight are excluded by name rather than by leaving the whole page out of this
  // describe.each the way the review round that added them here was asked not to repeat.
  it.skipIf(HAS_ABSENCE_CHART[_name] === false)('states absence in the accessible table, not silently', () => {
    expect(tables(html)).toMatch(/not worn|no reading/)
  })

  // These nine pages carry most of the catalogue, so a mistyped key would otherwise render as
  // literal text like "dashboard.foo.bar" and every assertion above would still pass: none of
  // them look for the shape a missing translation actually takes. settings and annotate joined
  // this list with Settings (M3c-12): AnnotatePanel's own keys never reach this file's settled,
  // no-click renders, but a page with settings.* copy now does, and a namespace absent here is a
  // namespace this test cannot see break. health joined with Health, weight joined with Weight,
  // the same reason both times. notes joined with Notes too, but this stub answers notes and
  // events empty, so Notes settles into its own empty state here and this alternation only ever
  // sees notes.title, notes.list.title and notes.empty.*: a typo in notes.columns.*, notes.remove,
  // notes.removing or notes.removeAria ships green through this file regardless. Those render only
  // once rows exist, so notes-page.test.tsx is where they are actually pinned, the same way this
  // file leaves AnnotatePanel's own click-triggered keys to annotate-panel.test.tsx. nutrition
  // joined with Nutrition; its other states are in nutrition-page.test.tsx.
  //
  // [a-zA-Z0-9], not [a-zA-Z]: a key path segment can carry a digit (health.spo2Range,
  // charts.spo2Tooltip both do), and the letters-only class could not see past
  // one. Renaming health.spo2Range.label to a raw key used to render
  // `<span class="label">health.spo2Range.label</span>` straight into the settled HTML with this
  // test still green, because "spo2Range" broke the match at the digit and the regex never
  // resumed past it.
  it('renders no raw message key', () => {
    expect(html).not.toMatch(/\b(dashboard|sleep|common|charts|activity|recovery|health|weight|nutrition|logbook|logPanel|controlRow|emptyState|errorState|settings|annotate)\.[a-zA-Z0-9][a-zA-Z0-9.]*\b/)
  })

  // Both of these ran against Dashboard alone until the review that spotted three more pages had
  // joined the sweep without them: Activity carries eleven labelled cards and Sleep thirteen, all
  // of them outside a rule about labels being distinguishable and a rule about a delta stating the
  // window it compared.
  // The pages behind a settings row are one card without a title.
  it.skipIf(/^Settings./.test(_name))('does not label two different cards with the same name', () => {
    // A card's label is its heading (Card.tsx); a tile's and a figure's stay spans.
    const labels = [...html.matchAll(/<(?:span|h2) class="label">([^<]+)<\/(?:span|h2)>/g)].map((m) => m[1])
    expect(labels.length).toBeGreaterThan(0)
    expect(new Set(labels).size).toBe(labels.length)
  })

})

// The glance Dashboard under the same harness, held to the rules above that are about a page's
// markup rather than about a range: it has charts (a hypnogram, a heart rate trace, a strip per
// card) but no deltas and no range-scoped chart that could state an absence, which is why it is
// out of the battery rather than in it with two exemptions. glance-page.test.tsx covers what it
// shows; this is what the whole app is held to.
describe('Dashboard (the glance)', () => {
  it('names every chart and points it at a description, with a table alternative', () => {
    const hosts = [...glance.matchAll(/<div[^>]*role="img"[^>]*>/g)].map((m) => m[0])
    expect(hosts.length).toBeGreaterThan(0)
    for (const host of hosts) {
      expect(host, host).toMatch(/aria-label="[^"]+"/)
      expect(host, host).toMatch(/aria-describedby="[^"]+"/)
    }
    for (const m of glance.matchAll(/aria-describedby="([^"]+)"/g)) {
      expect(glance, `no element with id ${m[1]}`).toContain(`id="${m[1]}"`)
    }
    expect([...glance.matchAll(/<table class="sr-only">/g)].length).toBe(hosts.length)
  })

  // The figure classes the dashboard's cards print their numbers in. Each is required to be on the
  // page first, so a card renaming one makes this fail rather than go on checking a class nobody
  // draws (the fate of the old `<div class="value">` check once the redesign stopped using it).
  const FIGURE_CLASSES = ['dash-headline', 'dash-headline-sm', 'dash-week-value', 'dash-mini-value', 'usual-gauge-value', 'score-ring-value']

  it('never renders a null, undefined, NaN, raw key or absent zero', () => {
    expect(glance).not.toMatch(/>(null|undefined|NaN)</)
    expect(glance).not.toContain('NaN')
    for (const name of FIGURE_CLASSES) {
      const figure = new RegExp(`class="(?:[^"]* )?${name}(?: [^"]*)?"[^>]*>`)
      expect(glance, `no element with class ${name} on the page`).toMatch(figure)
      const zero = new RegExp(`class="(?:[^"]* )?${name}(?: [^"]*)?"[^>]*>0(<|&nbsp;| )`)
      expect(glance, `${name} prints a bare 0`).not.toMatch(zero)
    }
    expect(glance).not.toMatch(/\b(dashboard|glance|sleep|common|charts|activity|recovery|emptyState|errorState)\.[a-zA-Z0-9][a-zA-Z0-9.]*\b/)
  })

  // Labels are unique within a card, not across the page: Today's steps and the week's steps are
  // both "Steps", each under its own card's heading, which is what tells them apart.
  //
  // The usual sentence is visible at most once per card. This replaces "at most one <p class=basis>
  // per card", which no dashboard card can fail since none hands Card a basis. The redesign's point
  // (R3) is that the usual range is drawn behind the strips, not written under every figure; the
  // sentence stays for screen readers (sr-only descriptions, aria-labels), which are stripped first.
  it('writes the usual sentence at most once per card, and no two labels alike in one card', () => {
    const cards = [...glance.matchAll(/<section [^>]*class="card"[^>]*>[\s\S]*?<\/section>/g)].map((m) => m[0])
    expect(cards).toHaveLength(4)
    for (const card of cards) {
      const visible = card
        .replace(/<(p|span|div|table) class="sr-only"[^>]*>[\s\S]*?<\/\1>/g, '')
        .replace(/<[^>]*>/g, ' ')
      expect(visible.match(/your usual/g)?.length ?? 0, visible).toBeLessThanOrEqual(1)
      const labels = [...card.matchAll(/<span class="label">([^<]+)<\/span>/g)].map((m) => m[1])
      expect(new Set(labels).size, card).toBe(labels.length)
    }
    expect([...glance.matchAll(/<span class="label">([^<]+)<\/span>/g)].length).toBeGreaterThan(0)
  })
})

describe('chart tables follow the active language', () => {
  // Every chart's accessible table used to be built from English literals regardless of the
  // active language, which meant a Dutch screen reader user got an English table on both pages.
  //
  // Weekday labels are not checked here any more: the only chart on either of these two pages
  // that carried a weekday column was the daily steps heatmap, and M3d2 moved it to Activity.tsx,
  // which this file's own round trip harness does not stub. Date and absence words still come
  // through every ordinary Sparkline and the heart rate range chart, so they are still worth
  // pinning here: on Recovery since M9b, where that chart moved from the Dashboard.
  it('translates column headers and absence words', () => {
    const nlTables = tables(recoveryNl)
    expect(nlTables).toContain('Datum')
    // In a chart table, not merely somewhere on the page: this used to be satisfied by a tile's
    // own basis line while every table below it stayed English.
    expect(nlTables).toContain('niet gedragen')
    expect(nlTables).toContain('geen meting')
    expect(nlTables).not.toContain('>Date<')
    expect(nlTables).not.toContain('not worn')
    expect(nlTables).not.toContain('no reading')
  })

  // Sleep's own stage name translation moved to sleep-page.test.tsx's "translates sleep stage
  // names through the shared sleep.stage keys, not a second set" alongside the rest of Sleep's
  // coverage, once Sleep left this file's static-render harness (see the comment above `pages`).
})

// With from === to a daily series holds one point, and a card drew a single dot for it on every page.
// A day is no period on an overview: its Day tab opens the dashboard on that day.
describe('Day tab', () => {
  // The dashboard carries the day's own figures and heart rate trace, so neither page draws anything
  // of its own to swap a chart out of (recovery.test.tsx and health-page.test.tsx hold the rest).
  it('opens the dashboard on that day from Recovery', () => {
    expect(recoveryDayAddress).toBe('/?day=2026-08-13')
  })

  it('opens the dashboard on that day from Health', () => {
    expect(healthDayAddress).toBe('/?day=2026-08-13')
  })
})

// Task 11's own coverage: until this task every chart on every page was handed an empty
// annotations/excluded pair (Dashboard's own EMPTY, by name, with a comment calling it a
// milestone boundary) and no chart's onPointClick went anywhere, since no page held a target to
// open the panel with. Recovery, not Dashboard; on its heart rate range since the Recovery
// overview, whose own strips open their day's panel instead (recovery.test.tsx).
describe('annotate wiring', () => {
  const OVERRIDE_DATE = '2026-08-11'
  const OVERRIDE_METRIC = 'heart_rate'
  const OVERRIDE_REASON = 'Watch left charging'
  const HEART_RATE_LABEL = 'Heart rate range'

  async function mountRecoveryWithOverride(): Promise<{ html: string, clickHeartRate: (event: unknown) => void, cleanup: () => void }> {
    const restore = stubFetch([{
      id: 'o1', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: OVERRIDE_DATE, metric: OVERRIDE_METRIC }),
      action: 'exclude', correctedValue: null, reason: OVERRIDE_REASON,
    }])
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), PERSON)
    window.history.replaceState(null, '', RECOVERY_ROUTE)
    const chartsBefore = capturedCharts.length

    act(() => {
      root.render(
        <I18nProvider lng="en"><QueryClientProvider client={client}><Recovery /></QueryClientProvider></I18nProvider>,
      )
    })
    await flush(client, () => container.innerHTML)

    // Found by DOM position, not by capturedCharts' own order: the heart rate range is fed by a
    // query family independent of the period read the overview's strips draw from, and the two can
    // settle (and so mount their echarts instances) in either order - capturedCharts' own order is
    // init() call order, a race, not the page's declared layout (see that array's own doc
    // comment). The rendered DOM is not subject to that race, so this locates the "Heart rate
    // range" card's own host element there and matches it back to its captured entry by identity.
    const heartCard = [...container.querySelectorAll('.card')]
      .find((c) => c.querySelector('.label')?.textContent === HEART_RATE_LABEL)
    const heartHost = heartCard?.querySelector('[role="img"]')
    if (!heartHost) throw new Error('no chart host rendered for the heart rate range card')
    const entry = capturedCharts.slice(chartsBefore).find((c) => c.dom === heartHost)
    if (!entry) throw new Error('no chart mounted')
    const clickHeartRate = clickHandlerOf(entry)

    return {
      html: heartCard!.innerHTML,
      clickHeartRate,
      cleanup: () => {
        act(() => { root.unmount() })
        container.remove()
        restore()
      },
    }
  }

  it('marks the excluded day in its own chart table rather than dropping it', async () => {
    const { html, cleanup } = await mountRecoveryWithOverride()
    try {
      // The heart rate range card's own accessible table, the card the override targets.
      const firstTable = html.match(/<table class="sr-only">[\s\S]*?<\/table>/)?.[0]
      if (!firstTable) throw new Error('no accessible table rendered')
      const row = firstTable.match(new RegExp(`<tr><th scope="row">${formatLocalDate(OVERRIDE_DATE, 'en')}</th>[\\s\\S]*?</tr>`))?.[0]
      if (!row) throw new Error(`no row for ${OVERRIDE_DATE}`)
      // 67: DAYS' own heart_rate value for 2026-08-11 (index 1, 60 + 1*7). Still present, not
      // replaced by an absence word: an override marks a reading, it does not remove it.
      expect(row).toContain('67')
      expect(row).toContain('excluded')
      expect(row).toContain(OVERRIDE_REASON)
      // The untouched day beside it carries neither mark.
      const otherRow = firstTable.match(/<tr><th scope="row">Aug 10, 2026<\/th>[\s\S]*?<\/tr>/)?.[0]
      expect(otherRow, otherRow).not.toContain('excluded')
    } finally {
      cleanup()
    }
  })

  it('opens the panel with the clicked point’s own day and metric, typed by nobody', async () => {
    const { clickHeartRate, cleanup } = await mountRecoveryWithOverride()
    try {
      // dataIndex 1 is the week's second day, 2026-08-11: the same day the override above targets,
      // clicked through the chart rather than read off state a caller assembled by hand.
      act(() => { clickHeartRate({ componentType: 'series', dataIndex: 1 }) })
      const containers = document.querySelectorAll('dialog[open]')
      expect(containers).toHaveLength(1)
      const dialogHtml = containers[0]!.innerHTML
      // annotate.title is "{{metric}} on {{date}}": this asserts the panel opened with the
      // clicked point's own metric and date, not a target the page had to build by hand
      // (AnnotatePanel.tsx builds the target key itself; a page only ever hands it these two
      // fields, see its own doc comment).
      expect(dialogHtml).toContain('Heart rate on Aug 11, 2026')
    } finally {
      cleanup()
    }
  })
})
