import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, overrides, sessions, sources } from '../src/db/schema/index.ts'
import { ZONE_FORMULA_BASIS } from '../src/derive/rollup.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { dayMetricTarget, sessionTarget } from '../src/derive/targetKey.ts'
import { ConfigError } from '../src/errors.ts'
import { bucketMeans, bucketsIn } from '../src/query/periodBuckets.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'

// Synthetic days only. A Wednesday, so its week and its month are both still running.
const TODAY = '2026-09-23'
const FIRST = '2025-07-01'
const AUGUST = { from: '2026-08-01', to: '2026-08-31', by: 'month' } as const

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  test.db.insert(sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'watch', kind: 'device', createdAtMs: 0 }).run()
})
afterEach(() => test.cleanup())

const q = () => new PersonQuery(test.db, 'p1')

function seed(metric: string, agg: string, value: (date: string) => number | null, o: {
  from?: string, to?: string, coverage?: (date: string) => number, basis?: (date: string) => string | null
} = {}) {
  const rows = datesIn({ from: o.from ?? FIRST, to: o.to ?? TODAY }).flatMap((localDate) => {
    const v = value(localDate)
    return v === null ? [] : [{
      personId: 'p1', localDate, metric, agg, source: 'merged', value: v, coverage: o.coverage?.(localDate) ?? 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null, basis: o.basis?.(localDate) ?? null,
    }]
  })
  for (let i = 0; i < rows.length; i += 200) test.db.insert(daily).values(rows.slice(i, i + 200)).run()
}

const dayOf = (date: string) => Number(date.slice(8, 10))

let next = 0
function seedWorkout(localDate: string, type: string, o: { seconds?: number, distanceMm?: number, excluded?: boolean } = {}) {
  const id = `w${next += 1}`
  const startMs = Date.parse(`${localDate}T07:00:00Z`)
  test.db.insert(sessions).values({
    id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: id, startMs, startOffsetMinutes: 0,
    endMs: startMs + 3_600_000, endOffsetMinutes: 0, localDate, rawPayloadId: null,
    attrs: JSON.stringify({
      exerciseType: type, activeDuration: `${o.seconds ?? 1800}s`,
      metricsSummary: o.distanceMm === undefined ? {} : { distanceMillimeters: o.distanceMm },
    }),
  }).run()
  if (o.excluded) {
    test.db.insert(overrides).values({
      id: `o-${id}`, personId: 'p1', scope: 'session', targetKey: sessionTarget(id),
      action: 'exclude', reason: 'duplicate', correctedValue: null, createdAtMs: 0,
    }).run()
  }
}

describe('bucketsIn', () => {
  it('clips the first and last week of a range from Wednesday to Tuesday', () => {
    expect(bucketsIn({ from: '2026-09-02', to: '2026-09-15' }, 'week')).toEqual([
      { from: '2026-09-02', to: '2026-09-06', partial: true },
      { from: '2026-09-07', to: '2026-09-13', partial: false },
      { from: '2026-09-14', to: '2026-09-15', partial: true },
    ])
    expect(bucketMeans(new Map(), { from: '2026-09-02', to: '2026-09-15' }, 'week').map((b) => b.of)).toEqual([5, 7, 2])
  })

  it('cuts a range into calendar months, over a year\'s end', () => {
    expect(bucketsIn({ from: '2025-12-01', to: '2026-02-27' }, 'month')).toEqual([
      { from: '2025-12-01', to: '2025-12-31', partial: false },
      { from: '2026-01-01', to: '2026-01-31', partial: false },
      { from: '2026-02-01', to: '2026-02-27', partial: true },
    ])
  })
})

describe('bucketsIn at the ends of the calendar', () => {
  it.each(['week', 'month'] as const)('ends by %s, in the last and the first year a date can name', (by) => {
    for (const span of [{ from: '9999-11-20', to: '9999-12-31' }, { from: '9999-12-31', to: '9999-12-31' }, { from: '0000-01-01', to: '0000-02-10' }]) {
      const buckets = bucketsIn(span, by)
      expect(buckets.flatMap((b) => datesIn(b))).toEqual(datesIn(span))
    }
  })
})

describe('bucketMeans', () => {
  it('gives no value for a month with 20 of 30 days, and one with 21', () => {
    const days = (n: number) => new Map(datesIn({ from: '2026-06-01', to: `2026-06-${n}` }).map((d) => [d, 10]))
    const june = { from: '2026-06-01', to: '2026-06-30' }
    expect(bucketMeans(days(20), june, 'month')).toEqual([{ ...june, partial: false, value: null, days: 20, of: 30 }])
    expect(bucketMeans(days(21), june, 'month')[0]).toMatchObject({ value: 10, days: 21 })
  })
})

