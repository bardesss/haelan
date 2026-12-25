import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Sqlite from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { MAPPING_VERSION } from '../src/api/version.ts'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import { peopleNeedingRebuild } from '../src/rebuild/versions.ts'
import { COMPANION_SOURCE, RawArchive } from '../src/store/rawArchive.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { PeopleStore } from '../src/store/people.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import { people, rawPayloads, sessions, sessionSegments } from '../src/db/schema/index.ts'
import { seedRebuildable } from '../src/testing/fixtures.ts'
import { samplePoint, sleepPoint } from '../src/testing/payloads.ts'
import { KEPT_AT, MONDAY, SOURCES, TUESDAY, openHousehold } from './sharedReadingsHarness.ts'
import type { Household } from './sharedReadingsHarness.ts'

const LATER = '2026-08-17T07:00:00Z'

let h: Household
const open = (...args: Parameters<typeof openHousehold>) => { h = openHousehold(...args) }
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); h.cleanup() })

const notes = () => h.db.select().from(rawPayloads).where(eq(rawPayloads.personId, h.personId)).orderBy(rawPayloads.ref).all()
  .filter((row) => row.requestParams.includes('"points"'))

/** Google and the phone share a moment, the phone deletes its record, and the next sync puts it back. */
async function sharedAndPutBack(value = 80_000): Promise<void> {
  h.googleHasUnnamed({ at: MONDAY, value })
  await h.sync()
  h.upload([['a', { at: MONDAY, value }]])
  h.phoneDeletes('a')
  await h.sync()
}

const upgraded = () => {
  const report = h.upgrade()
  expect(report.failures).toEqual([])
  expect(report.people).toHaveLength(1)
}

describe('the first rebuild of an archive from before 2.27.0 keeps', () => {
  it.each([['weight', 80_000], ['hydration-log', 250], ['heart-rate', 60]] as const)(
    'a %s that a repeated answer put back', async (type, value) => {
      open(type)
      await sharedAndPutBack(value)
      h.asBefore227()
      const live = h.readings()
      expect(live).toHaveLength(1)
      upgraded()
      expect(h.readings()).toEqual(live)
      expect(notes()).toHaveLength(1)
      // And so does every rebuild after it.
      h.expectRebuildEqualsLive()
      expect(notes()).toHaveLength(1)
    })

  it('a reading on a day of several pages', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    h.googleHasUnnamed({ at: LATER, value: 65 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 60 }], ['b', { at: LATER, value: 65 }]])
    h.phoneDeletes('a', 'b')
    await h.sync()
    h.asBefore227()
    const live = h.readings()
    expect(live).toHaveLength(2)
    upgraded()
    expect(h.readings()).toEqual(live)
    expect(notes()).toHaveLength(2)
  })

  it('a minute that is on two pages, of which only the last was archived again', async () => {
    open('heart-rate')
    h.google.pageSize = 2
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    h.googleHasUnnamed({ at: '2026-08-17T06:01:10Z', value: 70 })
    h.googleHasUnnamed({ at: '2026-08-17T06:01:30Z', value: 80 })
    await h.sync()
    h.googleHasUnnamed({ at: LATER, value: 90 })
    await h.sync()
    h.upload([['a', { at: '2026-08-17T06:01:20Z', value: 75 }]])
    h.phoneDeletes('a')
    await h.sync()
    h.asBefore227()
    const live = h.readings()
    expect(live).toContain('0 2026-08-17T06:01 75')
    upgraded()
    expect(h.readings()).toEqual(live)
    // One call, so that the minute is counted once.
    expect(notes()).toHaveLength(2)
    expect(new Set(notes().map((row) => row.fetchEpisodeId)).size).toBe(1)
    h.expectRebuildEqualsLive()
  })
})

