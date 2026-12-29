import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { sampleTarget, sessionTarget, dayMetricTarget } from '../src/derive/targetKey.ts'
import { ConfigError, OverrideChangedError } from '../src/errors.ts'
import { overrides, sessions, sources } from '../src/db/schema/index.ts'

const OFFSET = 120
const MIDNIGHT_UTC = Date.UTC(2026, 7, 21, 22, 0)
const NINE_AM = MIDNIGHT_UTC + 9 * 3_600_000
const LOCAL_DATE = '2026-08-22'
// Deliberately after 22:00 UTC so the +120 minute offset rolls it into the next UTC day: an
// implementation that read the day off raw UTC instead of the row's own offset would land on
// 2026-08-21 here and fail, where NINE_AM (same UTC and local day) would not have caught it.
const LATE_UTC = Date.UTC(2026, 7, 21, 23, 0)

let test: TestDatabase
let store: OverrideStore
let queue: DeriveQueue

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  test.db.insert(sources).values({
    id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'watch', kind: 'device', createdAtMs: 0,
  }).run()
  insertSample(test.db, {
    personId: 'p1', sourceId: 'watch', metric: 'heart_rate', utcMs: NINE_AM,
    tzOffsetMinutes: OFFSET, value: 210,
  })
  queue = new DeriveQueue(test.db)
  store = new OverrideStore(test.db, queue)
})
afterEach(() => test.cleanup())

const excludeSample = () => store.put({
  personId: 'p1',
  scope: 'sample',
  targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: NINE_AM }),
  action: 'exclude',
  reason: 'strap glitch',
  nowMs: 1,
})

