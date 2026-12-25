import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import { sleepPoint } from '../src/testing/payloads.ts'
import { MONDAY, TUESDAY, openHousehold } from './sharedReadingsHarness.ts'
import type { Household } from './sharedReadingsHarness.ts'

const LATER = '2026-08-17T07:00:00Z'

let h: Household
const open = (...args: Parameters<typeof openHousehold>) => { h = openHousehold(...args) }
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); h.cleanup() })

const notes = () => h.db.select().from(rawPayloads).where(eq(rawPayloads.personId, h.personId)).orderBy(rawPayloads.ref).all()
  .filter((row) => row.requestParams.includes('"answeredAtMs"'))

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
    // One call, so that a minute on both pages is counted once.
    expect(notes()).toHaveLength(2)
    expect(new Set(notes().map((row) => row.fetchEpisodeId)).size).toBe(1)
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
    expect(notes()).toHaveLength(2)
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

  it('an answer the newest one replaced', async () => {
    open('weight')
    await sharedAndPutBack()
    h.googleHasUnnamed({ at: LATER, value: 81_000 })
    await h.sync()
    h.asBefore227()
    upgraded()
    expect(notes()).toHaveLength(1)
    expect(new RawArchive(h.db).getBody(h.personId, notes()[0]!.id)).toContain(LATER)
  })

  it('an answer with an entry that a later stored one has somewhere else', async () => {
    open('weight')
    h.googleHas('g', { at: TUESDAY, value: 80_000 })
    await h.sync()
    // Google still names it on Monday in an answer from before it moved.
    h.db.update(rawPayloads).set({ requestParams: JSON.stringify({ filter: 'x', pageToken: null }) })
      .where(eq(rawPayloads.personId, h.personId)).run()
    const [first] = h.db.select().from(rawPayloads).where(eq(rawPayloads.personId, h.personId)).all()
      .filter((row) => h.bodyOf(row.id).includes(TUESDAY))
    const { ref: _, ...row } = first!
    const body = h.bodyOf(first!.id)
    h.db.insert(rawPayloads).values({
      ...row, id: 'moved', bodyHash: 'moved', windowStartMs: row.windowStartMs + 1, bodyGzip: gzipSync(body),
    }).run()
    h.upload([['a', { at: MONDAY, value: 1 }]])
    h.asBefore227()
    upgraded()
    expect(notes().map((n) => JSON.parse(n.requestParams).repeats)).toEqual(['moved'])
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
    h.upload([['a', { at: TUESDAY, value: 1 }]])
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
