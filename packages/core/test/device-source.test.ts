import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, insertSample, seedOverride, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, observations, sessions, sources } from '../src/db/schema/index.ts'
import { deviceSource } from '../src/api/sourceGroups.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { sampleTarget, sessionTarget } from '../src/derive/targetKey.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'

// One watch that arrives by two routes, `high` above `low` in the order, and a scale. Asked for as a
// device, every figure takes a whole day from the highest of the two that has it.
let test: TestDatabase
let query: PersonQuery
const WATCH = deviceSource('low')
const D1 = '2026-08-01', D2 = '2026-08-02', D3 = '2026-08-03'
const at = (localDate: string, time: string) => Date.parse(`${localDate}T${time}:00Z`)

const day = (source: string, localDate: string, value: number, metric = 'steps', agg = 'sum', basis: string | null = null) =>
  test.db.insert(daily).values({
    personId: 'p1', localDate, metric, agg, source, value, coverage: 0.9, sourceMix: null, derivationVersion: DERIVATION_VERSION, basis,
  }).run()
const session = (id: string, sourceId: string, kind: 'sleep' | 'exercise' | 'food', from: number, to: number, localDate: string, attrs: object = {}) =>
  test.db.insert(sessions).values({
    id, personId: 'p1', sourceId, kind, externalId: id, startMs: from, startOffsetMinutes: 0, endMs: to, endOffsetMinutes: 0,
    localDate, attrs: JSON.stringify(attrs), rawPayloadId: null,
  } as typeof sessions.$inferInsert).run()
const sample = (sourceId: string, metric: string, utcMs: number, value: number, agg: 'mean' | 'raw' = 'mean') =>
  insertSample(test.db, { personId: 'p1', sourceId, metric, utcMs, agg, value, tzOffsetMinutes: 0 })

const throwOut = (id: string) => seedOverride(test.db, {
  personId: 'p1', scope: 'session', action: 'exclude', targetKey: sessionTarget(id),
} as Parameters<typeof seedOverride>[1])

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1', { timezone: 'UTC' })
  for (const [id, displayName] of [['low', 'Pixel Watch 4'], ['high', 'Google Pixel Watch 4'], ['scale', 'Scale']] as const) {
    test.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName, kind: 'device', createdAtMs: 0 }).run()
  }
  new SourcePriorityStore(test.db, new DeriveQueue(test.db)).put({ personId: 'p1', metric: '*', sourceIds: ['high', 'low', 'scale'], nowMs: 1 })
  query = new PersonQuery(test.db, 'p1')
})
afterEach(() => test.cleanup())

