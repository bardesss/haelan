// The sweep: mounts every unparameterised page of the real app, under every range preset, one
// step back, every source option, and a handful of real detail pages, against a real seeded
// instance (through startCaptureServer's app.inject() bridge, no port and no network), and records
// what each one asked for. This is what makes the demo's coverage a fact about the running app
// rather than a hand-written list - see the spec's own note on why the coverage guarantee follows
// from the sweep instead of from a separate list test.
//
// Run only through demo/capture/vitest.config.ts (`pnpm demo:capture`, scripts/capture-demo.mjs's
// own job), never through `pnpm test`: this file sits outside every include glob that config
// covers, and vitest.config.ts's own comment explains why that separation has to hold.
//
// Talks to its orchestrator (scripts/capture-demo.mjs) two ways, since the two run as separate
// processes with nothing to share in memory: HAELAN_DEMO_DATA_DIR/HAELAN_DEMO_OUT_DIR/
// HAELAN_DEMO_DAYS/HAELAN_DEMO_REPORT_FILE arrive as environment variables (set when
// capture-demo.mjs spawns this file's own vitest run), and the finished report goes back out as a
// small JSON file at HAELAN_DEMO_REPORT_FILE rather than a marked console line - capture-demo.mjs's
// own comment on why explains the race a stdout line lost silently on Windows.
import { writeFileSync } from 'node:fs'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from '../../apps/web/src/Shell.js'
import { navigate } from '../../apps/web/src/router.js'
import { ROUTES, WORKOUT_ROUTE, NIGHT_ROUTE } from '../../apps/web/src/routes.js'
import { RANGE_KEYS, addDays, datesFor, stepAnchor } from '../../apps/web/src/controls/range.js'
import { ALL_SOURCES } from '../../apps/web/src/controls/source.js'
import { sourcesIn } from '../../apps/web/src/data/pageShell.js'
import { CHART_VARS } from '../../apps/web/src/charts/tokens.js'
import { canonicalUrl } from '../../apps/web/src/demo/canonicalUrl.js'
import { DEMO_CLOCK_MS } from '../../apps/web/src/demo/instant.js'
import { answerLogbook, answersLogbook, logLists } from '../../apps/web/src/demo/logbook.js'
import { flush } from '../../apps/web/test/flush.js'
import { startCaptureServer } from './server.js'
import { markWorkoutsWithoutPage, nutritionWeekLinks, sliceToFirstDay, trimWorkoutLinks, unreachableActivityDays, unreachableDays, unreachableListedWorkouts, unreachableNutritionDays, unreachableNutritionWeeks, unreachableRecordDays, unreachableRecordPeriods, unreachableRecordPeriodWorkouts, unreachableRecordWorkouts, unreachableRouteWorkouts, unreachableWorkoutLinks, unreachableWorkouts, unreachableWorthNoting } from './slice.js'
import { compactRecorded } from './compact.js'
import type { CaptureServer } from './server.js'
import { writeCapture } from '../../scripts/capture-demo.mjs'
import type { WorkoutSession, WorkoutSessionDetail } from '../../apps/web/src/data/useSessions.js'
import type { WorkoutPageData } from '../../apps/web/src/data/useWorkoutPage.js'
import type { Night } from '../../apps/web/src/data/useNights.js'
import type { MetricSeries } from '../../apps/web/src/data/useSeries.js'

// happy-dom applies no stylesheet, so echarts.init's effect throws "missing chart token" the
// moment a chart-bearing card draws - every page test under apps/web/test that mounts a real page
// works around this the same way (dashboard-round-trip.test.tsx's own comment explains why).
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

// The root vitest.config.ts sets this from a setup file (its own comment: React checks it before
// deciding whether act() warnings apply). This config has no setup file of its own - one test file
// is the whole of what it runs - so the flag is set here instead, at the same point every other
// happy-dom suite in this repository sets it.
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const dataDir = process.env.HAELAN_DEMO_DATA_DIR
const outDir = process.env.HAELAN_DEMO_OUT_DIR
const reportFile = process.env.HAELAN_DEMO_REPORT_FILE
// capture-demo.mjs always sets this; the fallback matches its DEFAULT_DAYS for a direct run.
const seededDays = Number(process.env.HAELAN_DEMO_DAYS ?? '371')
if (dataDir === undefined || outDir === undefined || reportFile === undefined) {
  throw new Error(
    'record.tsx needs HAELAN_DEMO_DATA_DIR, HAELAN_DEMO_OUT_DIR and HAELAN_DEMO_REPORT_FILE - run '
    + 'it through `pnpm demo:capture` (scripts/capture-demo.mjs), not directly',
  )
}

