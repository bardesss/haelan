// Drives the built demo in a real browser and asserts that no page is wider than the screen it is
// on. Nothing in the vitest suite can do this: apps/web renders to static markup, and happy-dom
// has no layout engine, so a document 700px wide inside a 375px viewport is invisible to every
// test in the repository.
//
// A script rather than a test, for the reason capture-demo.mjs gives: it needs a built artifact
// and a real browser, neither of which belongs in a suite that is meant to run in seconds.
//
// Usage: pnpm layout:check   (expects apps/web/dist-demo, built with `pnpm demo:build`)
//
// The demo build serves its assets under the `/haelan/demo/` prefix - the same base the published
// site uses - rather than at the root, so the server below maps that prefix onto `dist-demo`, and
// every route URL is built underneath it.

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright'
import {
  BAND, BAND_WIDTHS, PHONE, ROTATE_FROM, ROTATE_TO, SETTLE_MS, SHORT, TOUCH_MIN,
  describeTargets, smallTargets,
} from './layout-shared.mjs'

const DIST = resolve('apps/web/dist-demo')
const DEMO_PREFIX = '/haelan/demo'

// Every route ROUTES.tsx declares, the two parameterised detail routes included, spelled the same
// way ROUTES.tsx itself spells them (`:sessionId`, `:localDate`) - layout-routes.test.ts's own
// coverage check compares this file against ROUTES exactly, with no exclusion for a `:` segment.
// Resolved into real URLs below, once the built demo (and so its capture manifest) exists.
const RAW_ROUTES = JSON.parse(await readFile(resolve('scripts/layout-check-routes.json'), 'utf8'))

// The one route whose control row is the widest thing on it, which is where the rest of the
// band below the breakpoint is swept. Demo-specific, so it stays here rather than in the shared
// module: the boot harness has no rail and no control row to sweep.
const BAND_ROUTE = '/activity'
// Long enough for a "Show all", with workouts the demo has a page of and ones it has not.
const WORKOUTS_ROUTE = '/activity?range=3months'
// What the list shows before it (ExpandableList.tsx).
const LIST_VISIBLE = 7
// The Records page's category cards take the row between 900 and 1200px and pair above it
// (PATTERNS.md, "Per sport"): two layouts no width above reaches, so each is measured once here.
const RECORDS_ROUTE = '/records'
const RECORDS_WIDTHS = [1000, 1280]
// A desktop width, for the checks that only need one.
const WIDE = { width: 1280, height: 740 }
const RECORDS_PAIRED_FROM = 1200
// The narrowest phone still sold.
const NARROW_PHONE = 320

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
}

function startServer() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0])
    // Everything the demo build emits is referenced under /haelan/demo/..., so a request outside
    // that prefix has nothing behind it either - fall through to the SPA shell the same way an
    // unmatched path under the prefix does.
    const underPrefix = path === DEMO_PREFIX || path.startsWith(`${DEMO_PREFIX}/`)
    const rest = underPrefix ? path.slice(DEMO_PREFIX.length) || '/' : path
    const file = join(DIST, rest)
    // SPA fallback: the demo routes with pushState, so /haelan/demo/sleep has no file behind it.
    // This is the same behaviour the published site gets from its 404.html.
    const target = rest !== '/' && existsSync(file) && extname(file) ? file : join(DIST, 'index.html')
    res.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream' })
    res.end(await readFile(target))
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

const failures = []
function check(condition, label) {
  if (!condition) failures.push(label)
}

/**
 * Whether `selector` is actually paintable at two points inside `box`, not merely positioned
 * there. `boundingBox` reports layout geometry, which agrees with what CSS says the box should be
 * even when an ancestor's `overflow` clips it away or something else paints over it - exactly what
 * `.rail`'s own `overflow-y: auto` (app.css) does to the absolutely positioned `.status-popover`
 * sitting inside it, at both the expanded and the collapsed rail width, and a `boundingBox`-only
 * check cannot tell that apart from a popover that actually rendered on screen.
 * `document.elementFromPoint` answers the honest question instead: what element the browser would
 * actually deliver a click to at that pixel. Two points, not the centre alone: the popover's own
 * left edge sits flush with the rail's padding, so a clip at the rail's right edge (the expanded
 * case) can still leave the centre point inside the unclipped remainder while the popover's own
 * right portion is gone - `nearRightEdge` is what catches that. `selector` is looked up fresh
 * against `document`, not scoped under `.rail-foot` or `.rail`, so this also survives the popover
 * moving into a portal under `document.body` in a later change - only how the element is found
 * would need to differ then, not this check. The same `selector` is what the painted element is
 * walked up against, so one probe serves every floating layer: the status popover and the person
 * menu beside it (`.rail-menu`) are both checked with it.
 */
async function paintableAt(page, selector, box) {
  return page.evaluate(({ selector, box }) => {
    const target = document.querySelector(selector)
    if (target === null) return false
    const points = [
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      { x: box.x + box.width - 2, y: box.y + box.height / 2 },
    ]
    return points.every(({ x, y }) => {
      const painted = document.elementFromPoint(x, y)
      return painted !== null && painted.closest(selector) === target
    })
  }, { selector, box })
}

// Declared at module scope, unlike panelsOpened above it in the try block: the closing summary
// line below reads this after the try/finally has run, and a `let` scoped to the try block would
// not reach that far.
let statusPanelsOpened = 0
// The person menu's own count, at module scope for the same reason: the summary line reads it.
let personMenusOpened = 0
// The day navigation's calendar, opened once as the phone sheet and once as the popover above it.
let calendarsOpened = 0
// The quick-log panel (M9c), opened once as the phone sheet and once as the popover above it.
let logPanelsOpened = 0
let settingRowsOpened = 0
let sourceRowsOpened = 0
let sourceListsOpened = 0
let joinFormsOpened = 0
// The workouts on Activity, all shown, on a phone and a wide window in each language.
let workoutListsSeen = 0
// The corrections list, measured with rows once per language.
let correctionsListsSeen = 0
// Every table on every route, opened and measured at each of TABLE_WIDTHS, both languages together.
let tablesSeen = 0
// The Logbook, its days, its rows of dots and its window, once per language.
let logbooksSeen = 0

// Every control `isExemptInlineLink` excused from the 44px rule across this whole run, with the
// sweep that found it. An exemption that nothing counts is an exemption that can widen in
// silence - the caveat in the pull request body promises this number stays visible, and a
// printed line plus the pin below is what makes that true rather than aspirational.
const exempted = []
// Two, once per language: the Google console link in the row Google on /settings
// (GooglePermissions.tsx), which sits inside a sentence of its steps and is drawn here because
// INJECTED_STATUS carries a missing permission. It is the same link in the same kind of sentence as the wizard's Google step, which
// this harness cannot reach (the boot harness pins that one at 1). Every other control the demo
// carries is a discrete target, so another one is either another genuine inline link in running
// prose - in which case say so here - or the exemption widening past what it was written for.
const EXPECTED_EXEMPTIONS = 2

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('No demo build found. Run: pnpm demo:build')
  process.exit(1)
}

// The workout and the night page draw real traces: the seed writes heart rate every minute of a
// workout, and heart rate, HRV and SpO2 every five minutes of a night.
//
// The two parameterised routes' real ids, read out of the built demo's own capture manifest
// (vite.demo.config.ts's demoFixtures plugin copies demo/capture/out/ to dist-demo/demo-api/)
// rather than out of the capture directory directly - this is the exact file the demo itself
// fetches from, so a route this check builds is guaranteed reachable by the same build it is
// checking. Never hardcoded: a re-capture reassigns every id (writeCapture hashes each URL), and a
// hardcoded id would rot into a 404 the SPA renders as an empty page - no over-wide element, no
// missing hit target - that this check would happily wave through.
const manifestPath = join(DIST, 'demo-api/manifest.json')
if (!existsSync(manifestPath)) {
  console.error(`No capture manifest found at ${manifestPath}. Run: pnpm demo:capture && pnpm demo:build`)
  process.exit(1)
}
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
const manifestUrls = Object.keys(manifest)

// A real session id, read off a captured `/sessions/:id` detail read (sessionPath in
// useWorkoutSession.ts) rather than off the `/sessions` list, which never appears in the manifest
// under a URL carrying an id at all.
const SESSION_ID = manifestUrls
  .map((url) => url.match(/^\/api\/v1\/p\/[^/]+\/sessions\/([0-9a-f]+)$/))
  .find((match) => match !== null)?.[1] ?? null

// A real night's own local date, read off the night page's own single-object read
// (useNightPage.ts's `GET /p/:personId/night/:localDate`, M10a-2's redesigned page) - not off a
// week/month list request, which answers with several nights at once and names none of them in its
// own URL.
const NIGHT_DATE = manifestUrls
  .map((url) => url.match(/^\/api\/v1\/p\/[^/]+\/night\/([^/?]+)$/))
  .find((match) => match !== null)?.[1] ?? null

// A past day the dashboard can open (M9c), read off a captured `/glance?day=` the same way: the
// latest one, the day before the demo day, so its calendar month is the demo's own and carries
// days to pick, the selected day, today and grey days after it.
const PAST_DAY = manifestUrls
  .map((url) => url.match(/^\/api\/v1\/p\/[^/]+\/glance\?day=(\d{4}-\d{2}-\d{2})$/)?.[1] ?? null)
  .filter((day) => day !== null)
  .sort()
  .at(-1) ?? null

if (SESSION_ID === null || NIGHT_DATE === null || PAST_DAY === null) {
  console.error(
    'layout:check could not find a workout session, a night and a past day in the capture manifest '
    + `(session: ${SESSION_ID}, night: ${NIGHT_DATE}, past day: ${PAST_DAY}) - the seed this capture `
    + 'ran against produced none in the window record.tsx sweeps.',
  )
  process.exit(1)
}
const DAY_ROUTE = `/?day=${PAST_DAY}`

// The latest past day with something worth noting: the strip above the dashboard's cards, which an
// ordinary day does not have. Read out of the capture, whose dates move with every seed.
let notingDay = null
for (const url of manifestUrls) {
  const day = url.match(/^\/api\/v1\/p\/[^/]+\/glance\?day=(\d{4}-\d{2}-\d{2})$/)?.[1]
  if (day === undefined || (notingDay !== null && day < notingDay.day)) continue
  const { worthNoting } = JSON.parse(await readFile(join(DIST, 'demo-api', manifest[url]), 'utf8'))
  if (worthNoting?.length > 0) notingDay = { day, file: manifest[url], items: worthNoting.length }
}
if (notingDay === null) {
  console.error('layout:check found no day with something worth noting in the capture manifest')
  process.exit(1)
}
// All four at once, in their longest words, which no demo day has.
const ALL_WORTH_NOTING = [
  { kind: 'vital', metric: 'daily_spo2', value: 91.2, standing: 'below' },
  { kind: 'vital', metric: 'sleep_temperature', value: 34.6, standing: 'above' },
  { kind: 'record', of: 'session', category: 'run', record: 'fastest-half', value: 6962, more: 3 },
  { kind: 'weight', value: 104900, direction: 'down', gapDays: 128 },
]

// The status panel as a real instance can answer it and the demo's own capture never does: a device
// named by a Health Connect package with its hash suffix, and a sync failure whose stored message is
// an HTTP body. Both are single unbroken words far wider than the 20rem panel. The owner's panel
// showed a sideways scrollbar and every row cut at its left edge because of the first; the second
// is the same shape arriving by way of the failures list this check would otherwise never see.
//
// Injected here, into the captured /api/status the built demo fetches, rather than seeded by
// scripts/seed-demo.mjs, for three reasons. The published demo stays as it is - a stranger's first
// look at the status panel is not a failed sync and a package name. The check stops depending on
// a recapture: demo/capture/out is rebuilt only when CI sees demo files change, and a seed change
// would leave every older capture unable to fail this check. And it stops depending on how sources
// are named: a package this long could one day resolve to a friendly default name, which would
// quietly turn a seeded long name into a short one and this assertion into a check of nothing.
//
// Synthetic, both of them: an invented hash, and a failure nobody's sync produced.
const LONG_SOURCE_NAME = 'com.android.healthconnect.phone.0a1b2c3d4e5f60718293a4b5c6d7e8f9'
const LONG_FAILURE = '[schema_drift] 400 listing steps: {"error":{"code":400,"message":"Invalid'
  + '_filter_expression_near_token_0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f6","status":"INVALID_ARGUMENT"}}'