describe('the upgrade notes nothing for', () => {
  it('an entry that was deleted', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    h.googleHasUnnamed({ at: LATER, value: 81_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    h.asBefore227()
    expect(h.readings()).toHaveLength(1)
    upgraded()
    expect(h.readings()).toEqual(['0 2026-08-17T07:00 81000'])
    expect(notes()).toEqual([])
  })

  it('a value that is different now', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    h.asBefore227()
    upgraded()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000'])
    expect(notes()).toEqual([])
  })

  it('what a rebuild ends with anyway', async () => {
    open('weight')
    await sharedAndPutBack()
    h.googleHasUnnamed({ at: LATER, value: 81_000 })
    await h.sync()
    h.asBefore227()
    const live = h.readings()
    expect(live).toHaveLength(2)
    upgraded()
    expect(h.readings()).toEqual(live)
    expect(notes()).toEqual([])
  })

  it('an answer with an entry that a later stored one has somewhere else', async () => {
    open('weight')
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    await h.sync()
    const [first] = h.db.select().from(rawPayloads).where(eq(rawPayloads.personId, h.personId)).all()
      .filter((row) => !row.requestParams.includes('companion') && h.bodyOf(row.id).includes(MONDAY))
    const { ref: _, ...row } = first!
    h.asBefore227()
    // Google moved it to Tuesday, and 2.26.0 left the reading of Monday where it was.
    h.db.insert(rawPayloads).values({
      ...row, id: 'moved', bodyHash: 'moved', windowStartMs: row.windowStartMs + 1,
      bodyGzip: gzipSync(h.bodyOf(row.id).replaceAll(MONDAY, TUESDAY)),
    }).run()
    h.db.$client.exec(`insert into samples select person_ref, source_ref, metric_ref, ${Date.parse(TUESDAY)},
      tz_offset_minutes, agg_ref, value, n, (select ref from raw_payloads where id = 'moved') from samples
      where utc_ms = ${Date.parse(MONDAY)}`)
    expect(h.readings()).toHaveLength(2)
    upgraded()
    expect(notes()).toEqual([])
    expect(h.readings()).toContain('0 2026-08-18T06:00 80000')
  })

  it('an answer with an entry that a later damaged page could have somewhere else', async () => {
    open('weight')
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    await h.sync()
    const [first] = h.db.select().from(rawPayloads).where(eq(rawPayloads.personId, h.personId)).all()
      .filter((row) => !row.requestParams.includes('companion') && h.bodyOf(row.id).includes(MONDAY))
    const { ref: _, ...row } = first!
    h.asBefore227()
    h.db.insert(rawPayloads).values({
      ...row, id: 'damaged', bodyHash: 'damaged', windowStartMs: row.windowStartMs + 1, bodyGzip: Buffer.from('no gzip'),
    }).run()
    upgraded()
    expect(notes()).toEqual([])
  })

  it('an answer of a source the phone does not send under', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000, source: 1 })
    h.upload([['a', { at: TUESDAY, value: 1 }]])
    await h.sync()
    h.asBefore227()
    upgraded()
    expect(notes()).toEqual([])
  })

  it('a type the phone never sent', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    await h.sync()
    h.asBefore227()
    upgraded()
    expect(notes()).toEqual([])
  })

  it('heart rate of which nothing was deleted', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    h.upload([['a', { at: MONDAY, value: 60 }]])
    await h.sync()
    h.asBefore227()
    upgraded()
    expect(notes()).toEqual([])
  })

  it('a body that cannot be read, and goes on with the rest', async () => {
    open('weight')
    h.googleHasUnnamed({ at: TUESDAY, value: 82_000 })
    await sharedAndPutBack()
    h.asBefore227()
    const damaged = h.db.select().from(rawPayloads).all().find((row) => h.bodyOf(row.id).includes(TUESDAY))!
    h.db.update(rawPayloads).set({ bodyGzip: Buffer.from('no gzip') }).where(eq(rawPayloads.id, damaged.id)).run()
    upgraded()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
    expect(notes()).toHaveLength(1)
  })
})