describe('a whole device as the source', () => {
  it('takes each day from the highest source that has the figure', () => {
    day('high', D1, 100)
    day('low', D1, 999)
    day('low', D2, 200)
    day('scale', D3, 300)
    const { points } = query.series({ metric: 'steps', agg: 'sum', from: D1, to: D3, source: WATCH })
    expect(points.map((p) => [p.localDate, p.value, p.source])).toEqual([[D1, 100, 'high'], [D2, 200, 'low']])
  })

  it('is the same whichever of its sources names it, and one source stays that source', () => {
    day('high', D1, 100)
    day('low', D1, 999)
    const value = (source: string) => query.series({ metric: 'steps', agg: 'sum', from: D1, to: D1, source }).points[0]?.value
    expect([value(deviceSource('high')), value(deviceSource('low')), value('low'), value('high')]).toEqual([100, 100, 999, 100])
  })

  it('falls back per figure, so a day can hold the steps of one and the distance of the other', () => {
    day('high', D1, 100)
    day('low', D1, 999)
    day('low', D1, 5000, 'distance')
    const at1 = (metric: string) => query.series({ metric, agg: 'sum', from: D1, to: D1, source: WATCH }).points.map((p) => [p.value, p.source])
    expect(at1('steps')).toEqual([[100, 'high']])
    expect(at1('distance')).toEqual([[5000, 'low']])
  })

  it('answers a device of one source with exactly what that source answers', () => {
    day('scale', D1, 7)
    session('w1s', 'scale', 'exercise', at(D1, '10:00'), at(D1, '11:00'), D1, { exerciseType: 'RUNNING' })
    session('w1l', 'scale', 'exercise', at(D1, '10:10'), at(D1, '10:50'), D1, { exerciseType: 'RUNNING' })
    const all = (source: string) => [
      query.series({ metric: 'steps', agg: 'sum', from: D1, to: D3, source }),
      query.sessions({ kind: 'exercise', from: D1, to: D3, sourceId: source }),
      query.activityPeriod({ range: 'month', anchor: D3, today: D3, source }),
    ]
    expect(all(deviceSource('scale'))).toEqual(all('scale'))
  })

  it('has a figure, its chart and the list of workouts of one page from one source', () => {
    day('high', D1, 1, 'workout_count')
    day('low', D1, 1, 'workout_count')
    day('high', D1, 100)
    day('low', D1, 999)
    session('w1h', 'high', 'exercise', at(D1, '10:00'), at(D1, '11:00'), D1, { exerciseType: 'RUNNING' })
    session('w2l', 'low', 'exercise', at(D1, '15:00'), at(D1, '16:00'), D1, { exerciseType: 'WALKING' })
    const page = query.activityPeriod({ range: 'month', anchor: D3, today: D3, source: WATCH })
    expect(page.hero.value).toBe(100)
    expect(page.hero.daily.map((d) => d.value).filter((v) => v !== null)).toEqual([100])
    expect([page.workoutCount, page.workouts.map((w) => w.id)]).toEqual([1, ['w1h']])
    expect(page.types).toHaveLength(1)
  })

  it('follows a list of one figure\'s own, a source that was taken out, and a join', () => {
    new SourcePriorityStore(test.db, new DeriveQueue(test.db)).put({ personId: 'p1', metric: 'steps', sourceIds: ['low', 'high', 'scale'], nowMs: 1 })
    day('high', D1, 100)
    day('low', D1, 999)
    day('scale', D2, 5)
    const read = () => query.series({ metric: 'steps', agg: 'sum', from: D1, to: D2, source: WATCH }).points.map((p) => p.value)
    expect(read()).toEqual([999])
    const groups = new SourceGroupStore(test.db)
    groups.join({ personId: 'p1', sourceId: 'low', joinedId: 'scale', nowMs: 1 })
    expect(read()).toEqual([999, 5])
    groups.takeOut({ personId: 'p1', sourceId: 'low', nowMs: 1 })
    expect(read()).toEqual([999])
  })

  it('refuses a device of nobody here', () => {
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: D1, to: D1, source: deviceSource('nobody') })).toThrow(/no source named/)
    expect(() => query.series({ metric: 'steps', agg: 'sum', from: D1, to: D1, source: deviceSource('merged') })).toThrow(/no source named/)
  })

  it('counts a day by the formula only when the source of that day was', () => {
    day('high', D1, 10, 'time_in_heart_rate_zone_light_minutes', 'sum')
    day('low', D1, 12, 'time_in_heart_rate_zone_light_minutes', 'sum', 'zone_formula')
    day('low', D2, 12, 'time_in_heart_rate_zone_light_minutes', 'sum', 'zone_formula')
    expect(query.zoneFormulaDays({ from: D1, to: D2, source: WATCH })).toEqual([D2])
  })

  it('draws a day of readings from one source, the highest that has any', () => {
    sample('high', 'heart_rate', at(D1, '10:00'), 60)
    sample('low', 'heart_rate', at(D1, '10:00'), 90)
    sample('low', 'heart_rate', at(D2, '10:00'), 91)
    const means = (localDate: string) => query.intraday({ metric: 'heart_rate', localDate, sourceId: WATCH }).points.map((p) => [p.sourceId, p.mean])
    expect(means(D1)).toEqual([['high', 60]])
    expect(means(D2)).toEqual([['low', 91]])
    expect(query.intradayWindow({ metric: 'heart_rate', startMs: at(D2, '09:00'), endMs: at(D2, '11:00'), sourceId: WATCH }).points).toHaveLength(1)
    expect(query.intraday({ metric: 'heart_rate', localDate: D3, sourceId: WATCH }).points).toEqual([])
  })

  it('has one night a date', () => {
    session('n1h', 'high', 'sleep', at(D1, '00:00'), at(D1, '07:00'), D1)
    session('n1l', 'low', 'sleep', at(D1, '00:10'), at(D1, '08:00'), D1)
    session('n2l', 'low', 'sleep', at(D2, '00:10'), at(D2, '08:00'), D2)
    session('n3s', 'scale', 'sleep', at(D3, '00:10'), at(D3, '08:00'), D3)
    expect(query.sleepNights({ from: D1, to: D3, sourceId: WATCH }).map((n) => [n.localDate, n.sourceId])).toEqual([[D1, 'high'], [D2, 'low']])
  })

  it('lists the sleep sessions of one source a night too', () => {
    session('n1h', 'high', 'sleep', at(D1, '00:00'), at(D1, '07:00'), D1)
    session('n1l', 'low', 'sleep', at(D1, '00:10'), at(D1, '08:00'), D1)
    session('n2l', 'low', 'sleep', at(D2, '00:10'), at(D2, '08:00'), D2)
    const ids = (last?: number) => query.sessions({ kind: 'sleep', from: D1, to: D2, sourceId: WATCH, last }).map((s) => s.id)
    expect(ids()).toEqual(['n1h', 'n2l'])
    expect(ids(2)).toEqual(['n1h', 'n2l'])
  })

  it('lists the workouts of the source the day is counted from, which is what workout_count says', () => {
    const run = { exerciseType: 'RUNNING' }
    session('w1h', 'high', 'exercise', at(D1, '10:00'), at(D1, '11:00'), D1, run)
    session('w1l', 'low', 'exercise', at(D1, '10:00'), at(D1, '11:00'), D1, run)
    session('w2l', 'low', 'exercise', at(D1, '15:00'), at(D1, '16:00'), D1, run)
    session('w3s', 'scale', 'exercise', at(D1, '18:00'), at(D1, '19:00'), D1, run)
    const workouts = query.sessions({ kind: 'exercise', from: D1, to: D1, sourceId: WATCH })
    expect(workouts.map((w) => w.id)).toEqual(['w1h'])
    expect(workouts[0]!.sources).toEqual(['high', 'low'])
    expect(query.fillWorkouts(workouts, { sourceId: WATCH }).map((w) => w.id)).toEqual(['w1h'])
    // Thrown out, it leaves its source nothing that counts, so the day is the other's.
    throwOut('w1h')
    expect(query.sessions({ kind: 'exercise', from: D1, to: D1, sourceId: WATCH }).map((w) => [w.id, w.excluded])).toEqual([['w1h', true], ['w1l', false], ['w2l', false]])
  })

  it('lists a sauna beside the workouts of another source, for no figure counts it', () => {
    session('s1h', 'high', 'exercise', at(D1, '20:00'), at(D1, '20:30'), D1, { exerciseType: 'SAUNA' })
    session('w1l', 'low', 'exercise', at(D1, '10:00'), at(D1, '11:00'), D1, { exerciseType: 'RUNNING' })
    expect(query.sessions({ kind: 'exercise', from: D1, to: D1, sourceId: WATCH }).map((w) => w.id)).toEqual(['w1l', 's1h'])
  })

  it('has the foods and the drinks of one source a day', () => {
    session('f1h', 'high', 'food', at(D1, '08:00'), at(D1, '08:00'), D1, { name: 'A' })
    session('f1l', 'low', 'food', at(D1, '08:00'), at(D1, '08:00'), D1, { name: 'B' })
    session('f2l', 'low', 'food', at(D2, '08:00'), at(D2, '08:00'), D2, { name: 'C' })
    session('f3s', 'scale', 'food', at(D3, '08:00'), at(D3, '08:00'), D3, { name: 'D' })
    expect(query.foodsOn({ localDate: D1, source: WATCH }).map((f) => f.name)).toEqual(['A'])
    expect(query.foodCounts({ from: D1, to: D3, source: WATCH })).toEqual(new Map([[D1, 1], [D2, 1]]))
    expect(query.lastIntakeDate({ to: D3, source: WATCH })).toBe(D2)

    // With every food of the highest thrown out, the calories are the other's, and so are the foods.
    throwOut('f1h')
    expect(query.foodsOn({ localDate: D1, source: WATCH }).map((f) => f.name)).toEqual(['B'])
    expect(query.foodCounts({ from: D1, to: D1, source: WATCH })).toEqual(new Map([[D1, 1]]))
    throwOut('f1l')
    expect(query.foodsOn({ localDate: D1, source: WATCH }).map((f) => f.name)).toEqual(['A'])
    expect(query.foodCounts({ from: D1, to: D1, source: WATCH })).toEqual(new Map([[D1, 0]]))

    sample('high', 'hydration', at(D1, '09:00'), 100, 'raw')
    sample('low', 'hydration', at(D1, '12:00'), 200, 'raw')
    sample('low', 'hydration', at(D2, '12:00'), 300, 'raw')
    const drinks = (localDate: string) => query.drinksOn({ localDate, source: WATCH }).map((d) => d.milliliters)
    expect([drinks(D1), drinks(D2)]).toEqual([[100], [300]])
    // Every drink of the highest thrown out leaves it no total, so the day is the other's.
    seedOverride(test.db, {
      personId: 'p1', scope: 'sample', action: 'exclude',
      targetKey: sampleTarget({ source: 'high', metric: 'hydration', utcMs: at(D1, '09:00') }),
    } as Parameters<typeof seedOverride>[1])
    expect(drinks(D1)).toEqual([200])
    expect(query.daysWithoutTheirDrinks({ from: D1, to: D2, source: WATCH })).toEqual([])
  })

  it('knows the days any of its sources was read', () => {
    sample('high', 'weight', at(D1, '08:00'), 80_000, 'raw')
    sample('low', 'weight', at(D2, '08:00'), 80_000, 'raw')
    sample('scale', 'weight', at(D3, '08:00'), 80_000, 'raw')
    expect(query.sampledDays({ metric: 'weight', source: WATCH, days: [D1, D2, D3] })).toEqual(new Set([D1, D2]))
  })

  it('has the health events of one source a day', () => {
    const event = (id: string, sourceId: string, localDate: string) => test.db.insert(observations).values({
      id, personId: 'p1', sourceId, kind: 'ecg_classification', externalId: id, localDate, value: 'NSR',
      startedAtMs: at(localDate, '09:00'), startedAtOffsetMinutes: 0, endedAtMs: null, endedAtOffsetMinutes: null,
      createdAtMs: 1, updatedAtMs: 1, observedAtMs: at(localDate, '09:00'), rawPayloadId: null,
    } as unknown as typeof observations.$inferInsert).run()
    event('e1h', 'high', D1)
    event('e1l', 'low', D1)
    event('e2l', 'low', D2)
    event('e3s', 'scale', D3)
    expect(query.healthEvents({ from: D1, to: D3, source: WATCH }).map((e) => e.id)).toEqual(['e2l', 'e1h'])
  })
})
