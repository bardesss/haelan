import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, sources } from '../src/db/schema/index.ts'
import { dayMetricTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { ObservationStore } from '../src/store/observations.ts'
import { OverrideStore } from '../src/store/overrides.ts'

// Synthetic mornings only, daily rows as the derive step stores them.
const TODAY = '2026-09-06'
const FIRST = '2025-01-01'
const OFFSET = 120

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  for (const personId of ['p1', 'p2']) seedPerson(test.db, personId)
  for (const [id, personId] of [['a', 'p1'], ['theirs', 'p2']] as const) {
    test.db.insert(sources).values({ id, personId, externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
})
afterEach(() => test.cleanup())

const q = () => new PersonQuery(test.db, 'p1')
const readDay = (localDate = TODAY, today = TODAY) => q().healthDay({ localDate, today })

type ValueAt = (date: string, i: number) => number | null
function seed(metric: string, value: ValueAt, o: { from?: string, to?: string, personId?: string } = {}) {
  const rows = datesIn({ from: o.from ?? FIRST, to: o.to ?? TODAY }).flatMap((localDate, i) => {
    const v = value(localDate, i)
    return v === null ? [] : [{
      personId: o.personId ?? 'p1', localDate, metric, agg: 'last', source: 'merged', value: v, coverage: 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }]
  })
  for (let i = 0; i < rows.length; i += 200) test.db.insert(daily).values(rows.slice(i, i + 200)).run()
}
/** Either side of a round level on alternate days, so every usual has a spread and an ordinary day is within it. */
const around = (level: number, by: number, over: Record<string, number | null> = {}): ValueAt =>
  (date, i) => (date in over ? over[date]! : level + (i % 2 === 0 ? by : -by))

/** Oxygen low and skin temperature high on TODAY, the other three as usual. */
function seedVitals(): void {
  seed('resting_heart_rate', around(55, 1, { [TODAY]: 55 }))
  seed('daily_hrv', around(45, 3, { [TODAY]: 45 }))
  seed('respiratory_rate', around(14, 0.2, { [TODAY]: 14 }))
  seed('daily_spo2', around(96, 0.5, { [TODAY]: 93 }))
  seed('sleep_temperature', around(34, 0.2, { [TODAY]: 34.8 }))
}

function observe(id: string, kind: string, localDate: string, value: string | null = null, personId = 'p1'): void {
  const startedAtMs = Date.parse(`${localDate}T09:00:00Z`)
  new ObservationStore(test.db).writeMany([{
    id, personId, sourceId: personId === 'p1' ? 'a' : 'theirs', kind, startedAtMs, startedAtOffsetMinutes: OFFSET,
    endedAtMs: startedAtMs + 60_000, endedAtOffsetMinutes: OFFSET, localDate, value, rawPayloadId: null,
  }])
}

describe('healthDay', () => {
  it('counts the vitals outside their usual and puts those first', () => {
    seedVitals()
    const day = readDay()
    expect(day).toMatchObject({ localDate: TODAY, today: TODAY, summary: { outside: 2, of: 5, reason: null } })
    expect(day.vitals.map((f) => [f.metric, f.standing])).toEqual([
      ['daily_spo2', 'below'], ['sleep_temperature', 'above'],
      ['resting_heart_rate', 'within'], ['daily_hrv', 'within'], ['respiratory_rate', 'within'],
    ])
    expect(day.vitals.map((f) => f.judged)).toEqual(['worse', null, null, null, null])
  })

  it('counts every day as the period lists it', () => {
    seedVitals()
    seed('daily_vo2_max', () => 45)
    const { days } = q().healthPeriod({ range: 'month', anchor: '2026-08-15', today: TODAY })
    expect(days).toHaveLength(31)
    for (const { localDate, outside, of } of days) expect(readDay(localDate).summary, localDate).toEqual({ outside, of, reason: null })
    const { days: running } = q().healthPeriod({ range: 'week', anchor: TODAY, today: TODAY })
    expect(running.at(-1)).toEqual({ localDate: TODAY, outside: 2, of: 5 })
  })

  it('says how far the skin is from its usual, and nothing without a usual to stand on', () => {
    seedVitals()
    expect(readDay().skinTemperatureDeviation).toBe(0.8)
    expect(readDay(FIRST).skinTemperatureDeviation).toBeNull()
    expect(readDay('2024-12-01').skinTemperatureDeviation).toBeNull()
  })

  it('counts nothing under three judged vitals, and says why', () => {
    seed('resting_heart_rate', around(55, 1))
    seed('daily_hrv', around(45, 3))
    expect(readDay().summary).toEqual({ outside: 0, of: 0, reason: 'no-data' })
    expect(readDay().vitals).toHaveLength(2)
    seed('daily_spo2', around(96, 0.5), { from: '2026-09-01' })
    expect(readDay().summary).toEqual({ outside: 0, of: 0, reason: 'thin-usual' })
  })

  it('lists only what the day has', () => {
    seed('resting_heart_rate', around(55, 1, { [TODAY]: null }))
    seed('daily_hrv', around(45, 3))
    expect(readDay().vitals.map((f) => f.metric)).toEqual(['daily_hrv'])
  })

  it('reads the rate asleep on a day that only misses the daily one, as the period does', () => {
    seed('resting_heart_rate', around(55, 1, { [TODAY]: 55 }))
    seed('daily_hrv', around(45, 3, { [TODAY]: 45 }))
    seed('daily_spo2', around(96, 0.5, { [TODAY]: 96 }))
    seed('respiratory_rate', around(14, 0.2), { to: '2026-09-05' })
    seed('sleep_respiratory_rate', around(15, 0.2, { [TODAY]: 19 }))
    const { days } = q().healthPeriod({ range: 'week', anchor: TODAY, today: TODAY })
    // 19 is far outside the 15 it is asleep, and is never set against the daily rate's own usual.
    expect(days.at(-1)).toEqual({ localDate: TODAY, outside: 1, of: 4 })
    expect(readDay().summary).toEqual({ outside: 1, of: 4, reason: null })
    expect(readDay().vitals[0]).toMatchObject({ metric: 'sleep_respiratory_rate', standing: 'above' })
  })

  it('leaves breathing out of a day whose daily rate was thrown out, and gives it back once that is undone', () => {
    seed('resting_heart_rate', around(55, 1, { [TODAY]: 55 }))
    seed('daily_hrv', around(45, 3, { [TODAY]: 45 }))
    seed('daily_spo2', around(96, 0.5, { [TODAY]: 96 }))
    // As derivation leaves the day: the daily rate gone, the one asleep still there and just as far off.
    seed('respiratory_rate', around(14, 0.2, { [TODAY]: null }))
    seed('sleep_respiratory_rate', around(15, 0.2, { [TODAY]: 19 }))
    const counts = () => {
      const day = q().healthPeriod({ range: 'week', anchor: TODAY, today: TODAY }).days.at(-1)!
      expect(readDay().summary).toEqual({ outside: day.outside, of: day.of, reason: null })
      return [day.localDate, day.outside, day.of]
    }
    const store = new OverrideStore(test.db, new DeriveQueue(test.db))
    const id = store.put({
      personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: TODAY, metric: 'respiratory_rate' }),
      action: 'exclude', reason: 'test', nowMs: 2,
    })
    expect(counts()).toEqual([TODAY, 0, 3])
    store.remove({ personId: 'p1', id, nowMs: 3 })
    expect(counts()).toEqual([TODAY, 1, 4])
  })

  it('counts breathing once on a day with both rates, by the daily one', () => {
    seedVitals()
    seed('sleep_respiratory_rate', around(15, 0.2, { [TODAY]: 19 }))
    expect(readDay().summary).toEqual({ outside: 2, of: 5, reason: null })
    expect(readDay().vitals.map((f) => f.metric)).not.toContain('sleep_respiratory_rate')
  })

  // A new watch gives the other of the two rates. Whichever period a day is read in, and on its own, it counts the same.
  it.each([
    ['daily to asleep', 'respiratory_rate', 'sleep_respiratory_rate'],
    ['asleep to daily', 'sleep_respiratory_rate', 'respiratory_rate'],
  ] as const)('counts a day alike in every read around a change of watch: %s', (_, before, after) => {
    const CHANGE = '2026-08-20'
    const LAST = '2026-08-19'
    seed('resting_heart_rate', around(55, 1))
    seed('daily_hrv', around(45, 3))
    seed('daily_spo2', around(96, 0.5))
    seed(before, around(14, 0.2, { '2026-08-18': 18 }), { to: LAST })
    // The new watch was worn at night for a while first, so its rate has a usual by the change.
    seed(after, (d, i) => (d < CHANGE && after === 'respiratory_rate' ? null : around(15, 0.2, { [TODAY]: 19 })(d, i)))
    let read = 0
    for (const [range, anchor] of [
      ['week', LAST], ['week', '2026-08-26'], ['week', TODAY], ['month', LAST], ['month', TODAY], ['30days', TODAY], ['12months', TODAY],
    ] as const) {
      for (const { localDate, outside, of } of q().healthPeriod({ range, anchor, today: TODAY }).days) {
        if (localDate < '2026-07-15') continue
        const summary = readDay(localDate).summary
        expect(summary, `${range} ${anchor} ${localDate}`).toEqual({ outside, of, reason: null })
        read += 1
      }
    }
    expect(read).toBeGreaterThan(100)
    const { outside, of } = readDay().summary
    expect(q().moreOverview({ today: TODAY, excludedDataTypes: [], logbook: { moods: [], notes: [], events: [], presets: [] } }).health)
      .toEqual({ outside, of, localDate: TODAY })
    expect(readDay('2026-08-18').summary).toEqual({ outside: 1, of: 4, reason: null })
    // Asleep already had its usual; a daily rate that only just began has none yet.
    expect(readDay().summary).toEqual(after === 'sleep_respiratory_rate' ? { outside: 1, of: 4, reason: null } : { outside: 0, of: 3, reason: null })
  })

  it('finds the newest event and reading by hand in the thirty days up to the day', () => {
    observe('e1', 'ecg_classification', '2026-08-08', 'NORMAL_SINUS_RHYTHM')
    observe('r1', 'irregular_rhythm', '2026-08-20')
    observe('r2', 'irregular_rhythm', '2026-09-03')
    observe('e9', 'ecg_classification', '2026-09-05', 'NORMAL_SINUS_RHYTHM', 'p2')
    seed('blood_glucose', () => 101, { from: '2026-09-02', to: '2026-09-04' })
    seed('core_body_temperature', () => 36.6, { from: '2026-08-07', to: '2026-08-07' })
    const { latest } = readDay()
    expect(latest.ecg).toMatchObject({ id: 'e1', localDate: '2026-08-08' })
    expect(latest.rhythm).toMatchObject({ id: 'r2' })
    expect(latest.bloodGlucose).toEqual({ localDate: '2026-09-04', value: 101, unit: 'mg_dl', precision: 0 })
    expect(latest.bodyTemperature).toBeNull()
    expect(readDay('2026-08-30').latest).toMatchObject({ ecg: { id: 'e1' }, rhythm: { id: 'r1' }, bloodGlucose: null, bodyTemperature: { value: 36.6 } })
  })

  it('does not find an event of thirty days before', () => {
    observe('e1', 'ecg_classification', '2026-08-07', 'NORMAL_SINUS_RHYTHM')
    expect(readDay().latest.ecg).toBeNull()
  })

  it('refuses a malformed date and one after today', () => {
    expect(() => readDay('2026-02-30')).toThrow(ConfigError)
    expect(() => readDay('2026-09-07')).toThrow(ConfigError)
  })
})