const STATUS_FILE = manifest['/api/status'] ?? null
if (STATUS_FILE === null) {
  console.error('layout:check found no /api/status in the capture manifest; the status panel checks need one')
  process.exit(1)
}
const capturedStatus = JSON.parse(await readFile(join(DIST, 'demo-api', STATUS_FILE), 'utf8'))
const googleConnection = capturedStatus.connections.find((c) => c.kind === 'google')
if (googleConnection === undefined) {
  console.error('layout:check found no Google connection in the captured /api/status to add a long name to')
  process.exit(1)
}
googleConnection.devices.unshift({
  sourceId: 'layout-check-long-name', name: LONG_SOURCE_NAME,
  lastReportedDate: googleConnection.devices[0]?.lastReportedDate ?? null, stale: false, choice: null, metrics: [],
})
if (googleConnection.problem === null) capturedStatus.problems += 1
googleConnection.problem = 'sync_failed'
googleConnection.failures = [{ dataType: 'steps', lastError: LONG_FAILURE, lastErrorAtMs: googleConnection.lastDeliveryAtMs }]
// Beside the failure rather than instead of it: the panel shows both, and the row Google on
// Settings, whose permission steps no capture has a reason to hold, is drawn from the same field.
googleConnection.missingPermission = {
  dataTypes: ['electrocardiogram', 'irregular-rhythm-notification'],
  scopes: ['ecg', 'irn'].map((name) => `https://www.googleapis.com/auth/googlehealth.${name}.readonly`),
}
const INJECTED_STATUS = JSON.stringify(capturedStatus)

// The corrections list on /settings/corrections, which the capture holds empty: the seeded person never corrected
// anything, so every sweep measured the empty message and none of them the table. It was 854px wide on
// a 390px screen in Dutch, with its Remove buttons out of sight (issue #618).
//
// Injected for the reasons the status above is. One row of each scope and action, and in them the
// words that cannot wrap at a space: a source named by its package, a session's id, a pasted address.
// The page's own words come from its catalogues, so a row is only as wide as its language makes it.
const OVERRIDES_FILE = manifest['/api/v1/p/demo/overrides'] ?? null
if (OVERRIDES_FILE === null) {
  console.error('layout:check found no corrections list in the capture manifest to put rows in')
  process.exit(1)
}
const INJECTED_CORRECTIONS = [
  { scope: 'day_metric', targetKey: { localDate: '2026-08-15', metric: 'active_zone_minutes' }, action: 'confirm', reason: 'Ok' },
  { scope: 'day_metric', targetKey: { localDate: '2026-08-14', metric: 'steps' }, action: 'exclude', reason: 'The phone stayed at home on the kitchen table all day' },
  { scope: 'sample', targetKey: { source: LONG_SOURCE_NAME, metric: 'respiratory_rate', utcMs: 1786700000000 }, action: 'correct', correctedValue: 14.5, reason: 'https://example.test/a-page-somebody-pasted-as-their-reason-0a1b2c3d4e5f' },
  { scope: 'session', targetKey: { session: '0a1b2c3d4e5f60718293a4b5c6d7e8f9' }, action: 'exclude', reason: 'Imported twice' },
  { scope: 'session', targetKey: {}, action: 'exclude', reason: 'A key nothing can read' },
].map((row, i) => ({ correctedValue: null, ...row, id: `layout-check-correction-${i}`, targetKey: JSON.stringify(row.targetKey) }))
const INJECTED_OVERRIDES = JSON.stringify({ items: INJECTED_CORRECTIONS })
// The Records read with what the demo has none of and a real archive can: ten years of days, a record of
// five digits, a new one under the longest name, a time on every distance a run is measured over, near
// misses and a best of this year in their longest words, and as many weeks as the server sends, the best one
// over New Year and still running.
const ALL_TIME_FILE = manifest['/api/v1/p/demo/all-time'] ?? null
if (ALL_TIME_FILE === null) {
  console.error('layout:check found no Records read in the capture manifest')
  process.exit(1)
}
const FAR = [['fastest-half', 6962], ['fastest-marathon', 14346]]
function wideRecords(all) {
  const tenYears = (value) => ({ size: 10, values: Array.from({ length: 365 }, (_, i) => (i === 200 ? value : value * (0.5 + (i * 37 % 45) / 100))), record: 200 })
  const run = all.sessionRecords.find((record) => record.category === 'run' && record.kind === 'fastest-10k')
  const times = (mark, value) => ({ ...mark, value })
  const near = (record, off) => ({ ...record.top[0], localDate: '2025-12-28', value: record.value - off })
  const newYear = { from: '2025-12-29', to: '2026-01-04' }
  return {
    ...all,
    records: all.records.map((record) => {
      const value = record.metric === 'steps' ? 48030 : record.value
      return {
        ...record, value, isNew: record.metric === 'floors', bars: tenYears(value),
        almost: record.metric === 'steps' ? { localDate: '2025-12-28', value: value - 480 } : record.almost,
        yearBest: record.metric === 'distance' ? near(record, 100_000) : record.yearBest,
        top: record.top.map((mark, i) => (record.metric === 'steps' ? times(mark, value - i) : mark)),
        history: record.history.map((mark, i, marks) => (i === marks.length - 1 ? times(mark, value) : mark)),
      }
    }),
    totals: all.totals.map((total) => (total.range === 'month' ? { ...total, value: total.value * 5 } : {
      ...total, ...newYear, value: total.value * 5, perDay: total.perDay * 5, running: true, bars: { ...tenYears(1), size: 5, values: tenYears(1).values.slice(0, 120), record: 60 },
      top: total.top.map((sum) => ({ ...sum, ...newYear, value: total.value * 5 })),
    })),
    sessionRecords: all.sessionRecords.map((record) => ({ ...record, yearBest: near(record, 0) })).flatMap((record, i) => (all.sessionRecords[i] !== run ? [record] : [record, ...FAR.map(([kind, value]) => ({
      ...run, kind, value, before: null, top: [times(run.top[0], value)], history: [times(run.history.at(-1), value)],
    }))])),
  }
}
/** Records with that read in place of the demo's. */
async function openWideRecords(recordsPage) {
  await recordsPage.route(`**${DEMO_PREFIX}/demo-api/${ALL_TIME_FILE}`, async (route) =>
    route.fulfill({ json: wideRecords(await (await route.fetch()).json()) }))
  await recordsPage.goto(routeUrl(RECORDS_ROUTE), { waitUntil: 'networkidle' })
}
const CORRECTIONS_ROUTE = '/settings/corrections'
const LOCALES = ['en', 'nl']

// What the tables below hold at their widest, which the demo's own days never do: a day of oxygen the
// reader left out, which says so in every cell, and a note and an event holding an address with no space
// to break at. Injected for the reasons the status above is, and on the last past day, which is inside
// the period every page opens on.
const PASTED = 'https://example.test/a-page-somebody-pasted-as-their-note-0a1b2c3d4e5f'
const LEFT_OUT_OXYGEN = JSON.stringify({ items: [{
  id: 'layout-check-oxygen', scope: 'day_metric', action: 'exclude', correctedValue: null, reason: PASTED,
  targetKey: JSON.stringify({ localDate: PAST_DAY, metric: 'spo2' }),
}] })
const filesOf = (pattern) => new Set(manifestUrls.filter((url) => pattern.test(url)).map((url) => manifest[url]))
const OXYGEN_FILES = filesOf(/\/series\?(.*&)?metric=spo2(&|$)/)
// The whole lists alone (LOG_SPAN in apps/web/src/demo/logbook.ts): the demo works every answer about a day out of them.
const NOTES_FILES = filesOf(/\/notes\?from=2000-01-01&/)
const EVENTS_FILES = filesOf(/\/events\?from=2000-01-01&/)
const wideAnswer = {
  [OVERRIDES_FILE]: () => LEFT_OUT_OXYGEN,
}
for (const file of OXYGEN_FILES) {
  wideAnswer[file] = (body) => JSON.stringify({
    ...body, spo2: { ...body.spo2, points: body.spo2.points.filter((point) => point.localDate !== PAST_DAY) },
  })
}
for (const file of NOTES_FILES) {
  wideAnswer[file] = (body) => JSON.stringify({ ...body, items: [
    ...body.items, { id: 'layout-check-note', localDate: PAST_DAY, body: `${PASTED} and what it said` },
  ] })
}
for (const file of EVENTS_FILES) {
  wideAnswer[file] = (body) => JSON.stringify({ ...body, items: [...body.items, {
    id: 'layout-check-event', kind: 'medication', startedAtMs: 1788243000000, startedAtOffsetMinutes: 120,
    endedAtMs: null, endedAtOffsetMinutes: null, value: 1234.56, note: PASTED, localDate: PAST_DAY,
  }] })
}
// The pages it opens: every route, and a few more workouts, since the figures a workout has and the one
// before it set how wide its tables are.
const TABLE_WORKOUTS = manifestUrls
  .map((url) => url.match(/^\/api\/v1\/p\/[^/]+\/sessions\/([0-9a-f]+)$/)?.[1])
  .filter((id) => id !== undefined && id !== SESSION_ID)
  .slice(0, 3)
// The widths it measures at: a phone, and the narrowest window for each set of columns the workout
// comparison has beside the rail (app.css: this one and the previous, then the usual, then the best as well),
// and the narrowest with two cards to a row.
const TABLE_WIDTHS = [PHONE.width, BAND.width, 701, 821, 901]
// The tables this sweep is for, by the route each is on: a sweep that no longer meets one checks nothing.
const PHONE_TABLES = [
  { route: '/logbook', name: 'a logged day', selector: '.logbook-day' },
  { route: '/health', name: 'the oxygen range', selector: '.chart-table tbody tr td:nth-child(6)' },
  { route: `/activity/${SESSION_ID}`, name: 'the workout heart rate', selector: '.chart-table tbody tr td:nth-child(6)' },
  { route: `/activity/${SESSION_ID}`, name: 'the workout beside the previous one', selector: '.workout-compared' },
]

/**
 * What the Logbook has and no table does: on a phone, that the words above each row of dots stay apart
 * and in their card, that no logged day is wider than its place, and that its controls can be tapped.
 * Then the window to correct a day, with the pasted address in it, on a phone and on a wide window.
 */
async function logbookFits(page, where) {
  const rows = await page.locator('.logbook-row').evaluateAll((nodes) => nodes.map((node) => {
    const [name, count] = ['.logbook-row-name', '.logbook-row-count'].map((part) => node.querySelector(part).getBoundingClientRect())
    const card = node.closest('.card').getBoundingClientRect()
    return { text: node.textContent, fits: name.left >= card.left && name.right <= count.left && count.right <= card.right }
  }))
  check(rows.length > 0, `${where} draws no rows to measure`)
  for (const row of rows) check(row.fits, `${where} at ${PHONE.width}px: "${row.text}" does not fit above its dots`)
  const wide = await page.locator('.logbook-day').evaluateAll((nodes) => nodes
    .filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.dataset.day))
  check(wide.length === 0, `${where} at ${PHONE.width}px: wider than its place: ${wide.join(', ')}`)
  const inPage = await smallTargets(page, 'main')
  check(inPage.small.length === 0, `${where}: ${inPage.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(inPage.small)}`)
  for (const size of [PHONE, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size)
    await page.locator(`.logbook-day[data-day="${PAST_DAY}"] .logbook-day-ways button`).click()
    const dialog = page.locator('dialog.log-sheet[open]')
    const shown = await dialog.locator('.log-event').first().waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(shown, `${where} at ${size.width}px: the window for ${PAST_DAY} did not open with its events`)
    if (!shown) return false
    const inner = await dialog.evaluate((node) => ({ content: node.scrollWidth, width: node.clientWidth, left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right }))
    check(inner.content <= inner.width + 1, `${where} at ${size.width}px: the window holds ${inner.content}px in ${inner.width}px`)
    check(inner.left >= -1 && inner.right <= size.width + 1, `${where} at ${size.width}px: the window is off the screen`)
    if (size === PHONE) {
      const inWindow = await smallTargets(page, 'dialog.log-sheet[open]')
      check(inWindow.small.length === 0, `${where}, in the window: ${inWindow.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(inWindow.small)}`)
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => check(false, `${where}: Escape did not close the window`))
  }
  await page.setViewportSize(PHONE)
  return true
}

