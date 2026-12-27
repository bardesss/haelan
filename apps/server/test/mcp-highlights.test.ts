import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConfigError, createTestDatabase, DERIVATION_VERSION, METRICS, PersonQuery, schema, seedPerson, shiftLocalDate,
} from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { CATALOGUE } from '../src/mcp/catalogue.ts'
import { insertSession } from './mcp-fixtures.ts'

const TODAY = '2026-08-20'
const WATCH = 'Robin\'s own watch'
const before = (days: number) => shiftLocalDate(TODAY, -days)

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'robin')
  test.db.insert(schema.sources).values({
    id: 'watch', personId: 'robin', externalId: 'watch', displayName: WATCH, kind: 'device', createdAtMs: 0,
  }).run()
})
afterEach(() => test.cleanup())

type Mark = { localDate: string, value: number }
interface Records {
  days: (Mark & { metric: string, unit: string, before: Mark | null, clear: boolean, isNew: boolean, since: string, ofDays: number })[]
  workouts: (Mark & { category: string, kind: string, unit: string, sessionId: string, before: Mark | null, clear: boolean, isNew: boolean })[]
  milestones: Record<string, unknown>[]
}
interface Noted { days: { localDate: string, items: Record<string, unknown>[] }[] }

const run = <T>(name: string, args: Record<string, unknown>): T => {
  const tool = CATALOGUE.find((t) => t.name === name)
  if (tool === undefined) throw new Error(`no tool named ${name}`)
  return tool.run(new PersonQuery(test.db, 'robin'), args) as T
}
const records = (today = TODAY) => run<Records>('get_records', { today })
const noted = (from: string, to = TODAY) => run<Noted>('worth_noting', { from, to })

function insert(metric: string, localDate: string, value: number, agg = 'sum', source = 'merged') {
  test.db.insert(schema.daily).values({
    personId: 'robin', localDate, metric, agg, source, value, coverage: 1,
    sourceMix: source === 'merged' ? JSON.stringify([{ source: 'watch' }]) : null, derivationVersion: DERIVATION_VERSION,
  }).run()
}

/** An hour-long workout, plus `extraSeconds`, with a distance and a climb. */
function workout(id: string, localDate: string, exerciseType: string, meters: number, extraSeconds = 0, hour = 8) {
  const start = Date.parse(`${localDate}T00:00:00Z`) + hour * 3_600_000
  insertSession(test.db, id, 'robin', 'watch', 'exercise', start, start + (3600 + extraSeconds) * 1000, localDate, {
    exerciseType,
    metricsSummary: { distanceMillimeters: meters * 1000, elevationGainMillimeters: meters * 10 },
    splits: [{ splitType: 'DISTANCE', activeDuration: `${400 - extraSeconds}s`, metricsSummary: { distanceMillimeters: 1_000_000 } }],
  })
}

/** 60 days of the five day records, the last day the best, and two workouts of each category that keeps records. */
function seedRecords() {
  for (const metric of ['steps', 'distance', 'floors', 'active_energy', 'total_calories']) {
    const usual = metric === 'distance' ? 5_000_400 : 100
    for (let i = 60; i >= 1; i -= 1) insert(metric, before(i), usual)
    insert(metric, TODAY, usual * 2)
  }
  // Two hours apart, because workouts that overlap are read as one. Ids as long as real ones.
  for (const [i, type] of ['RUNNING', 'BIKING', 'WALKING', 'SWIMMING', 'WEIGHTLIFTING', 'HIIT', 'YOGA'].entries()) {
    workout(`old-${type}`.padEnd(32, '0'), before(50), type, 5000, 0, 2 + 2 * i)
    workout(`new-${type}`.padEnd(32, '0'), before(1), type, 6000, 60, 2 + 2 * i)
  }
}

describe('get_records', () => {
  it('answers a day record with what it beat, in the metric\'s own unit', () => {
    seedRecords()
    const { days } = records()
    expect(days.map((day) => day.metric)).toEqual(['steps', 'distance', 'floors', 'active_energy', 'total_calories'])
    for (const day of days) expect(day.unit, day.metric).toBe(METRICS[day.metric]!.unit)
    expect(days[0]).toEqual({
      metric: 'steps', unit: 'count', value: 200, localDate: TODAY, before: { localDate: before(60), value: 100 },
      clear: true, isNew: true, since: before(60), ofDays: 61,
    })
  })

  // 6 km is 6,000,000 for a day and 6,000 for a workout: the unit is what keeps an agent from being off a thousandfold.
  it('names the unit each workout record is in, which for a distance is not a day\'s', () => {
    seedRecords()
    const { days, workouts } = records()
    const ofRun = Object.fromEntries(workouts.filter((w) => w.category === 'run').map((w) => [w.kind, [w.value, w.unit]]))
    expect(ofRun).toMatchObject({
      longest: [3_660_000, 'milliseconds'], furthest: [6000, 'meters'], 'most-climb': [60, 'meters'], 'fastest-1k': [340, 'seconds'],
    })
    expect(days.find((day) => day.metric === 'distance')).toMatchObject({ value: 10_001_000, unit: 'millimeters' })
  })

  it('answers every record of the Records page, with its own values', () => {
    seedRecords()
    const page = new PersonQuery(test.db, 'robin').allTime({ today: TODAY })
    const { workouts } = records()
    expect(workouts.map(({ category, kind, value, localDate, sessionId, clear, isNew }) => ({ category, kind, value, localDate, sessionId, clear, isNew })))
      .toEqual(page.sessionRecords.map(({ category, kind, value, localDate, sessionId, clear, isNew }) => ({ category, kind, value, localDate, sessionId, clear, isNew })))
    expect(workouts[0]!.before).toEqual({ localDate: before(50), value: 3_600_000 })
  })

  it('says a first value beat nothing, and is neither clear nor new', () => {
    insert('steps', TODAY, 9000)
    expect(records().days).toEqual([expect.objectContaining({ value: 9000, before: null, clear: false, isNew: false, ofDays: 1 })])
  })

  it('answers the Records page\'s own milestones', () => {
    for (let i = 9; i >= 0; i -= 1) insert('steps', before(i), 200_000)
    workout('only', before(4), 'RUNNING', 5000)
    expect(records().milestones).toEqual([
      { kind: 'count', metric: 'steps', count: 1_000_000, localDate: before(5) },
      { kind: 'first', metric: 'exercise', localDate: before(4) },
      { kind: 'count', metric: 'steps', count: 2_000_000, localDate: TODAY },
      { kind: 'run', days: 10, localDate: TODAY },
    ])
  })

  it('leaves out what is only for drawing, and stays under 6,000 characters before many milestones', () => {
    seedRecords()
    const answer = records()
    expect(answer.days).toHaveLength(5)
    expect(answer.workouts).toHaveLength(15)
    // Two more, as routes give a run its 5 and 10 km.
    answer.workouts.push(...answer.workouts.slice(0, 2))
    const json = JSON.stringify(answer)
    for (const field of ['bars', 'history', 'top', 'yearBest', 'almost', 'tier']) expect(json).not.toContain(`"${field}"`)
    expect(json.length).toBeLessThan(6000)
  })

  it('answers empty lists for somebody without data', () => {
    expect(records()).toEqual({ days: [], workouts: [], milestones: [] })
  })
})

