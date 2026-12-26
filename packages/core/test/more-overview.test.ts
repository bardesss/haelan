import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, people, sessions, sources } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import { RECOVERY_HARVEST_EVENT_KIND } from '../src/api/recoveryIndex.ts'
import type { LogbookEvent, LogbookSource } from '../src/api/logbook.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import type { MoreOverviewInput } from '../src/query/moreOverview.ts'

// Synthetic days only, daily rows as the derive step stores them.
const TODAY = '2026-09-06'
const YESTERDAY = '2026-09-05'

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  test.db.insert(sources).values({ id: 'a', personId: 'p1', externalId: 'a', displayName: 'a', kind: 'device', createdAtMs: 0 }).run()
})
afterEach(() => test.cleanup())

const NOTHING_LOGGED: LogbookSource = { moods: [], notes: [], events: [], presets: [] }
const q = () => new PersonQuery(test.db, 'p1')
const read = (o: Partial<MoreOverviewInput> = {}) =>
  q().moreOverview({ today: TODAY, excludedDataTypes: [], logbook: NOTHING_LOGGED, ...o })

function seed(metric: string, agg: 'last' | 'sum', value: (date: string, i: number) => number | null, o: { from?: string, to?: string } = {}) {
  const rows = datesIn({ from: o.from ?? shiftLocalDate(TODAY, -99), to: o.to ?? TODAY }).flatMap((localDate, i) => {
    const v = value(localDate, i)
    return v === null ? [] : [{
      personId: 'p1', localDate, metric, agg, source: 'merged', value: v, coverage: 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }]
  })
  test.db.insert(daily).values(rows).run()
}
const around = (level: number, by: number) => (_: string, i: number) => level + (i % 2 === 0 ? by : -by)

function eat(localDate: string, kcal: number): void {
  const startMs = Date.parse(`${localDate}T08:00:00Z`)
  test.db.insert(sessions).values({
    id: `food-${localDate}`, personId: 'p1', sourceId: 'a', kind: 'food', externalId: `food-${localDate}`, startMs, startOffsetMinutes: 0,
    endMs: startMs + 60_000, endOffsetMinutes: 0, localDate, rawPayloadId: null,
    attrs: JSON.stringify({ name: null, mealType: null, kcal, nutrients: {} }),
  }).run()
  seed('nutrition', 'sum', () => kcal, { from: localDate, to: localDate })
}

const event = (id: string, kind: string, localDate: string): LogbookEvent => ({
  id, kind, localDate, startedAtMs: Date.parse(`${localDate}T12:00:00Z`), startedAtOffsetMinutes: 0,
  endedAtMs: null, endedAtOffsetMinutes: null, value: null, note: null,
})