/**
 * Whether an open status panel scrolls sideways, and whether the long name above is really in it.
 * scrollWidth over clientWidth on the panel's own scroll container, the popover or the dialog: the
 * page-wide measure the route sweep uses cannot see this, because both are fixed or top-layer
 * boxes whose overflow never reaches the document. `overflow-x: hidden` on them (app.css) hides a
 * scrollbar but not the measurement - a hidden-overflow element still reports its content's full
 * scrollWidth - so a row that overflows still fails here even though the reader can no longer
 * scroll to it.
 *
 * The other two checks keep the first honest. A panel that never rendered the long name would pass
 * the overflow test trivially, so the name has to be there and actually truncated (wider than its
 * box). And the day beside it has to stay on the name's line, which is what "the day column never
 * wraps" means to a reader: a long name must not push its date down into a second row.
 */
async function statusPanelFits(page, selector, where) {
  const fit = await page.evaluate(({ selector, name }) => {
    const panel = document.querySelector(selector)
    const nameEl = [...(panel?.querySelectorAll('.status-device-name') ?? [])].find((el) => el.textContent === name) ?? null
    const day = nameEl?.parentElement?.querySelector('.status-device-day') ?? null
    return panel === null ? null : {
      scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth,
      named: nameEl !== null, truncated: nameEl !== null && nameEl.scrollWidth > nameEl.clientWidth,
      sameLine: nameEl !== null && day !== null
        && Math.abs(nameEl.getBoundingClientRect().top - day.getBoundingClientRect().top) < 2,
      failure: panel.querySelector('.status-failure details .status-failure-raw') !== null,
      permission: panel.querySelector('.status-permission a') !== null,
    }
  }, { selector, name: LONG_SOURCE_NAME })
  check(fit !== null, `${where}: not found to measure`)
  if (fit === null) return
  check(fit.scrollWidth <= fit.clientWidth,
    `${where} overflows sideways: ${fit.scrollWidth}px of content in a ${fit.clientWidth}px panel`)
  check(fit.named, `${where} did not render the injected long device name`)
  check(fit.truncated, `${where}: the long device name is not truncated inside its own box`)
  check(fit.sameLine, `${where}: the long device name pushed its day onto another line`)
  check(fit.failure, `${where} did not render the injected sync failure`)
  check(fit.permission, `${where} did not render the injected missing permission`)

  // Then again with every Details open: a closed <details> lays out nothing of its content, so the
  // raw HTTP body only reaches the panel's width once a reader asks for it. Closed again after, so
  // the rest of the sweep meets the panel as it opened.
  const opened = await page.evaluate((selector) => {
    const panel = document.querySelector(selector)
    const details = [...(panel?.querySelectorAll('details') ?? [])]
    for (const d of details) d.open = true
    const answer = { count: details.length, scrollWidth: panel?.scrollWidth ?? 0, clientWidth: panel?.clientWidth ?? 0 }
    for (const d of details) d.open = false
    return answer
  }, selector)
  check(opened.count > 0 && opened.scrollWidth <= opened.clientWidth,
    `${where} overflows sideways with its failure details open: ${opened.scrollWidth}px in ${opened.clientWidth}px `
      + `(${opened.count} details)`)
}

const ROUTE_PARAMS = { sessionId: SESSION_ID, localDate: NIGHT_DATE }

function resolveRoute(route) {
  return route.replace(/:(\w+)/g, (whole, name) => {
    const value = ROUTE_PARAMS[name]
    if (value === undefined) throw new Error(`layout-check-routes.json names an unresolvable parameter ${whole} in ${route}`)
    return value
  })
}

// Resolved, concrete URLs for every sweep below. RAW_ROUTES (the unresolved templates) is still
// used on its own further down, where the check needs to tell a parameterised route apart from one
// the rail can actually link to.
const ROUTES = RAW_ROUTES.map(resolveRoute)

// The two routes that open the annotate panel from a control the check can click by name, rather
// than from a tap on a plotted point. Declared beside ROUTES because the run's closing line counts
// them; the reasoning for the pair is with the sweep that uses them.
//
// `reveal` is an optional selector clicked once before `opener` is located, for an opener a real
// browser hides until something else opens it first. The night route's own opener sits inside
// NightAbout's `<details>` (M10a-2 task 7), which the design keeps closed by default and which a
// real Chromium hides while closed - happy-dom does not, which is exactly why this check exists
// on top of the vitest suite (see the file's own top comment on why plain unit tests cannot see
// this). Clicking the `<summary>` opens the fold the same way a reader's own click would. The
// workout route's annotate button moved into WorkoutAbout's fold the same way (M10a-3).
const PANEL_OPENERS = [
  { route: resolveRoute('/activity/:sessionId'), opener: '.workout-actions button.button', reveal: '.detail-about summary' },
  { route: resolveRoute('/sleep/night/:localDate'), opener: '.night-session button.button', reveal: '.detail-about summary' },
]

// The household on /settings, which the capture holds as the one demo person. Injected for the reasons
// the status above is: a row for each button a person can have, and the longest line a row can carry.
const MEMBERS_FILE = manifest['/api/members'] ?? null
if (MEMBERS_FILE === null) {
  console.error('layout:check found no /api/members in the capture manifest; the settings rows check needs one')
  process.exit(1)
}
const capturedMembers = JSON.parse(await readFile(join(DIST, 'demo-api', MEMBERS_FILE), 'utf8'))
const layoutMember = (name, over) => ({
  ...capturedMembers.items[0], personId: `layout-${name}`, displayName: name, isAdmin: false,
  accountId: `layout-${name}`, username: name.toLowerCase(), ...over,
})
capturedMembers.items.push(
  layoutMember('Maximiliana-Alexandrina', {
    isAdmin: true, sync: { oldestSuccessAtMs: capturedMembers.items[0].lastLoginAtMs - 2 * 86_400_000, neverSucceeded: 1, failing: 6, due: 37 },
  }),
  layoutMember('Robin', { state: 'disabled' }),
  layoutMember('Noor', {
    state: 'invited', accountId: null, username: null, inviteId: 'layout-invite',
    inviteExpiresAtMs: capturedMembers.items[0].lastLoginAtMs + 6 * 86_400_000, lastLoginAtMs: null, sync: null,
  }),
  layoutMember('Sam', { state: 'expired', accountId: null, username: null, inviteId: null, lastLoginAtMs: null, sync: null }),
)
const INJECTED_MEMBERS = JSON.stringify(capturedMembers)

// The demo has two sources, each a device or app of its own, so its Sources page has no group to
// measure. This is one of seven, one of two with a row joined to it, and one taken out of its group. Every name is made up.
const SOURCES_FILE = manifest['/api/v1/p/demo/sources?activity=1'] ?? null
const SOURCE_ORDER_FILE = manifest['/api/v1/p/demo/source-priority'] ?? null
if (SOURCES_FILE === null || SOURCE_ORDER_FILE === null) {
  console.error('layout:check found no /sources?activity=1 or /source-priority in the capture manifest; the Sources page needs both')
  process.exit(1)
}
const sourceActivity = {
  lastReportedDate: '2026-09-20', reportingDates: 412, status: 'reporting', reportingNow: true, panelChoice: null,
}
const madeUpSource = (id, displayName, kind = 'device') => ({
  id: id.padEnd(32, '0'), externalId: displayName, displayName, alias: null, name: displayName, kind, createdAtMs: 0,
  defaultName: null, medianGapDays: 1, continuedElsewhere: false, ...sourceActivity,
})
const madeUpSources = [
  ...['1b2c3d', '2c3d4e', '3d4e5f', '4e5f60', '5f6071', '607182'].map((code) => madeUpSource(code, `com.android.healthconnect.phone.${code}`, 'app')),
  madeUpSource('0a1b2c', LONG_SOURCE_NAME, 'app'),
  madeUpSource('a1', 'Pixel Watch 4'), madeUpSource('a2', 'Google Pixel Watch 4 (45mm)'), madeUpSource('a3', 'Pixel Watch 4 (41mm)'),
  madeUpSource('a4', 'Watch'),
]
const madeUpGroup = (name, members, returnsTo = null, joined = []) => ({
  key: members[0].id, name, alias: null, defaultName: null, sourceIds: [...members, ...joined].map((one) => one.id),
  ownIds: members.map((one) => one.id), returnsTo,
  joined: joined.map((one) => ({ name: LONG_SOURCE_NAME, alias: null, defaultName: null, sourceIds: [one.id], ...sourceActivity })),
  ...sourceActivity, panelChoice: true,
})
const watch = { name: 'Pixel Watch 4', alias: null, defaultName: null }
const INJECTED_SOURCES = JSON.stringify({
  items: madeUpSources,
  groups: [
    madeUpGroup('Health Connect (phone)', madeUpSources.slice(0, 7)),
    madeUpGroup('Pixel Watch 4', madeUpSources.slice(7, 9), null, madeUpSources.slice(10)),
    madeUpGroup('Pixel Watch 4 (41mm)', madeUpSources.slice(9, 10), watch),
  ],
})
// Spread out, so that the line that says so is measured as well.
const INJECTED_SOURCE_ORDER = JSON.stringify({
  configured: true, order: [7, 0, 1, 2, 3, 4, 5, 6, 8, 10, 9].map((at) => ({ sourceId: madeUpSources[at].id, configured: true })),
})
// The phone, the first width with the rail, and the narrowest two columns.
const SETTINGS_WIDTHS = [PHONE.width, BAND.width, 901]

const server = await startServer()
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()

function routeUrl(route) {
  // route '/' must land on '/haelan/demo/', not '/haelan/demo' (no trailing slash) - the latter
  // still resolves via the SPA fallback above, but keeping the trailing slash matches the shape
  // every other route URL takes and the shape the published site actually serves.
  return route === '/' ? `${base}${DEMO_PREFIX}/` : `${base}${DEMO_PREFIX}${route}`
}