// The Amsterdam calendar date the pinned clock (below) reads as "today" - DEMO_CLOCK_MS, not
// DEMO_INSTANT_MS: instant.ts's own comment explains why the archive's exclusive close is the
// wrong instant to read a calendar day off of. Derived rather than a second copy of a date string,
// for the same reason instant.ts derives DEMO_CLOCK_MS itself rather than being handed one.
const DEMO_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(DEMO_CLOCK_MS)

// The routes whose ControlRow offers a real source picker (Activity.tsx through Nutrition.tsx all
// read theirs through usePeriodSource and pass them down). Notes has a ControlRow but no sources
// (its own comment: a note is not read off a device); Settings has no
// ControlRow at all - routes.tsx's own table names every unparameterised path, and this is that
// table minus those two. The Dashboard is not here either since M9b: it is the glance now, which
// has no source picker, so sweeping it by source would only remount one page for nothing.
/**
 * How many days the dashboard steps back through in the demo, the demo day included: five weeks. The
 * seed logs 8, but 56 days of dashboards took the capture over its ceiling (capture-demo.mjs has the
 * measurement), so the oldest 3 weeks in the Logbook have no "View day".
 */
const DAY_WINDOW = 35

/** Every 'YYYY-MM' from `from`'s month through `to`'s, in order. */
function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  let [year, month] = from.slice(0, 7).split('-').map(Number) as [number, number]
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = `${year}-${String(month).padStart(2, '0')}`) {
    months.push(m)
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  return months
}

const SOURCE_ROUTES = new Set(['/activity', '/sleep', '/recovery', '/health', '/weight', '/nutrition'])

/** Whether `path` reads range/anchor from the url at all. Settings and the pages behind its rows are the first
 *  routes in ROUTES that do not (mount()'s own guard comment on Settings). */
function usesPageControls(path: string): boolean {
  // /records (M6c) is the third, and the only one rangeless by design rather than by subject:
  // every figure on it is an all-time figure, so it has no ControlRow at all and its query key
  // carries no range. Five range mounts therefore ask for one already-cached resource, and only
  // the first is owed a landing. The Dashboard (M9b) is the fourth: the glance reads one payload
  // for today and never the range, so only its first mount lands anything new. Body age (this
  // feature) is the fifth: one read at the last scored day, no ControlRow, so likewise. The Logbook
  // is the sixth: always the last 4 weeks and every day logged.
  return path !== '/' && !path.startsWith('/settings')
    && path !== '/records' && path !== '/body-age' && path !== '/logbook'
}

let server: CaptureServer
let restoreFetch: () => void

beforeAll(async () => {
  server = await startCaptureServer(dataDir)
  const original = globalThis.fetch
  globalThis.fetch = server.fetch
  restoreFetch = () => { globalThis.fetch = original }
  // Pinned for real: usePageControls' default anchor and historicalTo both read `new Date()`
  // directly, and so does useSyncStatus' "how long ago" - none of them go through apiGet/apiSend,
  // so swapping fetch above does nothing for them. Left unpinned, every url keyed on "today"
  // (insights, baselines) would carry whatever day this happened to run rather than the seed's own
  // last day, missing on replay against Task 5's own frozen clock and drifting to a new set of keys
  // on every future capture run besides. `vi.setSystemTime` alone, without `vi.useFakeTimers()`
  // first, fakes only `Date` and leaves real timers running - flush()'s own setTimeout-based
  // polling needs those to keep firing.
  vi.setSystemTime(DEMO_CLOCK_MS)
}, 120_000)

afterAll(() => {
  vi.useRealTimers()
  restoreFetch()
  server.close()
})