describe('an upgrade', () => {
  it('that fails halfway leaves everything as it was, and works the next time', async () => {
    open('weight')
    await sharedAndPutBack()
    h.asBefore227()
    const live = h.state()
    const rows = h.archivedRows()

    // The last thing in the transaction, so all of the rebuild was done by then.
    class Stops extends PeopleStore {
      override stampBuiltVersions(): void { throw new Error('the server stopped') }
    }
    const report = h.upgrade(new Stops(h.db))
    expect(report.failures.map((f) => f.error.message)).toEqual(['the server stopped'])
    expect(h.state()).toEqual(live)
    expect(h.archivedRows()).toBe(rows)

    upgraded()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
    expect(notes()).toHaveLength(1)
  })

  it('happens once', async () => {
    open('weight')
    await sharedAndPutBack()
    h.asBefore227()
    upgraded()
    const rows = h.archivedRows()
    expect(h.upgrade()).toEqual({ people: [], failures: [] })
    h.rebuild()
    expect(h.archivedRows()).toBe(rows)
  })

  it('does nothing to an instance that is up to date, nor to an empty one', async () => {
    open('weight')
    await sharedAndPutBack()
    const rows = h.archivedRows()
    expect(peopleNeedingRebuild(new PeopleStore(h.db).list())).toEqual([])
    expect(h.upgrade()).toEqual({ people: [], failures: [] })
    // Also when somebody asks for a rebuild all the same.
    h.rebuild()
    expect(h.archivedRows()).toBe(rows)

    h.db.update(people).set({ builtMappingVersion: 6 }).run()
    h.db.$client.exec('delete from samples; delete from raw_payloads')
    upgraded()
    expect(h.archivedRows()).toBe(0)
  })

  it('leaves a later deletion alone, and a later sync finds nothing new', async () => {
    open('weight')
    await sharedAndPutBack()
    h.asBefore227()
    upgraded()
    const rows = h.archivedRows()
    await h.sync()
    expect(h.archivedRows()).toBe(rows)
    h.upload([['b', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('b')
    h.expectRebuildEqualsLive()
    expect(h.readings()).toEqual([])
  })

  it('does not make an answer of the account before count as one of the present account', async () => {
    open('weight')
    h.googleHas('kept-0', { at: '2026-08-14T06:00:00Z', value: 70_000 })
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    await h.sync()
    h.reconnect()
    h.moveClock(3_600_000)
    h.asBefore227()
    upgraded()
    expect(notes().length).toBeGreaterThan(0)
    // Another account, which has the other entry but never had this one.
    h.googleDeletes('g')
    await h.sync()
    expect(h.readings()).toContain('0 2026-08-17T06:00 80000')
  })
})

describe('an upgrade does not lose', () => {
  const AUG_8 = '2026-08-08T06:00:00Z'
  const AUG_16 = '2026-08-16T06:00:00Z'
  const DAY_MS = 86_400_000

  /** Google moved an entry off a day no sync asks for any more, and 2.26.0 kept its old place too. */
  async function movedLongAgo(): Promise<void> {
    open('weight')
    h.moveClock(-10 * DAY_MS)
    h.googleHas('g', { at: AUG_8, value: 80_000 })
    h.upload([['a', { at: AUG_8, value: 80_000 }]])
    await h.sync()
    h.moveClock(10 * DAY_MS)
    h.googleHas('g', { at: AUG_16, value: 80_000 })
    await h.sync()
  }
  /** Writes the reading 2.26.0 would still have at the old place. */
  const keepOldPlace = () => {
    h.db.$client.exec(`insert or ignore into samples select person_ref, source_ref, metric_ref, ${Date.parse(AUG_8)},
      tz_offset_minutes, agg_ref, value, n, (select min(ref) from raw_payloads where window_start_ms < ${Date.parse(AUG_8)}
        and window_end_ms > ${Date.parse(AUG_8)} and body_bytes > 100) from samples where utc_ms = ${Date.parse(AUG_16)}`)
    expect(h.readings()).toHaveLength(2)
  }

  it('an entry at its new place, when the last answer stored for that day is without it', async () => {
    await movedLongAgo()
    h.googleDeletes('g')
    const [day] = h.db.select().from(rawPayloads).all().filter((row) => h.bodyOf(row.id).includes(AUG_16))
    const { ref: _, ...row } = day!
    h.asBefore227()
    // Gone from the list once, and then back in an answer 2.26.0 had already.
    h.db.insert(rawPayloads).values({ ...row, id: 'empty', bodyHash: 'empty', bodyGzip: gzipSync('{"dataPoints":[]}') }).run()
    keepOldPlace()
    upgraded()
    expect(h.readings()).toContain('0 2026-08-16T06:00 80000')
  })

  it('an entry at its new place, when the last answer for that day broke off', async () => {
    await movedLongAgo()
    const [day] = h.db.select().from(rawPayloads).all().filter((row) => h.bodyOf(row.id).includes(AUG_16))
    const { ref: _, ...row } = day!
    h.asBefore227()
    const body = JSON.stringify({ ...JSON.parse(h.bodyOf(row.id)), nextPageToken: 'never came' })
    h.db.insert(rawPayloads).values({ ...row, id: 'broke', bodyHash: 'broke', bodyGzip: gzipSync(body) }).run()
    keepOldPlace()
    upgraded()
    expect(h.readings()).toContain('0 2026-08-16T06:00 80000')
  })

  it('what an earlier answer had, when Google came back to it', async () => {
    open('weight')
    // One entry that stays, for Google to vouch with when the other is missing.
    h.googleHas('kept-0', { at: KEPT_AT, value: 70_000 })
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['x', { at: MONDAY, value: 80_000 }], ['y', { at: LATER, value: 81_000 }]])
    h.googleHas('y', { at: LATER, value: 81_000 })
    await h.sync()
    h.googleDeletes('y')
    h.phoneDeletes('x', 'y')
    await h.sync()
    h.asBefore227()
    // And 2.26.0 took a reading of Google along with the record of the phone.
    h.db.$client.prepare('delete from samples where utc_ms = ?').run(Date.parse(LATER))
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
    upgraded()
    expect(h.readings()).toContain('0 2026-08-17T06:00 80000')
    // The rebuild cannot tell that Google no longer has the other one. The next sync asks.
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
    h.expectRebuildEqualsLive()
  })

  /** One page of a list answer for the day of MONDAY, archived last. */
  function archivePage(id: string, page: { token?: string, next?: string, points: Array<{ at: string, value: number, source?: number }> }) {
    const weight = dataTypeById('weight')!
    const body = JSON.stringify({
      dataPoints: page.points.map(({ at, value, source = 0 }) => samplePoint({
        payloadKey: weight.payloadKey, valuePath: weight.valuePath, value, physicalTime: at, utcOffset: '7200s', dataSource: SOURCES[source],
      })),
      nextPageToken: page.next,
    })
    h.moveClock(60_000)
    const start = Date.parse('2026-08-17T00:00:00Z')
    h.db.insert(rawPayloads).values({
      id, personId: h.personId, dataType: 'weight', requestParams: JSON.stringify({ filter: 'f', pageToken: page.token ?? null }),
      windowStartMs: start, windowEndMs: start + DAY_MS, fetchedAtMs: h.now(), fetchEpisodeId: id, httpStatus: 200,
      bodyGzip: gzipSync(body), bodyHash: id, bodyBytes: body.length,
    }).run()
  }
  /** Puts readings in the live data, next to the one the phone sent. */
  const alsoLive = (readings: Array<{ at: string, value: number, source?: number, page: string }>) => {
    const keys = new SampleKeys(h.db)
    for (const { at, value, source = 0, page } of readings) {
      h.db.$client.prepare(`insert into samples select person_ref, ?, metric_ref, ?, tz_offset_minutes, agg_ref, ?, n,
        (select ref from raw_payloads where id = ?) from samples limit 1`)
        .run(keys.sourceRef(h.sourceId(source)), Date.parse(at), value, page)
    }
  }

  it('an entry at its new place, when an answer that broke off fits an old second page', async () => {
    await movedLongAgo()
    const [old] = h.db.select().from(rawPayloads).all()
      .filter((row) => !row.requestParams.includes('companion') && h.bodyOf(row.id).includes(AUG_8))
    h.asBefore227()
    h.db.update(rawPayloads).set({ requestParams: JSON.stringify({ filter: 'f', pageToken: 'two' }) })
      .where(eq(rawPayloads.id, old!.id)).run()
    keepOldPlace()
    archivePage('new first', { next: 'two', points: [{ at: MONDAY, value: 82_000 }] })
    h.db.update(rawPayloads).set({ windowStartMs: old!.windowStartMs, windowEndMs: old!.windowEndMs })
      .where(eq(rawPayloads.id, 'new first')).run()
    alsoLive([{ at: MONDAY, value: 82_000, page: 'new first' }])
    upgraded()
    expect(h.readings()).toContain('0 2026-08-16T06:00 80000')
  })

  it('what an earlier first page had, when the second page never changed', () => {
    open('weight')
    h.upload([['a', { at: TUESDAY, value: 1 }]])
    archivePage('first', { next: 'two', points: [{ at: MONDAY, value: 80_000 }] })
    archivePage('second', { token: 'two', points: [{ at: LATER, value: 81_000 }] })
    archivePage('other first', { next: 'two', points: [{ at: MONDAY, value: 82_000 }] })
    alsoLive([{ at: MONDAY, value: 80_000, page: 'first' }, { at: LATER, value: 81_000, page: 'second' }])
    h.asBefore227()
    upgraded()
    expect(notes().map((n) => JSON.parse(n.requestParams).repeats)).toEqual(['first'])
    expect(h.readings()).toContain('0 2026-08-17T06:00 80000')
  })

  it('the last of two readings at one moment', async () => {
    open('weight')
    h.google.pageSize = 1
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    h.googleHasUnnamed({ at: MONDAY, value: 81_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 1 }]])
    await h.sync()
    h.asBefore227()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000'])
    upgraded()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000'])
    expect(notes()).toHaveLength(1)
  })
})