// Everything that can throw - a stuck page.goto, a selector that never appears, a page.evaluate
// against a page that never loaded - runs inside this block, so a crash still reaches the finally
// below rather than skipping it. Without this, an uncaught exception here would leak the Chromium
// child process and the still-listening server: the exact wedged-CI failure mode this check
// exists to catch, just relocated into the check itself.
let crashError = null
try {
  const page = await browser.newPage({ viewport: PHONE })
  // Every read of the captured status answers the one with the long name and the failure in it
  // (INJECTED_STATUS, above), for the whole sweep: the route pages' own widths are measured with it
  // too, which is what a real instance's shell carries.
  await page.route(`**${DEMO_PREFIX}/demo-api/${STATUS_FILE}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: INJECTED_STATUS }))
  // And the corrections list its rows, in every language's page below as well as this one.
  const withCorrections = (target) => target.route(`**${DEMO_PREFIX}/demo-api/${OVERRIDES_FILE}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: INJECTED_OVERRIDES }))
  await withCorrections(page)

  const measure = () => page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))

  async function open(route) {
    await page.goto(routeUrl(route), { waitUntil: 'networkidle' })
    await page.waitForSelector('main', { timeout: 10_000 })
  }

  // Two widths rather than one. 375 is the phone the milestone is named for; 621 is the first
  // width above the breakpoint, where the rail is back and the content column is at its narrowest.
  for (const viewport of [PHONE, BAND]) {
    await page.setViewportSize(viewport)
    for (const route of ROUTES) {
      await open(route)
      const { scrollWidth, clientWidth } = await measure()
      check(scrollWidth <= clientWidth, `${route} is ${scrollWidth}px wide in a ${clientWidth}px viewport`)
    }
  }

  // An address no page has, which the route list above cannot name.
  for (const viewport of [PHONE, WIDE]) {
    await page.setViewportSize(viewport)
    await open('/bestaat-niet')
    const { scrollWidth, clientWidth } = await measure()
    check(scrollWidth <= clientWidth, `an unknown address is ${scrollWidth}px wide in a ${clientWidth}px viewport`)
    check(await page.locator('main a.button-primary').isVisible().catch(() => false), `an unknown address offers no way on at ${viewport.width}px`)
    if (viewport !== PHONE) continue
    const { small } = await smallTargets(page, 'main')
    check(small.length === 0, `an unknown address: ${small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(small)}`)
  }

  // Another page opens at its top, also one already seen, whose cards are there in the first frame.
  await page.setViewportSize(WIDE)
  await open('/sleep')
  await page.locator('.rail a[href$="/activity"]').click()
  await page.waitForTimeout(SETTLE_MS)
  await page.evaluate(() => window.scrollTo(0, 1000))
  check(await page.evaluate(() => window.scrollY) > 0, 'the activity page has nothing to scroll, so the check on where a page opens proves nothing')
  await page.locator('.rail a[href$="/sleep"]').click()
  await page.waitForTimeout(SETTLE_MS)
  check(await page.evaluate(() => window.scrollY) === 0, 'a page seen before opens where the last one was scrolled to')

  // Opens More on the route already loaded, and answers whether it opened. A fresh `open()` closes
  // it again, so nothing needs to close it here.
  async function openMore() {
    const more = page.locator('[data-testid="more-open"]')
    if (!(await more.isVisible().catch(() => false))) return false
    await more.click()
    return await page.locator('dialog.more-dialog .more-sheet').isVisible().catch(() => false)
  }

  await page.setViewportSize(PHONE)
  for (const route of ROUTES) {
    await open(route)
    const onPage = await smallTargets(page, null)
    check(
      onPage.small.length === 0,
      `${route}: ${onPage.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(onPage.small)}`,
    )
    for (const target of onPage.exempt) exempted.push({ where: `${route}`, target })

    // The bar covers the bottom of the screen, so the end of a page has to scroll clear of it.
    const end = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      const cards = [...document.querySelectorAll('main .card')].map((card) => card.getBoundingClientRect().bottom)
      return { last: Math.max(...cards), bar: document.querySelector('.bottom-bar')?.getBoundingClientRect().top ?? null }
    })
    check(end.bar !== null, `${route}: no bar along the bottom of a phone`)
    check(end.bar === null || end.last <= end.bar, `${route}: the last card ends at ${Math.round(end.last)}, under the bar at ${end.bar}`)

    // Every route rather than one: which item is marked differs, and that one has another
    // background, weight and colour.
    const opened = await openMore()
    check(opened, `${route}: More did not open on a phone viewport`)
    if (!opened) continue
    const inMore = await smallTargets(page, 'dialog.more-dialog')
    check(
      inMore.small.length === 0,
      `${route}: ${inMore.small.length} control(s) in More below ${TOUCH_MIN}px: ${describeTargets(inMore.small)}`,
    )
    for (const target of inMore.exempt) exempted.push({ where: `${route} (More)`, target })
  }

  // The annotate panel, which none of the sweeps above can reach. It is a modal a reader opens
  // from a control on the page, so while it is shut every control inside it has a zero rect and
  // the zero-rect filter in smallTargets drops all of them - the same blindness that once hid the
  // phone's whole menu, and the same answer: open it and sweep again.
  //
  // It was worth the fourth instance. With the panel open at 375px the action chooser laid its
  // buttons out in the control row's five columns, 58.9px each, every label but the shortest
  // clipped to an ellipsis inside it - and 59x44 passes the 44px rule, which takes the smaller
  // dimension, so even a sweep that opened this panel would have certified it. Hence the second
  // assertion below, which measures whether a label fits its box rather than whether the box fits
  // a finger.
  //
  // Two openers, both plain buttons on a page: the workout page's own annotate control and the
  // night page's per-session exclude. The panel's other entrance is a tap on a plotted point,
  // which no check should depend on - it is a pixel hit against a canvas, and a miss would read as
  // a pass. Both of these open the panel at `session` scope, so the chooser has two actions where a
  // chart click can produce three or four; the defect shape is the same at any of those counts
  // (n buttons in five fixed columns), and these two can be clicked by name.
  let panelsOpened = 0
  // statusPanelsOpened (declared at module scope, above) is incremented further down: once for
  // the phone sheet and twice for the desktop popover - once expanded, once with the rail
  // collapsed, where app.css swaps which edge it opens from. The icon itself is one component,
  // mounted once in the shell, so what differs between those opens is only which chrome renders
  // it and which edge of the rail it opens from, never which page it is on.
  for (const { route, opener, reveal } of PANEL_OPENERS) {
    await open(route)
    if (reveal) await page.locator(reveal).first().click()
    const control = page.locator(opener).first()
    const present = await control.isVisible().catch(() => false)
    check(present, `${route}: no control to open the annotate panel (${opener})`)
    if (!present) continue
    await control.click()
    const panel = page.locator('.annotate-panel')
    const shown = await panel.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(shown, `${route}: the annotate panel did not open`)
    if (!shown) continue
    panelsOpened += 1

    // Once per action, because the form below the chooser is a different set of fields for each
    // one and only the selected action's fields have a box to measure.
    const actions = await page.locator('.annotate-panel .segment').count()
    check(actions > 0, `${route}: the annotate panel offers no actions`)
    for (let index = 0; index < actions; index++) {
      await page.locator('.annotate-panel .segment').nth(index).click()
      await page.waitForTimeout(SETTLE_MS)
      const label = `${route} (annotate panel, action ${index + 1} of ${actions})`

      const inPanel = await smallTargets(page, '.annotate-panel')
      check(
        inPanel.small.length === 0,
        `${label}: ${inPanel.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(inPanel.small)}`,
      )
      for (const target of inPanel.exempt) exempted.push({ where: label, target })

      // A control wide enough for a finger and too narrow for its own name is still unusable, and
      // the 44px rule cannot see that: it reads the smaller dimension, and the smaller dimension
      // here was the height. scrollWidth past clientWidth is the browser saying the text did not
      // fit - which, under `white-space: nowrap` and `text-overflow: ellipsis`, is exactly the
      // state in which a reader sees a truncated word instead of the action they are choosing.
      const clipped = await page.locator('.annotate-panel .segment').evaluateAll((nodes) => nodes
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => `"${(node.textContent ?? '').trim()}" in ${Math.round(node.getBoundingClientRect().width)}px`))
      check(clipped.length === 0, `${label}: ${clipped.length} action label(s) clipped: ${clipped.join(', ')}`)
    }
  }
  // Pinned, so this whole block cannot quietly become a no-op: a renamed opener class or a panel
  // that stops opening would otherwise skip every assertion above and say nothing.
  check(
    panelsOpened === PANEL_OPENERS.length,
    `the annotate panel was opened on ${panelsOpened} of ${PANEL_OPENERS.length} routes that carry a control for it`,
  )

  // The rest of the band, swept on one route rather than nine: what overflowed there is the
  // control row, which is the same component on every page carrying one.
  for (const width of BAND_WIDTHS) {
    await page.setViewportSize({ width, height: BAND.height })
    await open(BAND_ROUTE)
    const { scrollWidth, clientWidth } = await measure()
    check(scrollWidth <= clientWidth, `${BAND_ROUTE} is ${scrollWidth}px wide in a ${clientWidth}px viewport`)
  }

  // The workouts on Activity, all of them shown: in columns on a wide window, where none may be split over
  // two, and one under the other on a phone. Every row is as wide as its list, or its figures and its
  // arrow end somewhere else than the others', and nothing in it stands out of it.
  for (const [locale, viewport] of LOCALES.flatMap((name) => [[name, PHONE], [name, WIDE]])) {
    const context = await browser.newContext({ viewport, locale })
    try {
      const listPage = await context.newPage()
      const where = `the workouts on ${WORKOUTS_ROUTE} in ${locale} at ${viewport.width}px`
      await listPage.goto(routeUrl(WORKOUTS_ROUTE), { waitUntil: 'networkidle' })
      const card = listPage.locator('.card:has(.session-row)')
      await card.locator('.period-list-toggle').click()
      await listPage.waitForTimeout(SETTLE_MS)
      const rows = await card.locator('.session-row').evaluateAll((nodes) => nodes.map((node) => ({
        text: (node.textContent ?? '').trim().slice(0, 40),
        pieces: node.getClientRects().length,
        width: Math.round(node.getBoundingClientRect().width),
        // A month's heading is as wide as the column it stands in.
        place: Math.round(node.closest('.period-list-group').querySelector('.period-list-heading').getBoundingClientRect().width),
        left: Math.round(node.getBoundingClientRect().left),
        whole: getComputedStyle(node).breakInside === 'avoid',
        figures: node.querySelector('.session-row-stats') !== null,
        spills: node.scrollWidth > node.clientWidth + 1,
        arrow: Math.round(node.getBoundingClientRect().right - node.querySelector('.session-row-go').getBoundingClientRect().right),
      })))
      check(rows.length > LIST_VISIBLE, `${where}: ${rows.length} rows, too few to tell`)
      // Whether a column happens to end inside a row is up to the workouts, so the rule is read as well.
      if (viewport === WIDE) check(new Set(rows.map((row) => row.left)).size > 1, `${where}: one column, so no row could be split`)
      check(rows.some((row) => !row.figures), `${where}: no row without figures, whose arrow is the one that can shift`)
      const named = (kind, wrong) => check(wrong.length === 0, `${where}: ${wrong.length} of ${rows.length} ${kind}: ${wrong.slice(0, 3).map((row) => `"${row.text}"`).join(', ')}`)
      named('split over two columns, or free to be', rows.filter((row) => row.pieces !== 1 || !row.whole))
      named('not as wide as the list', rows.filter((row) => row.pieces === 1 && row.width !== row.place))
      named('wider than their place', rows.filter((row) => row.spills))
      named('with an arrow before the end of the row', rows.filter((row) => row.pieces === 1 && row.arrow !== 0))
      workoutListsSeen += 1
    } finally {
      await context.close()
    }
  }

  // The Records page above the band: no sideways scroll, no record wider than its card, and above
  // 1200px the half-width sports really do pair, or this would be measuring the stacked layout twice
  // and calling it the paired one.
  for (const width of RECORDS_WIDTHS) {
    await page.setViewportSize({ width, height: BAND.height })
    await open(RECORDS_ROUTE)
    await page.waitForTimeout(SETTLE_MS)
    const { scrollWidth, clientWidth } = await measure()
    check(scrollWidth <= clientWidth, `${RECORDS_ROUTE} is ${scrollWidth}px wide in a ${clientWidth}px viewport`)
    const spilled = await page.locator('.record-tile').evaluateAll((nodes) => nodes
      .filter((node) => node.scrollWidth > node.clientWidth + 1
        || node.getBoundingClientRect().right > node.closest('.card').getBoundingClientRect().right + 1)
      .map((node) => `"${(node.textContent ?? '').trim().slice(0, 40)}"`))
    check(spilled.length === 0, `${RECORDS_ROUTE} at ${width}px: ${spilled.length} record(s) wider than their card: ${spilled.join(', ')}`)
    const tops = await page.locator('.card[data-span="6"]:has(> .record-tiles)').evaluateAll((cards) => cards
      .map((card) => Math.round(card.getBoundingClientRect().top)))
    check(tops.length >= 2, `${RECORDS_ROUTE} at ${width}px shows ${tops.length} half-width sport(s), too few to tell a paired layout`)
    const paired = new Set(tops).size < tops.length
    check(
      paired === (width > RECORDS_PAIRED_FROM),
      `${RECORDS_ROUTE} at ${width}px: half-width sports ${paired ? 'pair' : 'each take the row'}, `
        + `expected them to ${width > RECORDS_PAIRED_FROM ? 'pair' : 'take the row'}`,
    )
  }

  // The same tiles in Dutch with their longest words: a line may wrap, and nothing may stand out of its tile.
  for (const width of [NARROW_PHONE, PHONE.width, ...RECORDS_WIDTHS]) {
    const context = await browser.newContext({ viewport: { width, height: BAND.height }, locale: 'nl' })
    try {
      const recordsPage = await context.newPage()
      await openWideRecords(recordsPage)
      const parts = await recordsPage.locator('.record-tile-button > :not(svg)').evaluateAll((nodes) => nodes
        .map((node) => ({ said: (node.textContent ?? '').replaceAll('\u00a0', ' ').slice(0, 60), past: Math.max(node.scrollWidth - node.clientWidth,
          node.getBoundingClientRect().right - node.closest('.record-tile').getBoundingClientRect().right) })))
      const out = parts.filter(({ past }) => past > 1)
      check(parts.some(({ said }) => said.startsWith('Bijna op')) && parts.some(({ said }) => said.includes('tot nu toe')),
        `${RECORDS_ROUTE} in nl at ${width}px shows no near miss or no running week, so their words went unmeasured`)
      check(out.length === 0, `${RECORDS_ROUTE} in nl at ${width}px: words out of their tile: ${out.map(({ said, past }) => `"${said}" by ${Math.round(past)}px`).join(', ')}`)
    } finally {
      await context.close()
    }
  }

  // An opened record on a phone, in Dutch, whose words are the longer ones: its panel is a sheet there,
  // and three dates with a link each are the widest thing the page draws.
  for (const width of [PHONE.width, NARROW_PHONE]) {
    const context = await browser.newContext({ viewport: { width, height: PHONE.height }, locale: 'nl' })
    try {
      const recordsPage = await context.newPage()
      await openWideRecords(recordsPage)
      const where = `an opened record in nl at ${width}px`
      for (const kind of ['day', 'period', 'session']) {
        await recordsPage.locator(`.record-tiles[data-of="${kind}"] .record-tile-button`).first().click()
        const sheet = recordsPage.locator('.record-tile .period-hero-panel')
        const shown = await sheet.waitFor({ timeout: 10_000 }).then(() => true).catch(() => false)
        check(shown, `${where} did not show its panel (${kind})`)
        if (!shown) continue
        await recordsPage.waitForTimeout(SETTLE_MS)
        // The sheet's own content scrolls in .point-panel, and a cell too narrow for its words paints
        // over the next one without widening anything, so both are asked.
        const { left, right, bottom, spills } = await sheet.evaluate((node) => {
          const box = node.getBoundingClientRect()
          const inside = [node.querySelector('.point-panel'), ...node.querySelectorAll('.record-top li > *')]
          return { left: box.left, right: box.right, bottom: box.bottom, spills: inside.filter((each) => each.scrollWidth > each.clientWidth + 1).map((each) => each.textContent.slice(0, 40)) }
        })
        check(left >= 0 && right <= width, `${where} (${kind}) runs off the screen: ${left} to ${right}`)
        // On the bar: under it the panel's last lines are covered, above it the page shows between them.
        const bar = await recordsPage.evaluate(() => document.querySelector('.bottom-bar').getBoundingClientRect().top)
        check(Math.abs(bottom - bar) <= 1, `${where} (${kind}) ends at ${bottom}, not on the bar at ${bar}`)
        check(spills.length === 0, `${where} (${kind}) has words wider than their place: ${spills.join(', ')}`)
        const { small } = await smallTargets(recordsPage, '.record-tile .period-hero-panel')
        check(small.length === 0, `${where} (${kind}): ${small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(small)}`)
        await recordsPage.keyboard.press('Escape')
      }
      const { scrollWidth, clientWidth } = await recordsPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
      }))
      check(scrollWidth <= clientWidth, `${RECORDS_ROUTE} in nl is ${scrollWidth}px wide in a ${clientWidth}px viewport`)
      const pills = await recordsPage.locator('.record-new').evaluateAll((nodes) => nodes
        .map((node) => node.getBoundingClientRect().right - node.closest('.record-tile').getBoundingClientRect().right))
      check(pills.length > 0 && pills.every((past) => past <= 1), `${RECORDS_ROUTE} in nl at ${width}px: the mark of a new record stands out of its tile (${pills.map(Math.round).join(', ')})`)
      const names = await recordsPage.locator('.records-pace svg text').evaluateAll((nodes) => nodes.map((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect()
        return { text: node.textContent, left, right, top, bottom }
      }))
      const meeting = names.flatMap((a, i) => names.slice(i + 1).filter((b) =>
        a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 2 && b.top < a.bottom - 2).map((b) => `${a.text} / ${b.text}`))
      check(names.length > 0 && meeting.length === 0, `${RECORDS_ROUTE} in nl at ${width}px: names print over each other under the pace chart: ${meeting.join(', ')}`)
    } finally {
      await context.close()
    }
  }

  // What is worth noting: the captured day as it is, then with all four items. Rows for a finger on a
  // phone, and beside the label on a wide window.
  for (const [locale, width, all] of LOCALES.flatMap((name) => [NARROW_PHONE, PHONE.width, BAND.width, 1280].flatMap((size) => [[name, size, false], [name, size, true]]))) {
    const context = await browser.newContext({ viewport: { width, height: PHONE.height }, locale })
    try {
      const dayPage = await context.newPage()
      if (all) {
        await dayPage.route(`**${DEMO_PREFIX}/demo-api/${notingDay.file}`, async (route) =>
          route.fulfill({ json: { ...await (await route.fetch()).json(), worthNoting: ALL_WORTH_NOTING } }))
      }
      await dayPage.goto(routeUrl(`/?day=${notingDay.day}`), { waitUntil: 'networkidle' })
      const where = `worth noting${all ? ', all four,' : ''} on ${notingDay.day} in ${locale} at ${width}px`
      const shown = await dayPage.locator('.worth-noting').waitFor({ timeout: 10_000 }).then(() => true).catch(() => false)
      check(shown, `${where} is not shown`)
      if (!shown) continue
      const { page: wide, rows, sameLine } = await dayPage.evaluate(() => {
        const card = document.querySelector('.worth-noting').closest('.card')
        // Each item by its own row, which is a link or, for a page the demo has not recorded, only words.
        const rows = [...card.querySelectorAll('.worth-noting > li')].map((item) => {
          const row = item.firstElementChild
          if (row === null) return { text: '', height: 0, fits: false }
          return {
            text: row.textContent.trim(), height: row.getBoundingClientRect().height,
            fits: row.scrollWidth <= row.clientWidth + 1 && row.getBoundingClientRect().right <= card.getBoundingClientRect().right,
          }
        })
        const label = card.querySelector('.label').getBoundingClientRect()
        return { page: document.documentElement.scrollWidth, rows, sameLine: card.querySelector('.worth-noting > li').getBoundingClientRect().top < label.bottom }
      })
      check(wide <= width, `${where} makes the page ${wide}px wide`)
      check(rows.length === (all ? ALL_WORTH_NOTING.length : notingDay.items), `${where} has ${rows.length} items`)
      check(rows.every((row) => row.text !== ''), `${where} has an item without words`)
      for (const row of rows) check(row.fits, `${where}: "${row.text}" does not fit its place`)
      if (width <= PHONE.width) for (const row of rows) check(row.height >= TOUCH_MIN, `${where}: "${row.text}" is ${row.height}px high, below ${TOUCH_MIN}px`)
      if (width > PHONE.width) check(sameLine, `${where}: the items are not beside their label`)
    } finally {
      await context.close()
    }
  }

  // The corrections list with rows in it, on a phone in each language the app ships: a table's width is
  // its words', and the Dutch ones are longer. The page's own width says the list fits; the button's
  // box says the reader can reach what they came for, which a list clipped inside its card would hide.
  for (const locale of LOCALES) {
    const words = JSON.parse(await readFile(resolve(`apps/web/src/i18n/${locale}.json`), 'utf8')).settings.overrides
    const context = await browser.newContext({ viewport: PHONE, locale })
    try {
      const listPage = await context.newPage()
      await withCorrections(listPage)
      await listPage.goto(routeUrl(CORRECTIONS_ROUTE), { waitUntil: 'networkidle' })
      const where = `the corrections list in ${locale} at ${PHONE.width}px`
      const remove = listPage.locator('.corrections-table button', { hasText: words.remove })
      const shown = await remove.first().waitFor({ timeout: 10_000 }).then(() => true).catch(() => false)
      check(shown, `${where} did not show its rows`)
      if (!shown) continue
      const { scrollWidth, clientWidth } = await listPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
      }))
      check(scrollWidth <= clientWidth, `${where} makes the page ${scrollWidth}px wide in a ${clientWidth}px viewport`)
      const boxes = await remove.evaluateAll((nodes) => nodes.map((node) => {
        const { left, right, width, height } = node.getBoundingClientRect()
        return { left, right, width, height }
      }))
      check(boxes.length === INJECTED_CORRECTIONS.length,
        `${where} has ${boxes.length} Remove buttons for ${INJECTED_CORRECTIONS.length} corrections`)
      const away = boxes.filter((box) => box.left < 0 || box.right > clientWidth)
      check(away.length === 0, `${where}: ${away.length} Remove button(s) off the screen, `
        + `the furthest ending at ${Math.round(Math.max(0, ...away.map((box) => box.right)))}px of ${clientWidth}px`)
      const small = boxes.filter((box) => Math.min(box.width, box.height) < TOUCH_MIN)
      check(small.length === 0, `${where}: ${small.length} Remove button(s) below ${TOUCH_MIN}px`)
      // Text wider than its own cell paints over the next one, or past the card, without widening the page.
      const spilled = await listPage.locator('.corrections-table tbody td').evaluateAll((cells) => cells
        .filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => `"${cell.textContent}"`))
      check(spilled.length === 0, `${where}: ${spilled.length} cell(s) narrower than their words: ${spilled.join(', ')}`)
      correctionsListsSeen += 1
    } finally {
      await context.close()
    }
  }

  // Every table on every route, and on a few more workouts, with its Show numbers pressed, on a phone and
  // beside the rail (TABLE_WIDTHS), in each language. A table in a
  // scroller of its own never widens the page, so the route sweep above cannot see one that is too wide
  // for its card: the reader has to push it sideways to read its last column (issues #631 and #633).
  // Two tabs per language, each with every other page, since most of the time goes to waiting.
  const tableRoutes = [...ROUTES, ...TABLE_WORKOUTS.map((id) => `/activity/${id}`)]
  const tableTabs = LOCALES.flatMap((locale) => [0, 1].map((half) => ({ locale, routes: tableRoutes.filter((_, i) => i % 2 === half) })))
  await Promise.all(tableTabs.map(async ({ locale, routes }) => {
    const context = await browser.newContext({ viewport: PHONE, locale })
    try {
      const tablePage = await context.newPage()
      // A page that failed to draw has no table to be too wide, and would pass: a recording older than the
      // server's answers leaves a card without a field it reads (ErrorBoundary logs it).
      let failedOn = ''
      tablePage.on('console', (message) => {
        if (message.type() === 'error' && message.text().startsWith('a card failed to render')) failedOn = message.text().split('\n')[0]
      })
      await tablePage.route(`**${DEMO_PREFIX}/demo-api/*.json`, async (route) => {
        const file = route.request().url().split('/').at(-1)
        if (wideAnswer[file] === undefined) return route.continue()
        const body = JSON.parse(await readFile(join(DIST, 'demo-api', file), 'utf8'))
        return route.fulfill({ status: 200, contentType: 'application/json', body: wideAnswer[file](body) })
      })
      for (const route of routes) {
        await tablePage.goto(routeUrl(route), { waitUntil: 'networkidle' })
        await tablePage.waitForSelector('main', { timeout: 10_000 })
        // A card can still arrive after the network has gone quiet, its table shut and unmeasured, so this
        // keeps pressing until every table is open and no new one has come for a second.
        const settled = async (quietMs) => {
          await tablePage.evaluate(() => { window.tablesAt = { count: -1, since: 0 } })
          await tablePage.waitForFunction((quiet) => {
            const shut = document.querySelectorAll('.chart-table-toggle[aria-expanded="false"]')
            shut.forEach((toggle) => toggle.click())
            const count = document.querySelectorAll('main table').length
            if (shut.length > 0 || count !== window.tablesAt.count) window.tablesAt = { count, since: performance.now() }
            return performance.now() - window.tablesAt.since > quiet
          }, quietMs, { polling: 100, timeout: 20_000 })
        }
        await settled(1_000)
        // The phone last, since what follows measures there.
        for (const windowWidth of [...TABLE_WIDTHS.slice(1), PHONE.width]) {
          await tablePage.setViewportSize({ width: windowWidth, height: PHONE.height })
          await settled(200)
          const tables = await tablePage.evaluate(() => [...document.querySelectorAll('main table:not(.sr-only)')].map((table) => {
            const box = table.parentElement
            return {
              name: table.querySelector('caption')?.textContent ?? '', content: box.scrollWidth, width: box.clientWidth,
              spilled: [...table.querySelectorAll('th, td')].filter((cell) => cell.clientWidth > 1
                && cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.textContent),
            }
          }))
          for (const { name, content, width, spilled } of tables) {
            const where = `"${name}" on ${route} in ${locale} at ${windowWidth}px`
            check(content <= width, `${where} scrolls sideways: ${content}px of table in ${width}px`)
            check(spilled.length === 0, `${where}: ${spilled.length} cell(s) narrower than their words: ${spilled.join(', ')}`)
          }
          tablesSeen += tables.length
        }
        check(failedOn === '', `${route} in ${locale}: ${failedOn} (is demo/capture/out up to date?)`)
        failedOn = ''
        for (const { name, selector } of PHONE_TABLES.filter((table) => table.route === route)) {
          check(await tablePage.locator(selector).first().isVisible(), `${name} is not on ${route} in ${locale} to measure`)
        }
        if (route !== '/logbook') continue
        // Awaited before it is counted: the languages run at the same time, and `+= await` loses one.
        if (await logbookFits(tablePage, `the logbook in ${locale}`)) logbooksSeen += 1
      }
    } finally {
      await context.close()
    }
  }))

  check(logbooksSeen === LOCALES.length, `the logbook was measured in ${logbooksSeen} of ${LOCALES.length} languages`)

  // Crossing the breakpoint upward with no reload in between: a tablet rotating portrait to
  // landscape. Anything that measures the page while the resize event is still being dispatched
  // reads the phone layout - a full-bleed .main, no 186px rail - and keeps that width once the
  // rail comes back, leaving the page scrolling sideways until some later resize corrects it. A
  // rotation delivers no later resize, so the reader is stuck there until they rotate back.
  for (const route of ROUTES) {
    await page.setViewportSize(ROTATE_FROM)
    await open(route)
    await page.setViewportSize(ROTATE_TO)
    await page.waitForTimeout(SETTLE_MS)
    const { scrollWidth, clientWidth } = await measure()
    check(
      scrollWidth <= clientWidth,
      `${route} is ${scrollWidth}px wide in a ${clientWidth}px viewport after rotating `
        + `${ROTATE_FROM.width}x${ROTATE_FROM.height} to ${ROTATE_TO.width}x${ROTATE_TO.height}`,
    )
  }

  // More, on one route rather than all of them: it is the same component every time, and what is
  // under test is opening, closing, and what sits behind it.
  await page.setViewportSize(PHONE)
  await open('/')
  const moreFocused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'more-open')
  const moreDialog = page.locator('dialog.more-dialog[open]')
  const markedTabs = () => page.locator('.bottom-bar [aria-current]').evaluateAll((nodes) => nodes.map((node) => node.textContent))
  check(JSON.stringify(await markedTabs()) === '["Dashboard"]', `the bar marks ${await markedTabs()} on the dashboard`)
  const moreOpened = await openMore()
  check(moreOpened, 'More did not open')
  if (moreOpened) {
    // Every destination by path. Without the routes that have no link of their own: a workout, a
    // night and the pages behind a row of Settings (routes.tsx's `rail` puts those under another).
    const hrefs = await moreDialog.locator('a').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))
    for (const route of RAW_ROUTES.filter((r) => !r.includes(':') && !r.startsWith('/settings/'))) {
      check(hrefs.includes(`${DEMO_PREFIX}${route}`), `the bar and More have no link to ${route}`)
    }

    // <dialog> makes the page behind inert, and does nothing at all about scrolling.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.mouse.move(PHONE.width / 2, 40)
    await page.mouse.wheel(0, 600)
    await page.waitForTimeout(SETTLE_MS)
    const scrolled = await page.evaluate(() => window.scrollY)
    check(scrolled === 0, `the page behind More scrolled to ${scrolled}`)

    // Between one way out and the next, and only when the one before it failed: an open modal takes
    // every press on the page, so the next click would end in a timeout that says nothing.
    const reopen = async () => {
      await page.evaluate(() => document.querySelector('dialog.more-dialog[open]')?.close())
      await page.waitForTimeout(100)
      check(await openMore(), 'More did not open again')
    }
    const waysOut = [
      ['a second press on More', () => page.locator('[data-testid="more-close"]').click()],
      ['a tap beside the sheet', () => page.mouse.click(PHONE.width / 2, 20)],
      ['Escape', () => page.keyboard.press('Escape')],
    ]
    for (const [name, leave] of waysOut) {
      await reopen()
      await leave()
      await page.waitForTimeout(SETTLE_MS)
      check(!(await moreDialog.isVisible()), `${name} did not close More`)
      check(await moreFocused(), `focus did not return to More after ${name}`)
    }
  }
  // The page already open changes no route, which is what a reader could once not get out of.
  for (const [route, link] of [['/health', '.more-tile'], ['/settings/sync', '.more-row']]) {
    await open(route)
    const marked = await page.locator('.bottom-bar [aria-current]').evaluateAll((nodes) => nodes.map((node) => node.dataset.testid))
    check(JSON.stringify(marked) === '["more-open"]', `the bar does not mark More, and only More, on ${route}`)
    if (!(await openMore())) { check(false, `More did not open on ${route}`); continue }
    await moreDialog.locator(`${link}[aria-current="page"]`).click()
    await page.waitForTimeout(SETTLE_MS)
    check(!(await moreDialog.isVisible()), `the link to the page already open did not close More on ${route}`)
  }

  // A short window: the sheet scrolls and the bar stays.
  await page.setViewportSize({ width: PHONE.width, height: SHORT.height })
  await open('/')
  if (await openMore()) {
    const short = await page.evaluate(() => {
      const sheet = document.querySelector('.more-sheet')
      const tabs = document.querySelector('.bottom-tabs').getBoundingClientRect()
      return { scrolls: sheet.scrollHeight > sheet.clientHeight, top: sheet.getBoundingClientRect().top, bottom: tabs.bottom, height: tabs.height, view: innerHeight }
    })
    check(short.scrolls && short.top >= 0 && short.bottom === short.view && short.height >= 60,
      `More does not scroll above its bar in a short window: ${JSON.stringify(short)}`)
  } else check(false, 'More did not open in a short window')

  // A phone with a strip of its own along the bottom: the bar grows by it and stays above it.
  await page.setViewportSize(PHONE)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34, bottomMax: 34 } })
  await open('/')
  const inset = await page.evaluate(() => ({
    height: document.querySelector('.bottom-bar').getBoundingClientRect().height,
    label: Math.max(...[...document.querySelectorAll('.bottom-bar .bottom-tab-label')].map((node) => node.getBoundingClientRect().bottom)),
  }))
  check(inset.height === 94 && inset.label <= PHONE.height - 34, `the bar does not keep clear of a 34px safe area: ${JSON.stringify(inset)}`)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} })
  await cdp.detach()

  // Two pages of their own: the words in both languages, and inside the Android app.
  for (const locale of LOCALES) {
    const context = await browser.newContext({ viewport: { width: NARROW_PHONE, height: PHONE.height }, locale })
    const narrow = await context.newPage()
    await narrow.goto(routeUrl('/'), { waitUntil: 'networkidle' })
    const cut = await narrow.locator('.bottom-bar .bottom-tab').evaluateAll((tabs) => tabs
      .filter((tab) => tab.querySelector('.bottom-tab-label').getBoundingClientRect().width > tab.clientWidth)
      .map((tab) => tab.textContent))
    check(cut.length === 0, `at ${NARROW_PHONE}px in ${locale} these words are wider than their tab: ${cut.join(', ')}`)
    await narrow.setViewportSize({ width: 280, height: 640 })
    const tiny = await narrow.evaluate(() => ({
      labels: Math.max(...[...document.querySelectorAll('.bottom-bar .bottom-tab-label')].map((node) => node.getBoundingClientRect().width)),
      tabs: [...document.querySelectorAll('.bottom-bar .bottom-tab')].map((node) => Math.round(node.getBoundingClientRect().width)),
    }))
    check(tiny.labels <= 1 && tiny.tabs.length === 5 && Math.min(...tiny.tabs) >= TOUCH_MIN, `the bar at 280px in ${locale}: ${JSON.stringify(tiny)}`)
    await context.close()
  }
  {
    const context = await browser.newContext({ viewport: PHONE, userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile Safari/537.36 HaelanAndroid/1.0' })
    const inApp = await context.newPage()
    await inApp.goto(routeUrl('/sleep'), { waitUntil: 'networkidle' })
    const app = await inApp.evaluate(() => ({
      bar: document.querySelector('.bottom-bar') !== null, room: getComputedStyle(document.documentElement).getPropertyValue('--bottom-bar').trim(),
    }))
    check(!app.bar && app.room === '0px', `a page inside the Android app has a bar, or room for one: ${JSON.stringify(app)}`)
    await context.close()
  }

  // The status sheet, still at phone width: a <dialog> as More is, opened from its row in there.
  // Reopened fresh on '/' rather than reusing whatever the checks above left behind.
  await page.setViewportSize(PHONE)
  await open('/')
  const openStatusSheet = async () => {
    if (!(await openMore())) return false
    await page.locator('[data-testid="more-status"]').click()
    return true
  }
  const statusRowPressed = await openStatusSheet()
  check(statusRowPressed, 'no status row to press in More at phone width')
  if (statusRowPressed) {
    const sheet = page.locator('dialog.status-sheet[open]')
    const sheetShown = await sheet.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(sheetShown, 'the status sheet did not open on a phone viewport')
    if (sheetShown) {
      statusPanelsOpened += 1
      const inSheet = await smallTargets(page, 'dialog.status-sheet')
      check(
        inSheet.small.length === 0,
        `the status sheet: ${inSheet.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(inSheet.small)}`,
      )
      for (const target of inSheet.exempt) exempted.push({ where: 'the status sheet', target })
      await statusPanelFits(page, 'dialog.status-sheet[open]', 'the status sheet')

      const sheetBox = await sheet.boundingBox()
      const phoneViewport = page.viewportSize()
      check(
        sheetBox !== null && phoneViewport !== null
          && sheetBox.x >= -1 && sheetBox.y >= -1
          && sheetBox.x + sheetBox.width <= phoneViewport.width + 1
          && sheetBox.y + sheetBox.height <= phoneViewport.height + 1,
        `the status sheet is outside the viewport: ${sheetBox === null ? 'unmeasurable'
          : `${Math.round(sheetBox.x)},${Math.round(sheetBox.y)} ${Math.round(sheetBox.width)}x${Math.round(sheetBox.height)}`}`,
      )

      await page.keyboard.press('Escape')
      await page.waitForTimeout(SETTLE_MS)
      check(!(await sheet.isVisible().catch(() => false)), 'Escape did not close the status sheet')
      check(
        await moreFocused(),
        'focus did not return to More after Escape',
      )

      // The backdrop tap: the same gesture, and the same reason, as More's own check
      // above - a native <dialog>'s onClick fires with the dialog itself as the target whenever the
      // click lands outside its content box, which StatusSheet.tsx's own handler reads to decide
      // whether to close. The sheet is a bottom sheet (app.css's .status-sheet), never as tall as
      // the viewport, so a point near the top of the screen is always outside its content.
      await openStatusSheet()
      const reopened = await page.locator('dialog.status-sheet[open]')
        .waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
      check(reopened, 'the status sheet did not reopen for the backdrop check')
      if (reopened) {
        await page.mouse.click(PHONE.width / 2, 20)
        await page.waitForTimeout(SETTLE_MS)
        check(
          !(await page.locator('dialog.status-sheet[open]').isVisible().catch(() => false)),
          'a tap on the backdrop did not close the status sheet',
        )
      }
    }
  }

  // The dashboard on a past day, and its calendar open (M9c). The ROUTES sweeps above only ever
  // load today's dashboard, whose next arrow is disabled and whose card titles are today's; a past
  // day is a different header and different cards. The calendar is a layer like the status panel:
  // a <dialog> sheet at phone width and a portalled popover above it (GlanceCalendar.tsx), shut
  // until its button is pressed, so every control in it has a zero rect until then.
  //
  // The 44px rule is measured at 375px only. It is a phone rule (app.css sets the minimums inside
  // its phone media query, and the calendar's desktop cells and month arrows are 36px and 30px by
  // design), which is why every other hit-area sweep in this file runs at PHONE alone. At 621px
  // the checks are the ones that hold at any width: no overflow, and a popover that is on screen
  // and actually painted.
  //
  // Grey days count as hit areas. They are aria-disabled buttons, not removed ones: they sit in
  // the same grid as the days that can be picked, take focus through the arrow keys, and a finger
  // aimed at a picked day's neighbour lands on one. So they are measured with everything else,
  // and the sweep pins that it saw both kinds, or a month with no grey day (or none to pick) would
  // pass without having measured what this is about.
  for (const viewport of [PHONE, BAND]) {
    const phone = viewport === PHONE
    const where = `${DAY_ROUTE} at ${viewport.width}px`
    await page.setViewportSize(viewport)
    await open(DAY_ROUTE)
    const shut = await measure()
    check(shut.scrollWidth <= shut.clientWidth, `${where} is ${shut.scrollWidth}px wide in a ${shut.clientWidth}px viewport`)
    if (phone) {
      const onPage = await smallTargets(page, null)
      check(onPage.small.length === 0, `${where}: ${onPage.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(onPage.small)}`)
      for (const target of onPage.exempt) exempted.push({ where, target })
    }

    const calendarButton = page.locator('.day-nav-btn[aria-haspopup]')
    const buttonShown = await calendarButton.isVisible().catch(() => false)
    check(buttonShown, `${where}: no calendar button (.day-nav-btn[aria-haspopup])`)
    if (!buttonShown) continue
    await calendarButton.click()
    const layerSelector = phone ? 'dialog.cal-sheet' : '.cal-popover'
    const kind = phone ? 'sheet' : 'popover'
    const layer = page.locator(phone ? 'dialog.cal-sheet[open]' : '.cal-popover')
    const layerShown = await layer.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(layerShown, `${where}: the calendar ${kind} did not open`)
    if (!layerShown) continue
    // The month's days arrive on their own read after the layer opens (aria-busy until then).
    const daysShown = await page.locator(`${layerSelector} .cal-grid[aria-busy="false"] .cal-day`).first()
      .waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(daysShown, `${where}: the calendar opened with no days in it`)
    calendarsOpened += 1
    await page.waitForTimeout(SETTLE_MS)
    const label = `${where} (calendar ${kind})`

    const withLayer = await measure()
    check(withLayer.scrollWidth <= withLayer.clientWidth, `${label}: the page is ${withLayer.scrollWidth}px wide in a ${withLayer.clientWidth}px viewport`)
    const box = await layer.boundingBox()
    const size = page.viewportSize()
    check(
      box !== null && size !== null && box.x >= -1 && box.y >= -1
        && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1,
      `${label} is outside the viewport: ${box === null ? 'unmeasurable'
        : `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`}`,
    )
    // The layer's own width against its content's, which the page's scrollWidth cannot see: the
    // sheet and the popover both clip, so a grid wider than them never widens the document.
    const inner = await page.locator(layerSelector).evaluate((node) => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }))
    check(inner.scrollWidth <= inner.clientWidth + 1, `${label}: its content is ${inner.scrollWidth}px wide in ${inner.clientWidth}px`)
    if (!phone) check(box !== null && await paintableAt(page, '.cal-popover', box), `${label} is clipped or covered`)

    const days = await page.locator(`${layerSelector} .cal-day`).evaluateAll((nodes) => ({
      grey: nodes.filter((node) => node.getAttribute('aria-disabled') === 'true').length,
      open: nodes.filter((node) => node.getAttribute('aria-disabled') !== 'true').length,
    }))
    check(days.grey > 0 && days.open > 0, `${label}: the month shown has ${days.open} day(s) to pick and ${days.grey} grey, and needs both`)
    if (phone) {
      const inLayer = await smallTargets(page, layerSelector)
      check(inLayer.small.length === 0, `${label}: ${inLayer.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(inLayer.small)}`)
      for (const target of inLayer.exempt) exempted.push({ where: label, target })
    }

    await page.keyboard.press('Escape')
    await page.waitForTimeout(SETTLE_MS)
    check(!(await layer.isVisible().catch(() => false)), `${label}: Escape did not close it`)
  }
  // Pinned, as the status panel's count is: a renamed trigger would otherwise skip all of the above.
  check(calendarsOpened === 2, `the day calendar was opened ${calendarsOpened} of 2 times (phone sheet, popover)`)

  // The log panel on today's dashboard (M9c), the demo person having quick logging on: the Log
  // button leads the day navigator, a round + at phone width, and opens a <dialog> sheet there and
  // a portalled popover above it (LogButton.tsx), shut until pressed, as the calendar is. The same
  // checks as the calendar's, the 44px rule at 375px only for the same reason. The panel opens
  // drawn, from the glance's own log, so there is nothing to wait for once the layer shows.
  for (const viewport of [PHONE, BAND]) {
    const phone = viewport === PHONE
    const where = `/ at ${viewport.width}px`
    await page.setViewportSize(viewport)
    await open('/')
    const logButton = page.locator('.day-nav .log-btn')
    const buttonShown = await logButton.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(buttonShown, `${where}: no Log button (.day-nav .log-btn) - is quick logging still on in the demo seed?`)
    if (!buttonShown) continue
    await logButton.click()
    const layerSelector = phone ? 'dialog.log-sheet' : '.log-popover'
    const kind = phone ? 'sheet' : 'popover'
    const layer = page.locator(phone ? 'dialog.log-sheet[open]' : '.log-popover')
    const layerShown = await layer.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(layerShown, `${where}: the log ${kind} did not open`)
    if (!layerShown) continue
    const chipsShown = await page.locator(`${layerSelector} .log-chip`).first()
      .waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(chipsShown, `${where}: the log ${kind} opened with no chips in it`)
    logPanelsOpened += 1
    await page.waitForTimeout(SETTLE_MS)
    const label = `${where} (log ${kind})`

    const withLayer = await measure()
    check(withLayer.scrollWidth <= withLayer.clientWidth, `${label}: the page is ${withLayer.scrollWidth}px wide in a ${withLayer.clientWidth}px viewport`)
    const box = await layer.boundingBox()
    const size = page.viewportSize()
    check(
      box !== null && size !== null && box.x >= -1 && box.y >= -1
        && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1,
      `${label} is outside the viewport: ${box === null ? 'unmeasurable'
        : `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`}`,
    )
    const inner = await page.locator(layerSelector).evaluate((node) => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }))
    check(inner.scrollWidth <= inner.clientWidth + 1, `${label}: its content is ${inner.scrollWidth}px wide in ${inner.clientWidth}px`)
    if (!phone) check(box !== null && await paintableAt(page, '.log-popover', box), `${label} is clipped or covered`)
    if (phone) {
      const inLayer = await smallTargets(page, layerSelector)
      check(inLayer.small.length === 0, `${label}: ${inLayer.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(inLayer.small)}`)
      for (const target of inLayer.exempt) exempted.push({ where: label, target })
    }

    await page.keyboard.press('Escape')
    await page.waitForTimeout(SETTLE_MS)
    check(!(await layer.isVisible().catch(() => false)), `${label}: Escape did not close it`)
  }
  // Pinned, as the calendar's count is: a renamed trigger or a seed without the switch would
  // otherwise skip all of the above.
  check(logPanelsOpened === 2, `the log panel was opened ${logPanelsOpened} of 2 times (phone sheet, popover)`)

  // Every row on /settings and on its page of sources open at once, in each language: a form behind a shut row has no box, so the
  // route sweeps above measured the list and none of what it opens.
  await Promise.all(LOCALES.flatMap((locale) => ['/settings', '/settings/sources'].map(async (settingsRoute) => {
    const context = await browser.newContext({ viewport: PHONE, locale })
    try {
      const settingsPage = await context.newPage()
      await settingsPage.route(`**${DEMO_PREFIX}/demo-api/${MEMBERS_FILE}`, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: INJECTED_MEMBERS }))
      // With a permission missing, so that the row Google opens on its longest form.
      await settingsPage.route(`**${DEMO_PREFIX}/demo-api/${STATUS_FILE}`, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: INJECTED_STATUS }))
      await settingsPage.route(`**${DEMO_PREFIX}/demo-api/${SOURCES_FILE}`, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: INJECTED_SOURCES }))
      await settingsPage.route(`**${DEMO_PREFIX}/demo-api/${SOURCE_ORDER_FILE}`, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: INJECTED_SOURCE_ORDER }))
      await settingsPage.goto(routeUrl(settingsRoute), { waitUntil: 'networkidle' })
      const heads = settingsPage.locator('button.setting-row-head')
      await heads.first().waitFor({ state: 'visible', timeout: 10_000 })
      for (const head of await heads.all()) {
        if (await head.getAttribute('aria-expanded') === 'false') await head.click()
      }
      for (const showAll of await settingsPage.locator('.source-members > .button').all()) {
        await showAll.click()
        sourceListsOpened += 1
      }
      // By what a screen reader hears, which every row says in full.
      // Each goes once its form is open, so it is the first that is left every time.
      const joins = settingsPage.locator('[aria-label^="Merge with"], [aria-label^="Samenvoegen met"]')
      for (let left = await joins.count(); left > 0; left -= 1) {
        await joins.first().click()
        joinFormsOpened += 1
      }
      const open = await settingsPage.locator('.setting-row-body').count()
      if (settingsRoute === '/settings') settingRowsOpened += open
      else sourceRowsOpened += open
      check(open === await heads.count(), `the rows on ${settingsRoute} in ${locale}: ${open} of ${await heads.count()} opened`)
      for (const width of SETTINGS_WIDTHS) {
        const where = `the open rows on ${settingsRoute} in ${locale} at ${width}px`
        await settingsPage.setViewportSize({ width, height: PHONE.height })
        await settingsPage.waitForTimeout(SETTLE_MS)
        const { page: size, spilled } = await settingsPage.evaluate(() => ({
          page: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth },
          spilled: [...document.querySelectorAll('.setting-row-head, .setting-row-head span, .setting-row-body, .setting-under, .settings-about, .source-member > div, .source-join')]
            .filter((node) => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1).map((node) => `"${node.textContent}"`),
        }))
        check(size.scrollWidth <= size.clientWidth, `${where}: the page is ${size.scrollWidth}px wide`)
        check(spilled.length === 0, `${where}: ${spilled.length} box(es) narrower than their words: ${spilled.join(', ')}`)
        // The demo is not at the root of its site, so a path that ignores that shows no picture.
        if (settingsRoute === '/settings' && width !== PHONE.width) {
          const drawn = await settingsPage.locator('.phone-app-code').evaluate((img) => img.naturalWidth)
          check(drawn > 0, `${where}: the QR code did not load`)
          const address = await settingsPage.locator('.phone-steps .copy-value').allTextContents()
          check(address.join() === 'https://haelan.example.com', `${where}: the phone steps give "${address.join()}", not the made-up address of the demo`)
        }
        if (width !== PHONE.width) continue
        const targets = await smallTargets(settingsPage, 'main')
        check(targets.small.length === 0, `${where}: ${targets.small.length} control(s) below ${TOUCH_MIN}px: ${describeTargets(targets.small)}`)
        for (const target of targets.exempt) exempted.push({ where, target })
      }
    } finally {
      await context.close()
    }
  })))
  check(settingRowsOpened === 34, `${settingRowsOpened} of 34 settings rows were opened`)
  check(sourceRowsOpened === 3 * LOCALES.length, `${sourceRowsOpened} of ${3 * LOCALES.length} rows on /settings/sources were opened`)
  check(sourceListsOpened === LOCALES.length, `${sourceListsOpened} of ${LOCALES.length} lists of sources were shown in full`)
  check(joinFormsOpened === 3 * LOCALES.length, `${joinFormsOpened} of ${3 * LOCALES.length} forms to join a source were opened`)

  // The rail foot, at the size that reproduced the defect. Above the breakpoint, so this is the
  // rail rather than the phone's bar.
  await page.setViewportSize(SHORT)
  await open('/')
  await page.waitForSelector('.rail-foot', { timeout: 10_000 })
  const footVisible = await page.evaluate(() => {
    const rail = document.querySelector('.rail')
    const foot = document.querySelector('.rail-foot')
    if (!rail || !foot) return null
    const r = rail.getBoundingClientRect()
    const f = foot.getBoundingClientRect()
    return {
      withinRail: f.bottom <= r.bottom + 1,
      onScreen: f.bottom <= window.innerHeight + 1,
    }
  })
  check(footVisible !== null, 'no rail or rail foot found at 900x380')
  check(footVisible?.withinRail === true, 'the rail foot is not pinned to the bottom of its scroller at 900x380')
  check(footVisible?.onScreen === true, 'the rail foot sits below the fold of the viewport at 900x380')

  // The status popover, on the same 900x380 rail: opened upward out of the rail foot (app.css's
  // own comment on .status-popover - the foot is pinned to the bottom, so downward would open off
  // screen), which is exactly the geometry the rail foot check above just confirmed leaves no room
  // to spare. y >= 0 is the assertion that "opens upward" actually stayed on screen rather than
  // merely stopped scrolling sideways, which boundingBox alone cannot tell apart from "opened
  // upward and off the top".
  const statusButtonDesktop = page.locator('.rail-foot .status-button')
  const statusButtonDesktopVisible = await statusButtonDesktop.isVisible().catch(() => false)
  check(statusButtonDesktopVisible, 'no status button in the rail foot at 900x380')
  if (statusButtonDesktopVisible) {
    await statusButtonDesktop.click()
    const popover = page.locator('.status-popover')
    const popoverShown = await popover.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(popoverShown, 'the status popover did not open at 900x380')
    if (popoverShown) {
      statusPanelsOpened += 1
      const shortViewport = page.viewportSize()
      const box = await popover.boundingBox()
      check(
        box !== null && shortViewport !== null && box.y >= 0 && box.x + box.width <= shortViewport.width + 1,
        `the status popover is outside the viewport at 900x380: ${box === null ? 'unmeasurable'
          : `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`}`,
      )
      check(
        box !== null && await paintableAt(page, '.status-popover', box),
        'the status popover is clipped or covered at 900x380 expanded',
      )
      await statusPanelFits(page, '.status-popover', 'the status popover at 900x380')
      await page.keyboard.press('Escape')
      await page.waitForTimeout(SETTLE_MS)
      check(!(await popover.isVisible().catch(() => false)), 'Escape did not close the status popover at 900x380')
    }

    // Collapsed, the popover swaps which edge it opens from (app.css's `.rail-collapsed
    // .status-popover` - to the right of the 60px icon strip rather than upward from it, the same
    // direction `.rail-menu` opens in for the identical reason), so the geometry check above has to
    // run a second time against a popover anchored on a completely different edge to mean anything.
    const toggle = page.locator('.rail-toggle')
    const toggleVisible = await toggle.isVisible().catch(() => false)
    check(toggleVisible, 'no rail collapse toggle at 900x380')
    if (toggleVisible) {
      await toggle.click()
      await page.waitForTimeout(SETTLE_MS)
      const collapsed = await page.locator('.rail.rail-collapsed').isVisible().catch(() => false)
      check(collapsed, 'the rail did not collapse at 900x380')
      if (collapsed) {
        await statusButtonDesktop.click()
        const collapsedPopover = page.locator('.status-popover')
        const collapsedShown = await collapsedPopover.waitFor({ state: 'visible', timeout: 10_000 })
          .then(() => true).catch(() => false)
        check(collapsedShown, 'the status popover did not open on a collapsed rail at 900x380')
        if (collapsedShown) {
          statusPanelsOpened += 1
          const collapsedViewport = page.viewportSize()
          const collapsedBox = await collapsedPopover.boundingBox()
          check(
            collapsedBox !== null && collapsedViewport !== null
              && collapsedBox.y >= 0 && collapsedBox.x + collapsedBox.width <= collapsedViewport.width + 1,
            `the collapsed status popover is outside the viewport at 900x380: ${collapsedBox === null ? 'unmeasurable'
              : `${Math.round(collapsedBox.x)},${Math.round(collapsedBox.y)} ${Math.round(collapsedBox.width)}x${Math.round(collapsedBox.height)}`}`,
          )
          check(
            collapsedBox !== null && await paintableAt(page, '.status-popover', collapsedBox),
            'the status popover is clipped or covered at 900x380 collapsed',
          )
          await statusPanelFits(page, '.status-popover', 'the collapsed status popover at 900x380')
        }
      }
    }
  }

  // The person menu, on the same 900x380 rail and at both widths. It shares the status popover's
  // geometry problem exactly: it opens out of the rail's foot, and `.rail`'s overflow-y: auto makes
  // overflow-x compute to auto as well, so anything absolutely positioned inside the rail is cut at
  // the rail's own edge. Collapsed is the case that matters - `.rail-collapsed .rail-menu` opens to
  // the right of the 60px strip, which is entirely outside the box doing the clipping - and
  // expanded is checked as well so that a fix for one width cannot quietly break the other.
  // `paintableAt` rather than a boundingBox, for the reason its own comment gives: a clipped menu
  // still reports a perfectly good box.
  //
  // Escape first, because the block above leaves the collapsed status popover open. Collapsed is
  // checked first because that is how the block above leaves the rail, and expanded last so the
  // rail is back at its default width for anything added after this.
  await page.keyboard.press('Escape')
  await page.waitForTimeout(SETTLE_MS)
  for (const width of ['collapsed', 'expanded']) {
    const wantCollapsed = width === 'collapsed'
    const isCollapsed = await page.locator('.rail.rail-collapsed').isVisible().catch(() => false)
    if (isCollapsed !== wantCollapsed) {
      await page.locator('.rail-toggle').click()
      await page.waitForTimeout(SETTLE_MS)
    }
    const nowCollapsed = await page.locator('.rail.rail-collapsed').isVisible().catch(() => false)
    check(nowCollapsed === wantCollapsed, `the rail is not ${width} for the person menu check at 900x380`)
    const person = page.locator('.rail-foot .rail-person')
    if (!(await person.isVisible().catch(() => false))) {
      check(false, `no person button in the rail foot at 900x380 ${width}`)
      continue
    }
    await person.click()
    const menu = page.locator('.rail-menu')
    const menuShown = await menu.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    check(menuShown, `the person menu did not open at 900x380 ${width}`)
    if (menuShown) {
      personMenusOpened += 1
      const viewport = page.viewportSize()
      const box = await menu.boundingBox()
      check(
        box !== null && viewport !== null && box.y >= 0 && box.x + box.width <= viewport.width + 1,
        `the person menu is outside the viewport at 900x380 ${width}: ${box === null ? 'unmeasurable'
          : `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`}`,
      )
      check(
        box !== null && await paintableAt(page, '.rail-menu', box),
        `the person menu is clipped or covered at 900x380 ${width}`,
      )
      await page.keyboard.press('Escape')
      await page.waitForTimeout(SETTLE_MS)
      check(!(await menu.isVisible().catch(() => false)), `Escape did not close the person menu at 900x380 ${width}`)
    }
  }
  // Pinned, so a renamed class that stops the menu opening cannot skip both probes in silence.
  check(personMenusOpened === 2, `the person menu was opened ${personMenusOpened} of 2 times (collapsed, expanded)`)

  // Pinned for the same reason PANEL_OPENERS' own count is: a renamed trigger class or a panel
  // that stops opening would otherwise skip every status-panel assertion above and say nothing.
  // Three, not two: the phone sheet, the desktop popover, and the same popover again once the
  // rail has collapsed and it opens from the opposite edge.
  check(
    statusPanelsOpened === 3,
    `the status panel was opened ${statusPanelsOpened} of 3 times (phone sheet, desktop popover, `
      + 'collapsed-rail popover)',
  )

  check(
    exempted.length === EXPECTED_EXEMPTIONS,
    `${exempted.length} control(s) were excused from the ${TOUCH_MIN}px rule as inline links, `
      + `not ${EXPECTED_EXEMPTIONS}: ${exempted.map((e) => `${e.where} ${e.target.tag}.${e.target.cls} `
      + `${e.target.w}x${e.target.h}`).join(', ')}`,
  )
} catch (err) {
  crashError = err
} finally {
  // Each close runs independently: a failed browser.close() must not skip server.close(), and
  // vice versa - both are resources of this process and both must go regardless of the other.
  await browser.close().catch((err) => console.error('layout:check: browser.close() failed:', err))
  await new Promise((done) => server.close(done)).catch(() => {})
}