/**
 * Whether `key` belongs to one of the three queries every page's own ControlRow reads
 * (useSession, useSyncStatus, useSourceNames - the third by the resource name its own query key
 * carries, `sources`, not to be confused with a page's locally computed `sources` prop). Moving
 * from one page to a different one remounts ControlRow (two different pages' control rows are two
 * different fiber positions, never the same component persisting across the switch), which
 * refetches these three regardless of whether the page underneath fetched anything of its own -
 * confirmed against the installed react-query, a bare remount grows the count by two. A guard
 * built on the raw total could not tell that apart from the page's own real fetch, which is
 * exactly the hole recording was chosen to close: a page that issues no requests of its own would
 * still show "growth" on the first mount after a route change.
 */
function isChromeQuery(key: readonly unknown[]): boolean {
  if (key[0] === 'session') return true
  return key[0] === 'person' && (key[2] === 'sync-status' || key[2] === 'sources')
}

/**
 * How many of `client`'s own, non-chrome queries have ever landed a real result. Counts
 * `dataUpdateCount` only, not `errorUpdateCount`: a query that only ever 400s or 404s contributed
 * nothing to `server.recorded` either (captureFetch's own refusals throw before it ever calls
 * `recorded.set`), so counting errors here would call a page that talks to the server and gets
 * nothing back the same "recorded something" that a page which actually got data is.
 */
function successfulLandings(client: QueryClient): number {
  return client.getQueryCache().getAll()
    .filter((query) => !isChromeQuery(query.queryKey as readonly unknown[]))
    .reduce((total, query) => total + query.state.dataUpdateCount, 0)
}