describe('of an answer that is not what the live data has, the first rebuild keeps', () => {
  /** Upgrades, and expects the readings to stay the same, in every later rebuild too. */
  const staysAs = (readings: string[], { noted = 1, sameUploads = false } = {}) => {
    h.asBefore227({ sameUploads })
    expect(h.readings()).toEqual(readings)
    upgraded()
    expect(h.readings()).toEqual(readings)
    expect(notes()).toHaveLength(noted)
    h.moveClock(3_600_000)
    h.expectRebuildEqualsLive()
  }

  it('the reading that came back, not the one that changed since', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    h.googleHasUnnamed({ at: LATER, value: 70_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    await h.sync()
    h.upload([['b', { at: LATER, value: 71_000 }]])
    staysAs(['0 2026-08-17T06:00 80000', '0 2026-08-17T07:00 71000'])
  })

  it('a reading on a second page, and what the phone has where the first page was', async () => {
    open('weight')
    h.google.pageSize = 1
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    h.googleHasUnnamed({ at: LATER, value: 70_000 })
    await h.sync()
    h.upload([['a', { at: LATER, value: 70_000 }]])
    h.phoneDeletes('a')
    await h.sync()
    h.upload([['b', { at: MONDAY, value: 81_000 }]])
    staysAs(['0 2026-08-17T06:00 81000', '0 2026-08-17T07:00 70000'])
  })

  it('a reading without a name beside an entry that moved', async () => {
    open('weight')
    h.googleHas('g', { at: LATER, value: 70_000 })
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    const monday = h.db.select().from(rawPayloads).all().map((row) => h.bodyOf(row.id)).find((body) => body.includes('80000'))!
    await h.sync()
    // The entry is on Tuesday now, and the last answer stored for Monday still has it.
    h.googleHas('g', { at: TUESDAY, value: 70_000 })
    await h.sync(undefined, undefined, { '': JSON.parse(monday) })
    staysAs(['0 2026-08-17T06:00 80000', '0 2026-08-18T06:00 70000'])
  })

  it('an older value that Google came back to', async () => {
    open('weight')
    for (const value of [80_000, 81_000, 80_000]) {
      h.googleDeletesUnnamed()
      h.googleHasUnnamed({ at: MONDAY, value })
      await h.sync()
    }
    staysAs(['0 2026-08-17T06:00 80000'])
  })

  it('a minute of heart rate that both have another value for', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 70 }]])
    await h.sync()
    staysAs(['0 2026-08-17T06:00 60'])
  })

  it('an entry of the phone at an earlier place it was sent at again', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.upload([['a', { at: TUESDAY, value: 80_000 }]])
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    const uploadedAt = () => new RawArchive(h.db).lastFetchedByDataSource(h.personId, COMPANION_SOURCE)
    h.asBefore227({ sameUploads: true })
    const before = uploadedAt()
    staysAs(['0 2026-08-17T06:00 80000'])
    // The phone was not there, so the status page does not say so.
    expect(uploadedAt()).toEqual(before)
    // And the record is the phone's again, at that place.
    h.phoneDeletes('a')
    expect(h.readings()).toEqual([])
    h.expectRebuildEqualsLive()
  })

  it('an entry of the phone where the live data shows the value of a deleted one', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }], ['b', { at: MONDAY, value: 81_000 }]])
    h.upload([['a', { at: TUESDAY, value: 80_000 }]])
    h.upload([['a', { at: MONDAY, value: 80_000 }], ['b', { at: MONDAY, value: 81_000 }]])
    h.phoneDeletes('b')
    h.asBefore227({ sameUploads: true })
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000'])
    upgraded()
    // With the value the phone has for the entry that is left.
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
    expect(notes()).toHaveLength(1)
    h.moveClock(3_600_000)
    h.expectRebuildEqualsLive()
  })

  it('what noting such an entry takes from its later place', async () => {
    open('weight')
    h.googleHasUnnamed({ at: TUESDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.upload([['a', { at: TUESDAY, value: 80_000 }]])
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    await h.sync()
    staysAs(['0 2026-08-17T06:00 80000', '0 2026-08-18T06:00 80000'], { noted: 2, sameUploads: true })
  })

  it('a reading that a deletion took while the clock ran ahead', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.moveClock(30 * 86_400_000)
    h.phoneDeletes('a')
    h.moveClock(-30 * 86_400_000)
    await h.sync()
    staysAs(['0 2026-08-17T06:00 80000'])
  })
})

