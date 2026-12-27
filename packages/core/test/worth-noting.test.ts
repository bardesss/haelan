import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDatabase, seedOverride, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, sessions, sources } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { dayMetricTarget, sessionTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { readWorthNoting } from '../src/query/worthNoting.ts'

const TODAY = '2026-08-20'
const HISTORY_DAYS = 60

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  test.db.insert(sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
})
afterEach(() => test.cleanup())

const noting = (day = TODAY, hasWorkout = true) => readWorthNoting(new PersonQuery(test.db, 'p1'), { day, hasWorkout })
const before = (days: number) => shiftLocalDate(TODAY, -days)

function insert(metric: string, agg: 'sum' | 'last' | 'mean', localDate: string, value: number, source = 'merged') {
  test.db.insert(daily).values({
    personId: 'p1', localDate, metric, agg, source, value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: 0,
  }).run()
}

/** `values` in turn over the `days` days before today, today left out. */
function history(metric: string, agg: 'sum' | 'last', values: number[], days = HISTORY_DAYS) {
  for (let i = 1; i <= days; i += 1) insert(metric, agg, before(i), values[i % values.length]!)
}

function run(id: string, localDate: string, hour: number, meters: number) {
  const startMs = Date.parse(`${localDate}T00:00:00Z`) + hour * 3_600_000
  test.db.insert(sessions).values({
    id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: id,
    startMs, startOffsetMinutes: 0, endMs: startMs + 1_800_000, endOffsetMinutes: 0, localDate,
    attrs: JSON.stringify({ exerciseType: 'RUNNING', metricsSummary: { distanceMillimeters: meters * 1000 } }), rawPayloadId: null,
  }).run()
}

const excludeDay = (metric: string, localDate: string) =>
  seedOverride(test.db, { personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ metric, localDate }) })

const WARM = { kind: 'vital', metric: 'sleep_temperature', value: 34.6, standing: 'above' }
const LOW = { kind: 'vital', metric: 'daily_spo2', value: 94, standing: 'below' }

describe('what is worth noting: the vitals', () => {
  it('says nothing on an ordinary day', () => {
    history('sleep_temperature', 'last', [33.5, 33.6, 33.7])
    history('daily_spo2', 'last', [96, 96.2, 96.4])
    history('steps', 'sum', [8000])
    insert('sleep_temperature', 'last', TODAY, 33.7)
    insert('daily_spo2', 'last', TODAY, 96)
    insert('steps', 'sum', TODAY, 7000)
    expect(noting()).toEqual([])
  })

  it('names a skin temperature well above or well below the usual', () => {
    history('sleep_temperature', 'last', [33.5, 33.6, 33.7])
    insert('sleep_temperature', 'last', TODAY, 34.6)
    insert('sleep_temperature', 'last', shiftLocalDate(TODAY, 1), 32.6)
    expect(noting()).toEqual([WARM])
    expect(noting(shiftLocalDate(TODAY, 1))).toEqual([{ ...WARM, value: 32.6, standing: 'below' }])
  })

  it('starts at half a degree, however even the readings are', () => {
    // 34.1 - 33.6 lands just off 0.5 in floating point.
    history('sleep_temperature', 'last', [33.6])
    insert('sleep_temperature', 'last', TODAY, 34.1)
    expect(noting()).toEqual([{ ...WARM, value: 34.1 }])
  })

  it('leaves out less than half a degree, however even the readings are', () => {
    history('sleep_temperature', 'last', [33.5])
    insert('sleep_temperature', 'last', TODAY, 33.9)
    expect(noting()).toEqual([])
  })

  it('leaves out what is far off but within two spreads', () => {
    history('sleep_temperature', 'last', [33, 34])
    insert('sleep_temperature', 'last', TODAY, 34.3)
    expect(noting()).toEqual([])
  })

  it('names low oxygen, and only from a whole point', () => {
    history('daily_spo2', 'last', [96, 96.2, 96.4])
    insert('daily_spo2', 'last', TODAY, 94)
    insert('daily_spo2', 'last', shiftLocalDate(TODAY, 1), 95.3)
    expect(noting()).toEqual([LOW])
    expect(noting(shiftLocalDate(TODAY, 1))).toEqual([])
  })

  it('takes high oxygen for no news', () => {
    history('daily_spo2', 'last', [96, 96.2, 96.4])
    insert('daily_spo2', 'last', TODAY, 99)
    expect(noting()).toEqual([])
  })

  // Days without the daily figure are filled with the phone's own mean of its samples, another kind of figure.
  it('does not judge a reading filled from the phone by a usual of daily figures', () => {
    history('daily_spo2', 'last', [96, 96.2, 96.4])
    insert('spo2', 'mean', TODAY, 94.5)
    expect(noting()).toEqual([])
  })

  it('judges a filled reading by a usual that is filled too', () => {
    for (let i = 1; i <= HISTORY_DAYS; i += 1) insert('spo2', 'mean', before(i), 96 + (i % 3) * 0.2)
    insert('spo2', 'mean', TODAY, 94)
    expect(noting()).toEqual([LOW])
  })

  it('judges nothing by a thin usual', () => {
    history('sleep_temperature', 'last', [33.5], 10)
    insert('sleep_temperature', 'last', TODAY, 35)
    expect(noting()).toEqual([])
  })

  it('leaves out an excluded reading', () => {
    for (let i = 1; i <= HISTORY_DAYS; i += 1) insert('sleep_temperature', 'last', before(i), 33.5, 'provider')
    insert('sleep_temperature', 'last', TODAY, 35, 'provider')
    expect(noting()).toHaveLength(1)
    excludeDay('sleep_temperature', TODAY)
    expect(noting()).toEqual([])
  })

  it('does not show yesterday\'s reading on today', () => {
    history('sleep_temperature', 'last', [33.5])
    test.db.update(daily).set({ value: 35 }).where(eq(daily.localDate, before(1))).run()
    expect(noting()).toEqual([])
    expect(noting(before(1))).toHaveLength(1)
  })
})

