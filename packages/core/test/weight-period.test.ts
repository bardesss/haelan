import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { InsertSampleInput, TestDatabase } from '../src/testing/fixtures.ts'
import { body, samplePoint } from '../src/testing/payloads.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import { mapSamples } from '../src/api/mapSamples.ts'
import { daily, sources } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { dayMetricTarget, sampleTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import { bodyLineOf, lineAt } from '../src/query/bodyLine.ts'
import { usualOf } from '../src/query/pageFigure.ts'
import { datesIn, periodBounds } from '../src/query/periodBounds.ts'
import type { DateSpan, PeriodRange } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { readWeightPeriod, standingOfChange } from '../src/query/weightPeriod.ts'
import type { WeightPeriod, WeightPeriodInput } from '../src/query/weightPeriod.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'

// Synthetic weigh-ins only, daily rows as the derive step stores them.
const TODAY = '2026-09-20'
const FIRST = '2025-01-01'
const AUGUST = '2026-08-15'

let test: TestDatabase
let queue: DeriveQueue
let store: OverrideStore
beforeEach(() => {
  test = createTestDatabase()
  for (const personId of ['p1', 'p2']) seedPerson(test.db, personId)
  for (const id of ['a', 'b']) {
    test.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
  queue = new DeriveQueue(test.db)
  store = new OverrideStore(test.db, queue)
})
afterEach(() => test.cleanup())

const read = (range: PeriodRange, anchor: string, o: Partial<WeightPeriodInput> = {}): WeightPeriod =>
  new PersonQuery(test.db, 'p1').weightPeriod({ range, anchor, today: TODAY, ...o })

type ValueAt = (date: string, i: number) => number | null
interface SeedOptions { from?: string, to?: string, source?: string, personId?: string }

/** Seeds one row for each day with a value, and returns those values. */
function seed(metric: string, value: ValueAt, o: SeedOptions = {}): Map<string, number> {
  const values = new Map(datesIn({ from: o.from ?? FIRST, to: o.to ?? TODAY }).flatMap((localDate, i) => {
    const v = value(localDate, i)
    return v === null ? [] : [[localDate, v] as const]
  }))
  const rows = [...values].map(([localDate, v]) => ({
    personId: o.personId ?? 'p1', localDate, metric, agg: 'last', source: o.source ?? 'merged', value: v, coverage: 1,
    sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }))
  for (let i = 0; i < rows.length; i += 200) test.db.insert(daily).values(rows.slice(i, i + 200)).run()
  return values
}
const seedDays = (metric: string, days: Record<string, number>, o: SeedOptions = {}) => seed(metric, (d) => days[d] ?? null, o)

const swinging: ValueAt = (_, i) => 80_000 + (i % 2 === 0 ? 300 : -300)
/** Losing 50 g a day. */
const losing: ValueAt = (_, i) => 100_000 - 50 * i + (i % 2 === 0 ? 100 : -100)

function exclude(metric: string, localDate: string, personId = 'p1'): string {
  return store.put({ personId, scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action: 'exclude', reason: 'test', nowMs: 2 })
}
const unexclude = (id: string) => store.remove({ personId: 'p1', id, nowMs: 3 })

const month = (yyyyMm: string): DateSpan => periodBounds('month', `${yyyyMm}-01`)
/** The change over each span, from the line itself. */
function changesOver(values: Map<string, number>, spans: DateSpan[]): number[] {
  const line = bodyLineOf(values)
  return spans.map(({ from, to }) => lineAt(line, to)! - lineAt(line, shiftLocalDate(from, -1))!)
}

describe('weightPeriod', () => {
  it('leads with the line at the last weigh-in, its change and its direction', () => {
    const values = seed('weight', losing)
    const line = bodyLineOf(values)
    const page = read('month', AUGUST)
    expect(page.period).toEqual({ range: 'month', from: '2026-08-01', to: '2026-08-31', today: TODAY, periodDays: 31, daysSoFar: 31, partial: false })
    expect(page.weight).toMatchObject({
      metric: 'weight', unit: 'grams', lastDate: '2026-08-31', since: null, direction: 'down', reason: null, stale: false,
    })
    expect(page.weight!.value).toBeCloseTo(lineAt(line, '2026-08-31')!, 6)
    expect(page.weight!.change).toBeCloseTo(changesOver(values, [month('2026-08')])[0]!, 6)
    expect(page.weight!.points).toHaveLength(31)
    expect(page.weight!.points[0]).toEqual({
      localDate: '2026-08-01', reading: values.get('2026-08-01'), line: expect.closeTo(lineAt(line, '2026-08-01')!, 6), restart: false,
    })
    expect(page.last).toEqual({ localDate: '2026-08-31', value: values.get('2026-08-31') })
    expect(page.usual).toMatchObject({ periods: 12, window: { unit: 'month', count: 12, from: '2025-08-01', to: '2026-07-31' } })
    expect(page.usual!.standing).not.toBeNull()
    expect(page.usualReason).toBeNull()
    expect(page.method).toEqual({ smoothingDays: 10, gapDays: 30, swingDays: 90, minSurprises: 8, minMonthReadings: 3 })
  })

  it('compares a running month with the same number of days of earlier months', () => {
    // Every month loses a kilo at once on day 11, so nearly all of its change comes after day 10.
    const months = (d: string) => (Number(d.slice(0, 4)) - 2025) * 12 + Number(d.slice(5, 7))
    seed('weight', (d) => 100_000 - 1000 * (months(d) + (Number(d.slice(8)) > 10 ? 1 : 0)))
    const running = read('month', '2026-09-01', { today: '2026-09-10' })
    expect(running.period).toMatchObject({ daysSoFar: 10, partial: true })
    expect(running.usual!.periods).toBe(12)
    expect(running.usual!.low).toBeGreaterThan(-200)
    expect(read('month', AUGUST).usual!.high).toBeLessThan(-800)
  })

  it('compares whole months of 28, 30 and 31 days once the month is over', () => {
    const values = seed('weight', (d, i) => 80_000 + 500 * Math.sin(i / 7) + (Number(d.slice(8)) > 28 ? 2000 : 0))
    const spans = ['2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01'].map(month)
    const whole = usualOf(changesOver(values, spans), 8)!
    const cut = usualOf(changesOver(values, spans.map(({ from }) => ({ from, to: shiftLocalDate(from, 27) }))), 8)!
    const { usual } = read('month', '2026-02-10')
    expect(usual!.low).toBeCloseTo(whole.low, 6)
    expect(usual!.high).toBeCloseTo(whole.high, 6)
    expect(Math.abs(usual!.high - cut.high)).toBeGreaterThan(50)
  })

  it('keeps an earlier month shorter than the days so far within its own end', () => {
    const values = seed('weight', (_, i) => 80_000 + 500 * Math.sin(i / 7))
    // Thirty days into August: February is taken whole rather than run into March.
    const to = (yyyyMm: string) => (yyyyMm === '2026-02' ? '2026-02-28' : `${yyyyMm}-30`)
    const spans = ['2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07']
      .map((m) => ({ from: `${m}-01`, to: to(m) }))
    const expected = usualOf(changesOver(values, spans), 8)!
    const { usual } = read('month', AUGUST, { today: '2026-08-30' })
    expect(usual!.low).toBeCloseTo(expected.low, 6)
    expect(usual!.high).toBeCloseTo(expected.high, 6)
  })

  it.each([
    // Always 20 g a day up, so months of 28 to 31 days give a usual wholly above zero.
    ['a rising month like the others', 20, 'up', 'within'],
    ['a falling month after rising ones', -100, 'down', 'other'],
  ] as const)('gives %s its exact standing', (_, perDay, direction, standing) => {
    const august = 577 // days from FIRST to 1 August 2026
    seed('weight', (_d, i) => 80_000 + 20 * Math.min(i, august) + perDay * Math.max(i - august, 0))
    const { weight, usual } = read('month', AUGUST)
    expect(usual!.low).toBeGreaterThan(500)
    expect(usual!.high).toBeLessThan(700)
    expect(weight!.direction).toBe(direction)
    expect(usual!.standing).toBe(standing)
  })

  it('gives no standing when steady', () => {
    seed('weight', swinging)
    const page = read('month', AUGUST)
    expect(page.weight!.direction).toBe('steady')
    expect(page.usual).toMatchObject({ periods: 12, standing: null })
    expect(page.usualReason).toBeNull()
  })

  it('keeps the usual, without a standing, when there are too few readings for a direction', () => {
    seed('weight', (d, i) => (d < '2026-08-01' || d === '2026-08-05' ? swinging(d, i) : null))
    const page = read('month', AUGUST)
    expect(page.weight).toMatchObject({ change: null, since: null, direction: null, reason: 'few-readings' })
    expect(page.usual).toMatchObject({ periods: 12, standing: null })
    expect(page.usualReason).toBeNull()
  })

  it.each([
    // The first day of the archive is the day before the earliest block that then counts.
    ['week', '2026-08-12', '2026-06-14', 8],
    ['month', AUGUST, '2025-11-30', 8],
    ['3months', AUGUST, '2025-08-31', 3],
  ] as const)('has no usual under 8 weeks, 8 months or 3 quarters: %s', (range, anchor, from, enough) => {
    seed('weight', swinging, { from })
    const page = read(range, anchor)
    expect(page.usual).toMatchObject({ periods: enough })
    expect(page.usualReason).toBeNull()
    // A block whose line starts inside it does not count, and that is one too few.
    test.db.delete(daily).where(eq(daily.localDate, from)).run()
    expect(read(range, anchor)).toMatchObject({ usual: null, usualReason: 'thin' })
  })

  it('does not compare a change that starts inside the period', () => {
    seed('weight', (d, i) => (d < '2026-07-01' || d >= '2026-08-10' ? swinging(d, i) : null))
    const page = read('month', AUGUST)
    expect(page.weight).toMatchObject({ since: '2026-08-10', direction: 'steady' })
    expect(page).toMatchObject({ usual: null, usualReason: 'partial' })
  })

  it("has no usual on a year, and gives last year's change", () => {
    const values = seed('weight', losing, { from: '2024-12-01' })
    const page = read('year', AUGUST)
    expect(page).toMatchObject({ usual: null, usualReason: 'year' })
    // The same days so far, not the whole of last year.
    expect(page.yearAgo.change).toBeCloseTo(changesOver(values, [{ from: '2025-01-01', to: TODAY.replace('2026', '2025') }])[0]!, 6)
    expect(page.yearAgo.line).toBeCloseTo(lineAt(bodyLineOf(values), '2025-09-20')!, 6)
  })

  it('takes the line a year before the last weigh-in, not before the end of the period', () => {
    const values = seed('weight', (d, i) => (d > '2026-08-20' ? null : losing(d, i)))
    expect(read('month', AUGUST).yearAgo.line).toBeCloseTo(lineAt(bodyLineOf(values), '2025-08-20')!, 6)
  })

  it("reads last year's line on the day itself, between the weigh-ins on either side", () => {
    seedDays('weight', { '2025-09-02': 84_100, '2025-09-07': 84_900, '2026-08-20': 84_000, '2026-09-06': 84_200 })
    const { yearAgo } = read('month', TODAY, { today: '2026-09-06' })
    const [before, after] = yearAgo.points.map((p) => p.line) as [number, number]
    expect(after).toBeGreaterThan(before)
    expect(yearAgo.line).toBeCloseTo(before + 4 * (after - before) / 5, 6)
  })

  it('gives no change for last year when it starts inside that period', () => {
    seed('weight', losing, { from: '2025-08-10' })
    const { yearAgo } = read('month', AUGUST)
    expect(yearAgo.change).toBeNull()
    expect(yearAgo.line).not.toBeNull()
  })

  it("sends last year's points on week and month only", () => {
    seed('weight', losing)
    const points = (range: PeriodRange, today = TODAY) => read(range, AUGUST, { today }).yearAgo.points.map((p) => p.localDate)
    expect(points('month')).toEqual(datesIn({ from: '2025-08-01', to: '2025-08-31' }))
    expect(points('week')).toEqual(datesIn({ from: '2025-08-10', to: '2025-08-16' }))
    // The whole of last year's month, also while this one runs.
    expect(points('month', AUGUST)).toHaveLength(31)
    expect(points('3months')).toEqual([])
    expect(points('year')).toEqual([])
  })

  it('answers a window that counts back from a day as the calendar range nearest its length', () => {
    seed('weight', losing)
    const points = (range: PeriodRange) => read(range, AUGUST).yearAgo.points.map((p) => p.localDate)
    expect(points('7days')).toEqual(datesIn({ from: '2025-08-09', to: '2025-08-15' }))
    expect(points('30days')).toEqual(datesIn({ from: '2025-07-17', to: '2025-08-15' }))
    expect(points('90days')).toEqual([])
    expect(points('12months')).toEqual([])
    expect(read('30days', AUGUST).usual).toMatchObject({ periods: 12, window: { unit: '30days', count: 12, to: '2026-07-16' } })
    expect(read('90days', AUGUST).usual).toMatchObject({ periods: 4, window: { unit: '90days', count: 4, to: '2026-05-17' } })
    expect(read('12months', AUGUST)).toMatchObject({ usual: null, usualReason: 'year' })
  })

  it("starts last year's days on 1 March for a window that starts on 29 February", () => {
    seed('weight', losing, { from: '2027-01-01', to: '2028-03-29' })
    const page = read('30days', '2028-03-29', { today: '2028-03-29' })
    expect(page.period.from).toBe('2028-02-29')
    expect(page.yearAgo.points.map((p) => p.localDate)).toEqual(datesIn({ from: '2027-03-01', to: '2027-03-29' }))
  })

  it('compares 29 February with 28 February', () => {
    const values = seed('weight', losing, { from: '2027-01-01', to: '2028-02-29' })
    const { yearAgo } = read('month', '2028-02-10', { today: '2028-02-29' })
    expect(yearAgo.line).toBeCloseTo(lineAt(bodyLineOf(values), '2027-02-28')!, 6)
    expect(yearAgo.change).toBeCloseTo(changesOver(values, [month('2027-02')])[0]!, 6)
    expect(yearAgo.points.at(-1)!.localDate).toBe('2027-02-28')
  })

  it("leaves 29 February out of last year's points, which have no place for it this year", () => {
    const values = seed('weight', losing, { from: '2027-12-01', to: '2029-03-04' })
    const { yearAgo } = read('week', '2029-03-01', { today: '2029-03-04' })
    expect(yearAgo.points.map((p) => p.localDate)).toEqual([
      '2028-02-26', '2028-02-27', '2028-02-28', '2028-03-01', '2028-03-02', '2028-03-03', '2028-03-04',
    ])
    expect(yearAgo.line).toBeCloseTo(lineAt(bodyLineOf(values), '2028-03-04')!, 6)
    expect(yearAgo.change).toBeCloseTo(changesOver(values, [{ from: '2028-02-26', to: '2028-03-04' }])[0]!, 6)
  })

  /** The line straight from the weigh-in on `from` to the one on `to`, `share` of the way along. */
  const between = (values: Map<string, number>, from: string, to: string, share: number): number => {
    const { points } = bodyLineOf(values)
    const [a, b] = [from, to].map((day) => points.find((p) => p.localDate === day)!.line) as [number, number]
    return a + share * (b - a)
  }

  it("reads last year's line past 29 February straight between the drawn weigh-ins", () => {
    const values = seedDays('weight', { '2028-02-26': 80_000, '2028-02-29': 90_000, '2028-03-04': 80_500, '2029-03-02': 81_000 }, { to: '2029-03-31' })
    const { yearAgo } = read('week', '2029-03-02', { today: '2029-03-02' })
    expect(yearAgo.points.map((p) => p.localDate)).toEqual(['2028-02-26', '2028-03-04'])
    expect(yearAgo.line).toBeCloseTo(between(values, '2028-02-26', '2028-03-04', 4 / 6), 6)
  })

  it('joins the neighbours of 29 February also when they are over 30 days apart', () => {
    const values = seedDays('weight', { '2028-02-10': 80_000, '2028-02-29': 90_000, '2028-03-20': 80_500, '2029-03-15': 81_000 }, { to: '2029-03-31' })
    const { yearAgo } = read('month', '2029-03-15', { today: '2029-03-15' })
    expect(yearAgo.line).toBeCloseTo(between(values, '2028-02-10', '2028-03-20', 33 / 38), 6)
  })

  it('keeps the line broken where 29 February started it again', () => {
    const days = { '2028-01-20': 80_000, '2028-02-29': 90_000, '2028-03-10': 80_500 }
    seedDays('weight', { ...days, '2029-03-05': 81_000 }, { to: '2029-03-31' })
    const { yearAgo } = read('month', '2029-03-05', { today: '2029-03-05' })
    expect(yearAgo.line).toBeNull()
    expect(yearAgo.points.map((p) => [p.localDate, p.restart])).toEqual([['2028-03-10', true]])
  })

  it('does not read towards a weigh-in across the gap before 29 February', () => {
    seedDays('weight', { '2028-01-20': 80_000, '2028-02-29': 90_000, '2028-03-10': 80_500, '2029-02-10': 81_000 }, { to: '2029-03-31' })
    expect(read('month', '2029-02-10', { today: '2029-02-10' }).yearAgo.line).toBe(80_000)
  })

  it("measures last year's line in this year's days when this year has the 29 February", () => {
    const values = seedDays('weight', { '2027-02-26': 80_000, '2027-03-04': 80_500, '2028-03-02': 81_000 }, { to: '2028-03-31' })
    const { yearAgo } = read('week', '2028-03-02', { today: '2028-03-02' })
    expect(yearAgo.line).toBeCloseTo(between(values, '2027-02-26', '2027-03-04', 5 / 7), 6)
  })

  it('holds the weigh-in before a 29 February that ends its stretch', () => {
    const days = { '2028-02-20': 80_000, '2028-02-29': 90_000, '2028-05-01': 80_500 }
    const values = seedDays('weight', { ...days, '2029-03-10': 81_000 }, { to: '2029-03-31' })
    const { yearAgo } = read('month', '2029-03-10', { today: '2029-03-10' })
    expect(yearAgo.line).toBeCloseTo(between(values, '2028-02-20', '2028-02-29', 0), 6)
  })

  it('takes the last of two weigh-ins on one day', () => {
    const settings = new SettingsStore(test.db)
    settings.put({ baseUrl: 'http://localhost:4235', consentPath: 'localhost', nowMs: 1 })
    const point = (value: string, physicalTime: string) => samplePoint({ payloadKey: 'weight', valuePath: 'weightGrams', value, physicalTime })
    const rows = mapSamples({
      dataType: dataTypeById('weight')!, personId: 'p1', resolveSource: () => 'a', rawPayloadId: 'r1',
      body: body([point('81500', '2026-08-12T19:00:00Z'), point('80000', '2026-08-12T05:00:00Z')]),
    })
    expect(rows).toHaveLength(2)
    for (const { recordId: _recordId, ...row } of rows) insertSample(test.db, { ...row, rawPayloadId: null })
    queue.markDirty({ personId: 'p1', localDate: '2026-08-12', nowMs: 1 })
    runDerive({ db: test.db, queue, priority: new SourcePriorityStore(test.db, queue), overrides: store, settings, nowMs: 1 })

    const page = read('month', AUGUST)
    expect(page.readings).toEqual([{ localDate: '2026-08-12', weight: 81_500, bodyFat: null, excludedBy: null, bodyFatExcludedBy: null }])
    expect(page.weight!.points.map((p) => p.reading)).toEqual([81_500])
  })

  it('reads nothing after the last day so far, except into the months', () => {
    const values = seed('weight', losing)
    const page = read('month', '2026-06-15')
    expect(page.last).toEqual({ localDate: '2026-06-30', value: values.get('2026-06-30') })
    expect(page.months.at(-1)).toMatchObject({ month: '2026-09', readings: 20 })
    // A running period stops at the today it is given, whatever is stored after it.
    const running = read('month', AUGUST, { today: AUGUST })
    expect(running.weight!.lastDate).toBe(AUGUST)
    expect(running.readings[0]!.localDate).toBe(AUGUST)
    expect(running.months.at(-1)).toMatchObject({ month: '2026-08', readings: 15 })
  })

  it('answers a period before the first weigh-in with nothing', () => {
    seed('weight', swinging, { from: '2026-08-01' })
    expect(read('month', '2026-05-15')).toMatchObject({
      weight: null, usual: null, usualReason: null, last: null, readings: [], parts: [], yearAgo: { line: null, change: null, points: [] },
    })
  })

  it('names the last weigh-in from before an empty period', () => {
    seedDays('weight', { '2026-05-03': 81_000, '2026-05-20': 80_500, '2026-09-02': 79_000 })
    const page = read('month', '2026-07-15')
    expect(page.weight).toBeNull()
    expect(page.last).toEqual({ localDate: '2026-05-20', value: 80_500 })
  })

  it('is stale at 31 days and not at 30', () => {
    seed('weight', swinging, { to: '2026-08-10' })
    expect(read('3months', '2026-09-10', { today: '2026-09-09' }).weight!.stale).toBe(false)
    expect(read('3months', '2026-09-10', { today: '2026-09-10' }).weight!.stale).toBe(true)
  })

  it('reads one source when asked', () => {
    seed('weight', swinging)
    seedDays('weight', { '2026-08-03': 70_000, '2026-08-04': 70_000 }, { source: 'a' })
    const page = read('month', AUGUST, { source: 'a' })
    expect(page.weight!.value).toBe(70_000)
    expect(page.readings.map((r) => r.localDate)).toEqual(['2026-08-04', '2026-08-03'])
    expect(page.months).toEqual([{ month: '2026-08', mean: 70_000, readings: 2 }])
  })

  it("never shows a second person's weight or exclusions", () => {
    seed('weight', losing)
    seed('body_fat', () => 25)
    const alone = read('month', AUGUST)
    seed('weight', () => 60_000, { personId: 'p2', to: '2026-12-31', from: '2024-01-01' })
    for (const metric of ['body_fat', 'lean_mass', 'body_water', 'bone_mass']) seed(metric, () => 40, { personId: 'p2' })
    exclude('weight', '2026-08-12', 'p2')
    expect(read('month', AUGUST)).toEqual(alone)
  })

  it('refuses a day range and a period after today', () => {
    expect(() => read('day' as PeriodRange, AUGUST)).toThrow(ConfigError)
    expect(() => read('month', '2026-10-15')).toThrow(ConfigError)
  })

  it('answers what readWeightPeriod reads', () => {
    seed('weight', losing)
    const input = { range: 'month', anchor: AUGUST, today: TODAY } as const
    expect(read('month', AUGUST)).toEqual(readWeightPeriod(new PersonQuery(test.db, 'p1'), input))
  })
})

describe('measured', () => {
  it('is false for an empty archive', () => {
    expect(read('month', AUGUST).measured).toBe(false)
  })

  it('is true with only body fat, also outside the period', () => {
    seedDays('body_fat', { '2026-05-03': 25 })
    expect(read('month', AUGUST)).toMatchObject({ measured: true, weight: null, parts: [], last: null })
    // Up to today, not up to the end of the period.
    expect(read('month', '2026-03-15').measured).toBe(true)
    expect(read('month', '2026-03-15', { today: '2026-05-02' }).measured).toBe(false)
  })

  it('is true with every weigh-in excluded and another period open', () => {
    seedDays('weight', { '2026-05-03': 80_000 })
    exclude('weight', '2026-05-03')
    expect(read('month', AUGUST)).toMatchObject({ measured: true, weight: null, last: null, readings: [] })
    expect(read('month', '2026-03-15', { today: '2026-05-02' }).measured).toBe(false)
  })

  it('is true with only an excluded body fat day', () => {
    exclude('body_fat', '2026-05-03')
    expect(read('month', AUGUST).measured).toBe(true)
  })

  it.each(['weight', 'body_fat'])('covers every source whichever is chosen: %s', (metric) => {
    // As derivation stores them: the source's own row and the merged one.
    for (const source of ['a', 'merged']) seedDays(metric, { '2026-05-03': 80 }, { source })
    expect(read('month', AUGUST, { source: 'a' }).measured).toBe(true)
    expect(read('month', AUGUST, { source: 'b' })).toMatchObject({ measured: true, weight: null, parts: [], months: [], last: null, readings: [] })
    // Still up to today only.
    expect(read('month', '2026-03-15', { source: 'b', today: '2026-05-02' }).measured).toBe(false)
  })

  it('stays false for a chosen source in an empty archive', () => {
    expect(read('month', AUGUST, { source: 'b' }).measured).toBe(false)
  })
})

describe('excluding with a source chosen', () => {
  // As sync leaves them: a sample per weigh-in, and the daily rows derivation keeps, none on an excluded day.
  const sample = (sourceId: string, metric: string, localTime: string, o: Partial<InsertSampleInput> = {}) =>
    insertSample(test.db, { personId: 'p1', sourceId, metric, utcMs: Date.parse(`${localTime}Z`), value: 80_000, ...o })
  const listed = (source?: string) => read('month', AUGUST, { source }).readings.map((r) => r.localDate)

  it('lists an excluded day only for a source that has a weigh-in on it', () => {
    sample('a', 'weight', '2026-08-12T07:00:00')
    sample('b', 'weight', '2026-08-13T07:00:00')
    const a = exclude('weight', '2026-08-12')
    exclude('weight', '2026-08-13')
    exclude('weight', '2026-08-14')
    expect(listed('a')).toEqual(['2026-08-12'])
    expect(read('month', AUGUST, { source: 'a' }).readings).toEqual([{ localDate: '2026-08-12', weight: null, bodyFat: null, excludedBy: a, bodyFatExcludedBy: null }])
    expect(listed('b')).toEqual(['2026-08-13'])
    expect(listed()).toEqual(['2026-08-14', '2026-08-13', '2026-08-12'])
  })

  it('goes by the local day of the weigh-in, and by its own metric and person', () => {
    sample('a', 'weight', '2026-08-11T22:30:00', { tzOffsetMinutes: 120 })
    sample('a', 'body_fat', '2026-08-13T07:00:00', { value: 25 })
    sample('a', 'weight', '2026-08-14T07:00:00', { value: null })
    for (const day of ['2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14']) exclude('weight', day)
    expect(listed('a')).toEqual(['2026-08-12'])
  })

  it('does not count a weigh-in that was itself thrown out', () => {
    const utcMs = Date.parse('2026-08-12T07:00:00Z')
    sample('a', 'weight', '2026-08-12T07:00:00')
    store.put({ personId: 'p1', scope: 'sample', targetKey: sampleTarget({ source: 'a', metric: 'weight', utcMs }), action: 'exclude', reason: 'test', nowMs: 2 })
    exclude('weight', '2026-08-12')
    expect(listed('a')).toEqual([])
  })

  it('leaves the figures as they are, whichever source the excluded day is from', () => {
    seed('weight', (d, i) => (d === '2026-08-12' ? null : losing(d, i)), { source: 'a' })
    seed('body_fat', () => 25, { source: 'a' })
    sample('b', 'weight', '2026-08-12T07:00:00')
    exclude('weight', '2026-08-12')
    const page = read('month', AUGUST, { source: 'a' })
    expect(page.weight!.points).toHaveLength(30)
    expect(page.parts.map((p) => p.points.length)).toEqual([30, 30, 30])
    expect(page.readings.map((r) => r.localDate)).not.toContain('2026-08-12')
  })

  it.each(['weight', 'body_fat'])('counts an excluded day as measured only for the source that has it: %s', (metric) => {
    sample('a', metric, '2026-05-03T07:00:00')
    exclude(metric, '2026-05-03')
    expect(read('month', AUGUST, { source: 'a' }).measured).toBe(true)
    expect(read('month', AUGUST, { source: 'b' }).measured).toBe(false)
    expect(read('month', AUGUST).measured).toBe(true)
    // Up to today only, and the same before derivation has dropped the merged row.
    expect(read('month', '2026-03-15', { source: 'a', today: '2026-05-02' }).measured).toBe(false)
    seedDays(metric, { '2026-05-03': 80 })
    expect(read('month', AUGUST, { source: 'b' }).measured).toBe(false)
  })

  it("does not count the body fat left on another source's excluded weigh-in as measured", () => {
    sample('b', 'weight', '2026-05-03T07:00:00')
    seedDays('body_fat', { '2026-05-03': 25 })
    expect(read('month', AUGUST, { source: 'a' }).measured).toBe(true)
    exclude('weight', '2026-05-03')
    expect(read('month', AUGUST, { source: 'a' }).measured).toBe(false)
    expect(read('month', AUGUST, { source: 'b' }).measured).toBe(true)
  })
})

describe('excluding', () => {
  const DAY = '2026-08-12'
  beforeEach(() => {
    seed('weight', losing)
    seed('body_fat', (_, i) => 25 + (i % 3) / 10)
  })
  const points = (page: WeightPeriod) => [page.weight!, ...page.parts].map((f) => f.points.length)

  it('drops a whole weigh-in when its weight is excluded', () => {
    expect(points(read('month', AUGUST))).toEqual([31, 31, 31, 31])
    const id = exclude('weight', DAY)
    const page = read('month', AUGUST)
    expect(points(page)).toEqual([30, 30, 30, 30])
    expect(page.months.find((m) => m.month === '2026-08')!.readings).toBe(30)
    expect(page.readings).toHaveLength(31)
    expect(page.readings.find((r) => r.localDate === DAY)).toEqual({ localDate: DAY, weight: null, bodyFat: null, excludedBy: id, bodyFatExcludedBy: null })
    // Derivation then deletes the weight row and keeps the fat row, and the answer stays the same.
    test.db.delete(daily).where(and(eq(daily.localDate, DAY), eq(daily.metric, 'weight'))).run()
    expect(read('month', AUGUST)).toEqual(page)
  })

  it('drops only fat when body fat is excluded', () => {
    const before = read('month', AUGUST)
    const id = exclude('body_fat', DAY)
    const page = read('month', AUGUST)
    expect(page.weight).toEqual(before.weight)
    expect(points(page)).toEqual([31, 30, 30, 30])
    expect(page.readings.find((r) => r.localDate === DAY)).toEqual({
      localDate: DAY, weight: before.readings.find((r) => r.localDate === DAY)!.weight, bodyFat: null, excludedBy: null, bodyFatExcludedBy: id,
    })
  })

  it('is itself again once an exclusion is removed', () => {
    const before = read('month', AUGUST)
    const ids = [exclude('weight', DAY), exclude('body_fat', '2026-08-20')]
    expect(read('month', AUGUST)).not.toEqual(before)
    ids.forEach(unexclude)
    expect(read('month', AUGUST)).toEqual(before)
  })

  it('gives back the old figures once a guest on the scale is excluded', () => {
    test.db.delete(daily).where(eq(daily.localDate, DAY)).run()
    const before = read('month', AUGUST)
    seedDays('weight', { [DAY]: 52_000 })
    seedDays('body_fat', { [DAY]: 33 })
    expect(read('month', AUGUST).weight!.value).not.toBeCloseTo(before.weight!.value, 0)
    const excludedBy = exclude('weight', DAY)
    const { readings, ...page } = read('month', AUGUST)
    const { readings: readingsBefore, ...pageBefore } = before
    expect(page).toEqual(pageBefore)
    expect(readings.filter((r) => r.localDate !== DAY)).toEqual(readingsBefore)
    expect(readings.find((r) => r.localDate === DAY)).toEqual({ localDate: DAY, weight: null, bodyFat: null, excludedBy, bodyFatExcludedBy: null })
  })
})

describe('parts', () => {
  it('gives fat, fat in kg and the rest in that order, the rest adding up to the weight', () => {
    // Fat on every third day only, so the rest's own line is not the weight's line minus the fat's.
    seed('weight', losing)
    seed('body_fat', (_, i) => (i % 3 === 0 ? 30 - i / 100 : null))
    const { weight, parts } = read('month', AUGUST)
    expect(parts.map((p) => [p.metric, p.unit])).toEqual([['body_fat', 'percent'], ['fat_mass', 'grams'], ['rest_mass', 'grams']])
    const [fat, fatMass, rest] = parts as [typeof parts[0], typeof parts[0], typeof parts[0]]
    expect(fatMass.value + rest.value).toBeCloseTo(weight!.value, 6)
    expect(rest.points.at(-1)!.line).not.toBeCloseTo(rest.value, 0)
    expect([fat.direction, fatMass.direction]).toEqual(['down', 'down'])
    const day = fat.points[0]!
    const grams = weight!.points.find((p) => p.localDate === day.localDate)!.reading
    expect(fatMass.points[0]!.reading).toBeCloseTo(grams * day.reading / 100, 6)
    expect(rest.points[0]!.reading).toBeCloseTo(grams * (1 - day.reading / 100), 6)
  })

  it('calls a change of a few tenths of a percent a change', () => {
    seed('body_fat', (_, i) => 30 - i / 100)
    expect(read('month', AUGUST).parts[0]).toMatchObject({ metric: 'body_fat', direction: 'down' })
  })

  it('gives fat without weight as its percentage only', () => {
    seed('body_fat', () => 25)
    const page = read('month', AUGUST)
    expect(page).toMatchObject({ weight: null, usual: null, usualReason: null, last: null })
    expect(page.parts.map((p) => p.metric)).toEqual(['body_fat'])
    expect(page.readings[0]).toEqual({ localDate: '2026-08-31', weight: null, bodyFat: 25, excludedBy: null, bodyFatExcludedBy: null })
  })

  it('leaves fat in kg out when fat was last read 31 days before the last weigh-in', () => {
    seed('weight', swinging, { to: '2026-08-20' })
    seed('body_fat', () => 25, { to: '2026-07-21' })
    const metrics = () => read('3months', AUGUST).parts.map((p) => p.metric)
    expect(metrics()).toEqual(['body_fat', 'fat_mass', 'rest_mass'])
    test.db.delete(daily).where(and(eq(daily.localDate, '2026-07-21'), eq(daily.metric, 'body_fat'))).run()
    expect(metrics()).toEqual(['body_fat'])
  })

  it('goes by the last day with both readings, not by a later fat reading without a weight', () => {
    seed('weight', (d, i) => (d <= '2026-07-21' || d === '2026-08-20' ? swinging(d, i) : null))
    seed('body_fat', (d) => (d <= '2026-07-21' || (d >= '2026-08-10' && d <= '2026-08-15') ? 25 : null))
    const metrics = () => read('3months', AUGUST).parts.map((p) => p.metric)
    expect(metrics()).toEqual(['body_fat', 'fat_mass', 'rest_mass'])
    test.db.delete(daily).where(and(eq(daily.localDate, '2026-07-21'), eq(daily.metric, 'body_fat'))).run()
    expect(metrics()).toEqual(['body_fat'])
  })
})

describe("the scale's own parts", () => {
  const LEAN: ValueAt = (_, i) => 60_000 - 10 * i
  const WATER: ValueAt = (_, i) => 45_000 - 8 * i
  const metrics = (page: WeightPeriod) => page.parts.map((p) => p.metric)
  const part = (page: WeightPeriod, metric: string) => page.parts.find((p) => p.metric === metric)!
  const seedWeighIns = () => {
    seed('weight', losing)
    seed('body_fat', () => 25)
  }

  it('gives lean mass, water and bone after the fat, in place of the rest', () => {
    seedWeighIns()
    const lean = seed('lean_mass', LEAN)
    const water = seed('body_water', WATER)
    const bone = seed('bone_mass', () => 3200)
    const page = read('month', AUGUST)
    expect(page.parts.map((p) => [p.metric, p.unit])).toEqual([
      ['body_fat', 'percent'], ['fat_mass', 'grams'], ['lean_mass', 'grams'], ['body_water', 'grams'], ['bone_mass', 'grams'],
    ])
    // Each is its own line through what the scale sent, never the weight less the fat.
    for (const [metric, values] of [['lean_mass', lean], ['body_water', water], ['bone_mass', bone]] as const) {
      const figure = part(page, metric)
      expect(figure).toMatchObject({ lastDate: '2026-08-31', since: null, stale: false })
      expect(figure.value).toBeCloseTo(lineAt(bodyLineOf(values), '2026-08-31')!, 6)
      expect(figure.change).toBeCloseTo(changesOver(values, [month('2026-08')])[0]!, 6)
      expect(figure.points.map((p) => p.reading)).toEqual(datesIn(month('2026-08')).map((d) => values.get(d)))
    }
    expect([part(page, 'lean_mass').direction, part(page, 'bone_mass').direction]).toEqual(['down', 'steady'])
  })

  it('keeps the rest, with water and bone after it, without a lean reading', () => {
    seedWeighIns()
    const before = read('month', AUGUST).parts
    seed('body_water', WATER)
    seed('bone_mass', () => 3200)
    const page = read('month', AUGUST)
    expect(metrics(page)).toEqual(['body_fat', 'fat_mass', 'rest_mass', 'body_water', 'bone_mass'])
    expect(page.parts.slice(0, 3)).toEqual(before)
  })

  it('keeps the rest when lean mass was read only outside the period', () => {
    seedWeighIns()
    const before = read('month', AUGUST)
    seedDays('lean_mass', { '2026-07-31': 58_000, '2026-09-01': 58_000 })
    expect(read('month', AUGUST)).toEqual(before)
    seedDays('lean_mass', { '2026-08-31': 58_000 })
    expect(metrics(read('month', AUGUST))).toEqual(['body_fat', 'fat_mass', 'lean_mass'])
  })

  it.each([
    ['without body fat', 'weight', []],
    ['without weight', 'body_fat', ['body_fat']],
  ])('shows all three %s', (_, metric, first) => {
    seed(metric, () => 25)
    seed('lean_mass', LEAN)
    seed('body_water', WATER)
    seed('bone_mass', () => 3200)
    expect(metrics(read('month', AUGUST))).toEqual([...first, 'lean_mass', 'body_water', 'bone_mass'])
  })

  it('shows them with neither, and still counts only weight and body fat as measured', () => {
    seed('lean_mass', LEAN)
    expect(read('month', AUGUST)).toMatchObject({ measured: false, weight: null, parts: [{ metric: 'lean_mass' }], readings: [] })
  })

  it('reads them from the chosen source', () => {
    seed('lean_mass', LEAN)
    seed('bone_mass', () => 3200)
    seedDays('body_water', { '2026-08-03': 41_000 }, { source: 'a' })
    seedDays('bone_mass', { '2026-08-03': 2900 }, { source: 'a' })
    expect(read('month', AUGUST, { source: 'a' }).parts.map((p) => [p.metric, p.value])).toEqual([['body_water', 41_000], ['bone_mass', 2900]])
    expect(read('month', AUGUST, { source: 'b' }).parts).toEqual([])
  })

  it('drops a day whose weight is excluded from their lines too', () => {
    const day = '2026-08-12'
    const own = ['lean_mass', 'body_water', 'bone_mass']
    seedWeighIns()
    for (const metric of own) seed(metric, (d) => (d === day ? null : 40_000))
    const before = read('month', AUGUST).parts.slice(2)
    // Someone else on the scale.
    for (const metric of own) seedDays(metric, { [day]: 20_000 })
    expect(read('month', AUGUST).parts.slice(2).map((p) => p.points.length)).toEqual([31, 31, 31])
    exclude('weight', day)
    expect(before.map((p) => p.metric)).toEqual(own)
    expect(read('month', AUGUST).parts.slice(2)).toEqual(before)
  })
})

describe('months', () => {
  it('picks the highest and lowest finished month with 3 weigh-ins', () => {
    seedDays('weight', {
      '2026-03-01': 82_000, '2026-03-02': 82_000, '2026-03-03': 82_000,
      '2026-04-01': 90_000, '2026-04-02': 90_000,
      '2026-05-01': 80_000, '2026-05-02': 81_000, '2026-05-03': 82_000,
      '2026-07-01': 82_000, '2026-07-02': 82_000, '2026-07-03': 82_000,
      '2026-09-01': 60_000, '2026-09-02': 60_000, '2026-09-03': 60_000,
    })
    const page = read('month', '2026-05-15')
    expect(page.months).toEqual([
      { month: '2026-03', mean: 82_000, readings: 3 },
      { month: '2026-04', mean: 90_000, readings: 2 },
      { month: '2026-05', mean: 81_000, readings: 3 },
      { month: '2026-07', mean: 82_000, readings: 3 },
      { month: '2026-09', mean: 60_000, readings: 3 },
    ])
    // March and July tie, and the later one is named.
    expect(page.highest).toEqual({ month: '2026-07', mean: 82_000 })
    expect(page.lowest).toEqual({ month: '2026-05', mean: 81_000 })
  })

  it('has neither without a finished month of 3', () => {
    seedDays('weight', { '2026-08-01': 80_000, '2026-08-02': 80_000, '2026-09-01': 80_000 })
    expect(read('month', AUGUST)).toMatchObject({ highest: null, lowest: null })
  })
})

describe('standingOfChange', () => {
  it.each([
    [-800, -300, 200, 'more'], [100, -300, 200, 'within'], [300, 500, 900, 'less'], [-300, 0, 500, 'other'],
    [300, -500, 0, 'other'], [-300, -900, -500, 'less'], [1000, 500, 900, 'more'], [200, -300, 200, 'within'],
    [-1000, 0, 0, 'more'], [1000, 0, 0, 'more'], [0, 0, 0, 'within'],
  ] as const)('stands %i against %i to %i as %s', (change, low, high, standing) => {
    expect(standingOfChange(change, low, high)).toBe(standing)
  })
})
