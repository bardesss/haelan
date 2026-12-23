import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { readExcludedNightSessions, readSleepNights } from '../src/query/sleepNights.ts'
import { overrides, people, sessions, sessionSegments, sources } from '../src/db/schema/index.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'

const H = 3_600_000
// 23:00 local on 2026-08-21 at +120 is 21:00Z, so the night starts before the date it belongs to.
const BEDTIME = Date.UTC(2026, 7, 21, 21, 0)

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  for (const id of ['watch', 'phone']) {
    test.db.insert(sources).values({
      id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0,
    }).run()
  }
})
afterEach(() => test.cleanup())

// mainSleep defaults to true, the shape every case here but the naps only day below wants:
// assembleNights reads metadata.mainSleep off attrs and treats true, false and absent as three
// different claims, so a helper that could only write one of them cannot reach pickNight's
// "the source says this day had no night" path at all.
const insertSession = (o: {
  id: string, startMs: number, endMs: number, localDate: string, sourceId?: string, mainSleep?: boolean,
  startOffset?: number, endOffset?: number,
}) =>
  test.db.insert(sessions).values({
    id: o.id, personId: 'p1', sourceId: o.sourceId ?? 'watch', kind: 'sleep', externalId: o.id,
    startMs: o.startMs, startOffsetMinutes: o.startOffset ?? 120, endMs: o.endMs, endOffsetMinutes: o.endOffset ?? 120,
    localDate: o.localDate, rawPayloadId: null,
    attrs: JSON.stringify({ mainSleep: o.mainSleep ?? true }),
  }).run()

const insertSegment = (o: { id: string, sessionId: string, stage: string, startMs: number, endMs: number }) =>
  test.db.insert(sessionSegments).values(o).run()