it('the first sync after an upgrade brings back an entry that Google moved and moved back', async () => {
  open('weight')
  for (const at of [MONDAY, TUESDAY, MONDAY]) {
    h.googleHas('g', { at, value: 80_000 })
    await h.sync()
  }
  h.asBefore227()
  upgraded()
  // The live data shows both places when Google only moved it, and also when it was deleted after that.
  expect(notes()).toEqual([])
  await h.sync()
  expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
  h.expectRebuildEqualsLive()
})

it('a noted heart rate of an ECG brings nothing else of its answer back', () => {
  open('weight')
  const ecg = (hour: string, beatsPerMinuteAvg: string, resultClassification: string) => ({
    name: `users/me/dataTypes/electrocardiogram/dataPoints/${hour}`,
    dataSource: { platform: 'FITBIT', recordingMethod: 'ACTIVELY_MEASURED' },
    electrocardiogram: {
      interval: {
        startTime: `2026-08-17T${hour}:00:00Z`, startUtcOffset: '0s', endTime: `2026-08-17T${hour}:00:30Z`, endUtcOffset: '0s',
      },
      beatsPerMinuteAvg, resultClassification,
    },
  })
  const stored = () => [
    h.db.$client.prepare('select utc_ms, value from samples order by utc_ms').all(),
    h.db.$client.prepare('select started_at_ms, value from observations order by started_at_ms').all(),
    h.db.$client.prepare('select start_ms from sessions order by start_ms').all(),
  ]
  const archive = new RawArchive(h.db)
  const put = (start: string, points: unknown[]) => archive.put({
    personId: h.personId, dataType: 'electrocardiogram', requestParams: { filter: 'f', pageToken: null },
    windowStartMs: Date.parse(start), windowEndMs: Date.parse(start) + 86_400_000, fetchedAtMs: h.now(),
    fetchEpisodeId: `${start} ${JSON.stringify(points).length} ${archive.listFor(h.personId).length}`, httpStatus: 200,
    body: JSON.stringify({ dataPoints: points }),
  })
  const first = put('2026-08-16T22:00:00Z', [ecg('06', '60', 'NORMAL'), ecg('07', '70', 'INCONCLUSIVE')])
  put('2026-08-16T22:00:00Z', [ecg('06', '61', 'NORMAL'), ecg('07', '70', 'INCONCLUSIVE')])
  put('2026-08-15T22:00:00Z', [ecg('07', '70', 'ATRIAL_FIBRILLATION')])
  h.rebuild()
  // Google came back to 60, which 2.26.0 wrote and did not archive.
  h.db.$client.prepare(`update samples set value = 60, raw_payload_ref = (select ref from raw_payloads where id = ?)
    where value = 61`).run(first.id)
  const live = stored()
  expect(JSON.stringify(live)).toContain('ATRIAL_FIBRILLATION')
  expect(JSON.stringify(live)).not.toContain('INCONCLUSIVE')
  h.db.update(people).set({ builtMappingVersion: 6 }).run()
  upgraded()
  expect(notes()).toHaveLength(1)
  expect(stored()).toEqual(live)
  h.rebuild()
  expect(stored()).toEqual(live)
})