describe('what is worth noting: a record', () => {
  const steps = (value: number, more = 0) => ({ kind: 'record', of: 'day', metric: 'steps', value, more })

  it('names a record that clearly beats an older best', () => {
    history('steps', 'sum', [8000])
    insert('steps', 'sum', TODAY, 9000)
    expect(noting()).toEqual([steps(9000)])
  })

  it('leaves out a gain under 1%', () => {
    history('steps', 'sum', [10_000])
    insert('steps', 'sum', TODAY, 10_099)
    expect(noting()).toEqual([])
  })

  it('leaves out a best that had not stood for 30 days, and names one that just had', () => {
    history('steps', 'sum', [8000], 29)
    insert('steps', 'sum', TODAY, 9000)
    expect(noting()).toEqual([])
    insert('steps', 'sum', before(30), 8000)
    expect(noting()).toEqual([steps(9000)])
  })

  it('takes a first value for no record', () => {
    insert('steps', 'sum', TODAY, 9000)
    run('only', TODAY, 8, 5000)
    expect(noting()).toEqual([])
  })

  it('keeps a record on the day it was set after a later day beat it', () => {
    history('steps', 'sum', [8000])
    test.db.update(daily).set({ value: 9000 }).where(eq(daily.localDate, before(5))).run()
    insert('steps', 'sum', TODAY, 12_000)
    expect(noting(before(5))).toEqual([steps(9000)])
    expect(noting(before(4))).toEqual([])
    expect(noting()).toEqual([steps(12_000)])
  })

  it('names the largest gain of several and counts the others', () => {
    history('steps', 'sum', [8000])
    history('distance', 'sum', [5_000_000])
    insert('steps', 'sum', TODAY, 8960)
    insert('distance', 'sum', TODAY, 7_500_000)
    expect(noting()).toEqual([{ kind: 'record', of: 'day', metric: 'distance', value: 7_500_000, more: 1 }])
  })

  it('names the first in the Records page\'s order where two gained the same', () => {
    history('steps', 'sum', [8000])
    history('distance', 'sum', [4_000_000])
    insert('steps', 'sum', TODAY, 10_000)
    insert('distance', 'sum', TODAY, 5_000_000)
    expect(noting()).toEqual([steps(10_000, 1)])
  })

  it('takes the first day above zero for no record', () => {
    history('floors', 'sum', [0])
    history('steps', 'sum', [8000])
    insert('floors', 'sum', TODAY, 1)
    insert('steps', 'sum', TODAY, 9000)
    expect(noting()).toEqual([steps(9000)])
  })

  it('keeps a workout\'s record on its day after a later workout beat it', () => {
    run('old', before(60), 8, 5000)
    run('better', before(5), 8, 6000)
    run('best', TODAY, 8, 7000)
    expect(noting(before(5))).toEqual([expect.objectContaining({ record: 'furthest', value: 6000 })])
  })

  it('names the better of two workouts that both beat a record, once', () => {
    run('old', before(40), 8, 5000)
    run('first', TODAY, 8, 6000)
    run('second', TODAY, 18, 7000)
    expect(noting()).toEqual([{ kind: 'record', of: 'session', category: 'run', record: 'furthest', value: 7000, more: 0 }])
  })

  it('reads no workouts for a day without one', () => {
    run('old', before(40), 8, 5000)
    run('new', TODAY, 8, 7000)
    expect(noting(TODAY, false)).toEqual([])
  })

  it('leaves out an excluded day and an excluded workout', () => {
    // Only a provider row outlives its exclusion: a derived one is gone once its day is derived again.
    for (let i = 1; i <= HISTORY_DAYS; i += 1) insert('total_calories', 'sum', before(i), 2000, 'provider')
    insert('total_calories', 'sum', TODAY, 3000, 'provider')
    run('old', before(40), 8, 5000)
    run('new', TODAY, 8, 7000)
    expect(noting()).toEqual([expect.objectContaining({ kind: 'record', more: 1 })])
    excludeDay('total_calories', TODAY)
    seedOverride(test.db, { personId: 'p1', scope: 'session', targetKey: sessionTarget('new') })
    expect(noting()).toEqual([])
  })
})