describe('readSleepNights', () => {
  it('returns a night as one entry even when it arrived as three sessions', () => {
    insertSession({ id: 'a', startMs: BEDTIME, endMs: BEDTIME + 3 * H, localDate: '2026-08-22' })
    insertSession({ id: 'b', startMs: BEDTIME + 3 * H, endMs: BEDTIME + 6 * H, localDate: '2026-08-22' })
    insertSession({ id: 'c', startMs: BEDTIME + 6 * H, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })

    const nights = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(nights).toHaveLength(1)
    expect(nights[0]?.sessionIds.sort()).toEqual(['a', 'b', 'c'])
    expect(nights[0]?.startMs).toBe(BEDTIME)
    expect(nights[0]?.endMs).toBe(BEDTIME + 8 * H)
    // Not just "did not crash": a night with no segments reported is an empty list, not undefined
    // and not one manufactured from nothing.
    expect(nights[0]?.segments).toEqual([])
  })

  it('carries the stage segments in start order, which is what a hypnogram draws', () => {
    insertSession({ id: 'n', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })
    // Inserted out of order deliberately: the reader orders, the caller does not.
    insertSegment({ id: 's2', sessionId: 'n', stage: 'DEEP', startMs: BEDTIME + 4 * H, endMs: BEDTIME + 6 * H })
    insertSegment({ id: 's1', sessionId: 'n', stage: 'LIGHT', startMs: BEDTIME, endMs: BEDTIME + 4 * H })

    const nights = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(nights[0]?.segments.map((s) => s.stage)).toEqual(['LIGHT', 'DEEP'])
  })

  // Parent spec invariant 3. The night above starts on the 21st and belongs to the 22nd, so a
  // range covering only the 21st must not return it.
  it('attributes a night crossing midnight to the date it ended on', () => {
    insertSession({ id: 'n', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })
    expect(readSleepNights(test.db, { personId: 'p1', from: '2026-08-21', to: '2026-08-21' })).toEqual([])
    expect(readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })).toHaveLength(1)
  })

  it('returns nothing rather than throwing for a range with no sleep', () => {
    expect(readSleepNights(test.db, { personId: 'p1', from: '2026-08-01', to: '2026-08-03' })).toEqual([])
  })

  // Two devices can each report a full night for the same local date. Concatenating them into one
  // Night would duplicate segments and attribute one blended night to no device in particular.
  // Choosing between sources is the derive layer's job, not a reader's.
  it('keeps two sources reporting the same night as two nights, not one blended one', () => {
    insertSession({ id: 'n1', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22', sourceId: 'watch' })
    insertSession({ id: 'n2', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22', sourceId: 'phone' })

    const nights = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    // Direct order, not sorted before comparing: 'phone' sorts before 'watch' on the same date.
    expect(nights.map((n) => n.sourceId)).toEqual(['phone', 'watch'])
  })

  // Nothing ordered the sessions feeding one night's sessionIds beyond whatever order sqlite
  // happened to return them in, which is exactly the kind of gap that flaps a snapshot or an
  // ETag over a night that did not actually change. b then a, deliberately out of both id and
  // insertion order, so a fix that merely preserved insertion order would still fail this.
  it('gives sessionIds a total order rather than an arbitrary one', () => {
    insertSession({ id: 'b', startMs: BEDTIME + 3 * H, endMs: BEDTIME + 6 * H, localDate: '2026-08-22' })
    insertSession({ id: 'a', startMs: BEDTIME, endMs: BEDTIME + 3 * H, localDate: '2026-08-22' })

    const nights = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(nights[0]?.sessionIds).toEqual(['a', 'b'])
  })

  // A blended night (the bug this whole file guards against) also has length 1, so the count
  // alone does not discriminate: what distinguishes a correctly filtered result from a blended
  // one that happens to report a single sourceId is which sessions actually ended up in it.
  it('filters to the requested source rather than every device reporting that night', () => {
    insertSession({ id: 'n1', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22', sourceId: 'watch' })
    insertSession({ id: 'n2', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22', sourceId: 'phone' })

    const nights = readSleepNights(test.db, {
      personId: 'p1', from: '2026-08-22', to: '2026-08-22', sourceId: 'watch',
    })
    expect(nights).toHaveLength(1)
    expect(nights[0]?.sourceId).toBe('watch')
    expect(nights[0]?.sessionIds).toEqual(['n1'])
  })

  // readSleepNights groups every sleep session sharing a local date into one Night and takes the
  // span from the earliest start to the latest end, deliberately not redoing the derivation's gap
  // based split. The consequence was not deliberate: eight dates in one real database report a
  // night of 12 to 17 hours because an afternoon nap sits inside the span.
  it('ends the night at the night, not at the end of an afternoon nap', () => {
    insertSession({ id: 'night', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })
    insertSession({ id: 'nap', startMs: BEDTIME + 20 * H, endMs: BEDTIME + 21 * H, localDate: '2026-08-22' })

    const [night] = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(night!.endMs).toBe(BEDTIME + 8 * H)
    expect(night!.endMs - night!.startMs).toBe(8 * H)
  })

  it('reports each nap start time separately, in order', () => {
    insertSession({ id: 'night', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })
    insertSession({ id: 'nap1', startMs: BEDTIME + 20 * H, endMs: BEDTIME + 21 * H, localDate: '2026-08-22' })
    insertSession({ id: 'nap2', startMs: BEDTIME + 22 * H, endMs: BEDTIME + 23 * H, localDate: '2026-08-22' })

    const [night] = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(night!.naps).toEqual([BEDTIME + 20 * H, BEDTIME + 22 * H])
  })

  // Zero naps is a measurement rather than a gap: we looked and there were none. An empty array and
  // a missing field are different claims, and SleepSchedule renders them differently, which is what
  // its showNaps flag exists for.
  it('reports an empty array for a night with no naps, not a missing field', () => {
    insertSession({ id: 'night', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })

    const [night] = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(night!.naps).toEqual([])
  })

  // The behaviour that must survive, and the one this fix could most easily break: three
  // consecutive pieces of one night are still one night, because the gaps between them are small.
  // This passes before the change and after it. Without it, a fix that splits on any gap at all
  // would turn every interrupted night into a night plus two naps and still look green.
  it('still joins three consecutive pieces of one night into one, with no naps', () => {
    insertSession({ id: 'a', startMs: BEDTIME, endMs: BEDTIME + 3 * H, localDate: '2026-08-22' })
    insertSession({ id: 'b', startMs: BEDTIME + 3 * H, endMs: BEDTIME + 6 * H, localDate: '2026-08-22' })
    insertSession({ id: 'c', startMs: BEDTIME + 6 * H, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })

    const [night] = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(night!.sessionIds).toEqual(['a', 'b', 'c'])
    expect(night!.naps).toEqual([])
  })

  // A day whose every session the source marked as not the main sleep has no night, and reports no
  // entry at all rather than a night manufactured from the naps' own instants. The property being
  // pinned is that this reader and the derivation say the same thing about such a day: deriveSleepDay
  // writes it sleep_nap_count and sleep_nap_minutes and no sleep_bedtime_minutes, because promoting
  // the longest nap would report an afternoon sleep as a bedtime and a baseline built over such days
  // is a band around nothing. Two groups rather than one, three hours apart, so this is pickNight
  // answering -1 with a choice in front of it and not merely a single group falling through.
  it('reports no night for a day the source flagged as naps only', () => {
    insertSession({
      id: 'nap1', startMs: BEDTIME + 14 * H, endMs: BEDTIME + 16 * H,
      localDate: '2026-08-22', mainSleep: false,
    })
    insertSession({
      id: 'nap2', startMs: BEDTIME + 19 * H, endMs: BEDTIME + 20 * H,
      localDate: '2026-08-22', mainSleep: false,
    })

    expect(readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })).toEqual([])
  })

  // 21:30-23:40 local on the 21st, then 00:20-06:30 on the 22nd, both at +120.
  const insertSplitNight = () => {
    insertSession({ id: 'p1', startMs: Date.parse('2026-08-21T19:30:00Z'), endMs: Date.parse('2026-08-21T21:40:00Z'), localDate: '2026-08-21' })
    insertSession({ id: 'p2', startMs: Date.parse('2026-08-21T22:20:00Z'), endMs: Date.parse('2026-08-22T04:30:00Z'), localDate: '2026-08-22' })
  }

  it('assigns each segment to its night in one pass, not once per night', () => {
    for (let i = 0; i < 365; i += 1) {
      const date = shiftLocalDate('2025-01-02', i)
      const start = Date.parse(`${shiftLocalDate(date, -1)}T21:00:00Z`)
      insertSession({ id: `n${i}`, startMs: start, endMs: start + 8 * H, localDate: date })
      for (let k = 0; k < 4; k += 1) {
        insertSegment({ id: `n${i}-${k}`, sessionId: `n${i}`, stage: 'light', startMs: start + k * 2 * H, endMs: start + (k + 1) * 2 * H })
      }
    }
    const has = vi.spyOn(Set.prototype, 'has')
    const nights = readSleepNights(test.db, { personId: 'p1', from: '2025-01-02', to: shiftLocalDate('2025-01-02', 364) })
    const calls = has.mock.calls.length
    has.mockRestore()
    expect(nights).toHaveLength(365)
    expect(nights.every((n) => n.segments.length === 4)).toBe(true)
    // 365 nights x 1460 segments is 532,900 lookups when every night filters every segment.
    expect(calls).toBeLessThan(10_000)
  })

  it('reads a night joined across midnight on the date its last piece ends', () => {
    insertSplitNight()
    const onEnd = readSleepNights(test.db, { personId: 'p1', from: '2026-08-22', to: '2026-08-22' })
    expect(onEnd).toHaveLength(1)
    expect(onEnd[0]).toMatchObject({
      localDate: '2026-08-22', sessionIds: ['p1', 'p2'], startMs: Date.parse('2026-08-21T19:30:00Z'), naps: [],
    })
    expect(readSleepNights(test.db, { personId: 'p1', from: '2026-08-21', to: '2026-08-21' })).toEqual([])
  })

  it('names an excluded piece from the evening before as part of the night', () => {
    insertSplitNight()
    test.db.insert(overrides).values({
      id: 'o1', personId: 'p1', scope: 'session', targetKey: sessionTarget('p1'),
      action: 'exclude', correctedValue: null, reason: 'test', createdAtMs: 0,
    }).run()
    expect(readExcludedNightSessions(test.db, { personId: 'p1', localDate: '2026-08-22' })).toEqual(['p1'])
  })
})

// The instant the clock changed during a night: where a zone the person is in or lives in moved from
// the offset the night began at to the one it ended at. Amsterdam changes at 01:00Z on both dates.
describe('the instant the clocks changed during a night', () => {
  const AUTUMN = {
    id: 'n', localDate: '2026-10-25', startOffset: 120, endOffset: 60,
    // 23:00 at +120 to 07:00 at +60: nine hours.
    startMs: Date.UTC(2026, 9, 24, 21, 0), endMs: Date.UTC(2026, 9, 25, 6, 0),
  }
  const AUTUMN_CHANGE = Date.UTC(2026, 9, 25, 1, 0)
  const changeOf = (localDate: string) =>
    readSleepNights(test.db, { personId: 'p1', from: localDate, to: localDate })[0]!.offsetChangeAtMs
  const setZones = (zones: { timezone?: string, currentTimezone?: string }) =>
    test.db.update(people).set({ ...zones, followPhoneZone: true }).run()

  it('is the zone\'s own transition on the autumn night', () => {
    insertSession(AUTUMN)
    expect(changeOf('2026-10-25')).toBe(AUTUMN_CHANGE)
  })

  it('is the zone\'s own transition on the spring night', () => {
    insertSession({
      id: 'n', localDate: '2026-03-29', startOffset: 60, endOffset: 120,
      startMs: Date.UTC(2026, 2, 28, 22, 0), endMs: Date.UTC(2026, 2, 29, 5, 0),
    })
    expect(changeOf('2026-03-29')).toBe(Date.UTC(2026, 2, 29, 1, 0))
  })

  it('is found in the home zone when the phone has since moved elsewhere', () => {
    setZones({ currentTimezone: 'Asia/Tokyo' })
    insertSession(AUTUMN)
    expect(changeOf('2026-10-25')).toBe(AUTUMN_CHANGE)
  })

  it('is found in the phone\'s zone when the home zone does not explain it', () => {
    setZones({ timezone: 'Asia/Tokyo', currentTimezone: 'Europe/Amsterdam' })
    insertSession(AUTUMN)
    expect(changeOf('2026-10-25')).toBe(AUTUMN_CHANGE)
  })

  it('is found between the pieces of a night the change fell between', () => {
    insertSession({ ...AUTUMN, id: 'a', endMs: Date.UTC(2026, 9, 25, 0, 30), endOffset: 120 })
    insertSession({ ...AUTUMN, id: 'b', startMs: Date.UTC(2026, 9, 25, 1, 10), startOffset: 60 })
    expect(changeOf('2026-10-25')).toBe(AUTUMN_CHANGE)
  })

  // Two offsets no zone of the person's moved between: a flight. When the clock was changed is not
  // recorded, so nothing is claimed.
  it('is null on a night whose offsets differ because of travel', () => {
    insertSession({
      id: 'n', localDate: '2026-08-22', startOffset: 120, endOffset: -240,
      startMs: BEDTIME, endMs: BEDTIME + 9 * H,
    })
    expect(changeOf('2026-08-22')).toBeNull()
  })

  // Asleep in London and awake in Amsterdam, an hour apart as a spring change is, on an ordinary date.
  it('is null on a one hour difference with no transition behind it', () => {
    insertSession({
      id: 'n', localDate: '2026-08-22', startOffset: 60, endOffset: 120, startMs: BEDTIME, endMs: BEDTIME + 8 * H,
    })
    expect(changeOf('2026-08-22')).toBeNull()
  })

  it('is null on an ordinary night', () => {
    insertSession({ id: 'n', startMs: BEDTIME, endMs: BEDTIME + 8 * H, localDate: '2026-08-22' })
    expect(changeOf('2026-08-22')).toBeNull()
  })
})