it('prepares no more statements for many missing readings than for a few', () => {
  const preparedFor = (count: number): number => {
    open('weight')
    const entries = (day: string) => Array.from({ length: count }, (_, i) =>
      [`r${i}`, { at: `${day}T06:${String(i).padStart(2, '0')}:00Z`, value: 80_000 }] as Parameters<typeof h.upload>[0][number])
    h.upload(entries('2026-08-17'))
    h.upload(entries('2026-08-18'))
    h.upload(entries('2026-08-17'))
    h.asBefore227({ sameUploads: true })
    const prepare = vi.spyOn(h.db.$client, 'prepare')
    upgraded()
    const calls = prepare.mock.calls.length
    prepare.mockRestore()
    expect(h.readings()).toHaveLength(count)
    h.cleanup()
    return calls
  }
  expect(preparedFor(40)).toBe(preparedFor(4))
  open('weight')
})

it('a sync after an upgrade archives the whole of an answer that was noted in part', async () => {
  open('weight')
  h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
  h.googleHasUnnamed({ at: LATER, value: 81_000 })
  await h.sync()
  h.upload([['a', { at: MONDAY, value: 80_000 }]])
  h.phoneDeletes('a')
  await h.sync()
  h.asBefore227()
  upgraded()
  expect(notes()).toHaveLength(1)
  h.upload([['b', { at: LATER, value: 70_000 }]])
  await h.sync()
  expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000', '0 2026-08-17T07:00 81000'])
  expect(notes()).toHaveLength(1)
  h.expectRebuildEqualsLive()
})