describe('moreOverview', () => {
  it('has nothing to say for somebody without data', () => {
    expect(read()).toEqual({ bodyAge: null, health: null, weight: null, nutrition: null, logbook: { today: 0 }, records: null })
  })

  it('gives the body age its page shows, and none while it cannot be worked out', () => {
    seed('daily_vo2_max', 'last', () => 45)
    seed('resting_heart_rate', 'last', (_, i) => 58 + (i % 3))
    seed('sleep_bedtime_minutes', 'last', (_, i) => -30 + (i % 5) * 10)
    seed('active_minutes_moderate', 'sum', () => 20)
    expect(read().bodyAge).toBeNull()
    test.db.update(people).set({ birthDate: '1990-06-15', sex: 'male' }).where(eq(people.id, 'p1')).run()
    const { current } = q().bodyAge({ today: TODAY })
    expect(current?.enough).toBe(true)
    expect(read().bodyAge).toEqual({ years: current?.enough ? current.bodyAge : null })
  })

  it("counts today's vitals, yesterday's while today has no count, and nothing older", () => {
    seed('resting_heart_rate', 'last', around(55, 1))
    seed('daily_hrv', 'last', around(45, 3))
    seed('daily_spo2', 'last', (d, i) => (d === TODAY ? 90 : around(96, 0.5)(d, i)))
    const countOf = (localDate: string) => {
      const { outside, of } = q().healthDay({ localDate, today: TODAY }).summary
      return { outside, of, localDate }
    }
    expect(read().health).toEqual(countOf(TODAY))
    expect(read().health).toMatchObject({ outside: 1, of: 3 })
    const next = shiftLocalDate(TODAY, 1)
    expect(read({ today: next }).health).toEqual(countOf(TODAY))
    expect(read({ today: shiftLocalDate(next, 1) }).health).toBeNull()
  })

  it('gives the weight its page shows, with the day it was read', () => {
    seed('weight', 'last', (_, i) => (i % 3 === 0 ? 84_000 + (i % 2) * 700 : null), { to: YESTERDAY })
    const { weight } = q().weightPeriod({ range: 'month', anchor: TODAY, today: TODAY })
    expect(read().weight).toEqual({ grams: weight!.value, localDate: weight!.lastDate })
  })

  it('gives the last weigh-in as read once the thirty days up to today have none, as the page does', () => {
    seed('weight', 'last', (_, i) => 84_000 + i * 100, { to: '2026-08-08' })
    const reading = q().weightPeriod({ range: 'month', anchor: TODAY, today: TODAY }).last!
    expect(read().weight!.grams).toBeLessThan(reading.value)
    expect(read({ today: shiftLocalDate(TODAY, 1) }).weight).toEqual({ grams: reading.value, localDate: '2026-08-08' })
  })

  it('names the last day with calories, and hides Nutrition for somebody who never logged', () => {
    expect(read().nutrition).toBeNull()
    eat('2026-09-01', 1800)
    eat('2026-09-04', 1940)
    expect(read().nutrition).toEqual({ kcal: 1940, localDate: '2026-09-04' })
    expect(read({ excludedDataTypes: ['nutrition-log', 'hydration-log'] }).nutrition).toBeNull()
    expect(read({ excludedDataTypes: ['nutrition-log'] }).nutrition).not.toBeNull()
  })

  it('keeps Nutrition for somebody who only logged drinks, without calories', () => {
    insertSample(test.db, { personId: 'p1', sourceId: 'a', metric: 'hydration', utcMs: Date.parse('2026-09-01T10:00:00Z'), tzOffsetMinutes: 0, value: 500 })
    expect(read().nutrition).toEqual({ kcal: null, localDate: null })
  })

  it('counts what was logged today, without the harvested score nobody logged', () => {
    const logbook: LogbookSource = {
      ...NOTHING_LOGGED,
      moods: [{ localDate: TODAY, score: 4 }, { localDate: YESTERDAY, score: 2 }],
      notes: [{ localDate: TODAY, body: 'Slept late' }],
      events: [event('e1', 'sauna', TODAY), event('e2', 'sauna', TODAY), event('e3', 'sauna', YESTERDAY), event('e4', RECOVERY_HARVEST_EVENT_KIND, TODAY)],
    }
    expect(read({ logbook }).logbook).toEqual({ today: 4 })
  })

  it('names the newest record with the value its page shows', () => {
    seed('steps', 'sum', (d, i) => (d === '2026-08-20' ? 25_000 : 8000 + i * 3))
    const { newest, records } = q().allTime({ today: TODAY })
    expect(newest).toEqual({ of: 'day', metric: 'steps' })
    expect(read().records).toEqual({ newest, value: records.find((r) => r.metric === 'steps')!.value })
  })

  it('names a workout record by its category and kind', () => {
    for (const [i, minutes] of [30, 30, 30, 30, 30, 95].entries()) {
      const localDate = shiftLocalDate('2026-08-01', i * 3)
      const startMs = Date.parse(`${localDate}T07:00:00Z`)
      test.db.insert(sessions).values({
        id: `lift-${i}`, personId: 'p1', sourceId: 'a', kind: 'exercise', externalId: `lift-${i}`, startMs, startOffsetMinutes: 0,
        endMs: startMs + minutes * 60_000, endOffsetMinutes: 0, localDate, rawPayloadId: null,
        attrs: JSON.stringify({ exerciseType: 'STRENGTH_TRAINING' }),
      }).run()
    }
    const { newest, sessionRecords } = q().allTime({ today: TODAY })
    expect(newest).toMatchObject({ of: 'session', kind: 'longest' })
    expect(read().records).toEqual({ newest, value: sessionRecords.find((r) => r.kind === 'longest')!.value })
  })

  it('refuses a malformed today', () => {
    expect(() => read({ today: '2026-02-30' })).toThrow(ConfigError)
  })
})
