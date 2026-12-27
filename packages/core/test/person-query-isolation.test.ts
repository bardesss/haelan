import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { daily, sessions, sources } from '../src/db/schema/index.ts'
import type { SessionKind } from '../src/db/schema/index.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { NoteStore } from '../src/store/notes.ts'
import { EventStore } from '../src/store/events.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'

let test: TestDatabase
let alice: PersonQuery
let bart: PersonQuery

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'alice')
  seedPerson(test.db, 'bart')
  alice = new PersonQuery(test.db, 'alice')
  bart = new PersonQuery(test.db, 'bart')

  // The same metric, the same aggregate, the same days, different numbers. Anything that
  // crossed between them would be visible rather than plausible.
  for (let day = 1; day <= 28; day += 1) {
    const localDate = `2026-08-${String(day).padStart(2, '0')}`
    for (const [personId, value] of [['alice', 1000], ['bart', 9000]] as const) {
      test.db.insert(daily).values({
        personId, localDate, metric: 'steps', agg: 'sum', source: 'merged',
        value, coverage: 0.9, sourceMix: null, derivationVersion: DERIVATION_VERSION,
      }).run()
    }
  }
})
afterEach(() => test.cleanup())

describe('PersonQuery isolation', () => {
  it('reads only its own person series', () => {
    const { points } = alice.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-28' })
    expect(points).toHaveLength(28)
    expect(points.every((p) => p.value === 1000)).toBe(true)
  })

  it('builds a baseline only from its own person', () => {
    // Both people have 28 days. A query that leaked would find 56 and a centre of 5000.
    const baseline = alice.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-29' })
    expect(baseline?.n).toBe(28)
    expect(baseline?.center).toBeCloseTo(1000, 10)
  })

  it('compares only its own person periods', () => {
    const insight = bart.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-15', to: '2026-08-21' })
    expect(insight.current).toBeCloseTo(9000, 10)
    expect(insight.previous).toBeCloseTo(9000, 10)
    expect(insight.currentDays).toBe(7)
  })

  it('never reads another person through a chosen period or a year earlier', () => {
    // Only alice has these days, so anything bart is told about them came from her.
    const alone = (month: string, days: number) => {
      for (let day = 1; day <= days; day += 1) {
        test.db.insert(daily).values({
          personId: 'alice', localDate: `${month}-${String(day).padStart(2, '0')}`, metric: 'steps', agg: 'sum', source: 'merged',
          value: 1000, coverage: 0.9, sourceMix: null, derivationVersion: DERIVATION_VERSION,
        }).run()
      }
    }
    alone('2025-08', 28)
    alone('2026-05', 7)
    const week = { metric: 'steps', agg: 'sum', from: '2026-08-15', to: '2026-08-21' }
    for (const against of [{ kind: 'year_earlier' }, { kind: 'chosen', from: '2026-05-01', to: '2026-05-07' }] as const) {
      expect(bart.comparePeriods({ ...week, against })).toMatchObject({ currentDays: 7, previousDays: 0, previousCoverage: null, suppressed: true })
      expect(bart.compare({ ...week, against })).toMatchObject({ days: [7, 0], now: null, before: null, delta: null })
      expect(alice.comparePeriods({ ...week, against })).toMatchObject({ previousDays: 7, previous: 1000, suppressed: false })
    }
    const chosen = { kind: 'chosen', from: '2026-08-01', to: '2026-08-07' } as const
    expect(bart.compare({ ...week, against: chosen })).toMatchObject({ now: 9000, before: 9000 })
  })

  it("counts devices by its own person's decisions, not by those of somebody with the same ones", () => {
    for (const personId of ['alice', 'bart']) {
      for (const [id, displayName] of [['google', 'Google Pixel Watch 4'], ['phone', 'Pixel Watch 4'], ['sense', 'Fitbit Sense']] as const) {
        test.db.insert(sources).values({
          id: `${personId}-${id}`, personId, externalId: id, displayName, kind: 'device', createdAtMs: 0,
        }).run()
      }
      // The Sense for a week, then the watch by way of Google, then by way of the phone.
      for (let day = 1; day <= 21; day += 1) {
        const source = `${personId}-${day <= 7 ? 'sense' : day <= 14 ? 'google' : 'phone'}`
        test.db.insert(daily).values({
          personId, localDate: `2026-06-${String(day).padStart(2, '0')}`, metric: 'steps', agg: 'sum', source: 'merged',
          value: 1000, coverage: 0.9, sourceMix: JSON.stringify([{ source, hours: 20 }]), derivationVersion: DERIVATION_VERSION,
        }).run()
      }
    }
    const devices = (person: PersonQuery) => [['2026-06-08', '2026-06-14'], ['2026-06-15', '2026-06-21']]
      .map(([from, to]) => person.compare({ metric: 'steps', agg: 'sum', from: from!, to: to! }).device)
    expect([devices(alice), devices(bart)]).toEqual([['different', 'same'], ['different', 'same']])

    const groups = new SourceGroupStore(test.db)
    const own = { personId: 'bart', nowMs: 1 }
    groups.join({ ...own, sourceId: 'bart-google', joinedId: 'bart-sense' })
    groups.setName({ ...own, sourceId: 'bart-google', name: 'My watch' })
    groups.takeOut({ ...own, sourceId: 'bart-phone' })
    expect([devices(alice), devices(bart)]).toEqual([['different', 'same'], ['same', 'different']])
    expect([...alice.sourceRowKeys().keys()].sort()).toEqual(['alice-google', 'alice-phone', 'alice-sense'])
  })

  it("reviews only its own person's days, nights, workouts, weigh-ins and devices", () => {
    const june = Array.from({ length: 30 }, (_, i) => `2026-06-${String(i + 1).padStart(2, '0')}`)
    const row = (personId: string, metric: string, agg: string, localDate: string, value: number, source: string) => {
      test.db.insert(daily).values({
        personId, localDate, metric, agg, source: 'merged', value, coverage: 0.9,
        sourceMix: JSON.stringify([{ source, hours: 20 }]), derivationVersion: DERIVATION_VERSION,
      }).run()
    }
    const live = (personId: string, o: { asleep: number, weight: number, everyDays: number, devices: [string, string] }) => {
      for (const id of new Set(o.devices)) {
        test.db.insert(sources).values({ id, personId, externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
      }
      june.forEach((localDate, i) => {
        const source = o.devices[i < 15 ? 0 : 1]
        row(personId, 'steps', 'sum', localDate, o.asleep * 10, source)
        row(personId, 'sleep_asleep_minutes', 'sum', localDate, o.asleep, source)
        row(personId, 'sleep_bedtime_minutes', 'last', localDate, i % 2 === 0 ? 0 : o.asleep / 10, source)
        row(personId, 'weight', 'last', localDate, o.weight, source)
        if (i % o.everyDays !== 0) return
        const startMs = Date.parse(`${localDate}T07:00:00Z`)
        test.db.insert(sessions).values({
          id: `${personId}-run-${i}`, personId, sourceId: source, kind: 'exercise', externalId: `run-${i}`,
          startMs, startOffsetMinutes: 0, endMs: startMs + 1_800_000, endOffsetMinutes: 0, localDate, rawPayloadId: null,
          attrs: JSON.stringify({ exerciseType: 'RUNNING' }),
        }).run()
      })
    }
    const reviewOf = (person: PersonQuery) => person.healthReview({ from: '2026-06-16', to: '2026-06-30', today: '2026-07-10' })
    const nowOf = (person: PersonQuery) => {
      const { period: _period, against: _against, notEnough, ...lists } = reviewOf(person)
      expect(notEnough).toEqual([])
      return Object.fromEntries(Object.values(lists).flat().map((f) => [f.metric, [f.now, f.before, f.device]]))
    }

    live('alice', { asleep: 400, weight: 70_000, everyDays: 5, devices: ['alice-watch', 'alice-watch'] })
    const alone = reviewOf(alice)
    expect(nowOf(alice)).toEqual({
      sleep_asleep_minutes: [400, 400, undefined], sleep_bedtime_variability: [21.4, 21.6, undefined],
      steps: [4000, 4000, undefined], workouts_per_week: [1.4, 1.4, undefined], weight: [70_000, 70_000, undefined],
    })

    // Bart sleeps longer, weighs more, runs daily and changed watches: any of it in hers would show.
    live('bart', { asleep: 500, weight: 90_000, everyDays: 1, devices: ['bart-old', 'bart-new'] })
    test.db.insert(daily).values({
      personId: 'bart', localDate: '2026-06-20', metric: 'daily_vo2_max', agg: 'last', source: 'provider',
      value: 50, coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION,
    }).run()
    expect(reviewOf(alice)).toEqual(alone)
    const his = reviewOf(bart)
    expect(his.notEnough.map((f) => f.metric)).toEqual(['daily_vo2_max'])
    const figures = [his.improved, his.worsened, his.changed, his.unclear, his.same].flat()
    expect(figures.find((f) => f.metric === 'steps')).toMatchObject({ now: 5000, before: 5000, device: 'different' })
    expect(figures.find((f) => f.metric === 'workouts_per_week')).toMatchObject({ now: 7, before: 7 })
    expect(figures.find((f) => f.metric === 'weight')).toMatchObject({ now: 90_000 })
  })

  it('gives two people different answers to the identical question', () => {
    const question = { metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-07' } as const
    expect(alice.series(question).points.map((p) => p.value))
      .not.toEqual(bart.series(question).points.map((p) => p.value))
  })

  it("returns nothing for a person with no rows rather than somebody else's", () => {
    seedPerson(test.db, 'carol')
    const carol = new PersonQuery(test.db, 'carol')
    expect(carol.series({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-28' }).points).toEqual([])
    expect(carol.baseline({ metric: 'steps', agg: 'sum', on: '2026-08-29' })).toBeNull()
    expect(carol.comparePeriods({ metric: 'steps', agg: 'sum', from: '2026-08-15', to: '2026-08-21' }).suppressed).toBe(true)
  })

  it('answers all-time figures only for its own person', () => {
    // The shared setup gives alice 1000 steps a day and bart 9000 for the same 28 days, so a
    // reader that crossed between them would report bart's record on alice's page - visible
    // rather than plausible, which is what that setup is for.
    for (const [person, value] of [[alice, 1000], [bart, 9000]] as const) {
      const { records, eddington, totals } = person.allTime({ today: '2026-08-28' })
      const first = { localDate: '2026-08-01', value }
      expect(records.find((r) => r.metric === 'steps')).toMatchObject({
        value,
        history: [first],
        top: [first, { localDate: '2026-08-02', value }, { localDate: '2026-08-03', value }],
        bars: { values: Array.from({ length: 28 }, () => value) },
      })
      expect(eddington!.busiest).toEqual(Array.from({ length: 2 * (value / 1000) }, () => value))
      // August starts on a Saturday, so its first week has two days.
      expect(totals.map((t) => [t.range, t.value, t.bars.values])).toEqual([
        ['week', 7 * value, [2 * value, 7 * value, 7 * value, 7 * value, 5 * value]],
        ['month', 28 * value, [28 * value]],
      ])
    }
  })

  it('refuses a malformed today for the all-time figures', () => {
    expect(() => alice.allTime({ today: '2026-8-28' })).toThrow(/today/)
  })

  it('reports source activity only for its own person', () => {
    // The shared setup writes both people's rows against source 'merged', which this reader
    // excludes, so give each person a source of their own to be isolated about.
    for (const [personId, sourceId] of [['alice', 's-alice'], ['bart', 's-bart']] as const) {
      for (let day = 1; day <= 20; day += 1) {
        test.db.insert(daily).values({
          personId, localDate: `2026-08-${String(day).padStart(2, '0')}`, metric: 'steps',
          agg: 'sum', source: sourceId, value: 1000, coverage: 0.9, sourceMix: null,
          derivationVersion: DERIVATION_VERSION,
        }).run()
      }
    }
    expect(alice.sourceActivity({ today: '2026-08-21' }).map((a) => a.sourceId)).toEqual(['s-alice'])
    expect(bart.sourceActivity({ today: '2026-08-21' }).map((a) => a.sourceId)).toEqual(['s-bart'])
  })

  it('smooths a trend only from its own person', () => {
    // Both people carry a flat, constant series with different values in the beforeEach above.
    // A leak would pull bart's 9000 into alice's line, or drag alice's centre toward 5000.
    const points = alice.trend({ metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-10' })
    expect(points.every((p) => p.value === 1000)).toBe(true)
  })
})

describe('PersonQuery isolation, the readers bound to samples and sessions', () => {
  const insertSource = (id: string, personId: string) =>
    test.db.insert(sources).values({
      id, personId, externalId: id, displayName: id, kind: 'device', createdAtMs: 0,
    }).run()

  const insertSession = (o: {
    id: string, kind: SessionKind, personId: string, sourceId: string,
    startMs: number, endMs: number, localDate: string,
  }) =>
    test.db.insert(sessions).values({
      id: o.id, personId: o.personId, sourceId: o.sourceId, kind: o.kind, externalId: o.id,
      startMs: o.startMs, startOffsetMinutes: 0, endMs: o.endMs, endOffsetMinutes: 0,
      localDate: o.localDate, attrs: '{}', rawPayloadId: null,
    }).run()

  const H = 3_600_000
  const AT = Date.UTC(2026, 7, 1, 9, 0)

  it('reads intraday samples only for its own person', () => {
    insertSource('alice-watch', 'alice')
    insertSource('bart-watch', 'bart')
    insertSample(test.db, {
      personId: 'alice', sourceId: 'alice-watch', metric: 'heart_rate', utcMs: AT,
      agg: 'mean', value: 60,
    })
    insertSample(test.db, {
      personId: 'bart', sourceId: 'bart-watch', metric: 'heart_rate', utcMs: AT,
      agg: 'mean', value: 150,
    })

    const out = alice.intraday({ metric: 'heart_rate', localDate: '2026-08-01' })
    expect(out.points.map((p) => p.mean)).toEqual([60])
  })

  it('reads a sample window only for its own person', () => {
    // The window reader has no local date to narrow by and queries on utcMs alone, so the person
    // clause is the only thing separating the two rows below. Its own test file seeds one person
    // and could not have caught a missing one.
    insertSource('alice-watch', 'alice')
    insertSource('bart-watch', 'bart')
    insertSample(test.db, {
      personId: 'alice', sourceId: 'alice-watch', metric: 'heart_rate', utcMs: AT,
      agg: 'mean', value: 60,
    })
    insertSample(test.db, {
      personId: 'bart', sourceId: 'bart-watch', metric: 'heart_rate', utcMs: AT,
      agg: 'mean', value: 150,
    })

    const out = alice.intradayWindow({ metric: 'heart_rate', startMs: AT - H, endMs: AT + H })
    expect(out.points.map((p) => p.mean)).toEqual([60])
  })

  it('reads sleep nights only for its own person', () => {
    insertSource('alice-watch', 'alice')
    insertSource('bart-watch', 'bart')
    insertSession({
      id: 'alice-night', kind: 'sleep', personId: 'alice', sourceId: 'alice-watch',
      startMs: AT, endMs: AT + 8 * H, localDate: '2026-08-01',
    })
    insertSession({
      id: 'bart-night', kind: 'sleep', personId: 'bart', sourceId: 'bart-watch',
      startMs: AT, endMs: AT + 8 * H, localDate: '2026-08-01',
    })

    const nights = alice.sleepNights({ from: '2026-08-01', to: '2026-08-01' })
    expect(nights).toHaveLength(1)
    expect(nights[0]?.sessionIds).toEqual(['alice-night'])
  })

  it('reads changes only for its own person', () => {
    // Different metrics, deliberately: a leak would surface as bart's pair appearing alongside
    // alice's, which same-shaped rows on the same metric would not make visible.
    test.db.insert(daily).values([
      {
        personId: 'alice', localDate: '2026-08-01', metric: 'weight', agg: 'mean', source: 'merged',
        value: 70, coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: 5_000,
      },
      {
        personId: 'bart', localDate: '2026-08-01', metric: 'body_fat', agg: 'mean', source: 'merged',
        value: 20, coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: 5_000,
      },
    ]).run()

    const result = alice.changes({ since: 1_000 })
    expect(result.items).toEqual([{ localDate: '2026-08-01', metric: 'weight' }])
  })

  it('reads sessions only for its own person', () => {
    insertSource('alice-watch', 'alice')
    insertSource('bart-watch', 'bart')
    insertSession({
      id: 'alice-run', kind: 'exercise', personId: 'alice', sourceId: 'alice-watch',
      startMs: AT, endMs: AT + H, localDate: '2026-08-01',
    })
    insertSession({
      id: 'bart-run', kind: 'exercise', personId: 'bart', sourceId: 'bart-watch',
      startMs: AT, endMs: AT + H, localDate: '2026-08-01',
    })

    const out = alice.sessions({ kind: 'exercise', from: '2026-08-01', to: '2026-08-01' })
    expect(out.map((s) => s.id)).toEqual(['alice-run'])
  })
})

/**
 * The two readers that reach a store rather than a table of their own. NoteStore.listFor and
 * EventStore.listFor both take a person id as a plain argument, so the binding these assert is
 * PersonQuery's alone: a tool body holding either store could name anybody in the household.
 *
 * person-query-notes-events.test.ts asserts this too, next to each reader's own behaviour. It is
 * repeated here because this is the file somebody auditing person isolation opens, and a reader
 * absent from it reads as a reader nobody checked.
 */
describe('PersonQuery isolation, the readers bound to a person\'s own writing', () => {
  const AT = Date.UTC(2026, 7, 1, 9, 0)

  it('reads notes only for its own person', () => {
    const notes = new NoteStore(test.db)
    notes.put({ personId: 'alice', localDate: '2026-08-01', body: 'alice wrote this', nowMs: 0 })
    notes.put({ personId: 'bart', localDate: '2026-08-01', body: 'bart wrote this', nowMs: 0 })

    const rows = alice.notes({ from: '2026-08-01', to: '2026-08-01' })
    expect(rows.map((n) => n.body)).toEqual(['alice wrote this'])
  })

  it('reads events only for its own person', () => {
    const events = new EventStore(test.db)
    events.add({
      personId: 'alice', kind: 'illness', startedAtMs: AT, startedAtOffsetMinutes: 0, note: 'alice',
    })
    events.add({
      personId: 'bart', kind: 'illness', startedAtMs: AT, startedAtOffsetMinutes: 0, note: 'bart',
    })

    const rows = alice.events({ from: '2026-08-01', to: '2026-08-01' })
    expect(rows.map((e) => e.note)).toEqual(['alice'])
  })
})
