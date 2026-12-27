import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, sources } from '../src/db/schema/index.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { readHealthPeriod } from '../src/query/healthPeriod.ts'
import type { HealthPeriodInput } from '../src/query/healthPeriod.ts'
import { standingOf } from '../src/query/glance.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import type { PeriodRange } from '../src/query/periodBounds.ts'
import { BASELINE_WINDOW_DAYS } from '../src/query/baseline.ts'
import { VITALS_MIN_JUDGED } from '../src/query/vitalsCount.ts'

// Synthetic mornings only, daily rows as the derive step stores them. Every series alternates either
// side of a round level, so every baseline has a spread and an ordinary day is within it.
const TODAY = '2026-09-20'
const FIRST = '2024-01-01'

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  for (const id of ['a', 'b']) {
    test.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
})
afterEach(() => test.cleanup())

const q = () => new PersonQuery(test.db, 'p1')
const input = (o: Partial<HealthPeriodInput> & { range: PeriodRange, anchor: string }): HealthPeriodInput => ({ today: TODAY, ...o })

type ValueAt = (date: string, i: number) => number | null
function seed(metric: string, value: ValueAt, o: { from?: string, to?: string, source?: string, agg?: string } = {}) {
  const rows = datesIn({ from: o.from ?? FIRST, to: o.to ?? TODAY }).flatMap((localDate, i) => {
    const v = value(localDate, i)
    return v === null ? [] : [{
      personId: 'p1', localDate, metric, agg: o.agg ?? 'last', source: o.source ?? 'merged', value: v, coverage: 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }]
  })
  for (let i = 0; i < rows.length; i += 200) test.db.insert(daily).values(rows.slice(i, i + 200)).run()
}

const swing = (i: number, by: number) => (i % 2 === 0 ? by : -by)
const around = (level: number, by: number): ValueAt => (_, i) => level + swing(i, by)
/** A series with some days replaced. */
const except = (base: ValueAt, over: Record<string, number>): ValueAt => (d, i) => over[d] ?? base(d, i)

const LEVELS = {
  resting_heart_rate: around(55, 1),
  daily_hrv: around(45, 3),
  respiratory_rate: around(14, 0.2),
  daily_spo2: around(96, 0.5),
  sleep_temperature: around(34, 0.2),
}
function seedVitals(o: { over?: Partial<Record<keyof typeof LEVELS, ValueAt>>, source?: string } = {}) {
  for (const [metric, value] of Object.entries({ ...LEVELS, ...o.over })) seed(metric, value, { source: o.source })
}