describe('seriesBy against the pages', () => {
  it('equals the Sleep page for a finished month, with nights missing', () => {
    seed('sleep_asleep_minutes', 'sum', (d) => (dayOf(d) % 7 === 0 ? null : 400 + dayOf(d)))
    const [point] = q().seriesBy({ metric: 'sleep_asleep_minutes', agg: 'sum', ...AUGUST })
    const page = q().sleepPeriod({ range: 'month', anchor: '2026-08-15', today: TODAY, sleepTargetMinutes: 480, sleepUseBaseline: true })
    expect(point).toEqual({ from: AUGUST.from, to: AUGUST.to, partial: false, value: page.hero.value, days: 27, of: 31 })
    expect(point!.days).toBe(page.hero.days)
  })

  it('equals the Activity page for a running week and month: today is left out, a barely observed day too', () => {
    seed('steps', 'sum', (d) => (d === TODAY ? 50 : 8000 + 10 * dayOf(d)), { coverage: (d) => (dayOf(d) === 21 ? 0.1 : 1) })
    for (const by of ['week', 'month'] as const) {
      const page = q().activityPeriod({ range: by, anchor: TODAY, today: TODAY })
      const [point] = q().seriesBy({ metric: 'steps', agg: 'sum', from: page.period.from, to: page.period.to, by, today: TODAY })
      expect(point).toMatchObject({ to: '2026-09-22', partial: true, days: page.hero.days, of: page.period.daysSoFar })
      // The page still prints its mean of one day out of two; here that is not enough for a value.
      expect(point!.value).toBe(by === 'week' ? null : page.hero.value)
    }
  })

  it('leaves out today for the highest heart rate and VO2 max, as the Activity page does', () => {
    const sunday = '2026-09-20'
    seed('heart_rate', 'max', (d) => (d === sunday ? 100 : 170), { to: sunday })
    seed('daily_vo2_max', 'last', (d) => ({ '2026-09-15': 41, [sunday]: 45 })[d] ?? null)
    const week = { from: '2026-09-14', to: sunday, by: 'week', today: sunday } as const
    const page = q().activityPeriod({ range: 'week', anchor: sunday, today: sunday })
    const [highest] = q().seriesBy({ metric: 'heart_rate', agg: 'max', ...week })
    expect(highest).toMatchObject({ value: 170, partial: true, days: 6, of: 6 })
    expect(highest!.value).toBe(page.maxHeartRate!.value)
    expect(q().seriesBy({ metric: 'daily_vo2_max', agg: 'last', ...week })[0]).toMatchObject({ value: 41, partial: true })
    expect(page.vo2max!.latest).toBe(41)
  })

  it('marks a period that reaches the newest day with data when it is not told today', () => {
    seed('steps', 'sum', () => 8000)
    const months = q().seriesBy({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-09-30', by: 'month' })
    expect(months.map((m) => m.partial)).toEqual([false, true])
    expect(q().workoutTotals({ from: '2026-08-01', to: '2026-09-30', by: 'month' }).map((m) => m.partial)).toEqual([false, true])
  })

  it('counts naps over the period and gives glucose its last reading, as the Sleep and Health pages do', () => {
    seed('sleep_asleep_minutes', 'sum', () => 400)
    seed('sleep_nap_count', 'count', (d) => (dayOf(d) % 3 === 0 ? 1 : 0))
    seed('blood_glucose', 'last', (d) => ({ '2026-08-04': 90, '2026-08-20': 110 })[d] ?? null)
    const naps = q().sleepPeriod({ range: 'month', anchor: '2026-08-15', today: TODAY, sleepTargetMinutes: 480, sleepUseBaseline: true })
      .more.find((f) => f.metric === 'sleep_nap_count')!
    expect(q().seriesBy({ metric: 'sleep_nap_count', agg: 'count', ...AUGUST })[0]!.value).toBe(naps.total)
    const glucose = q().healthPeriod({ range: 'month', anchor: '2026-08-15', today: TODAY }).other[0]!
    expect(q().seriesBy({ metric: 'blood_glucose', agg: 'last', ...AUGUST })[0]).toMatchObject({ value: glucose.latest.value, days: glucose.days })
  })

  it('counts a night of today, which is over', () => {
    seed('sleep_asleep_minutes', 'sum', () => 400)
    const [point] = q().seriesBy({ metric: 'sleep_asleep_minutes', agg: 'sum', from: '2026-09-21', to: '2026-09-27', by: 'week', today: TODAY })
    expect(point).toMatchObject({ to: TODAY, partial: true, days: 3, of: 3 })
  })

  it('leaves today out of the naps, as one can still come, up to the day compare_periods stops at', () => {
    seed('sleep_nap_count', 'count', () => 1)
    for (const by of ['week', 'month'] as const) {
      const from = by === 'week' ? '2026-09-21' : '2026-09-01'
      const [point] = q().seriesBy({ metric: 'sleep_nap_count', agg: 'count', from, to: '2026-09-27', by, today: TODAY })
      const compared = q().comparePeriods({ metric: 'sleep_nap_count', agg: 'count', from, to: '2026-09-27', today: TODAY })
      expect(point!.to).toBe(compared.currentRange.to)
      expect(point).toMatchObject({ partial: true, value: compared.currentDays, days: compared.currentDays })
      expect(point!.to < TODAY).toBe(true)
    }
  })

  it('gives weight its line\'s last value, as the Weight page does, and null in a week without a weigh-in', () => {
    const weighIns: Record<string, number> = { '2026-07-20': 80_000, '2026-08-03': 79_000, '2026-08-06': 80_500, '2026-08-19': 78_800 }
    seed('weight', 'last', (d) => weighIns[d] ?? null)
    const weeks = q().seriesBy({ metric: 'weight', agg: 'last', from: '2026-08-03', to: '2026-08-23', by: 'week' })
    expect(weeks.map((w) => w.days)).toEqual([2, 0, 1])
    expect(weeks[1]!.value).toBeNull()
    const page = q().weightPeriod({ range: 'week', anchor: '2026-08-05', today: TODAY })
    expect(weeks[0]!.value).toBe(page.weight!.points.at(-1)!.line)
    expect(weeks[0]!.value).not.toBe(80_500)
  })

  it('gives VO2 max its last reading, as the Activity page does', () => {
    seed('daily_vo2_max', 'last', (d) => ({ '2026-08-04': 41, '2026-08-20': 43 })[d] ?? null)
    const [point] = q().seriesBy({ metric: 'daily_vo2_max', agg: 'last', ...AUGUST })
    expect(point).toMatchObject({ value: 43, days: 2 })
    expect(q().activityPeriod({ range: 'month', anchor: '2026-08-15', today: TODAY }).vo2max!.latest).toBe(43)
  })

  it('equals the Nutrition page: no partly logged day, a meal not eaten is zero, and macros go together', () => {
    // One day in ten is logged for a fraction, one day without lunch, one day excluded and one without fat.
    const kcal = (d: string) => (dayOf(d) === 10 ? 200 : 2000 + dayOf(d))
    seed('nutrition', 'sum', kcal)
    seed('nutrition_breakfast', 'sum', (d) => kcal(d) / 4)
    seed('nutrition_lunch', 'sum', (d) => (dayOf(d) === 12 ? null : kcal(d) / 4))
    seed('protein', 'sum', (d) => 90 + dayOf(d))
    seed('carbohydrates', 'sum', () => 200)
    seed('total_fat', 'sum', (d) => (dayOf(d) === 14 ? null : 70))
    seed('dietary_fiber', 'sum', (d) => 20 + dayOf(d))
    seed('hydration', 'sum', (d) => 1500 + dayOf(d))
    for (const [id, metric, localDate] of [['x', 'nutrition', '2026-08-16'], ['y', 'hydration', '2026-08-17']] as const) {
      test.db.insert(overrides).values({
        id, personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }),
        action: 'exclude', reason: 'wrong', correctedValue: null, createdAtMs: 0,
      }).run()
    }
    const page = q().nutritionPeriod({ range: 'month', anchor: '2026-08-15', today: TODAY })
    const [value, days] = [
      (metric: string) => q().seriesBy({ metric, agg: 'sum', ...AUGUST })[0]!.value,
      (metric: string) => q().seriesBy({ metric, agg: 'sum', ...AUGUST })[0]!.days,
    ]
    expect(days('nutrition')).toBe(29)
    expect(value('nutrition')).toBe(page.calories!.figure.value)
    const meal = (name: string) => page.meals!.meals.find((m) => m.meal === name)!.figure
    expect(value('nutrition_breakfast')).toBe(meal('breakfast').value)
    expect(value('nutrition_lunch')).toBe(meal('lunch').value)
    expect(days('nutrition_lunch')).toBe(29)
    expect(value('protein')).toBe(page.macros!.protein.value)
    expect(days('protein')).toBe(28)
    expect(value('dietary_fiber')).toBe(page.nutrients.find((n) => n.key === 'dietary_fiber')!.figure.value)
    expect(value('hydration')).toBe(page.drinks!.figure.value)
    expect(days('hydration')).toBe(30)
  })

  it('says how many days were an intraday average or rest on the zone formula, and nothing for none', () => {
    seed('daily_hrv', 'last', (d) => (dayOf(d) <= 5 ? null : 40))
    seed('hrv', 'mean', () => 38)
    seed('time_in_heart_rate_zone_light_minutes', 'sum', () => 30, { basis: (d) => (dayOf(d) <= 3 ? ZONE_FORMULA_BASIS : null) })
    expect(q().seriesBy({ metric: 'daily_hrv', agg: 'last', ...AUGUST })[0]).toMatchObject({ days: 31, filledDays: 5 })
    const [zones] = q().seriesBy({ metric: 'time_in_heart_rate_zone_light_minutes', agg: 'sum', ...AUGUST })
    expect(zones).toMatchObject({ days: 31, formulaDays: 3 })
    expect(zones).not.toHaveProperty('filledDays')
  })

  it('refuses a range after today, an unknown source and a wrong aggregate', () => {
    const asked = { metric: 'steps', agg: 'sum', from: '2026-09-24', to: '2026-09-30', by: 'week' } as const
    expect(() => q().seriesBy({ ...asked, today: TODAY })).toThrow(ConfigError)
    expect(() => q().seriesBy({ ...asked, source: 'nobody' })).toThrow(ConfigError)
    expect(() => q().seriesBy({ ...asked, agg: 'last' })).toThrow(ConfigError)
    expect(q().seriesBy({ ...asked, from: TODAY, today: TODAY })).toEqual([])
  })
})