// Printed on every run, pass or fail, and printed even when it is zero: the number is only a
// guard against silent widening if it is on screen when nothing has widened.
console.log(`layout:check excused ${exempted.length} control(s) from the ${TOUCH_MIN}px rule as inline links:`)
for (const entry of exempted) {
  console.log(`  - ${entry.where}: ${entry.target.where === '' ? '' : `.${entry.target.where} `}`
    + `${entry.target.tag}.${entry.target.cls} ${entry.target.w}x${entry.target.h}`)
}

if (crashError) {
  console.error('layout:check crashed before finishing its checks:')
  console.error(crashError?.stack ?? String(crashError))
  process.exit(1)
}

if (failures.length > 0) {
  console.error(`layout:check found ${failures.length} problem(s):`)
  for (const f of failures) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(
  `layout:check passed: ${ROUTES.length} routes at ${PHONE.width}px and ${BAND.width}px, `
    + `hit areas on each of them with More shut and again with it open, the last card of each clear of the bar, `
    + `the annotate panel opened and swept on ${PANEL_OPENERS.length} routes, `
    + `${BAND_ROUTE} across the rest of the band, ${RECORDS_ROUTE} at ${RECORDS_WIDTHS.join(' and ')}px, its records in nl from ${NARROW_PHONE}px up and opened at ${PHONE.width} and ${NARROW_PHONE}px, `
    + 'the same routes rotated across the breakpoint, '
    + 'the bar and More with its ways out, in a short window, at 320 and 280px and with a safe area, the rail foot, the status panel opened '
    + `${statusPanelsOpened} times (phone sheet, desktop popover, collapsed-rail popover) with a long `
    + 'device name and a failed sync injected and no sideways overflow in any of them, '
    + `the person menu opened ${personMenusOpened} times (collapsed and expanded rail), `
    + `and the dashboard on a past day (${DAY_ROUTE}) at both widths with its calendar opened `
    + `${calendarsOpened} times (phone sheet with hit areas, grey days included; popover), `
    + `and the log panel on today opened ${logPanelsOpened} times (phone sheet with hit areas; popover), `
    + `and ${settingRowsOpened} settings rows and ${sourceRowsOpened} source rows opened in ${LOCALES.length} languages, `
    + `and the logbook with its window opened in ${logbooksSeen} languages, `
    + `and what is worth noting on ${notingDay.day}, as captured and with all four items, in ${LOCALES.length} languages from ${NARROW_PHONE}px up, `
    + `and the workouts on ${WORKOUTS_ROUTE}, all shown, ${workoutListsSeen} times (${PHONE.width} and ${WIDE.width}px, ${LOCALES.length} languages), `
    + `and the corrections list with rows in it on a phone in ${correctionsListsSeen} languages, `
    + `and ${tablesSeen} tables measured on the same routes at ${TABLE_WIDTHS.join(', ')}px, their numbers shown, with nothing to scroll sideways.`,
)