describe('OverrideStore', () => {
  it('stores an override and marks the day it lands on', () => {
    excludeSample()
    expect(store.listFor('p1')).toHaveLength(1)
    expect(queue.claim(10)).toEqual([{ personId: 'p1', localDate: LOCAL_DATE }])
  })

  it('marks the day again when the override is removed, so the original value comes back', () => {
    const id = excludeSample()
    queue.clear(queue.claim(10))
    store.remove({ personId: 'p1', id, nowMs: 2 })
    expect(store.listFor('p1')).toEqual([])
    expect(queue.claim(10)).toEqual([{ personId: 'p1', localDate: LOCAL_DATE }])
  })

  it('reads the day off the sample own offset, not off a guess', () => {
    // LATE_UTC falls after 22:00 UTC, so the +120 minute offset rolls it into the next UTC day.
    // Recomputing the day from the person timezone instead of the row's own offset is how a
    // night lands on the wrong side of a daylight saving change, and it would also fail here.
    insertSample(test.db, {
      personId: 'p1', sourceId: 'watch', metric: 'steps', utcMs: LATE_UTC,
      tzOffsetMinutes: OFFSET,
    })
    store.put({
      personId: 'p1', scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'steps', utcMs: LATE_UTC }),
      action: 'exclude', reason: 'test', nowMs: 1,
    })
    expect(queue.claim(10)[0]?.localDate).toBe(LOCAL_DATE)
  })

  it('marks nothing when the targeted sample has not been synced yet', () => {
    // Not an error: the override can be written before a backfill reaches that day, and the sync
    // that writes the sample marks the day dirty on its own.
    store.put({
      personId: 'p1', scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'steps', utcMs: 5 }),
      action: 'exclude', reason: 'not here yet', nowMs: 1,
    })
    expect(queue.size()).toBe(0)
  })

  it('marks the session own local date', () => {
    test.db.insert(sessions).values({
      id: 'sess-1', personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: 'x',
      startMs: MIDNIGHT_UTC, startOffsetMinutes: OFFSET, endMs: NINE_AM, endOffsetMinutes: OFFSET,
      localDate: LOCAL_DATE, attrs: '{}', rawPayloadId: null,
    }).run()
    store.put({
      personId: 'p1', scope: 'session', targetKey: sessionTarget('sess-1'),
      action: 'exclude', reason: 'not asleep', nowMs: 1,
    })
    expect(queue.claim(10)).toEqual([{ personId: 'p1', localDate: LOCAL_DATE }])
  })

  it("marks the workout's day when a heart rate reading before midnight is excluded", () => {
    const reading = Date.UTC(2026, 7, 18, 21, 45)
    test.db.insert(sessions).values({
      id: 'run', personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: 'run',
      startMs: Date.UTC(2026, 7, 18, 21, 30), startOffsetMinutes: OFFSET,
      endMs: Date.UTC(2026, 7, 18, 22, 30), endOffsetMinutes: OFFSET,
      localDate: '2026-08-19', attrs: '{}',
    }).run()
    insertSample(test.db, {
      personId: 'p1', sourceId: 'watch', metric: 'heart_rate', utcMs: reading,
      tzOffsetMinutes: OFFSET, value: 150,
    })
    store.put({
      personId: 'p1', scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: reading }),
      action: 'exclude', reason: 'strap glitch', nowMs: 1,
    })
    expect(queue.claim(10).map((e) => e.localDate).sort()).toEqual(['2026-08-18', '2026-08-19'])
  })

  it('marks the nights either side when a sleep session is excluded', () => {
    test.db.insert(sessions).values({
      id: 'sleep-1', personId: 'p1', sourceId: 'watch', kind: 'sleep', externalId: 'x',
      startMs: MIDNIGHT_UTC, startOffsetMinutes: OFFSET, endMs: NINE_AM, endOffsetMinutes: OFFSET,
      localDate: '2026-08-22', attrs: '{}', rawPayloadId: null,
    }).run()
    store.put({
      personId: 'p1', scope: 'session', targetKey: sessionTarget('sleep-1'),
      action: 'exclude', reason: 'not asleep', nowMs: 1,
    })
    expect(queue.claim(10).map((e) => e.localDate).sort()).toEqual(['2026-08-21', '2026-08-22', '2026-08-23'])
  })

  it('marks the day a day_metric override names, without looking anything up', () => {
    store.put({
      personId: 'p1', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'steps' }),
      action: 'exclude', reason: 'phone in a tumble dryer', nowMs: 1,
    })
    expect(queue.claim(10)).toEqual([{ personId: 'p1', localDate: LOCAL_DATE }])
  })

  // The same resolution #markAffected marks with, which is why the write routes read it here
  // rather than working the day out again: a second copy could disagree with the day marked, and
  // the disagreement would show up as a correction reported against a day nobody derived.
  it('reports the day a target lands on, matching the day it marks', () => {
    test.db.insert(sessions).values({
      id: 'sess-1', personId: 'p1', sourceId: 'watch', kind: 'sleep', externalId: 'x',
      startMs: MIDNIGHT_UTC, startOffsetMinutes: OFFSET, endMs: NINE_AM, endOffsetMinutes: OFFSET,
      localDate: LOCAL_DATE, attrs: '{}', rawPayloadId: null,
    }).run()
    const sample = sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: NINE_AM })
    const reported = store.affectedLocalDate({ personId: 'p1', scope: 'sample', targetKey: sample })
    expect(reported).toBe(LOCAL_DATE)
    expect(store.affectedLocalDate({
      personId: 'p1', scope: 'session', targetKey: sessionTarget('sess-1'),
    })).toBe(LOCAL_DATE)
    expect(store.affectedLocalDate({
      personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'steps' }),
    })).toBe(LOCAL_DATE)
    // The half the name promises: the day reported is the day put marks, compared here rather
    // than left resting on the two calls happening to share a private method today.
    excludeSample()
    expect(queue.claim(10)).toEqual([{ personId: 'p1', localDate: reported }])
    // Nothing marked and nothing to report: the sample is somebody else's, which is the same
    // answer a sample that has not been synced yet gets.
    expect(store.affectedLocalDate({ personId: 'p2', scope: 'sample', targetKey: sample })).toBeNull()
  })

  describe('affectedLocalDates', () => {
    it('lists the nights either side of a sleep session, sorted', () => {
      test.db.insert(sessions).values({
        id: 'sleep-1', personId: 'p1', sourceId: 'watch', kind: 'sleep', externalId: 'x',
        startMs: MIDNIGHT_UTC, startOffsetMinutes: OFFSET, endMs: NINE_AM, endOffsetMinutes: OFFSET,
        localDate: '2026-08-15', attrs: '{}', rawPayloadId: null,
      }).run()
      expect(store.affectedLocalDates({
        personId: 'p1', scope: 'session', targetKey: sessionTarget('sleep-1'),
      })).toEqual(['2026-08-14', '2026-08-15', '2026-08-16'])
    })

    it('adds the workout day a late heart rate reading belongs to', () => {
      const reading = Date.UTC(2026, 7, 14, 21, 50)
      test.db.insert(sessions).values({
        id: 'run', personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: 'run',
        startMs: Date.UTC(2026, 7, 14, 21, 30), startOffsetMinutes: OFFSET,
        endMs: Date.UTC(2026, 7, 14, 22, 30), endOffsetMinutes: OFFSET,
        localDate: '2026-08-15', attrs: '{}',
      }).run()
      insertSample(test.db, {
        personId: 'p1', sourceId: 'watch', metric: 'heart_rate', utcMs: reading,
        tzOffsetMinutes: OFFSET, value: 150,
      })
      expect(store.affectedLocalDates({
        personId: 'p1', scope: 'sample',
        targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: reading }),
      })).toEqual(['2026-08-14', '2026-08-15'])
    })

    it('is empty for a sample that has not been synced', () => {
      expect(store.affectedLocalDates({
        personId: 'p1', scope: 'sample',
        targetKey: sampleTarget({ source: 'watch', metric: 'steps', utcMs: 5 }),
      })).toEqual([])
    })
  })

  // The delete route reads one override by id before removing it, and an id is not a secret.
  it('reads one override by id, and nothing of another person by theirs', () => {
    const id = excludeSample()
    expect(store.get('p1', id)?.reason).toBe('strap glitch')
    expect(store.get('p1', 'no-such-id')).toBeNull()
    expect(store.get('p2', id)).toBeNull()
  })

  it('refuses to correct a whole day, because that number would have no source', () => {
    // A day level corrected value has no source, no aggregate to attach to when the metric
    // declares several, and nothing per source to be inspected against. Rejecting it is better
    // than storing something no derivation would ever apply.
    expect(() => store.put({
      personId: 'p1', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'steps' }),
      action: 'correct', correctedValue: 8000, reason: 'felt like more', nowMs: 1,
    })).toThrow(ConfigError)
  })

  it('refuses a correction with no value, and an exclusion that carries one', () => {
    const base = {
      personId: 'p1' as const, scope: 'sample' as const,
      targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: NINE_AM }),
      reason: 'r', nowMs: 1,
    }
    expect(() => store.put({ ...base, action: 'correct' })).toThrow(ConfigError)
    expect(() => store.put({ ...base, action: 'exclude', correctedValue: 5 })).toThrow(ConfigError)
  })

  it('refuses to correct a session, because one number cannot say which figure it means', () => {
    // A night derives asleep, awake, in bed, three stage totals, efficiency and two times. A
    // single corrected value names none of them, and setting asleep alone would leave the stage
    // totals no longer summing to it. Excluding the session still covers the real case.
    expect(() => store.put({
      personId: 'p1', scope: 'session', targetKey: sessionTarget('sess-1'),
      action: 'correct', correctedValue: 420, reason: 'felt shorter', nowMs: 1,
    })).toThrow(ConfigError)
  })

  it('refuses a target key that is not the shape its scope promises', () => {
    expect(() => store.put({
      personId: 'p1', scope: 'sample', targetKey: '{"session":"s"}',
      action: 'exclude', reason: 'r', nowMs: 1,
    })).toThrow(ConfigError)
  })

  describe('on a day of nutrition', () => {
    const DAY = dayMetricTarget({ localDate: LOCAL_DATE, metric: 'nutrition' })
    const put = (action: 'exclude' | 'confirm', o: { targetKey?: string, personId?: string } = {}) => store.put({
      personId: o.personId ?? 'p1', scope: 'day_metric', targetKey: o.targetKey ?? DAY, action, reason: action, nowMs: 1,
    })
    const held = (personId = 'p1') => store.listFor(personId).map((row) => [row.id, row.action])

    it('stores a confirmation and marks the day', () => {
      const id = put('confirm')
      expect(store.get('p1', id)).toEqual({
        id, scope: 'day_metric', targetKey: DAY, action: 'confirm', correctedValue: null, reason: 'confirm',
      })
      expect(queue.claim(10)).toEqual([{ personId: 'p1', localDate: LOCAL_DATE }])
    })

    it.each([
      ['confirm', 'exclude'], ['exclude', 'confirm'], ['exclude', 'exclude'], ['confirm', 'confirm'],
    ] as const)('replaces %s with %s, under a new id', (first, second) => {
      const old = put(first)
      const id = put(second)
      expect(id).not.toBe(old)
      expect(held()).toEqual([[id, second]])
    })

    it('replaces an override whose key was written with other spacing and order', () => {
      put('exclude', { targetKey: `{ "metric": "nutrition", "localDate": "${LOCAL_DATE}" }` })
      const id = put('confirm')
      expect(held()).toEqual([[id, 'confirm']])
    })

    it('leaves the day before, another metric and another person alone', () => {
      seedPerson(test.db, 'p2')
      const kept = [
        put('confirm', { targetKey: dayMetricTarget({ localDate: '2026-08-21', metric: 'nutrition' }) }),
        put('exclude', { targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'protein' }) }),
      ]
      const theirs = put('exclude', { personId: 'p2' })
      const id = put('confirm')
      expect(held().map(([held]) => held).sort()).toEqual([...kept, id].sort())
      expect(held('p2')).toEqual([[theirs, 'exclude']])
    })

    describe('told what it takes the place of', () => {
      const expecting = (replaces: string | null, o: { targetKey?: string, personId?: string } = {}) => () => store.put({
        personId: o.personId ?? 'p1', scope: 'day_metric', targetKey: o.targetKey ?? DAY, action: 'confirm', reason: 'later', nowMs: 2, replaces,
      })

      it('stores where none is expected and none is there, then replaces the one it names', () => {
        const first = expecting(null)()
        const second = expecting(first)()
        expect(held()).toEqual([[second, 'confirm']])
      })

      it('refuses, and writes and marks nothing, when none is expected and one is there', () => {
        const id = put('exclude')
        queue.clear(queue.claim(10))
        expect(expecting(null)).toThrow(OverrideChangedError)
        expect(held()).toEqual([[id, 'exclude']])
        expect(queue.size()).toBe(0)
      })

      it('refuses an id that is gone, whether another took its place or nothing did', () => {
        const gone = put('confirm')
        const id = put('exclude')
        expect(expecting(gone)).toThrow(OverrideChangedError)
        expect(held()).toEqual([[id, 'exclude']])
        store.remove({ personId: 'p1', id, nowMs: 2 })
        expect(expecting(id)).toThrow(OverrideChangedError)
        expect(held()).toEqual([])
      })

      it('sees the same day under a key with other spacing and order', () => {
        const id = put('exclude', { targetKey: `{ "metric": "nutrition", "localDate": "${LOCAL_DATE}" }` })
        expect(expecting(null)).toThrow(OverrideChangedError)
        expect(held()).toEqual([[id, 'exclude']])
        expecting(id)()
        expect(held()).toHaveLength(1)
      })

      it('refuses either id while two spellings of the day are both stored, and drops neither', () => {
        // Rows from before a new override replaced the last, which put cannot make any more.
        const ids = [dayMetricTarget({ localDate: LOCAL_DATE, metric: 'nutrition' }), `{ "metric": "nutrition", "localDate": "${LOCAL_DATE}" }`]
          .map((targetKey, index) => {
            const id = `old-${index}`
            test.db.insert(overrides).values({ id, personId: 'p1', scope: 'day_metric', targetKey, action: 'exclude', reason: 'r', createdAtMs: 1 }).run()
            return id
          })
        for (const replaces of [...ids, null]) expect(expecting(replaces)).toThrow(OverrideChangedError)
        expect(held().map(([id]) => id).sort()).toEqual(ids)
      })

      it('neither counts nor touches what another person stored on that day', () => {
        seedPerson(test.db, 'p2')
        const theirs = put('exclude', { personId: 'p2' })
        expect(expecting(theirs)).toThrow(OverrideChangedError)
        const id = expecting(null)()
        expect(held()).toEqual([[id, 'confirm']])
        expect(held('p2')).toEqual([[theirs, 'exclude']])
      })
    })

    it('keeps the earlier override when the new one cannot be stored', () => {
      const id = put('confirm')
      test.db.$client.exec("CREATE TRIGGER refuse BEFORE INSERT ON overrides BEGIN SELECT RAISE(ABORT, 'refused'); END")
      expect(() => put('exclude')).toThrow('refused')
      expect(held()).toEqual([[id, 'confirm']])
    })
  })

  it.each(['steps', 'protein'])('still refuses a second override on a day of %s', (metric) => {
    const exclude = () => store.put({
      personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric }),
      action: 'exclude', reason: 'r', nowMs: 1,
    })
    const id = exclude()
    expect(exclude).toThrow(OverrideChangedError)
    expect(store.listFor('p1').map((row) => row.id)).toEqual([id])
  })

  it('still refuses a second override on a sample', () => {
    excludeSample()
    expect(excludeSample).toThrow(OverrideChangedError)
  })

  it.each([
    ['a day', { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'steps' }) }],
    ['a sample', { scope: 'sample', targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: NINE_AM }) }],
    ['a session', { scope: 'session', targetKey: sessionTarget('run-1') }],
  ] as const)('says that %s changed when no override was expected on it', (_label, target) => {
    const exclude = (replaces: string | null = null) => store.put({ personId: 'p1', ...target, action: 'exclude', reason: 'r', nowMs: 1, replaces })
    const id = exclude()
    expect(() => exclude()).toThrow(OverrideChangedError)
    // Naming it does not help either: nothing gives way there.
    expect(() => exclude(id)).toThrow(OverrideChangedError)
    expect(store.listFor('p1').map((row) => row.id)).toEqual([id])
  })

  it.each([
    ['another metric', { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'steps' }) }],
    ['one meal', { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'nutrition_lunch' }) }],
    ['a sample', { scope: 'sample', targetKey: sampleTarget({ source: 'watch', metric: 'nutrition', utcMs: NINE_AM }) }],
    ['a session', { scope: 'session', targetKey: sessionTarget('food-1') }],
    ['a value', { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOCAL_DATE, metric: 'nutrition' }), correctedValue: 1850 }],
  ] as const)('refuses a confirmation with %s', (_label, target) => {
    expect(() => store.put({ personId: 'p1', ...target, action: 'confirm', reason: 'r', nowMs: 1 })).toThrow(ConfigError)
    expect(store.listFor('p1')).toEqual([])
  })

  it('refuses to remove another person override, even when the id is known', () => {
    // An override id is not a secret, and master design section 15 gives each account only its
    // own data with no sharing. M3 puts this id on the wire in a delete request, so scoping by
    // personId here is what stands between a guessed or leaked id and a cross-person deletion.
    seedPerson(test.db, 'p2')
    const id = excludeSample()
    queue.clear(queue.claim(10))
    store.remove({ personId: 'p2', id, nowMs: 2 })
    expect(store.listFor('p1')).toHaveLength(1)
    expect(queue.size()).toBe(0)
  })

  describe('a workout marked as strength, or as not', () => {
    const put = (scope: 'session' | 'session_strength', action: 'exclude' | 'correct' | 'confirm', over: { correctedValue?: number, replaces?: string | null } = {}) => store.put({
      personId: 'p1', scope, targetKey: sessionTarget('s1'), action, reason: 'r', nowMs: 1, ...over,
    })

    it('sits beside an exclusion of the same session, and marks no day, since no stored figure reads it', () => {
      test.db.insert(sessions).values({
        id: 's1', personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: 'e1', startMs: NINE_AM, startOffsetMinutes: OFFSET,
        endMs: NINE_AM + 1, endOffsetMinutes: OFFSET, localDate: LOCAL_DATE, attrs: '{"exerciseType":"WORKOUT"}', rawPayloadId: null,
      }).run()
      put('session_strength', 'confirm')
      expect(queue.size()).toBe(0)
      put('session', 'exclude')
      expect(store.listNamed('p1').map((o) => [o.scope, o.session?.exerciseType]).sort()).toEqual([
        ['session', 'WORKOUT'], ['session_strength', 'WORKOUT'],
      ])
    })

    it('is one of the two answers, without a value, and never both', () => {
      expect(() => put('session_strength', 'correct', { correctedValue: 1 })).toThrow(ConfigError)
      expect(() => put('session_strength', 'confirm', { correctedValue: 1 })).toThrow(ConfigError)
      expect(() => put('session_strength', 'exclude', { correctedValue: 1 })).toThrow(ConfigError)
      put('session_strength', 'exclude')
      expect(() => put('session_strength', 'exclude')).toThrow(OverrideChangedError)
      expect(() => put('session_strength', 'confirm')).toThrow(OverrideChangedError)
      expect(store.listFor('p1').map((o) => o.action)).toEqual(['exclude'])
      expect(queue.size()).toBe(0)
    })

    it('gives way to the other answer for a caller that names it, and for no other', () => {
      const first = put('session_strength', 'confirm', { replaces: null })
      expect(() => put('session_strength', 'exclude', { replaces: null })).toThrow(OverrideChangedError)
      expect(() => put('session_strength', 'exclude', { replaces: 'another' })).toThrow(OverrideChangedError)
      const second = put('session_strength', 'exclude', { replaces: first })
      expect(store.listFor('p1').map((o) => [o.id, o.action])).toEqual([[second, 'exclude']])
    })
  })
})
