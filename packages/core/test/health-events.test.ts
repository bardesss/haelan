import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { overrides, sources } from '../src/db/schema/index.ts'
import { dayMetricTarget, sampleTarget } from '../src/derive/targetKey.ts'
import type { OverrideScope } from '../src/derive/targetKey.ts'
import { ConfigError } from '../src/errors.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { ObservationStore } from '../src/store/observations.ts'
import type { ObservationRow } from '../src/store/observations.ts'

// Synthetic events only, stored as mapObservations and mapSamples store them.
const OFFSET = 120
const MINUTE = 60_000
/** The instant of a local wall clock time at the seeds' offset. */
const at = (localDate: string, time: string) => Date.parse(`${localDate}T${time}:00Z`) - OFFSET * MINUTE

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  for (const personId of ['p1', 'p2']) seedPerson(test.db, personId)
  for (const [id, personId] of [['a', 'p1'], ['b', 'p1'], ['theirs', 'p2']] as const) {
    test.db.insert(sources).values({ id, personId, externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
})
afterEach(() => test.cleanup())

const q = () => new PersonQuery(test.db, 'p1')
const AUGUST = { from: '2026-08-01', to: '2026-08-31' }

function observe(id: string, kind: string, localDate: string, time: string, o: Partial<ObservationRow> = {}): void {
  const startedAtMs = at(localDate, time)
  new ObservationStore(test.db).writeMany([{
    id, personId: 'p1', sourceId: 'a', kind, startedAtMs, startedAtOffsetMinutes: OFFSET,
    endedAtMs: startedAtMs + MINUTE, endedAtOffsetMinutes: OFFSET, localDate, value: null, rawPayloadId: null, ...o,
  }])
}
const ecg = (id: string, localDate: string, time: string, o: Partial<ObservationRow> = {}) =>
  observe(id, 'ecg_classification', localDate, time, { value: 'NORMAL_SINUS_RHYTHM', ...o })
const alert = (id: string, localDate: string, time: string, o: Partial<ObservationRow> = {}) =>
  observe(id, 'irregular_rhythm', localDate, time, o)
const rate = (localDate: string, time: string, value: number | null, o: { personId?: string, sourceId?: string, metric?: string, agg?: 'mean' } = {}) =>
  insertSample(test.db, { personId: 'p1', sourceId: 'a', metric: 'ecg_heart_rate', utcMs: at(localDate, time), value, ...o })
function override(scope: OverrideScope, targetKey: string, action: 'exclude' | 'correct', correctedValue: number | null = null): void {
  test.db.insert(overrides).values({ id: 'o1', personId: 'p1', scope, targetKey, action, correctedValue, reason: 'test', createdAtMs: 0 }).run()
}

describe('PersonQuery.healthEvents', () => {
  it('answers ECG results and rhythm alerts newest first, with nothing beyond the interface', () => {
    ecg('e1', '2026-08-03', '09:00')
    alert('r1', '2026-08-20', '03:00', { endedAtMs: at('2026-08-20', '05:30'), endedAtOffsetMinutes: 60 })
    ecg('e2', '2026-08-12', '21:15', { value: 'ATRIAL_FIBRILLATION' })
    rate('2026-08-12', '21:15', 88.4)
    expect(q().healthEvents(AUGUST)).toEqual([
      {
        id: 'r1', kind: 'irregular_rhythm', localDate: '2026-08-20', startedAtMs: at('2026-08-20', '03:00'), startedAtOffsetMinutes: OFFSET,
        endedAtMs: at('2026-08-20', '05:30'), endedAtOffsetMinutes: 60, result: null, heartRateBpm: null,
      },
      {
        id: 'e2', kind: 'ecg', localDate: '2026-08-12', startedAtMs: at('2026-08-12', '21:15'), startedAtOffsetMinutes: OFFSET,
        endedAtMs: at('2026-08-12', '21:16'), endedAtOffsetMinutes: OFFSET, result: 'ATRIAL_FIBRILLATION', heartRateBpm: 88.4,
      },
      {
        id: 'e1', kind: 'ecg', localDate: '2026-08-03', startedAtMs: at('2026-08-03', '09:00'), startedAtOffsetMinutes: OFFSET,
        endedAtMs: at('2026-08-03', '09:01'), endedAtOffsetMinutes: OFFSET, result: 'NORMAL_SINUS_RHYTHM', heartRateBpm: null,
      },
    ])
  })

  it('answers an ECG stored without a result, its rate with it', () => {
    ecg('e1', '2026-08-12', '09:00', { value: null })
    rate('2026-08-12', '09:00', 72)
    expect(q().healthEvents(AUGUST)).toMatchObject([{ id: 'e1', kind: 'ecg', result: null, heartRateBpm: 72 }])
  })

  it('never answers a mood, a symptom, an ovulation test or a period', () => {
    for (const kind of ['mood', 'symptom', 'ovulation_test', 'menstrual_period']) observe(kind, kind, '2026-08-12', '09:00', { value: 'X' })
    expect(q().healthEvents(AUGUST)).toEqual([])
    ecg('e1', '2026-08-12', '09:00')
    expect(q().healthEvents(AUGUST).map((e) => e.id)).toEqual(['e1'])
  })

  it('takes an ECG rate only from the same person, source and start, raw', () => {
    ecg('e1', '2026-08-12', '09:00')
    rate('2026-08-12', '09:00', 61, { sourceId: 'b' })
    rate('2026-08-12', '09:00', 62, { personId: 'p2' })
    rate('2026-08-12', '09:01', 63)
    rate('2026-08-12', '09:00', 64, { metric: 'heart_rate' })
    rate('2026-08-12', '09:00', 65, { agg: 'mean' })
    expect(q().healthEvents(AUGUST).map((e) => e.heartRateBpm)).toEqual([null])
    rate('2026-08-12', '09:00', 66)
    expect(q().healthEvents(AUGUST).map((e) => e.heartRateBpm)).toEqual([66])
  })

  it('gives an alert no rate, even one that starts with an ECG', () => {
    ecg('e1', '2026-08-12', '09:00')
    alert('r1', '2026-08-12', '09:00')
    rate('2026-08-12', '09:00', 66)
    expect(q().healthEvents(AUGUST).map((e) => [e.id, e.heartRateBpm])).toEqual([['e1', 66], ['r1', null]])
  })

  it('includes the first and last day by the stored local date, and not the days either side', () => {
    ecg('before', '2026-07-31', '23:59')
    // 22:30 UTC on 31 July, already 1 August where it was taken.
    ecg('first', '2026-08-01', '00:30')
    alert('last', '2026-08-31', '23:59')
    alert('after', '2026-09-01', '00:01')
    expect(q().healthEvents(AUGUST).map((e) => e.id)).toEqual(['last', 'first'])
  })

  it('narrows to a chosen source', () => {
    ecg('e1', '2026-08-12', '09:00')
    alert('r1', '2026-08-13', '09:00', { sourceId: 'b' })
    expect(q().healthEvents(AUGUST).map((e) => e.id)).toEqual(['r1', 'e1'])
    expect(q().healthEvents({ ...AUGUST, source: 'b' }).map((e) => e.id)).toEqual(['r1'])
  })

  it('orders events that start together by id, whichever was stored first', () => {
    ecg('m', '2026-08-12', '09:00')
    ecg('z', '2026-08-12', '09:00', { sourceId: 'b' })
    alert('c', '2026-08-12', '09:00')
    expect(q().healthEvents(AUGUST).map((e) => e.id)).toEqual(['c', 'm', 'z'])
  })

  // Half past midnight on 1 September in Amsterdam, then 20:00 on 31 August in New York, an hour and a half later.
  it('orders by the local day first, so travel west over a month boundary leaves each month in one run', () => {
    ecg('july', '2026-07-31', '09:00')
    ecg('amsterdam', '2026-09-01', '00:30')
    const startedAtMs = Date.parse('2026-09-01T00:00:00Z')
    ecg('new-york', '2026-08-31', '20:00', { startedAtMs, startedAtOffsetMinutes: -240, endedAtMs: startedAtMs + MINUTE, endedAtOffsetMinutes: -240 })
    expect(startedAtMs).toBeGreaterThan(at('2026-09-01', '00:30'))
    expect(q().healthEvents({ from: '2026-07-01', to: '2026-09-30' }).map((e) => [e.id, e.localDate])).toEqual([
      ['amsterdam', '2026-09-01'], ['new-york', '2026-08-31'], ['july', '2026-07-31'],
    ])
  })

  it('answers only its own person', () => {
    ecg('p2-ecg', '2026-08-12', '09:00', { personId: 'p2', sourceId: 'theirs' })
    alert('p2-alert', '2026-08-13', '09:00', { personId: 'p2', sourceId: 'theirs' })
    expect(q().healthEvents(AUGUST)).toEqual([])
    expect(new PersonQuery(test.db, 'p2').healthEvents(AUGUST).map((e) => e.id)).toEqual(['p2-alert', 'p2-ecg'])
  })

  it('drops a rate the person excluded and shows one they corrected, keeping the ECG', () => {
    ecg('e1', '2026-08-12', '09:00')
    rate('2026-08-12', '09:00', 210)
    const target = sampleTarget({ source: 'a', metric: 'ecg_heart_rate', utcMs: at('2026-08-12', '09:00') })
    override('sample', target, 'exclude')
    expect(q().healthEvents(AUGUST)).toMatchObject([{ id: 'e1', result: 'NORMAL_SINUS_RHYTHM', heartRateBpm: null }])
    test.db.delete(overrides).run()
    override('sample', target, 'correct', 70)
    expect(q().healthEvents(AUGUST)).toMatchObject([{ id: 'e1', heartRateBpm: 70 }])
    test.db.delete(overrides).run()
    // Throwing out the day's figure does not touch the reading itself.
    override('day_metric', dayMetricTarget({ localDate: '2026-08-12', metric: 'ecg_heart_rate' }), 'exclude')
    expect(q().healthEvents(AUGUST)).toMatchObject([{ id: 'e1', heartRateBpm: 210 }])
  })

  it('refuses a malformed or reversed range and a source the person does not have', () => {
    expect(() => q().healthEvents({ from: '2026-02-30', to: '2026-03-01' })).toThrow(ConfigError)
    expect(() => q().healthEvents({ from: '2026-08-31', to: '2026-08-01' })).toThrow(ConfigError)
    expect(() => q().healthEvents({ ...AUGUST, source: 'theirs' })).toThrow(ConfigError)
  })
})

describe('the events in readHealthPeriod', () => {
  const page = (o: { anchor?: string, today?: string, source?: string } = {}) =>
    q().healthPeriod({ range: 'month', anchor: '2026-08-15', today: '2026-09-20', ...o })

  it('sends the period its own events and nothing from the months either side', () => {
    ecg('july', '2026-07-31', '09:00')
    ecg('first', '2026-08-01', '09:00')
    alert('last', '2026-08-31', '09:00', { sourceId: 'b' })
    ecg('september', '2026-09-01', '09:00')
    expect(page().events.map((e) => e.id)).toEqual(['last', 'first'])
    expect(page({ source: 'a' }).events.map((e) => e.id)).toEqual(['first'])
  })

  it('stops a running period at today', () => {
    ecg('today', '2026-08-20', '09:00')
    ecg('tomorrow', '2026-08-21', '09:00')
    expect(page({ today: '2026-08-20' }).events.map((e) => e.id)).toEqual(['today'])
  })

  it('leaves every other part of the read as it was', () => {
    const { events: none, ...without } = page()
    ecg('e1', '2026-08-12', '09:00', { value: 'ATRIAL_FIBRILLATION' })
    alert('r1', '2026-08-12', '10:00')
    rate('2026-08-12', '09:00', 140)
    const { events, ...rest } = page()
    expect([none.length, events.length]).toEqual([0, 2])
    expect(rest).toEqual(without)
  })
})