describe('what is worth noting: a weigh-in', () => {
  const weighed = (days: number, grams: number) => insert('weight', 'last', before(days), grams)
  const steady = (from: number, to: number) => {
    for (let i = from; i > to; i -= 1) weighed(i, 84_000 + (i % 2 === 0 ? 300 : -300))
  }

  it('names the first weigh-in in a week or more', () => {
    weighed(9, 84_000)
    weighed(0, 84_000)
    expect(noting()).toEqual([{ kind: 'weight', value: 84_000, direction: null, gapDays: 9 }])
  })

  it.each([[6, 0], [7, 1]])('after %i days names %i', (days, items) => {
    weighed(days, 84_000)
    weighed(0, 84_000)
    expect(noting()).toHaveLength(items)
  })

  it('takes the very first weigh-in for no news', () => {
    weighed(0, 84_000)
    expect(noting()).toEqual([])
  })

  it('names the one day the weight turned, and later weigh-ins do not move it', () => {
    steady(80, 20)
    for (let i = 20; i >= 10; i -= 1) weighed(i, 84_000 - (21 - i) * 200)
    const turned = () => Array.from({ length: 71 }, (_, i) => before(80 - i)).filter((day) => noting(day).length > 0)
    const [day, ...rest] = turned()
    expect(rest).toEqual([])
    expect(noting(day)).toEqual([expect.objectContaining({ kind: 'weight', direction: 'down', gapDays: null })])
    for (let i = 9; i >= 0; i -= 1) weighed(i, 90_000)
    expect(turned()).toEqual([day])
  })

  it('takes the first direction that can be told for no turn', () => {
    // A kilo or so every 6 days: by the time a direction can be told at all, it is down.
    for (let i = 78; i >= 0; i -= 6) weighed(i, 90_000 - (78 - i) * 200)
    const days = Array.from({ length: 79 }, (_, i) => before(78 - i))
    expect(days.filter((day) => noting(day).length > 0)).toEqual([])
    // The direction is told by then: after a gap it is said.
    insert('weight', 'last', shiftLocalDate(TODAY, 8), 73_000)
    expect(noting(shiftLocalDate(TODAY, 8))).toEqual([expect.objectContaining({ direction: 'down', gapDays: 8 })])
  })

  it('looks past weigh-ins without a direction for the one before them', () => {
    for (let i = 240; i > 200; i -= 1) weighed(i, 84_000 - (241 - i) * 200)
    // After months without one, the first weigh-ins tell nothing, and the first direction told is up.
    for (let i = 78; i >= 0; i -= 6) weighed(i, 80_000 + (78 - i) * 200)
    const later = Array.from({ length: 78 }, (_, i) => before(77 - i)).filter((day) => noting(day).length > 0)
    expect(later).toHaveLength(1)
    expect(noting(later[0])).toEqual([expect.objectContaining({ direction: 'up', gapDays: null })])
  })

  it('says the direction beside a gap while the weight is moving', () => {
    steady(80, 40)
    for (let i = 40; i > 10; i -= 1) weighed(i, 84_000 - (41 - i) * 200)
    weighed(0, 77_000)
    expect(noting()).toEqual([{ kind: 'weight', value: 77_000, direction: 'down', gapDays: 11 }])
  })

  it('reads the direction over 30 days, not over the last two weeks or the last two months', () => {
    // Up until 45 days ago, down until 25 days ago, level since.
    const level = (i: number) => (i >= 45 ? 90_000 - (i - 45) * 300 : 90_000 - (45 - Math.max(i, 25)) * 200)
    for (let i = 80; i >= 8; i -= 1) weighed(i, level(i))
    weighed(0, level(0))
    expect(noting()).toEqual([{ kind: 'weight', value: 86_000, direction: 'down', gapDays: 8 }])
  })

  it('takes a change too small to print for steady', () => {
    for (let i = 60; i >= 8; i -= 1) weighed(i, i > 20 ? 84_000 : 83_950)
    weighed(0, 83_950)
    expect(noting()).toEqual([{ kind: 'weight', value: 83_950, direction: null, gapDays: 8 }])
  })

  it('leaves out an excluded weigh-in', () => {
    weighed(9, 84_000)
    weighed(0, 84_000)
    excludeDay('weight', TODAY)
    expect(noting()).toEqual([])
  })
})