describe('workoutTotals', () => {
  beforeEach(() => {
    seed('steps', 'sum', () => 8000)
    seedWorkout('2026-07-30', 'RUNNING', { distanceMm: 5_000_000 })
    seedWorkout('2026-08-03', 'RUNNING', { distanceMm: 5_000_000 })
    seedWorkout('2026-08-10', 'RUNNING', { seconds: 2400 })
    seedWorkout('2026-08-20', 'WALKING')
    seedWorkout('2026-08-21', 'SAUNA')
    seedWorkout('2026-08-24', 'RUNNING', { excluded: true })
    seedWorkout(TODAY, 'WALKING')
  })

  it('adds up to the Activity page\'s months, with excluded ones and a sauna left out', () => {
    const months = q().workoutTotals({ from: '2026-07-01', to: '2026-09-30', by: 'month', today: TODAY })
    const page = q().activityPeriod({ range: '3months', anchor: TODAY, today: TODAY })
    expect(months.map((m) => ({
      month: m.from.slice(0, 7), count: m.types.reduce((s, t) => s + t.count, 0), seconds: m.types.reduce((s, t) => s + t.seconds, 0),
    })).reverse()).toEqual(page.workoutMonths)
    expect(months[1]!.types).toEqual([
      { type: 'RUNNING', count: 2, seconds: 4200, distanceMeters: 5000 },
      { type: 'WALKING', count: 1, seconds: 1800, distanceMeters: null },
    ])
    expect(months.map((m) => m.partial)).toEqual([false, false, true])
  })

  it('leaves a week partial on its own Sunday, while it is still running', () => {
    const week = (today: string) => q().workoutTotals({ from: '2026-09-14', to: '2026-09-20', by: 'week', today })[0]!.partial
    expect(week('2026-09-20')).toBe(true)
    expect(week('2026-09-21')).toBe(false)
  })
})

