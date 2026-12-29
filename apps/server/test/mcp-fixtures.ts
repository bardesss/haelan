import {
  schema, ConnectorWorkouts, DERIVATION_VERSION, insertSample, NoteStore, EventStore, SourceRegistry, metricSpec, shiftLocalDate,
} from '@haelan/core'
import type { DbOrTx } from '@haelan/core'
import { recoveryWindowStart, RECOVERY_METRIC_SOURCES } from '@haelan/core/recovery-index'

/**
 * Representative arguments for every tool in CATALOGUE, keyed by name.
 *
 * Shared by both isolation suites - `mcp-isolation.test.ts`, which calls a tool directly against a
 * PersonQuery, and `mcp-http-isolation.test.ts`, which calls the same tool through POST /mcp - so
 * a tool added later is covered on both surfaces from one edit rather than two. A tool with no
 * entry here fails its own case in both files with a clear message rather than being silently
 * skipped: CATALOGUE is a live list a later milestone adds to, and a skipped tool is a tool
 * silently outside the guarantee these files exist to pin.
 *
 * Every input names one of alice's own ids, never bart's, because the point is what a tool bound
 * to alice answers rather than what it refuses. The one refusal worth its own case -
 * `get_workout` handed bart's session id - is written out in each file.
 */

/**
 * The day `recovery_index` is scored on for both isolation suites, and the first day `insertRecoverySeries`
 * writes real numbers for below. `recoveryWindowStart` (not a hand counted number) is what the day
 * needs behind it: a 60-day baseline ending the day before, and each of those days needs its own
 * 6-day sleep week, which is what pushes the earliest written row back to `2026-06-03`.
 */
export const RECOVERY_ON = '2026-08-08'
const RECOVERY_START = recoveryWindowStart(RECOVERY_ON)