it('orders the items oxygen, skin temperature, record, weigh-in, and puts them on the glance', () => {
  history('steps', 'sum', [8000])
  history('sleep_temperature', 'last', [33.5, 33.6, 33.7])
  history('daily_spo2', 'last', [96, 96.2, 96.4])
  insert('weight', 'last', before(9), 84_000)
  insert('weight', 'last', TODAY, 84_000)
  insert('steps', 'sum', TODAY, 9000)
  insert('sleep_temperature', 'last', TODAY, 34.6)
  insert('daily_spo2', 'last', TODAY, 94)
  const items = [
    LOW, WARM,
    { kind: 'record', of: 'day', metric: 'steps', value: 9000, more: 0 },
    { kind: 'weight', value: 84_000, direction: null, gapDays: 9 },
  ]
  expect(noting()).toEqual(items)
  const glance = new PersonQuery(test.db, 'p1').glance({ today: TODAY, nowMs: Date.parse(`${TODAY}T10:00:00Z`) })
  expect(glance.worthNoting).toEqual(items)
})

it('reads the day\'s own workouts for the glance', () => {
  run('old', before(40), 8, 5000)
  run('new', TODAY, 8, 7000)
  const glance = new PersonQuery(test.db, 'p1').glance({ today: TODAY, nowMs: Date.parse(`${TODAY}T12:00:00Z`) })
  expect(glance.worthNoting).toEqual([{ kind: 'record', of: 'session', category: 'run', record: 'furthest', value: 7000, more: 0 }])
})

describe('worthNoting over a range', () => {
  const over = (from: string, to: string) => new PersonQuery(test.db, 'p1').worthNoting({ from, to })

  it('answers for each day the glance\'s own items for that day, oldest first, and leaves out a day without any', () => {
    history('steps', 'sum', [8000])
    history('sleep_temperature', 'last', [33.5, 33.6, 33.7])
    test.db.update(daily).set({ value: 9000 }).where(and(eq(daily.localDate, before(5)), eq(daily.metric, 'steps'))).run()
    insert('sleep_temperature', 'last', TODAY, 34.6)
    insert('weight', 'last', before(12), 84_000)
    insert('weight', 'last', before(3), 84_000)
    run('old', before(40), 8, 5000)
    run('new', before(2), 8, 7000)

    const days = Array.from({ length: 11 }, (_, i) => before(10 - i))
    const glances = days.map((localDate) => ({
      localDate,
      items: new PersonQuery(test.db, 'p1').glance({
        today: shiftLocalDate(TODAY, 1), nowMs: 0, day: localDate, dayEndMs: Date.parse(`${localDate}T23:59:59.999Z`),
      }).worthNoting,
    }))
    const answer = over(before(10), TODAY)
    expect(answer).toEqual(glances.filter((day) => day.items.length > 0))
    expect(answer.map((day) => day.localDate)).toEqual([before(5), before(3), before(2), TODAY])
  })

  it('takes an excluded workout for none, as the glance does', () => {
    run('old', before(40), 8, 5000)
    run('new', TODAY, 8, 7000)
    expect(over(TODAY, TODAY)).toHaveLength(1)
    seedOverride(test.db, { personId: 'p1', scope: 'session', targetKey: sessionTarget('new') })
    expect(over(TODAY, TODAY)).toEqual([])
  })

  it('refuses a range that runs backwards', () => {
    expect(() => over(TODAY, before(1))).toThrow('is after to')
  })
})