describe('metricDays', () => {
  it('gives each metric its first and last day, a day counted once, without excluded provider days', () => {
    seed('heart_rate', 'min', () => 50, { from: '2026-09-01', to: '2026-09-03' })
    seed('heart_rate', 'max', () => 150, { from: '2026-09-02', to: '2026-09-05' })
    test.db.insert(daily).values(['2026-09-01', '2026-09-02'].map((localDate) => ({
      personId: 'p1', localDate, metric: 'daily_vo2_max', agg: 'last', source: 'provider', value: 40, coverage: null,
      sourceMix: null, derivationVersion: DERIVATION_VERSION,
    }))).run()
    test.db.insert(overrides).values({
      id: 'x', personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'daily_vo2_max' }),
      action: 'exclude', reason: 'wrong', correctedValue: null, createdAtMs: 0,
    }).run()
    expect(Object.fromEntries(q().metricDays())).toEqual({
      heart_rate: { firstDate: '2026-09-01', lastDate: '2026-09-05', days: 5 },
      daily_vo2_max: { firstDate: '2026-09-01', lastDate: '2026-09-01', days: 1 },
    })
  })

  it('lists daily_hrv for somebody with only the phone\'s hrv, over the days of both names', () => {
    seed('hrv', 'mean', () => 40, { from: '2026-09-01', to: '2026-09-04' })
    expect(q().metricDays().get('daily_hrv')).toEqual({ firstDate: '2026-09-01', lastDate: '2026-09-04', days: 4 })
    seed('daily_hrv', 'last', () => 42, { from: '2026-09-04', to: '2026-09-06' })
    expect(q().metricDays().get('daily_hrv')).toEqual({ firstDate: '2026-09-01', lastDate: '2026-09-06', days: 6 })
  })
})
