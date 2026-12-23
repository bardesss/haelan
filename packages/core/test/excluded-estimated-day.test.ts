import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, sources } from '../src/db/schema/index.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { dayMetricTarget, sampleTarget } from '../src/derive/targetKey.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { PersonQuery } from '../src/query/personQuery.ts'

// A day_metric exclusion of the daily name also holds back the intraday average that stands in for
// it. Readings go through a real derive, so the average is the one a household's own days carry.
const DAY = '2026-08-12'
const NEXT = '2026-08-13'
const RANGE = { from: DAY, to: NEXT }

let test: TestDatabase
let store: OverrideStore
let queue: DeriveQueue
let drain: () => void

beforeEach(() => {
  test = createTestDatabase()
  for (const personId of ['p1', 'p2']) seedPerson(test.db, personId)
  for (const id of ['phone', 'watch']) {
    test.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
  queue = new DeriveQueue(test.db)
  const priority = new SourcePriorityStore(test.db, queue)
  const settings = new SettingsStore(test.db)
  store = new OverrideStore(test.db, queue)
  settings.put({ baseUrl: 'http://localhost:4235', consentPath: 'localhost', nowMs: 1 })
  drain = () => { runDerive({ db: test.db, queue, priority, overrides: store, settings, nowMs: 1 }) }
})
afterEach(() => test.cleanup())

const at = (localDate: string, hour: number) => Date.parse(`${localDate}T0${hour}:00:00Z`)

function reading(metric: string, localDate: string, hour: number, value: number, sourceId = 'phone') {
  insertSample(test.db, { personId: 'p1', sourceId, metric, utcMs: at(localDate, hour), tzOffsetMinutes: 120, agg: 'raw', value })
  queue.markDirty({ personId: 'p1', localDate, nowMs: 1 })
}

function summary(metric: string, localDate: string, value: number) {
  test.db.insert(daily).values({
    personId: 'p1', localDate, metric, agg: 'last', source: 'provider', value, coverage: null,
    sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

function excludeDay(metric: string, localDate = DAY, personId = 'p1'): string {
  const id = store.put({ personId, scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action: 'exclude', reason: 'test', nowMs: 2 })
  drain()
  return id
}

const read = (metric: string, source?: string) => new PersonQuery(test.db, 'p1')
  .series({ metric, agg: 'last', ...RANGE, source }).points.map((p) => [p.localDate, p.value, p.filled])

describe.each([['daily_hrv', 'hrv'], ['daily_spo2', 'spo2']])('an excluded %s day', (metric, intraday) => {
  beforeEach(() => {
    for (const day of [DAY, NEXT]) {
      reading(intraday, day, 1, 90)
      reading(intraday, day, 2, 94)
    }
    drain()
  })

  it('stays empty when the day was estimated, and comes back when the exclusion is undone', () => {
    expect(read(metric)).toEqual([[DAY, 92, true], [NEXT, 92, true]])
    const id = excludeDay(metric)
    expect(read(metric)).toEqual([[NEXT, 92, true]])
    store.remove({ personId: 'p1', id, nowMs: 3 })
    drain()
    expect(read(metric)).toEqual([[DAY, 92, true], [NEXT, 92, true]])
  })

  it('stays empty when the device had a summary, and comes back as that summary', () => {
    summary(metric, DAY, 97)
    expect(read(metric)).toEqual([[DAY, 97, false], [NEXT, 92, true]])
    const id = excludeDay(metric)
    expect(read(metric)).toEqual([[NEXT, 92, true]])
    store.remove({ personId: 'p1', id, nowMs: 3 })
    drain()
    expect(read(metric)).toEqual([[DAY, 97, false], [NEXT, 92, true]])
  })

  it('stays empty when one of its readings was corrected', () => {
    store.put({ personId: 'p1', scope: 'sample', targetKey: sampleTarget({ source: 'phone', metric: intraday, utcMs: at(DAY, 2) }), action: 'correct', correctedValue: 92, reason: 'test', nowMs: 2 })
    drain()
    expect(read(metric)[0]).toEqual([DAY, 91, true])
    excludeDay(metric)
    expect(read(metric)).toEqual([[NEXT, 92, true]])
  })

  it('stays empty when one source is read', () => {
    excludeDay(metric)
    for (const source of ['phone', 'merged']) expect(read(metric, source)).toEqual([[NEXT, 92, true]])
  })

  it('leaves the intraday readings alone: only the day figure was excluded', () => {
    excludeDay(metric)
    const points = new PersonQuery(test.db, 'p1').series({ metric: intraday, agg: 'mean', ...RANGE }).points
    expect(points.map((p) => [p.localDate, p.value])).toEqual([[DAY, 92], [NEXT, 92]])
  })
})

describe('what does not empty the day', () => {
  beforeEach(() => {
    for (const day of [DAY, NEXT]) {
      reading('hrv', day, 1, 40)
      reading('hrv', day, 2, 50)
    }
    drain()
  })

  it('an excluded reading: the average of the others stands in', () => {
    store.put({ personId: 'p1', scope: 'sample', targetKey: sampleTarget({ source: 'phone', metric: 'hrv', utcMs: at(DAY, 2) }), action: 'exclude', reason: 'test', nowMs: 2 })
    drain()
    expect(read('daily_hrv')).toEqual([[DAY, 40, true], [NEXT, 45, true]])
  })

  it('the readings of one source excluded: the other source answers the day', () => {
    reading('hrv', DAY, 5, 60, 'watch')
    drain()
    for (const hour of [1, 2]) {
      store.put({ personId: 'p1', scope: 'sample', targetKey: sampleTarget({ source: 'phone', metric: 'hrv', utcMs: at(DAY, hour) }), action: 'exclude', reason: 'test', nowMs: 2 })
    }
    drain()
    expect(read('daily_hrv')).toEqual([[DAY, 60, true], [NEXT, 45, true]])
  })

  it('another metric, another day or another person excluded', () => {
    excludeDay('daily_spo2')
    excludeDay('resting_heart_rate')
    excludeDay('daily_hrv', '2026-08-20')
    excludeDay('daily_hrv', DAY, 'p2')
    expect(read('daily_hrv')).toEqual([[DAY, 45, true], [NEXT, 45, true]])
  })
})

describe('the baseline', () => {
  it('counts no excluded day', () => {
    for (const day of [DAY, NEXT]) reading('hrv', day, 1, 40)
    drain()
    const n = () => new PersonQuery(test.db, 'p1').baseline({ metric: 'daily_hrv', agg: 'last', on: '2026-08-14' })?.n
    expect(n()).toBe(2)
    excludeDay('daily_hrv')
    expect(n()).toBe(1)
  })
})