export const TOOL_INPUTS: Record<string, Record<string, unknown>> = {
  describe_person: {},
  list_metrics: {},
  // Two periods of 30 days inside what `insertRecoverySeries` writes, ending on its last day.
  health_review: { from: '2026-07-10', to: RECOVERY_ON, today: '2026-08-09' },
  query_series: { metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-04' },
  get_daily: { localDate: '2026-08-01', metrics: ['steps'], agg: 'sum' },
  get_baselines: { metric: 'steps', agg: 'sum', on: '2026-08-10' },
  // 2026-08-05 to 08 rather than the 01-04 every other tool here uses: comparePeriods answers the
  // equal-length period immediately before its own range, which for 01-04 is 07-28 to 07-31 -
  // outside what seedToolData writes, so both periods used to answer zero days, the whole answer
  // was suppressed, and every number was null. A leak of bart's 8800 into a mean that never gets
  // computed is invisible, and this tool was not in ALICE_FINGERPRINTS either. 05-08's previous
  // period is 01-04, which seedToolData does write, so both sides now carry real data.
  compare_periods: { metric: 'steps', agg: 'sum', from: '2026-08-05', to: '2026-08-08' },
  trend: { metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-04' },
  get_intraday: { metric: 'heart_rate', localDate: '2026-08-01' },
  get_sleep: { from: '2026-08-01', to: '2026-08-02' },
  search_notes: { from: '2026-08-01', to: '2026-08-01' },
  get_events: { from: '2026-08-01', to: '2026-08-01' },
  get_workouts: { kind: 'exercise', from: '2026-08-01', to: '2026-08-01' },
  get_workout: { sessionId: 'alice-run' },
  get_strength_sessions: { from: '2026-08-01', to: '2026-08-31' },
  // Fits an exercise of each of the two, so a read that reached bart's would answer two matches and no history.
  get_exercise_history: { exercise: 'swing', from: '2026-08-01', to: '2026-08-31' },
  // A query that would return bart's rows if the projection carried any. `daily` has no person
  // column, so this is every daily row the bound person can see - which is exactly what the
  // isolation suites then check for a second person's fingerprints.
  sql_query: { sql: 'SELECT local_date, metric, value FROM daily ORDER BY local_date' },
  // A single scored day, backed by 67 days of real per-person recovery numbers
  // `insertRecoverySeries` writes below - both people score `enough: true` here, which is what
  // makes this tool's entry in ALICE_FINGERPRINTS mean something.
  recovery_index: { from: RECOVERY_ON, to: RECOVERY_ON },
  // The same scored day, over the same per-person daily_hrv series: its seven-day week and the 60
  // days before that week all sit inside what `insertRecoverySeries` writes.
  hrv_deviation: { from: RECOVERY_ON, to: RECOVERY_ON },
  // Only `today`, the one argument the tool takes. Neither fixture person has a birth date, so
  // this answers `enough: false` and carries nothing of either of them; the real answer is proved
  // against two people in v1-isolation.test.ts, through the route that rounds the same read.
  body_age: { today: '2026-08-10' },
  // A day with a reading, so the chain stops at its first gate and `evidence.value` carries it.
  explain: { kind: 'empty', metric: 'steps', localDate: '2026-08-01' },
  get_records: { today: '2026-08-10' },
  // Holds the weigh-in of 1 August, the first in twelve days, which `seedToolData` writes for both.
  worth_noting: { from: '2026-08-01', to: RECOVERY_ON },
}

/**
 * More inputs for a tool whose one entry above leaves an argument out that changes which days it
 * reads, with what alice's answer has to hold. Both isolation suites run them with the same checks.
 *
 * The exact figure, because a mean that took bart's days in as well carries none of his numbers.
 * The chosen period is a day shorter than the one `before` picks, so ignoring it shows too.
 *
 * `seed` writes what only that one entry needs, before it is asked, so no other tool's answer moves.
 */
export const EXTRA_INPUTS: [
  tool: string, input: Record<string, unknown>, answer: Record<string, unknown>, seed?: (db: DbOrTx) => void,
][] = [
  [
    'compare_periods',
    { metric: 'steps', agg: 'sum', from: '2026-08-05', to: '2026-08-08', againstFrom: '2026-08-01', againstTo: '2026-08-03' },
    { current: 1200, previous: 1200, previousDays: 3, previousRange: { from: '2026-08-01', to: '2026-08-03' } },
  ],
  [
    'explain',
    { kind: 'comparison', metric: 'steps', from: '2026-08-05', to: '2026-08-08', againstFrom: '2026-08-01', againstTo: '2026-08-03' },
    { evidence: { comparison: { current: 1200, previous: 1200, previousDays: 3, previousFrom: '2026-08-01', previousTo: '2026-08-03' } } },
  ],
  [
    'query_series',
    { metric: 'steps', agg: 'sum', from: '2026-08-03', to: '2026-08-08', by: 'week' },
    { points: [], periods: [{ from: '2026-08-03', to: '2026-08-08', partial: true, value: 1200, days: 6, of: 6 }] },
  ],
  // Alice's own scored days of August.
  [
    'recovery_index',
    { from: '2026-08-01', to: RECOVERY_ON, by: 'month' },
    { by: 'month', days: [], periods: [{ from: '2026-08-01', to: RECOVERY_ON, partial: true, value: 41, days: 8, of: 8 }] },
  ],
  [
    'get_workouts',
    { kind: 'exercise', from: '2026-08-01', to: '2026-08-31', by: 'month' },
    { total: 1, workouts: [], periods: [{ partial: true, types: [{ type: null, count: 1, seconds: 3600, distanceMeters: null }] }] },
  ],
  [
    'health_review',
    { from: '2026-07-10', to: RECOVERY_ON, today: '2026-08-09', againstFrom: '2026-06-10', againstTo: '2026-07-08', areas: ['recovery'] },
    {
      against: { from: '2026-06-10', to: '2026-07-08' },
      // Hers alone: bart has two.
      strength: { workouts: 1, readWith: 'get_strength_sessions' },
      same: [{ metric: 'resting_heart_rate', now: 54.9, before: 54.4, days: [30, 29] }, { metric: 'daily_hrv', now: 50, before: 49, days: [30, 29] }],
    },
  ],
  // Every figure of the review, each a mean only alice's own days give (`seedReviewData`).
  [
    'health_review',
    { from: '2025-11-01', to: '2025-11-30', today: '2025-12-15' },
    {
      improved: [], worsened: [], changed: [], notEnough: [],
      unclear: [{ metric: 'sleep_bedtime_variability', now: 10.69, before: 10.74 }],
      same: [
        { metric: 'sleep_asleep_minutes', now: 420, before: 420 },
        { metric: 'sleep_deep_minutes', now: 80, before: 80 },
        { metric: 'sleep_rem_minutes', now: 100, before: 100 },
        { metric: 'sleep_efficiency', now: 92, before: 92 },
        { metric: 'resting_heart_rate', now: 55, before: 55 },
        { metric: 'daily_hrv', now: 50, before: 50 },
        { metric: 'steps', now: 7000, before: 7016 },
        { metric: 'active_minutes_per_week', now: 336, before: 338 },
        { metric: 'hard_zone_minutes', now: 14, before: 14 },
        { metric: 'workouts_per_week', now: 2.3, before: 2.5 },
        { metric: 'daily_vo2_max', now: 43, before: 43 },
        { metric: 'weight', now: 71_005, before: 71_010 },
        { metric: 'body_fat', now: 21, before: 21 },
        { metric: 'respiratory_rate', now: 14, before: 14 },
        { metric: 'daily_spo2', now: 97, before: 97 },
        { metric: 'sleep_temperature', now: 34, before: 34 },
      ],
    },
    seedReviewData,
  ],
]

/** What `seedReviewData` writes: a centre and how far each day lies from it, by turns above and below. */
const REVIEW_DAYS: [metric: string, alice: [centre: number, off: number], bart: [centre: number, off: number]][] = [
  ['sleep_asleep_minutes', [420, 15], [350, 15]],
  ['sleep_deep_minutes', [80, 8], [50, 8]],
  ['sleep_rem_minutes', [100, 10], [70, 10]],
  ['sleep_efficiency', [92, 2], [80, 2]],
  ['sleep_bedtime_minutes', [1380, 10], [1440, 40]],
  ['resting_heart_rate', [55, 2], [65, 2]],
  ['daily_hrv', [50, 4], [80, 4]],
  ['steps', [7000, 500], [12_000, 500]],
  ['active_minutes_light', [30, 5], [60, 5]],
  ['active_minutes_moderate', [12, 3], [32, 3]],
  ['active_minutes_vigorous', [6, 2], [26, 2]],
  ['time_in_heart_rate_zone_vigorous_minutes', [10, 2], [25, 2]],
  ['time_in_heart_rate_zone_peak_minutes', [4, 1], [15, 1]],
  ['daily_vo2_max', [43, 0], [36, 0]],
  ['weight', [71_000, 100], [93_000, 100]],
  ['body_fat', [21, 0.2], [30, 0.2]],
  ['respiratory_rate', [14, 0.5], [17, 0.5]],
  ['daily_spo2', [97, 0.5], [93, 0.5]],
  ['sleep_temperature', [34, 0.2], [36, 0.2]],
]

/**
 * October and November 2025 for every figure of `health_review`, and nothing the other tools' own
 * entries were measured on: called by the one entry above that asks for it. Alice works out every
 * third day and bart every second.
 */
function seedReviewData(db: DbOrTx): void {
  const people = [['alice', 1, 3], ['bart', 2, 2]] as const
  let day = 0
  for (let localDate = '2025-10-01'; localDate <= '2025-11-30'; localDate = shiftLocalDate(localDate, 1)) {
    for (const [personId, column, every] of people) {
      for (const row of REVIEW_DAYS) {
        const [centre, off] = row[column]
        db.insert(schema.daily).values({
          personId, localDate, metric: row[0], agg: metricSpec(row[0])!.aggs[0]!, source: 'merged',
          value: centre + (day % 2 === 0 ? off : -off), coverage: 1, sourceMix: null, derivationVersion: DERIVATION_VERSION,
        }).run()
      }
      const startMs = Date.parse(`${localDate}T09:00:00Z`)
      if (day % every === 0) {
        insertSession(db, `${personId}-run-${localDate}`, personId, `${personId}-watch`, 'exercise', startMs, startMs + H, localDate, { exerciseType: 'RUNNING' })
      }
    }
    day += 1
  }
}

/**
 * Bart's fingerprints in text. Anything a tool bound to alice answers that contains one of these
 * has leaked bart's data: his person id, his source id, his session ids and the two sentinels he
 * wrote himself. 'bart' alone already covers the person id and every id built from it
 * ('bart-watch', 'bart-run', 'bart-night'); the rest are named separately because they do not
 * contain the substring 'bart'.
 *
 * These stay substring matches, and safely: every one of them carries a letter outside a-f, so
 * none can appear inside a generated id the way the numbers below can.
 */
export const BART_TEXT_FINGERPRINTS = [
  'bart',
  'bart-note-sentinel',
  'bart-event-sentinel',
]

/**
 * The numbers that identify bart's rows, matched as whole numbers rather than as substrings.
 *
 * They are chosen with no shared digits against alice's own (1200 vs 8800, 58 vs 176), so a
 * coincidental overlap in a summary statistic cannot pass this file by accident. What that
 * reasoning missed is the other haystack in the answer: a UUID is hex, so it carries decimal
 * digits of its own, and '176' lands inside one about once in every 215 ids. Every answer here
 * serializes at least one generated id, so as a substring check this reported a leak that had not
 * happened -- it turned CI red on Node 26 while 22 and 24 passed the very same commit, which is
 * the signature of a coincidence and not of a defect.
 *
 * So the number has to stand on its own, which a real leak does in every JSON position a number can
 * occupy: `:176`, `,176`, `[176`, `"176"` and `176.0`. That is not enough for '8800': a UUID has
 * groups of four between hyphens, and one of them was exactly that. numberLeak therefore takes the
 * generated ids out before it looks.
 */
export const BART_NUMBER_FINGERPRINTS = ['8800', '176', '93200', '637', '1911']

const GENERATED_ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g

/**
 * Where one of bart's numbers leaked, with enough of the answer around it to see what leaked, or
 * null. Returning the context rather than a boolean is what keeps a real failure readable.
 */
export function numberLeak(json: string, fingerprint: string): string | null {
  const withoutIds = json.replace(GENERATED_ID, '<id>')
  const match = new RegExp(`(?<![0-9A-Za-z])${fingerprint}(?![0-9A-Za-z])`).exec(withoutIds)
  return match === null ? null : withoutIds.slice(Math.max(0, match.index - 40), match.index + 40)
}

/**
 * The other half of the guarantee. `BART_TEXT_FINGERPRINTS` and `BART_NUMBER_FINGERPRINTS` prove
 * a tool bound to alice does not answer with bart's rows; without this, a surface that answered
 * *nobody* anything would satisfy that perfectly - thirteen empty results contain no
 * fingerprints - and both isolation suites would stay green while proving nothing at all.
 *
 * Each value below is a string `seedToolData` wrote for alice, so a tool that
 * stopped reaching her rows fails here rather than passing quietly.
 */
export const ALICE_FINGERPRINTS: Record<string, string> = {
  describe_person: 'alice-watch',
  query_series: '1200',
  get_intraday: '58',
  search_notes: 'alice-note-sentinel',
  get_events: 'alice-event-sentinel',
  // Her steps start and stop on her own days: bart's go on to the 9th (BART_LAST_STEPS).
  list_metrics: '"direction":"up","firstDate":"2026-08-01","lastDate":"2026-08-08","days":8',
  get_workouts: 'alice-run',
  // The sets of her app, on the workout of her watch, and in each a total only her sets add up to.
  get_workout: '"totals":{"sets":2,"reps":10,"kg":420,',
  get_strength_sessions: '"totals":{"sets":2,"reps":10,"kg":420,',
  get_exercise_history: '"totals":{"sets":2,"reps":10,"kg":420,',
  sql_query: '1200',
  // Both the 08-05..08 period and its computed previous period (08-01..04) carry alice's own
  // 1200, so a suppressed answer (every field null) fails this the same way a missing tool would.
  compare_periods: '1200',
  // `insertRecoverySeries` below gives alice her own 67 days of hrv/resting-heart-rate/
  // respiratory-rate/sleep numbers, distinct from bart's, and RECOVERY_ON scores as 73, band
  // 'above' - both checked against the real recoveryIndexSeries/bandOf output for these exact
  // fixture values, not guessed. Bart's own RECOVERY_ON scores 0, band 'low'. (73, not 76: the
  // 2026-10-08 refit against harvested Google scores read HRV on ln, moved the weights towards HRV
  // and set RECOVERY_SCALE to 1.00 - see recoveryIndex.ts's own comments on both. 73 is also the
  // top of the re-derived 'above' band, so this catches the above/high cut moving down.)
  //
  // ALICE_FINGERPRINTS holds one fingerprint per tool, and `found` below only knows two matchers
  // - a boundary-anchored bare number (numberLeak) or a plain substring - so a lone '73' would
  // prove the score but say nothing about `band`: bandOf is a second, independent step (a
  // cut-point change or a wrong lookup could move the band while the score stays exactly 73), and
  // a score-only fingerprint would not notice. The fingerprint below is the two fields' own exact
  // JSON adjacency - `score` immediately followed by `band` in dayOf's own field order - so it
  // only matches when both are simultaneously correct - not a looser substring of either value
  // alone the way a bare '73' or a bare 'above' could be.
  recovery_index: '"score":73,"band":"above"',
  // Alice's seven-day HRV average and her own band on RECOVERY_ON, measured against the same
  // `insertRecoverySeries` rows (bart's read 75 against 79 to 82), as one adjacent run of fields so
  // a wrong number in any of them fails it.
  hrv_deviation: '"rolling":48,"low":49,"high":52,"side":"below"',
  // Her mean HRV over the 30 days, swinging about 50. Bart's swings about 80, so a mean of both reads 65.
  health_review: '"metric":"daily_hrv","unit":"milliseconds","now":50,',
  // Alice's own steps on the day asked about, read back as the chain's evidence.
  explain: '1200',
  // Alice's own best step day.
  get_records: '1200',
  // Her weigh-in of 1 August, in grams. Bart's reads 93200.
  worth_noting: '71400',
}

/** How list_metrics would show bart's extra day of steps, which is all that tells his dates from alice's. */
export const BART_LAST_STEPS = '"lastDate":"2026-08-09"'

const NINE_AM = Date.UTC(2026, 7, 1, 9, 0)
const H = 3_600_000
const BEDTIME = Date.UTC(2026, 7, 1, 22, 0)

/**
 * One session, with zero offsets and empty attrs by default. Shared by `seedToolData` below and
 * by any other fixture that just needs a session to exist at a given span and local date -
 * `attrs` is the one thing worth varying, for a case that needs zones, splits or laps on it.
 */
export function insertSession(
  db: DbOrTx, id: string, personId: string, sourceId: string, kind: 'sleep' | 'exercise' | 'food',
  startMs: number, endMs: number, localDate: string, attrs: Record<string, unknown> = {},
): void {
  db.insert(schema.sessions).values({
    id, personId, sourceId, kind, externalId: id, startMs, startOffsetMinutes: 0,
    endMs, endOffsetMinutes: 0, localDate, attrs: JSON.stringify(attrs), rawPayloadId: null,
  }).run()
}

/**
 * A workout an app of this person sent, from 9 to 10 as the watch's run of 1 August, whose copy it is
 * there. No type, so the merged workout keeps what the watch says of it. Each set is `[kg, reps]`.
 */
function insertStrengthWorkout(db: DbOrTx, personId: string, date: string, sets: [kg: number, reps: number][]): void {
  new ConnectorWorkouts(db, new SourceRegistry(db)).write({
    personId, sourceName: `${personId}-gym`, nowMs: 0, workouts: [{
      id: date, startedAt: `${date}T09:00:00+00:00`, endedAt: `${date}T10:00:00+00:00`,
      exercises: [{ name: `${personId}-swing`, sets: sets.map(([kg, reps], at) => ({ set: at + 1, kg, reps })) }],
    }],
  })
}

// RECOVERY_METRIC_SOURCES (@haelan/core/recovery-index) is the one place that says which metric
// and agg fill each recovery input - this fixture used to hold a sixth, independent copy of that
// same pairing.
type RecoveryInputKey = typeof RECOVERY_METRIC_SOURCES[number]['key']

/** One person's five recovery inputs, as the centre/amplitude/spike `insertRecoverySeries` reads. */
type RecoveryCentres = Record<RecoveryInputKey, { centre: number, amplitude: number, spike: number }>

// Alice and bart's centres are far enough apart (hrv 50 vs 80, resting heart rate 55 vs 65, and
// so on) that recovery_index leaking one person's rows into the other's answer reads as an
// obviously wrong number, not a coincidentally similar one - the isolation suites' own bar. Each
// spikes on RECOVERY_ON (alice in the direction that scores well, bart the other way, to a low
// score) so the tool actually answers `enough: true` with a real, non-boundary
// score rather than sitting at the baseline z of zero every non-spiked day gets.
const ALICE_RECOVERY: RecoveryCentres = {
  hrv: { centre: 50, amplitude: 4, spike: 53 },
  restingHeartRate: { centre: 55, amplitude: 4, spike: 52 },
  respiratoryRate: { centre: 14, amplitude: 1, spike: 13.5 },
  asleepMinutes: { centre: 420, amplitude: 15, spike: 426 },
  bedtimeMinutes: { centre: 1380, amplitude: 15, spike: 1378 },
}

const BART_RECOVERY: RecoveryCentres = {
  hrv: { centre: 80, amplitude: 4, spike: 65 },
  restingHeartRate: { centre: 65, amplitude: 4, spike: 80 },
  respiratoryRate: { centre: 16, amplitude: 1, spike: 18 },
  asleepMinutes: { centre: 350, amplitude: 15, spike: 300 },
  bedtimeMinutes: { centre: 1440, amplitude: 15, spike: 1470 },
}

/**
 * Real `daily_hrv`/`resting_heart_rate`/`respiratory_rate`/`sleep_asleep_minutes`/
 * `sleep_bedtime_minutes` rows for one person, from `RECOVERY_START` through `RECOVERY_ON`
 * inclusive - the exact window `recoveryWindowStart(RECOVERY_ON)` says scoring `RECOVERY_ON`
 * needs.
 *
 * The daily value is `centre + amplitude * sin(i * 0.37)` for every day except the last, which
 * gets `spike` outright. 0.37 cycles/day is deliberately not aligned with the 7-day sleep week or
 * any small integer period: a perfectly repeating cycle (the flat ±1 this fixture tried first)
 * gives every 7-day window, and every 60-day baseline sample, close to the same mean and spread,
 * which sends `baselineOf`'s spread toward zero and a single day's z score toward infinity on the
 * smallest wobble - see `packages/core/src/query/baseline.ts` and the trap Task 1 of this plan
 * hit for the same reason. This shape keeps the baseline's own spread real, so `RECOVERY_ON`
 * scores as an ordinary, finite, reproducible number instead.
 */
function insertRecoverySeries(db: DbOrTx, personId: string, centres: RecoveryCentres): void {
  let i = 0
  for (let date = RECOVERY_START; date <= RECOVERY_ON; date = shiftLocalDate(date, 1)) {
    for (const { metric, agg, key } of RECOVERY_METRIC_SOURCES) {
      const { centre, amplitude, spike } = centres[key]
      const value = date === RECOVERY_ON ? spike : centre + amplitude * Math.sin(i * 0.37)
      db.insert(schema.daily).values({
        personId, localDate: date, metric, agg, source: 'merged',
        value, coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION,
      }).run()
    }
    i += 1
  }
}

/**
 * Seeds alice and bart with a source, daily rows, a sample, a session of each kind, a note and an
 * event apiece — every shape the five tool families in CATALOGUE read from — with values that
 * identify whose they are, so a leak is visible in the JSON rather than merely possible.
 *
 * Takes the two people as already existing: `mcp-isolation.test.ts` wants bare person rows
 * (`seedPerson`), `mcp-http-isolation.test.ts` wants people with accounts (`h.addPerson`), and
 * that is the one thing the two suites genuinely differ on.
 */
export function seedToolData(db: DbOrTx): void {
  const insertSource = (id: string, personId: string) =>
    db.insert(schema.sources).values({
      id, personId, externalId: id, displayName: id, kind: 'device', createdAtMs: 0,
    }).run()
  insertSource('alice-watch', 'alice')
  insertSource('bart-watch', 'bart')

  // 1 through 8, not 1 through 4: compare_periods needs a second, equal-length window with real
  // data behind it (see the comment on TOOL_INPUTS.compare_periods above) - 05 through 08 is
  // exactly that second window, alongside the 01-04 every other tool's TOOL_INPUTS entry reads.
  //
  // Alice is still inserted before bart on every date, unchanged from before this fix. The
  // reviewer noted that get_baselines, get_daily and trend catch a dropped person-id filter only
  // because personQuery.ts's preferMerged keeps whichever row of a tied pair arrived last, which
  // today is bart's - so the isolation guarantee for those three tools rests on this insertion
  // order rather than on anything the fixture states on purpose. This change does not make that
  // explicit: the order is exactly as accidental after it as before. Fixing it - seeding so a
  // dropped filter is caught regardless of insertion order - is real work of its own and out of
  // scope here; this comment exists so the next person touching this loop does not reorder it
  // without knowing three tools' isolation coverage quietly rides on the current order.
  for (const [personId, value] of [['alice', 1200], ['bart', 8800]] as const) {
    for (let day = 1; day <= 8; day += 1) {
      db.insert(schema.daily).values({
        personId, localDate: `2026-08-0${day}`, metric: 'steps', agg: 'sum', source: 'merged',
        value, coverage: 0.9, sourceMix: null, derivationVersion: DERIVATION_VERSION,
      }).run()
    }
  }

  // One day more for bart, so the dates list_metrics answers say whose they are.
  db.insert(schema.daily).values({
    personId: 'bart', localDate: '2026-08-09', metric: 'steps', agg: 'sum', source: 'merged',
    value: 8800, coverage: 0.9, sourceMix: null, derivationVersion: DERIVATION_VERSION,
  }).run()

  // Two weigh-ins far enough apart for worth_noting to name the second.
  for (const [personId, first, second] of [['alice', 71_900, 71_400], ['bart', 93_700, 93_200]] as const) {
    for (const [localDate, value] of [['2026-07-20', first], ['2026-08-01', second]] as const) {
      db.insert(schema.daily).values({
        personId, localDate, metric: 'weight', agg: 'last', source: 'merged',
        value, coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION,
      }).run()
    }
  }

  insertSample(db, {
    personId: 'alice', sourceId: 'alice-watch', metric: 'heart_rate', utcMs: NINE_AM,
    agg: 'mean', value: 58,
  })
  insertSample(db, {
    personId: 'bart', sourceId: 'bart-watch', metric: 'heart_rate', utcMs: NINE_AM,
    agg: 'mean', value: 176,
  })

  insertSession(db, 'alice-run', 'alice', 'alice-watch', 'exercise', NINE_AM, NINE_AM + H, '2026-08-01')
  insertSession(db, 'bart-run', 'bart', 'bart-watch', 'exercise', NINE_AM, NINE_AM + H, '2026-08-01')
  // Bart once more on a day of his own, so that a count of workouts with sets says whose it is.
  insertStrengthWorkout(db, 'alice', '2026-08-01', [[42, 5], [42, 5]])
  insertStrengthWorkout(db, 'bart', '2026-08-01', [[637, 3]])
  insertStrengthWorkout(db, 'bart', '2026-08-03', [[637, 3]])
  insertSession(db, 'alice-night', 'alice', 'alice-watch', 'sleep', BEDTIME, BEDTIME + 8 * H, '2026-08-02')
  insertSession(db, 'bart-night', 'bart', 'bart-watch', 'sleep', BEDTIME, BEDTIME + 8 * H, '2026-08-02')

  new NoteStore(db).put({ personId: 'alice', localDate: '2026-08-01', body: 'alice-note-sentinel', nowMs: 0 })
  new NoteStore(db).put({ personId: 'bart', localDate: '2026-08-01', body: 'bart-note-sentinel', nowMs: 0 })

  new EventStore(db).add({
    personId: 'alice', kind: 'illness', startedAtMs: NINE_AM, startedAtOffsetMinutes: 0,
    note: 'alice-event-sentinel',
  })
  new EventStore(db).add({
    personId: 'bart', kind: 'illness', startedAtMs: NINE_AM, startedAtOffsetMinutes: 0,
    note: 'bart-event-sentinel',
  })

  insertRecoverySeries(db, 'alice', ALICE_RECOVERY)
  insertRecoverySeries(db, 'bart', BART_RECOVERY)
}