describe('readHealthPeriod', () => {
  it('sends the five vitals in order for every range, with the count as the hero', () => {
    seedVitals()
    for (const range of ['week', 'month', '3months', 'year'] as const) {
      const page = readHealthPeriod(q(), input({ range, anchor: '2026-08-15' }))
      expect(page.vitals.map((f) => f.metric)).toEqual(['resting_heart_rate', 'daily_hrv', 'respiratory_rate', 'daily_spo2', 'sleep_temperature'])
      expect(page.hero).toMatchObject({ metric: 'vitals_outside', unit: 'count', precision: 1, direction: 'neutral', total: null })
      expect(page.method).toEqual({ baselineDays: BASELINE_WINDOW_DAYS, minVitals: VITALS_MIN_JUDGED })
      // Last year's change exists on every range: the read reaches 60 days past readSpan.
      expect(page.yearEarlier.value).not.toBeNull()
    }
  })

  it('says how far the average skin temperature is from its usual, and nothing without one to stand on', () => {
    // August is 0.6 warmer than every month before it.
    seedVitals({ over: { sleep_temperature: (d, i) => 34 + swing(i, 0.2) + (d.startsWith('2026-08') ? 0.6 : 0) } })
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect(page.vitals.at(-1)).toMatchObject({ metric: 'sleep_temperature', standing: 'above' })
    expect(page.skinTemperatureDeviation).toBe(0.6)
    const first = readHealthPeriod(q(), input({ range: 'month', anchor: FIRST }))
    expect(first.vitals.at(-1)!.value).not.toBeNull()
    expect(first.skinTemperatureDeviation).toBeNull()
  })

  it('judges the count against its own usual', () => {
    seedVitals()
    const { hero } = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect(hero.usual).toMatchObject({ thin: false, periods: 12 })
  })

  it('says too few days, not no usual, at the start of a period with years behind it', () => {
    seedVitals()
    for (const [today, reason] of [['2026-09-01', 'too-few-days'], ['2026-09-02', 'too-few-days'], ['2026-09-03', null]] as const) {
      expect(readHealthPeriod(q(), { range: 'month', anchor: '2026-09-01', today }).summary.reason).toBe(reason)
    }
  })

  it('counts for each day of a month exactly the rounded dots outside', () => {
    // Uneven readings, so that rounding moves some of them across a band edge.
    const uneven = (level: number, by: number, step: number): ValueAt => (_, i) => level + by * Math.sin(i * step)
    // Three nights with only two vitals, so three days without a count.
    const gap = (base: ValueAt): ValueAt => (d, i) => (d >= '2026-08-20' && d <= '2026-08-22' ? null : base(d, i))
    seedVitals({ over: {
      resting_heart_rate: uneven(55, 2, 1.3), daily_hrv: uneven(45, 4, 2.1), respiratory_rate: gap(uneven(14, 0.3, 0.7)),
      daily_spo2: gap(uneven(96, 0.6, 1.9)), sleep_temperature: gap(uneven(34, 0.3, 2.7)),
    } })
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    let moved = 0
    const expected = datesIn({ from: '2026-08-01', to: '2026-08-31' }).flatMap((localDate) => {
      const standings = page.vitals.flatMap((f) => {
        const { value, band, standing } = f.daily.find((p) => p.from === localDate)!
        if (value === null || band === null) return []
        const round = (x: number) => Number(x.toFixed(f.precision))
        const rounded = standingOf(round(value), { ...band, low: round(band.low), high: round(band.high) }, false)
        if (rounded !== standing) moved += 1
        return rounded === null ? [] : [rounded]
      })
      return standings.length < VITALS_MIN_JUDGED ? [] : [{ localDate, outside: standings.filter((s) => s !== 'within').length, of: standings.length }]
    })
    expect(moved).toBeGreaterThan(0)
    expect(expected).toHaveLength(28)
    expect(page.days).toEqual(expected)
    expect(page.hero.daily.flatMap((p) => (p.value === null ? [] : [[p.from, p.value]]))).toEqual(expected.map((d) => [d.localDate, d.outside]))
  })

  it("finds a phone-only person's five vitals", () => {
    seed('resting_heart_rate', LEVELS.resting_heart_rate)
    seed('hrv', LEVELS.daily_hrv, { agg: 'mean' })
    seed('sleep_respiratory_rate', LEVELS.respiratory_rate)
    seed('spo2', LEVELS.daily_spo2, { agg: 'mean' })
    seed('sleep_temperature', LEVELS.sleep_temperature)
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect(page.vitals.map((f) => f.metric)).toEqual(['resting_heart_rate', 'daily_hrv', 'sleep_respiratory_rate', 'daily_spo2', 'sleep_temperature'])
    expect(page.summary.of).toBe(5)
  })

  it('shows one breathing rate for a period with both, the daily one, and counts each day by its own', () => {
    seedVitals({ over: { respiratory_rate: (d, i) => (d > '2026-08-12' ? null : LEVELS.respiratory_rate(d, i)) } })
    seed('sleep_respiratory_rate', around(15, 0.2))
    const month = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect(month.vitals.map((f) => f.metric)).toEqual(['resting_heart_rate', 'daily_hrv', 'respiratory_rate', 'daily_spo2', 'sleep_temperature'])
    expect(month.vitals[2]!.days).toBe(12)
    expect(month.days.map((d) => d.of)).toEqual(Array(31).fill(5))
    const after = readHealthPeriod(q(), input({ range: 'week', anchor: '2026-08-20' }))
    expect(after.vitals.map((f) => f.metric)).toContain('sleep_respiratory_rate')
    expect(after.days.map((d) => d.of)).toEqual(Array(7).fill(5))
  })

  it('reads each metric once, however long the period', () => {
    seedVitals()
    seed('sleep_respiratory_rate', around(15, 0.2))
    for (const range of ['week', '12months'] as const) {
      const query = q()
      const calls = new Map<string, number>()
      const series = query.series.bind(query)
      query.series = (o) => { calls.set(o.metric, (calls.get(o.metric) ?? 0) + 1); return series(o) }
      readHealthPeriod(query, input({ range, anchor: '2026-08-15' }))
      for (const [metric, n] of calls) expect([range, metric, n]).toEqual([range, metric, 1])
      expect(calls.has('respiratory_rate') && calls.has('sleep_respiratory_rate')).toBe(true)
    }
  })

  it('keeps the period verdict for a source with two vitals and counts no day', () => {
    seed('resting_heart_rate', LEVELS.resting_heart_rate, { source: 'a' })
    seed('daily_hrv', LEVELS.daily_hrv, { source: 'a' })
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15', source: 'a' }))
    expect(page.summary.of).toBe(2)
    expect(page.days).toEqual([])
    expect(page.hero.value).toBeNull()
  })

  it('follows the source, the count included', () => {
    seedVitals()
    seedVitals({ source: 'a', over: { resting_heart_rate: except(LEVELS.resting_heart_rate, { '2026-08-12': 90 }) } })
    const outsideOn = (source?: string) =>
      readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15', source })).days.find((d) => d.localDate === '2026-08-12')!.outside
    expect(outsideOn('a')).toBe(1)
    expect(outsideOn()).toBe(0)
  })

  it('takes the other readings from the source too', () => {
    seed('blood_glucose', (d) => ({ '2026-08-03': 105, '2026-08-14': 98 } as Record<string, number>)[d] ?? null)
    seed('blood_glucose', (d) => (d === '2026-08-09' ? 121 : null), { source: 'a' })
    const otherOn = (source?: string) =>
      readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15', source })).other.map((o) => [o.latest, o.days])
    expect(otherOn('a')).toEqual([[{ localDate: '2026-08-09', value: 121 }, 1]])
    expect(otherOn()).toEqual([[{ localDate: '2026-08-14', value: 98 }, 2]])
  })

  it('stops a running period at today, whatever is stored after it', () => {
    // Vitals run to TODAY, past the today this read is given.
    seedVitals()
    const readings: Record<string, number> = { '2026-08-03': 105, '2026-08-10': 98, '2026-08-20': 130 }
    seed('blood_glucose', (d) => readings[d] ?? null)
    const page = readHealthPeriod(q(), { range: 'month', anchor: '2026-08-12', today: '2026-08-12' })
    expect(page.days.at(-1)!.localDate).toBe('2026-08-12')
    expect(page.other.map((o) => [o.latest, o.days])).toEqual([[{ localDate: '2026-08-10', value: 98 }, 2]])
  })

  it('names the day with the most, the first on a tie', () => {
    const both = (v: number) => ({ '2026-08-10': v, '2026-08-11': v })
    seedVitals({ over: {
      resting_heart_rate: except(LEVELS.resting_heart_rate, both(70)), daily_hrv: except(LEVELS.daily_hrv, both(20)),
      respiratory_rate: except(LEVELS.respiratory_rate, both(18)), sleep_temperature: except(LEVELS.sleep_temperature, both(37)),
    } })
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect(page.high).toEqual({ localDate: '2026-08-10', value: 4, good: false, of: 5 })
    expect(page.days.find((d) => d.localDate === '2026-08-11')!.outside).toBe(4)
  })

  it('sends glucose and body temperature only with readings in the period', () => {
    const readings: Record<string, number> = { '2026-08-03': 105, '2026-08-14': 98 }
    seed('blood_glucose', (d) => readings[d] ?? null)
    seed('core_body_temperature', (d) => (d === '2026-07-10' ? 36.8 : null))
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect(page.other).toEqual([
      { metric: 'blood_glucose', unit: 'mg_dl', precision: 0, latest: { localDate: '2026-08-14', value: 98 }, days: 2 },
    ])
  })

  it('sends no other reading for a period when the only one is from the month before', () => {
    seed('blood_glucose', (d) => (d === '2026-07-10' ? 98 : null))
    expect(readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' })).other).toEqual([])
  })

  it('answers a person with no readings', () => {
    const page = readHealthPeriod(q(), input({ range: 'month', anchor: '2026-08-15' }))
    expect([page.vitals, page.days, page.other]).toEqual([[], [], []])
    expect(page.summary.reason).toBe('no-data')
    expect(page.hero.value).toBeNull()
    expect(page.high).toBeNull()
  })
})

describe('PersonQuery.healthPeriod', () => {
  it('refuses the day range and a period that starts after today', () => {
    expect(() => q().healthPeriod(input({ range: 'day' as PeriodRange, anchor: '2026-08-15' }))).toThrow(ConfigError)
    expect(() => q().healthPeriod(input({ range: 'month', anchor: '2026-10-15' }))).toThrow(ConfigError)
  })

  it('answers what readHealthPeriod reads', () => {
    seedVitals()
    const month = input({ range: 'month', anchor: '2026-08-15' })
    expect(q().healthPeriod(month)).toEqual(readHealthPeriod(q(), month))
  })
})