describe('an upgrade while the server is already answering', () => {
  it('holds the write lock from its first look at the live data', async () => {
    open('weight')
    await sharedAndPutBack()
    h.asBefore227()
    const other = new Sqlite(h.db.$client.name, { timeout: 0 })
    let refused = 0
    const getBody = RawArchive.prototype.getBody
    vi.spyOn(RawArchive.prototype, 'getBody').mockImplementation(function (this: RawArchive, ...args) {
      try { other.exec("update people set display_name = 'x'") } catch { refused++ }
      return getBody.apply(this, args)
    })
    try {
      upgraded()
    } finally {
      other.close()
    }
    expect(refused).toBeGreaterThan(0)
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
  })
})

describe('nights, workouts and meals', () => {
  it('that were deleted and sent again come through an upgrade without a note', () => {
    const lab = seedRebuildable()
    h = { cleanup: lab.cleanup } as Household
    const at = Date.parse(MONDAY)
    const interval = { startTime: MONDAY, startUtcOffset: '7200s', endTime: LATER, endUtcOffset: '7200s' }
    const points = {
      sleep: (name: string) => sleepPoint({
        name, startTime: MONDAY, endTime: LATER, utcOffset: '7200s', stages: [{ type: 'LIGHT', startTime: MONDAY, endTime: LATER }],
      }),
      exercise: (name: string) => ({ name, exercise: { interval, exerciseType: 'RUNNING' } }),
      'nutrition-log': (name: string) => ({
        name, nutritionLog: { interval, foodDisplayName: 'Soup', energy: { kcal: 300 }, nutrients: [] },
      }),
    }
    const keys = new SampleKeys(lab.db)
    const records = new CompanionRecords(lab.db)
    for (const [dataType, point] of Object.entries(points)) {
      const put = (source: string, name: string, fetchedAtMs: number) => lab.deps.archive.put({
        personId: lab.personId, dataType, windowStartMs: at, windowEndMs: at + 86_400_000, fetchedAtMs, httpStatus: 200,
        requestParams: source === 'phone'
          ? { source: COMPANION_SOURCE, dataType, dataSource: 'phone' } : { filter: 'x', pageToken: null },
        body: JSON.stringify({ dataPoints: [point(name)] }),
      })
      put('google', `users/1/dataTypes/${dataType}/dataPoints/g`, 1)
      put('phone', `${dataType}-back`, 2)
      put('phone', `${dataType}-gone`, 3)
      const recordIds = [`${dataType}-back`, `${dataType}-gone`]
      records.deleteRecords({ personId: lab.personId, dataType: dataTypeById(dataType)!, recordIds, nowMs: 4 }, keys)
      // 2.26.0 deduplicated the second upload, and only forgot the deletion.
      records.lift(lab.personId, [`${dataType}-back`])
    }
    const rows = () => lab.db.select().from(rawPayloads).all().length
    const before = rows()
    lab.db.update(people).set({ builtMappingVersion: 6 }).run()
    expect(new PeopleStore(lab.db).get(lab.personId)!.builtMappingVersion).not.toBe(MAPPING_VERSION)
    for (const force of [false, true]) {
      expect(runRebuild({ ...lab.deps, nowMs: 10, force }).failures).toEqual([])
      const ids = lab.db.select().from(sessions).all().map((s) => s.externalId)
      for (const dataType of Object.keys(points)) {
        expect(ids).toContain(`users/1/dataTypes/${dataType}/dataPoints/g`)
        expect(ids).toContain(`${dataType}-back`)
        expect(ids).not.toContain(`${dataType}-gone`)
      }
      expect(lab.db.select().from(sessionSegments).all().length).toBeGreaterThanOrEqual(2)
      expect(rows()).toBe(before)
    }
  })
})