describe('worth_noting', () => {
  const nothing = {
    metric: null, category: null, record: null, unit: null, standing: null, direction: null, gapDays: null, more: null,
  }

  it('answers each kind of item in one shape, with its unit', () => {
    for (let i = 60; i >= 1; i -= 1) {
      insert('steps', before(i), 8000)
      insert('daily_spo2', before(i), 96 + (i % 3) * 0.2, 'last')
      insert('sleep_temperature', before(i), 33.5 + (i % 3) * 0.1, 'last')
    }
    insert('weight', before(9), 84_000, 'last')
    insert('weight', TODAY, 84_000, 'last')
    insert('steps', TODAY, 9000)
    insert('daily_spo2', TODAY, 93.96, 'last')
    insert('sleep_temperature', TODAY, 34.62, 'last')
    expect(noted(TODAY).days).toEqual([{
      localDate: TODAY,
      items: [
        // Rounded as the dashboard rounds it.
        { ...nothing, kind: 'vital', metric: 'daily_spo2', value: 94, unit: 'percent', standing: 'below' },
        { ...nothing, kind: 'vital', metric: 'sleep_temperature', value: 34.6, unit: 'celsius', standing: 'above' },
        { ...nothing, kind: 'record', metric: 'steps', value: 9000, unit: 'count', more: 0 },
        { ...nothing, kind: 'weight', metric: 'weight', value: 84_000, unit: 'grams', gapDays: 9 },
      ],
    }])
  })

  it('says which way the weight turned, without a gap', () => {
    // Level for two months, then 200 g lower at every weigh-in.
    for (let i = 80; i > 20; i -= 1) insert('weight', before(i), 84_000 + (i % 2 === 0 ? 300 : -300), 'last')
    for (let i = 20; i >= 10; i -= 1) insert('weight', before(i), 84_000 - (21 - i) * 200, 'last')
    expect(noted(before(20)).days.flatMap((day) => day.items)).toEqual([
      expect.objectContaining({ kind: 'weight', direction: 'down', gapDays: null, unit: 'grams' }),
    ])
  })

  it('names a workout\'s largest record and counts the others of that day', () => {
    workout('old', before(50), 'RUNNING', 5000)
    workout('new', before(2), 'RUNNING', 9000, 60)
    // The climb gained as much, the longest and the fastest kilometre less.
    expect(noted(before(10)).days).toEqual([
      { localDate: before(2), items: [{ ...nothing, kind: 'record', category: 'run', record: 'furthest', value: 9000, unit: 'meters', more: 3 }] },
    ])
  })

  it('gives a distance in metres for a workout and in millimetres for a day', () => {
    workout('old', before(50), 'RUNNING', 5000)
    workout('new', before(2), 'RUNNING', 9000)
    insert('distance', before(50), 5_000_000)
    insert('distance', TODAY, 9_000_000)
    expect(noted(before(10)).days).toEqual([
      { localDate: before(2), items: [expect.objectContaining({ kind: 'record', metric: null, category: 'run', record: 'furthest', value: 9000, unit: 'meters' })] },
      { localDate: TODAY, items: [expect.objectContaining({ kind: 'record', metric: 'distance', category: null, record: null, value: 9_000_000, unit: 'millimeters' })] },
    ])
  })

  it('reads 92 days and refuses 93', () => {
    expect(noted(before(91)).days).toEqual([])
    expect(() => noted(before(92))).toThrow(ConfigError)
    expect(() => noted(before(92))).toThrow('worth_noting reads at most 92 days')
    expect(() => noted(TODAY, before(1))).toThrow('is after to')
  })
})

it('names no source in either answer', () => {
  seedRecords()
  const json = JSON.stringify([records(), noted(before(60))])
  expect(json).not.toContain(WATCH)
  expect(json.toLowerCase()).not.toContain('source')
})