describe('the capture sweep', () => {
  it('mounts every page and records what each one asks for', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)

    /**
     * Pushes `path` into history, mounts the real App tree fresh, and waits for it to settle,
     * then asserts the mount actually landed at least one successful non-chrome query result.
     *
     * That guard is `successfulLandings` growing, not `server.recorded.size` growing: several
     * pages' own annotation overlays (Dashboard's day-annotations panel among them) ask for notes
     * and events over the exact same {from, to} this sweep's own Notes visit uses (both read the
     * same anchor and the same RANGE_KEYS), so by the time /notes is swept every one of its own
     * urls can already be in the manifest from an earlier page - a real, working page, recording
     * nothing NEW while still fetching and rendering correctly. `server.recorded.size` cannot tell
     * that apart from a page whose query silently never fired at all, which is the actual hole
     * this guard exists to catch; `successfulLandings` can, since a real fetch (new url or not)
     * always bumps a query's own `dataUpdateCount` on success. flush() throws on a tree that never
     * starts or never settles - that throw is left to propagate, per this task's own rule that a
     * page which will not settle is the finding, not something to catch and paper over.
     */
    async function mount(path: string, { expectGrowth = true } = {}): Promise<void> {
      const before = successfulLandings(client)
      // navigate(), not a raw window.history call: routes.tsx builds every ROUTES entry's
      // `.element` once, at module load, so `<Dashboard />` (and every other page) is the exact
      // same element object on every visit to '/'. React's reconciler bails out of re-rendering a
      // child it finds referentially identical to what it rendered there last time, which a raw
      // history write leaves nothing to defeat: nothing renders the tree in between, so the next
      // root.render() call reconciles top-down, meets that identical element at Dashboard's
      // position, and skips it - its own hooks, usePageControls among them, never run again, and
      // no new query ever fires. navigate() is what real in-app navigation already always goes
      // through, and it works there for exactly the reason this needs it too: it notifies
      // useSyncExternalStore's subscribers directly, which schedules React's update at the
      // subscribed component's OWN fiber (Dashboard's own usePageControls call, not merely
      // Shell's), bypassing the parent's bailout entirely.
      act(() => {
        navigate(path, { replace: true })
        root.render(<QueryClientProvider client={client}><App /></QueryClientProvider>)
      })
      await flush(client, () => container.innerHTML)
      if (expectGrowth) {
        expect(successfulLandings(client), `${path} landed no successful query`).toBeGreaterThan(before)
      }
    }

    for (const route of ROUTES) {
      // A parameterised path can never be pushed as a real URL (there is no id to fill it with
      // yet) - the detail pages below handle WORKOUT_ROUTE and NIGHT_ROUTE once real ids exist.
      if (route.path.includes(':')) continue

      for (const [index, range] of RANGE_KEYS.entries()) {
        await mount(`${route.path}?range=${range}&on=${DEMO_DATE}`, {
          // Checked on every range, not only the first: a breakage confined to one preset (the
          // Year view, say) would otherwise go unnoticed. Settings is the one exception that still
          // needs one: unlike every other route here, it never calls usePageControls, so its five
          // range mounts genuinely ask for the same, already-fresh resources every time once the
          // first has run - only that first mount is owed new activity. /records (M6c) is in
          // the same position for a reason of its own: it is the one page with no control row
          // at all, because every figure on it is an all-time figure and a range picker there
          // would be a control that either lies or does nothing. Five range mounts therefore
          // ask for one already-cached resource, and only the first is owed a landing.
          expectGrowth: usesPageControls(route.path) || index === 0,
        })
      }
    }

    // The year-over-year comparison, on every range whose control row offers it (ControlRow's
    // canCompare: every range but Day). It used to be the Month view only, because the capture sat
    // near MAX_CAPTURE_BYTES and doubling every other range would have crossed it; compact.ts made
    // the room, and the other ranges' toggles had been answering "no recorded response" underneath
    // data/lastYear.ts drawing nothing.
    for (const route of ROUTES) {
      if (route.path.includes(':') || !usesPageControls(route.path)) continue
      for (const range of RANGE_KEYS) {
        if (range === 'day') continue
        await mount(`${route.path}?range=${range}&on=${DEMO_DATE}&compare=year`)
      }
    }

    const wideFrom = addDays(DEMO_DATE, -(seededDays - 1))

    // Real source ids this seed produced, discovered from the server rather than guessed at:
    // `sourcesIn` parses a merged row's sourceMix, so this asks the server's own rows instead of
    // hardcoding what today's fixtures happen to be named. heart_rate/mean, omitting `source`, is the one request in this whole sweep
    // guaranteed to carry a real mix on every point that has one at all (rollup.ts writes
    // sourceMix null on every per-source row; only a merged row - the all-sources sentinel query -
    // carries one).
    const mixReply = await server.fetch(
      `/api/v1/p/${server.personId}/series?agg=mean&metric=heart_rate&from=${wideFrom}&to=${DEMO_DATE}`,
    )
    const mixBody = await mixReply.json() as Record<string, MetricSeries>
    const discoveredSources = new Set<string>()
    for (const series of Object.values(mixBody)) {
      for (const point of series.points) {
        for (const source of sourcesIn(point.sourceMix)) discoveredSources.add(source)
      }
    }
    discoveredSources.delete(ALL_SOURCES)
    expect(discoveredSources.size, 'the seed produced no per-source rows to discover a picker option from')
      .toBeGreaterThan(0)

    // Ruling B, dimension 1: every source option a picker actually offers, not only the default
    // (ALL_SOURCES itself is already covered by the grid above). The heart rate mix alone is not
    // that: Activity's longer ranges also offer the phone, which only step counts name, and a demo
    // visitor who picked it met "no recorded response". So each page and range is remounted (its
    // reads are already cached) and the options its own source picker renders are read back too.
    for (const path of SOURCE_ROUTES) {
      for (const range of RANGE_KEYS) {
        await mount(`${path}?range=${range}&on=${DEMO_DATE}`, { expectGrowth: false })
        const offered = [...container.querySelectorAll<HTMLOptionElement>('.controls-end select option')]
          .map((option) => option.value)
          .filter((value) => value !== ALL_SOURCES)
        for (const source of new Set([...discoveredSources, ...offered])) {
          await mount(`${path}?range=${range}&on=${DEMO_DATE}&source=${source}`)
        }
      }
    }

    // Ruling B, dimension 2: one step back AND two steps back per range preset, so "previous
    // week"/"previous month" are in the manifest, and so is the anchor one more click past them -
    // every route that reads a range at all, at the default source. Two steps, not one: the
    // critical review's own finding is that ControlRow's back chevron reaches a nothing-recorded
    // anchor in exactly two clicks (record.tsx used to step the anchor back only once), and the
    // fix is to widen the sweep to match rather than to paper over the third click's miss.
    for (const route of ROUTES) {
      if (route.path.includes(':') || !usesPageControls(route.path)) continue
      for (const range of RANGE_KEYS) {
        let anchor = DEMO_DATE
        for (let step = 0; step < 2; step += 1) {
          anchor = stepAnchor(range, anchor, -1)
          await mount(`${route.path}?range=${range}&on=${anchor}`)
        }
      }
    }

    // A bar of Nutrition on 3 months and Year is a week, and its panel links to that week's own page.
    for (const path of unreachableNutritionWeeks(server.recorded)) await mount(path)
    // And the 3 best weeks and months on Records each link to Activity on it. The
    // workouts listed there are mounted with the detail pages below.
    for (const path of unreachableRecordPeriods(server.recorded)) await mount(path)

    // The foods of a day, which Nutrition reads only once its panel is opened: every day the periods
    // above can open, for each source they were read with. Fetched directly, since a mount per day
    // would render a whole page for one read.
    const foodDays = unreachableNutritionDays(server.recorded)
    expect(foodDays.length, 'the seed has no day on the Nutrition page to open').toBeGreaterThan(0)
    for (const url of foodDays) await server.fetch(url)

    // Detail pages: every night and session the default Week and Month lists actually show,
    // rather than a fixed handful of the most recent. The critical review's own finding: the Sleep
    // list's default Week view lists 7 nights while a hardcoded slice(0, 5) captured a detail page
    // for only 5 of them, leaving the other 2 one click away from a manifest miss that used to
    // render as "the instance returned an error" - and a night's own detail page issues its own,
    // single-day {from: localDate, to: localDate} query, a different canonical url from the list's
    // own {from, to} range, so being IN the list response is not enough to make its detail page
    // reachable. Week and Month, not just one: Activity's and Sleep's own default range is
    // whichever a visitor lands on, and the two are exactly the presets ControlRow's segmented
    // control (RANGE_KEYS) offers a click away from each other with no anchor step at all.
    const weekWindow = datesFor('week', DEMO_DATE)
    const monthWindow = datesFor('month', DEMO_DATE)

    async function sessionsIn(range: { from: string, to: string }): Promise<WorkoutSession[]> {
      const reply = await server.fetch(
        `/api/v1/p/${server.personId}/sessions?kind=exercise&from=${range.from}&to=${range.to}`,
      )
      const { items } = await reply.json() as { items: WorkoutSession[] }
      return items
    }

    async function nightsIn(range: { from: string, to: string }): Promise<Night[]> {
      const reply = await server.fetch(
        `/api/v1/p/${server.personId}/sleep/nights?from=${range.from}&to=${range.to}`,
      )
      const { items } = await reply.json() as { items: Night[] }
      return items
    }

    // Deduplicated by id/localDate, not concatenated: the Month window contains the Week window's
    // own days whenever the anchor's week does not cross a month boundary, and mounting the same
    // detail page twice would only cost time, not coverage - but this way it costs neither.
    const sessions = [...new Map(
      [...await sessionsIn(weekWindow), ...await sessionsIn(monthWindow)].map((s) => [s.id, s]),
    ).values()]
    expect(sessions.length, 'the seed produced no exercise sessions in the default week/month views')
      .toBeGreaterThan(0)
    for (const session of sessions) await mount(WORKOUT_ROUTE.replace(':sessionId', session.id))

    const nights = [...new Map(
      [...await nightsIn(weekWindow), ...await nightsIn(monthWindow)].map((n) => [n.localDate, n]),
    ).values()]
    expect(nights.length, 'the seed produced no nights in the default week/month views').toBeGreaterThan(0)
    for (const night of nights) await mount(NIGHT_ROUTE.replace(':localDate', night.localDate))

    // The dashboard's days (M9c): a past day's glance for every day with data in the five weeks
    // ending on the demo day, and the calendar months they fall in. Which days have data is the
    // calendar's own answer (it lists exactly the days daysWithData does), so the arrows, the
    // calendar and this list cannot disagree. Fetched directly, as the wide heart rate series above
    // is: a mount per day would cost a page render each for the same one read. The demo day itself
    // is the plain /glance the sweep already recorded (useDashboardDay drops a `?day=` naming today).
    const windowStart = addDays(DEMO_DATE, -(DAY_WINDOW - 1))
    const glanceDays: string[] = []
    for (const month of monthsBetween(windowStart, DEMO_DATE)) {
      const reply = await server.fetch(`/api/v1/p/${server.personId}/glance/calendar?month=${month}`)
      const { days } = await reply.json() as { days: { localDate: string }[] }
      for (const { localDate } of days) if (localDate >= windowStart && localDate < DEMO_DATE) glanceDays.push(localDate)
    }
    glanceDays.sort()
    expect(glanceDays.length, 'the seed has no day with data in the five weeks before the demo day').toBeGreaterThan(0)
    const firstDay = glanceDays[0]!
    const pastNights = new Set<string>()
    const pastWorkouts = new Set<string>()
    // And the 3 best days of every record on the Records page, most of them before that window: each
    // stands alone in the demo (slice.ts's islandGlance), with its night and its workouts.
    const bestDays = unreachableRecordDays(server.recorded, DEMO_DATE).filter((day) => !glanceDays.includes(day))
    for (const day of [...glanceDays, ...bestDays]) {
      const reply = await server.fetch(`/api/v1/p/${server.personId}/glance?day=${day}`)
      const { sleep, day: { workouts }, recovery } = await reply.json() as
        { sleep: { localDate: string } | null, day: { workouts: { id: string }[] }, recovery: { hrv: { value: number | null, asOfDate: string | null } } }
      // The today card's distance, energy and zone minutes (useActivityDay).
      await server.fetch(`/api/v1/p/${server.personId}/activity/day/${day}`)
      // The recovery card's HRV stretch note reads one day of /hrv-deviation for the HRV reading's own
      // day (RecoveryCard.tsx), once per past day the demo can open; a day without an HRV value asks nothing.
      if (recovery.hrv.value !== null && recovery.hrv.asOfDate !== null) {
        await server.fetch(`/api/v1/p/${server.personId}/hrv-deviation?from=${recovery.hrv.asOfDate}&to=${recovery.hrv.asOfDate}`)
      }
      if (sleep !== null) pastNights.add(sleep.localDate)
      for (const { id } of workouts) pastWorkouts.add(id)
    }

    // One past day through the real page, to prove the reads above are the whole of what it asks for: had
    // it asked for anything else, that url would be recorded for this one day only.
    const beforeDay = new Set(server.recorded.keys())
    await mount(`/?day=${firstDay}`)
    expect([...server.recorded.keys()].filter((url) => !beforeDay.has(url)), 'a past day read more than the loop above did')
      .toEqual([])

    // Everything logged, as whole lists and the chips: the demo works the logbook, any day's log and
    // any day's notes and events out of these (apps/web/src/demo/logbook.ts). Fetched after the mount
    // above, so that check still proves the dashboard reads none of them until the panel is stepped.
    const person = `/api/v1/p/${server.personId}`
    for (const url of logLists(person)) await server.fetch(url)
    // What the server itself answers for them, held against what the demo works out, below.
    const serverAnswers = new Map<string, unknown>()
    for (const path of [
      'logbook/overview', 'logbook', 'logbook?q=knee', `quick-log/day/${DEMO_DATE}`, `quick-log/day/${addDays(DEMO_DATE, -15)}`,
      ...['notes', 'events'].map((list) => `${list}?from=${addDays(DEMO_DATE, -15)}&to=${addDays(DEMO_DATE, -15)}`),
    ]) {
      const reply = await server.fetch(`${person}/${path}`)
      expect(reply.status, path).toBe(200)
      serverAnswers.set(`${person}/${path}`, await reply.json())
    }

    // Each past day's night card links to that night's own page.
    const mountedNights = new Set(nights.map((night) => night.localDate))
    for (const night of [...pastNights].sort()) {
      if (!mountedNights.has(night)) await mount(NIGHT_ROUTE.replace(':localDate', night))
    }
    // And each past day's workouts link to their own pages, most of them before the default
    // Week and Month views the detail sweep above covers.
    const mountedSessions = new Set(sessions.map((session) => session.id))
    for (const id of [...pastWorkouts].sort()) {
      if (!mountedSessions.has(id)) await mount(WORKOUT_ROUTE.replace(':sessionId', id))
    }
    // And every record of a workout opens on its 3 best, which can lie years before anything above
    // mounted. Before the same-route passes below, so a record's own same-route card is
    // followed too.
    for (const { id } of unreachableRecordWorkouts(server.recorded)) await mount(WORKOUT_ROUTE.replace(':sessionId', id))
    // So does every workout listed on the best weeks and months, which can lie as far back.
    for (const { id } of unreachableRecordPeriodWorkouts(server.recorded)) await mount(WORKOUT_ROUTE.replace(':sessionId', id))
    // And a run's same-route card opens the earlier runs on its route, by its link to the previous
    // time and by each dot on its strips; those can lie months before anything above mounted. A few
    // passes, since a page mounted here has a same-route card of its own; a page that never records
    // is left to the check below rather than retried for ever.
    for (let pass = 0; pass < 5; pass += 1) {
      const missing = unreachableRouteWorkouts(server.recorded)
      if (missing.length === 0) break
      for (const { id } of missing) await mount(WORKOUT_ROUTE.replace(':sessionId', id))
    }

    // And what a day finds worth noting links to its week on Health or its month on Weight.
    for (const path of unreachableWorthNoting(server.recorded)) await mount(path)

    // The demo's archive begins on its first captured day (slice.ts's own comment says why the
    // captured JSON is trimmed rather than the server bounded).
    sliceToFirstDay(server.recorded, firstDay)
    const glanceOf = (day: string) => server.recorded.get(`/api/v1/p/${server.personId}/glance?day=${day}`) as
      { nav: { previous: string | null } } | undefined
    expect(glanceOf(firstDay)?.nav.previous, 'the first captured day still steps back').toBeNull()
    // The enumeration above fetched every month the window reaches; this pins that the slice kept
    // them all (it drops months before the first day), or the loop below would pass over nothing.
    for (const month of monthsBetween(windowStart, DEMO_DATE)) {
      expect(server.recorded.has(`/api/v1/p/${server.personId}/glance/calendar?month=${month}`), `no calendar for ${month}`)
        .toBe(true)
    }
    for (const [url, body] of server.recorded) {
      if (!url.includes('/glance/calendar?')) continue
      const calendar = body as { firstDay: string | null, days: { localDate: string }[] }
      expect(calendar.firstDay, url).toBe(firstDay)
      expect(calendar.days.every((day) => day.localDate >= firstDay), url).toBe(true)
    }
    expect(unreachableDays(server.recorded, DEMO_DATE), 'days the dashboard opens that the demo cannot answer').toEqual([])
    expect(unreachableActivityDays(server.recorded), 'days whose distance, energy and zone minutes the demo cannot answer').toEqual([])
    expect(unreachableWorkouts(server.recorded), 'workouts a glance lists that the demo cannot open').toEqual([])
    // The strength workout of a connected app (seed-demo.mjs): on its page with the sets, and merged with
    // the watch's, which is where its heart rate comes from.
    const withSets = sessions.map(({ id }) => server.recorded.get(`${person}/sessions/${id}`) as WorkoutSessionDetail | undefined)
      .filter((session) => (session?.sets?.exercises.length ?? 0) > 0)
    expect(withSets.length, 'workouts with sets in the default week and month').toBe(1)
    expect(withSets[0]!.alternateIds?.length, 'the copies merged into it').toBe(1)
    expect(withSets[0]!.sourceId, 'the watch leads, the app adds the sets').not.toBe(withSets[0]!.sets!.sourceId)
    // With only the app chosen as the source, Activity lists the app's own copy, which links to its own id.
    for (const id of withSets[0]!.alternateIds!) await mount(WORKOUT_ROUTE.replace(':sessionId', id))
    // Nothing mounts a workout's page after this. The check below can only name what the marking missed, so
    // first: the week and the month a visitor opens on list no workout without a page.
    markWorkoutsWithoutPage(server.recorded)
    for (const range of ['week', 'month']) {
      const { workouts } = server.recorded.get(`${person}/activity/period?anchor=${DEMO_DATE}&range=${range}`) as { workouts: { id: string, noPage?: true }[] }
      expect(workouts.length, `workouts in the default ${range}`).toBeGreaterThan(0)
      expect(workouts.filter(({ noPage }) => noPage === true), `workouts in the default ${range} without a page`).toEqual([])
    }
    expect(unreachableListedWorkouts(server.recorded), 'workouts Activity links to that the demo cannot open').toEqual([])
    // The arrows of the workout pages, walked back from the newest: every recorded workout once, and the
    // same way forward again. The comparison with the previous workout is all still there.
    const workoutPage = (id: string) => server.recorded.get(`${person}/workout/${id}`) as WorkoutPageData
    const allPages = () => [...server.recorded.keys()].filter((url) => url.startsWith(`${person}/workout/`)).map((url) => url.split('/workout/')[1]!)
    const compared = allPages().filter((id) => workoutPage(id).previous !== null)
    trimWorkoutLinks(server.recorded)
    expect(allPages().filter((id) => workoutPage(id).previous !== null), 'workouts compared with the previous one').toEqual(compared)
    const own = allPages().filter((id) => workoutPage(id).sessionId === id)
    const walk = (from: string | undefined, way: 'previous' | 'next') => {
      const seen: string[] = []
      for (let id = from ?? null; id !== null && !seen.includes(id); id = workoutPage(id).nav[way]) seen.push(id)
      return seen
    }
    const back = walk(own.find((id) => workoutPage(id).nav.next === null), 'previous')
    expect([...back].sort(), 'workouts the arrow back passes').toEqual([...own].sort())
    expect(walk(back.at(-1), 'next'), 'workouts the arrow forward passes').toEqual([...back].reverse())
    expect(unreachableWorkoutLinks(server.recorded), 'workouts and nights a workout page links to that the demo cannot open').toEqual([])
    expect(unreachableRouteWorkouts(server.recorded), 'workouts a same-route card opens that the demo cannot open').toEqual([])
    expect(unreachableRecordWorkouts(server.recorded), 'workouts a record opens that the demo cannot open').toEqual([])
    expect(unreachableRecordDays(server.recorded, DEMO_DATE), 'days a record opens that the demo cannot answer').toEqual([])
    expect(unreachableRecordPeriods(server.recorded), 'weeks and months a record links to that the demo cannot open').toEqual([])
    expect(unreachableRecordPeriodWorkouts(server.recorded), 'workouts a best week or month lists that the demo cannot open').toEqual([])
    expect(unreachableWorthNoting(server.recorded), 'pages a worth noting item opens that the demo cannot answer').toEqual([])
    expect(unreachableNutritionDays(server.recorded), 'days Nutrition opens that the demo cannot answer').toEqual([])
    expect(unreachableNutritionWeeks(server.recorded), 'weeks Nutrition links to that the demo cannot open').toEqual([])
    // Without a week to link to, the line above would pass over nothing.
    expect(nutritionWeekLinks(server.recorded).size, 'no captured Nutrition period has a week to open').toBeGreaterThan(0)
    const recordedRead = async (path: string) => server.recorded.get(canonicalUrl(path))
    for (const [url, answer] of serverAnswers) {
      expect(await answerLogbook(url, {
        today: DEMO_DATE, read: recordedRead, hasGlance: (day) => server.recorded.has(canonicalUrl(`${person}/glance?day=${day}`)),
      }), `${url} as the demo works it out`).toEqual(answer)
    }
    // So none of these has to be kept.
    for (const url of [...server.recorded.keys()]) if (answersLogbook(url)) server.recorded.delete(url)

    // The manifest itself still has to be non-empty (writeCapture's own refusal), which is a
    // stricter, whole-sweep fact that every per-mount landing check above cannot by itself
    // guarantee (a landing can, in principle, be a response `recorded` never sees - though nothing
    // in this app answers a GET with anything but JSON today).
    expect(server.recorded.size).toBeGreaterThan(0)

    act(() => { root.unmount() })
    container.remove()

    // Last, after every check above has read the bodies as the server sent them (compact.ts's own
    // comment says which fields go and why no page misses them).
    compactRecorded(server.recorded)
    const report = writeCapture(outDir, server.recorded)
    // A synchronous file write, not a marked console line - see this file's own header comment
    // and capture-demo.mjs's own comment on reportFile for the stdout race a line could lose.
    writeFileSync(reportFile, JSON.stringify(report))
  }, 30 * 60_000)
})
