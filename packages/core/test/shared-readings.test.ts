import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSamples } from '../src/testing/fixtures.ts'
import { eq } from 'drizzle-orm'
import { rawPayloads, samples } from '../src/db/schema/index.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { RawArchive } from '../src/store/rawArchive.ts'
import { KEPT_AT, MONDAY, TUESDAY, openHousehold } from './sharedReadingsHarness.ts'
import type { Household } from './sharedReadingsHarness.ts'

// A stored reading is one row per source, metric and moment, so a phone record, a Google entry and
// a reading without an id can share it. Each test compares the live result with a rebuild.
let h: Household
const open = (type: Parameters<typeof openHousehold>[0]) => { h = openHousehold(type) }
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { h.cleanup(); vi.restoreAllMocks() })

const minute = (i: number) => `2026-08-17T06:0${i}:00Z`

describe('a deletion counts from its own time', () => {
  it('a reading without an id that arrives after a deletion at the same moment stays in a rebuild', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    h.upload([[null, { at: MONDAY, value: 81_000 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000'])
    h.expectRebuildEqualsLive()
  })

  it('a reading written before the deletion still goes', () => {
    open('weight')
    h.upload([[null, { at: MONDAY, value: 81_000 }]])
    h.upload([['a', { at: MONDAY, value: 80_000 }], ['b', { at: TUESDAY, value: 80_500 }]])
    h.phoneDeletes('a')
    expect(h.readings()).toEqual(['0 2026-08-18T06:00 80500'])
    h.expectRebuildEqualsLive()
  })

  it('a chunk of a deleted heart rate record goes, a minute another record wrote later stays', () => {
    open('heart-rate')
    h.upload([0, 1].map((i) => ['a', { at: minute(i), value: 60 + i }]))
    h.upload([2, 3].map((i) => ['a', { at: minute(i), value: 60 + i }]))
    h.phoneDeletes('a')
    h.upload([['b', { at: minute(1), value: 90 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:01 90'])
    h.expectRebuildEqualsLive()
  })

  it('deleted heart rate minutes stay away when a later record spans them', () => {
    open('heart-rate')
    h.upload([0, 1, 2, 3, 4, 5].map((i) => ['a', { at: minute(i), value: 60 + i }]))
    h.phoneDeletes('a')
    h.upload([0, 5].map((i) => ['c', { at: minute(i), value: 70 + i }]))
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 70', '0 2026-08-17T06:05 75'])
    h.expectRebuildEqualsLive()
  })

  it.each([
    ['before', false], ['after', true],
  ])('a record deleted %s another moved away', (_, after) => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.upload([['b', { at: MONDAY, value: 81_000 }]])
    if (!after) h.phoneDeletes('a')
    h.upload([['b', { at: TUESDAY, value: 81_000 }]])
    if (after) {
      expect(h.readings()).toHaveLength(2)
      h.phoneDeletes('a')
    }
    expect(h.readings()).toEqual(['0 2026-08-18T06:00 81000'])
    h.expectRebuildEqualsLive()
  })

  it('a record deleted after the shared moment got a reading without an id', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.upload([['b', { at: MONDAY, value: 81_000 }]])
    h.upload([['b', { at: TUESDAY, value: 81_000 }]])
    h.phoneDeletes('a')
    h.upload([[null, { at: MONDAY, value: 82_000 }]])
    h.phoneDeletes('b')
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 82000'])
    h.expectRebuildEqualsLive()
  })
})

describe('an answer that comes again and changes a reading', () => {
  const PHONE = ['0 2026-08-17T06:00 81000']
  const GOOGLE = ['0 2026-08-17T06:00 80000']

  it.each(['the phone', 'Google'])('phone and Google disagree about a value at one moment, %s first', async (first) => {
    open('weight')
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    if (first === 'Google') await h.sync()
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    if (first === 'Google') h.expectRebuildEqualsLive()
    await h.sync()
    expect(h.readings()).toEqual(GOOGLE)
    h.expectRebuildEqualsLive()
    const rows = h.archivedRows()
    await h.sync()
    await h.sync()
    expect(h.archivedRows()).toBe(rows)
    h.expectRebuildEqualsLive()
  })

  // removeDeleted reads through the row when its answer was asked for.
  it('writes the readings under the new row of the archive', async () => {
    open('weight')
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    await h.sync()
    const newest = new RawArchive(h.db).listFor(h.personId).at(-1)!
    expect(JSON.parse(newest.requestParams)).not.toHaveProperty('source')
    expect(readSamples(h.db, h.personId).map((r) => r.rawPayloadId)).toEqual([newest.id])
  })

  it('a reading without a name that Google lists again after a deletion took its row', async () => {
    open('weight')
    h.googleHasUnnamed({ at: MONDAY, value: 80_000 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    h.phoneDeletes('a')
    expect(h.readings()).toEqual([])
    await h.sync()
    expect(h.readings()).toEqual(GOOGLE)
    h.expectRebuildEqualsLive()
  })

  it('a weight that moved, a day that failed, and a weight that moved back', async () => {
    open('weight')
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    await h.sync()
    h.googleHas('g', { at: TUESDAY, value: 80_000 })
    // Monday's list fails, so Monday's newest answer still names the weight.
    await h.sync('2026-08-16T22')
    expect(h.readings()).toEqual(['0 2026-08-18T06:00 80000'])
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    await h.sync()
    expect(h.readings()).toEqual(GOOGLE)
    h.expectRebuildEqualsLive()
  })

  it.each([
    ['a phone upload', 'a'], ['a phone upload without ids', null],
  ])('%s sent again after Google wrote another value', async (_, id) => {
    open('weight')
    const sent: Parameters<Household['upload']>[0] = [[id, { at: MONDAY, value: 81_000 }]]
    h.upload(sent)
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    await h.sync()
    expect(h.readings()).toEqual(GOOGLE)
    h.upload(sent)
    expect(h.readings()).toEqual(PHONE)
    h.expectRebuildEqualsLive()
    const rows = h.archivedRows()
    h.upload(sent)
    expect(h.archivedRows()).toBe(rows)
  })

  it('a phone upload without ids sent again after a deletion took its row', () => {
    open('weight')
    h.upload([[null, { at: MONDAY, value: 81_000 }]])
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    expect(h.readings()).toEqual([])
    h.upload([[null, { at: MONDAY, value: 81_000 }]])
    expect(h.readings()).toEqual(PHONE)
    h.expectRebuildEqualsLive()
  })

  it('two entries at one moment in an unchanged day archive nothing', async () => {
    open('hydration-log')
    h.googleHas('small', { at: MONDAY, value: 200 })
    h.googleHas('large', { at: MONDAY, value: 300 })
    await h.sync()
    const rows = h.archivedRows()
    await h.sync()
    await h.sync()
    expect(h.archivedRows()).toBe(rows)
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 300'])
  })

  // The pages of one call are mapped together, so a page that is archived again takes the others along.
  it('a day of several pages is archived again whole', async () => {
    open('weight')
    h.google.pageSize = 1
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    h.googleHas('later', { at: '2026-08-17T07:00:00Z', value: 80_500 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    const rows = h.archivedRows()
    await h.sync()
    expect(h.archivedRows()).toBe(rows + 2)
    h.expectRebuildEqualsLive()
  })
})

describe('a deleted record that comes back', () => {
  it('leaves a reading without an id that arrived in between', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    h.upload([[null, { at: MONDAY, value: 81_000 }]])
    h.upload([['a', { at: TUESDAY, value: 80_000 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000', '0 2026-08-18T06:00 80000'])
    h.expectRebuildEqualsLive()
  })

  it('does not bring its reading under the old source back when it returns under another', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000, source: 0 }]])
    h.phoneDeletes('a')
    h.upload([['a', { at: TUESDAY, value: 80_000, source: 1 }]])
    expect(h.readings()).toEqual(['1 2026-08-18T06:00 80000'])
    h.expectRebuildEqualsLive()
  })

  it('does not bring back the reading of a Google entry that returns under another source', async () => {
    open('weight')
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    h.googleHas('keep', { at: KEPT_AT, value: 70_000 })
    await h.sync()
    h.googleDeletes('g')
    await h.sync()
    expect(h.readings()).toEqual([])
    h.googleHas('g', { at: TUESDAY, value: 80_000, source: 1 })
    await h.sync()
    expect(h.readings()).toEqual(['1 2026-08-18T06:00 80000'])
    h.expectRebuildEqualsLive()
  })

  // The missing reading would ask for this row by itself. The night in v1-ingest-deletions.test.ts is
  // the one that is archived again for the ended deletion alone.
  it('is archived again when the same upload brings it back', () => {
    open('heart-rate')
    h.upload([['a', { at: MONDAY, value: 60 }]])
    h.phoneDeletes('a')
    const rows = h.archivedRows()
    h.upload([['a', { at: MONDAY, value: 60 }]])
    expect(h.archivedRows()).toBe(rows + 1)
    h.upload([['a', { at: MONDAY, value: 60 }]])
    expect(h.archivedRows()).toBe(rows + 1)
    h.expectRebuildEqualsLive()
  })

  // Google answers a request with what it had when asked, and the phone can post in between.
  it('ends a deletion that came after the answer was asked for', async () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    const db = h.db
    h.phoneDeletes('a')
    h.upload([['a', { at: TUESDAY, value: 80_000, source: 1 }]])
    db.$client.exec("update raw_payloads set request_params = json_set(request_params, '$.lifted[0].deletedAtMs', fetched_at_ms + 5) where json_extract(request_params, '$.lifted') is not null")
    h.expectRebuildEqualsLive()
    expect(h.readings()).toEqual(['1 2026-08-18T06:00 80000'])
  })

  it('and is deleted, brought back and deleted again', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    h.upload([[null, { at: MONDAY, value: 81_000 }]])
    h.upload([['a', { at: TUESDAY, value: 80_000, source: 1 }]])
    h.phoneDeletes('a')
    h.upload([[null, { at: TUESDAY, value: 82_000, source: 1 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000', '1 2026-08-18T06:00 82000'])
    h.expectRebuildEqualsLive()
  })
})

describe('an upload that puts back what a deletion took', () => {
  // The first upload after the deletion ends it, so nothing says any more that the second one brings
  // a reading back. Heart rate is not compared by value, only by what is missing.
  it('is archived again for heart rate after the record came back under another source first', () => {
    open('heart-rate')
    const sent: Parameters<Household['upload']>[0] = [['a', { at: MONDAY, value: 60, source: 1 }]]
    h.upload(sent)
    h.phoneDeletes('a')
    h.upload([['a', { at: MONDAY, value: 70, source: 0 }]])
    h.upload(sent)
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 70', '1 2026-08-17T06:00 60'])
    h.expectRebuildEqualsLive()
    const rows = h.archivedRows()
    h.upload(sent)
    expect(h.archivedRows()).toBe(rows)
  })

  it('and a part of a longer heart rate record that is sent again is not', () => {
    open('heart-rate')
    h.upload([0, 1, 2, 3].map((i) => ['a', { at: minute(i), value: 60 + i }]))
    const last: Parameters<Household['upload']>[0] = [2, 3].map((i) => ['a', { at: minute(i), value: 60 + i }])
    h.upload(last)
    const rows = h.archivedRows()
    h.upload(last)
    expect(h.archivedRows()).toBe(rows)
  })
})

describe('two heart rate records in one minute of one upload', () => {
  const at = (time: string) => `2026-08-17T06:${time}Z`
  // Record a ends and record b starts in minute 1.
  const both: Parameters<Household['upload']>[0] = [
    ['a', { at: at('00:00'), value: 60 }], ['a', { at: at('01:00'), value: 62 }],
    ['b', { at: at('01:30'), value: 80 }], ['b', { at: at('02:00'), value: 82 }],
  ]
  const [first, shared, last] = ['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 71', '0 2026-08-17T06:02 82']

  it.each([
    ['the first', ['a'], [shared, last]], ['the second', ['b'], [first, shared]],
    ['both at once', ['a', 'b'], []],
  ])('deleting %s takes the shared minute only when no record is left on it', (_, ids, left) => {
    open('heart-rate')
    h.upload(both)
    h.phoneDeletes(...ids)
    expect(h.readings()).toEqual(left)
    h.expectRebuildEqualsLive()
  })

  it('deleting one after the other takes the shared minute with the last', () => {
    open('heart-rate')
    h.upload(both)
    h.phoneDeletes('a')
    h.expectRebuildEqualsLive()
    h.phoneDeletes('b')
    expect(h.readings()).toEqual([])
    h.expectRebuildEqualsLive()
  })

  // Nothing links the reading without an id, so nothing else would keep it.
  it.each<[string, Parameters<Household['upload']>[0]]>([
    ['before', [[null, { at: at('01:00'), value: 60 }], ['a', { at: at('01:30'), value: 80 }]]],
    ['after', [['a', { at: at('01:00'), value: 80 }], [null, { at: at('01:30'), value: 60 }]]],
  ])(
    'a minute that also holds a reading without an id %s it stays when the record goes', (_, sent) => {
      open('heart-rate')
      h.upload(sent)
      h.phoneDeletes('a')
      expect(h.readings()).toEqual(['0 2026-08-17T06:01 70'])
      h.expectRebuildEqualsLive()
    },
  )
})

describe('heart rate that the phone and Google share', () => {
  const GOOGLE = ['0 2026-08-17T06:00 60']
  const PHONE = ['0 2026-08-17T06:00 80']

  it('a minute the next sync puts back after the phone deleted its record', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 60 }]])
    h.phoneDeletes('a')
    expect(h.readings()).toEqual([])
    await h.sync()
    expect(h.readings()).toEqual(GOOGLE)
    h.expectRebuildEqualsLive()
    const rows = h.archivedRows()
    await h.sync()
    await h.sync()
    expect(h.archivedRows()).toBe(rows)
  })

  it.each(['the phone', 'Google'])('a value they disagree on, %s last', async (last) => {
    open('heart-rate')
    const sent: Parameters<Household['upload']>[0] = [['a', { at: MONDAY, value: 80 }]]
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync()
    h.upload(sent)
    await h.sync()
    h.upload(sent)
    if (last === 'Google') await h.sync()
    expect(h.readings()).toEqual(last === 'Google' ? GOOGLE : PHONE)
    h.expectRebuildEqualsLive()
    const rows = h.archivedRows()
    if (last === 'Google') {
      await h.sync()
      await h.sync()
    } else h.upload(sent)
    expect(h.archivedRows()).toBe(rows)
  })

  // Nothing of the page that repeats is stored again: the row names the one that has the body.
  it('a page in the middle of a day of several pages', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    for (const i of [0, 1, 2]) h.googleHasUnnamed({ at: minute(i), value: 60 + i })
    await h.sync()
    h.upload([['a', { at: minute(1), value: 90 }]])
    const [rows, bytes] = [h.archivedRows(), h.archivedBytes()]
    await h.sync()
    expect(h.archivedRows()).toBe(rows + 3)
    expect(h.archivedBytes() - bytes).toBeLessThan(3 * 60)
    expect(h.readings()).toEqual([60, 61, 62].map((value, i) => `0 2026-08-17T06:0${i} ${value}`))
    h.expectRebuildEqualsLive()
    await h.sync()
    expect(h.archivedRows()).toBe(rows + 3)
  })

  // Only the new page is news. The ones before it say what is stored, and the replay finds them.
  it('a day that grows by a page archives only that page', async () => {
    open('heart-rate')
    h.google.pageSize = 2
    for (const i of [0, 1, 2]) h.googleHasUnnamed({ at: minute(i), value: 60 + i })
    await h.sync()
    const rows = h.archivedRows()
    h.googleHasUnnamed({ at: minute(3), value: 63 })
    await h.sync()
    expect(h.archivedRows()).toBe(rows + 1)
    h.expectRebuildEqualsLive()
  })

  it('a page that comes again behind a new one', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    for (const i of [0, 1]) h.googleHasUnnamed({ at: minute(i), value: 60 + i })
    await h.sync()
    h.googleDeletesUnnamed()
    for (const [i, value] of [[0, 70], [1, 61]] as const) h.googleHasUnnamed({ at: minute(i), value })
    h.upload([['a', { at: minute(1), value: 90 }]])
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 70', '0 2026-08-17T06:01 61'])
    h.expectRebuildEqualsLive()
  })

  // The first page is back to what it was. A replay looking for it would find the one in between.
  it('a first page that changed and changed back, ahead of a new one', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    for (const values of [[60, 61], [70, 61], [60, 62]]) {
      h.googleDeletesUnnamed()
      values.forEach((value, i) => h.googleHasUnnamed({ at: minute(i), value }))
      await h.sync()
    }
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 62'])
    h.expectRebuildEqualsLive()
  })

  it('an answer that keeps coming back is replayed once, unless a deletion came between', async () => {
    open('heart-rate')
    const sent: Parameters<Household['upload']>[0] = [['a', { at: MONDAY, value: 80 }]]
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    for (let i = 0; i < 5; i++) {
      await h.sync()
      h.upload(sent)
    }
    const units = () => {
      const link = vi.spyOn(CompanionRecords.prototype, 'link')
      h.expectRebuildEqualsLive()
      // A day without readings is an answer too, and writes nothing.
      const calls = link.mock.calls.filter(([, rows]) => [...rows].length > 0).length
      link.mockRestore()
      return calls
    }
    // One for Google's five answers and one for the five uploads.
    expect(units()).toBe(2)
    h.phoneDeletes('a')
    await h.sync()
    h.upload(sent)
    // Google's answer and the upload each count once on both sides of the deletion.
    expect(units()).toBe(4)
  })
})

// Of equal answers the rebuild writes the last one only, unless what lies between depends on the first.
describe('an answer that came twice with something in between', () => {
  it('a deletion that left a minute inside the range of a record', async () => {
    open('heart-rate')
    const sent: Parameters<Household['upload']>[0] = [['a', { at: minute(0), value: 60 }], ['a', { at: minute(2), value: 62 }]]
    h.upload([['b', { at: minute(1), value: 61 }]])
    h.upload(sent)
    h.phoneDeletes('b')
    h.googleHasUnnamed({ at: minute(0), value: 90 })
    await h.sync()
    h.upload(sent)
    expect(h.readings()).toEqual([60, 61, 62].map((value, i) => `0 2026-08-17T06:0${i} ${value}`))
    h.expectRebuildEqualsLive()
  })

  it('a reading at the moment an entry was moved away from', async () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.upload([['a', { at: TUESDAY, value: 80_000 }]])
    h.googleHasUnnamed({ at: MONDAY, value: 82_000 })
    h.googleHasUnnamed({ at: TUESDAY, value: 83_000 })
    await h.sync()
    h.upload([['a', { at: TUESDAY, value: 80_000 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 82000', '0 2026-08-18T06:00 80000'])
    h.expectRebuildEqualsLive()
  })
})

describe('a row that names an answer which cannot be read any more', () => {
  it('counts every row of an answer that is written once', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    for (let i = 0; i < 4; i++) {
      await h.sync()
      h.upload([['a', { at: MONDAY, value: 80 }]])
    }
    const google = new RawArchive(h.db).listFor(h.personId).filter((r) => r.requestParams.includes('filter') && h.bodyOf(r.id).includes('60'))
    expect(google).toHaveLength(4)
    ruin('is damaged', google[0]!.id)
    expect(h.rebuild().drops.reduce((sum, d) => sum + d.pages, 0)).toBe(4)
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80'])
  })

  const ruin = (how: string, rowId: string) => {
    if (how === 'is damaged') {
      h.db.update(rawPayloads).set({ bodyGzip: Buffer.from('not gzip') }).where(eq(rawPayloads.id, rowId)).run()
      return
    }
    h.db.update(samples).set({ rawPayloadRef: null }).run()
    h.db.delete(rawPayloads).where(eq(rawPayloads.id, rowId)).run()
  }

  it.each([
    ['is missing', 1], ['is damaged', 1], ['is missing', 2], ['is damaged', 2],
  ])('keeps the reading that was there when the answer %s, over %d pages', async (how, pages) => {
    open('weight')
    if (pages === 2) h.google.pageSize = 1
    h.googleHas('g', { at: MONDAY, value: 80_000 })
    if (pages === 2) h.googleHas('later', { at: '2026-08-17T07:00:00Z', value: 80_500 })
    await h.sync()
    const first = new RawArchive(h.db).listFor(h.personId).filter((r) => h.bodyOf(r.id).includes('dataPoints/')).at(-1)!
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    await h.sync()
    ruin(how, first.id)
    const report = h.rebuild()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 81000'])
    expect(report.drops.reduce((sum, d) => sum + d.pages, 0)).toBeGreaterThanOrEqual(pages)
  })

  it.each(['is missing', 'is damaged'])('ends no deletion when the answer %s', (how) => {
    open('heart-rate')
    h.upload([['a', { at: MONDAY, value: 60 }]])
    // The older reading of the record, in an answer of its own.
    h.upload([['a', { at: TUESDAY, value: 70 }]])
    const again: Parameters<Household['upload']>[0] = [['a', { at: TUESDAY, value: 70 }]]
    const named = new RawArchive(h.db).listFor(h.personId).at(-1)!
    h.phoneDeletes('a')
    h.upload(again)
    expect(h.readings()).toEqual(['0 2026-08-18T06:00 70'])
    ruin(how, named.id)
    h.rebuild()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
  })
})

describe('a server clock that was ahead and is corrected', () => {
  const DAY_MS = 24 * 3_600_000
  /** Also without the order the archive notes, which it lacks for a deletion from before 2.27.0. */
  const rebuildEqualsLive = () => {
    h.expectRebuildEqualsLive()
    h.forgetOrder()
    h.expectRebuildEqualsLive()
  }

  it('heart rate: a record that was deleted and restored, and then more of its parts', () => {
    open('heart-rate')
    h.moveClock(DAY_MS)
    h.upload([['a', { at: minute(0), value: 60 }], ['a', { at: minute(1), value: 61 }]])
    h.phoneDeletes('a')
    h.upload([['a', { at: minute(0), value: 60 }]])
    h.moveClock(-DAY_MS)
    h.upload([['a', { at: minute(2), value: 62 }]])
    h.upload([['a', { at: minute(3), value: 63 }], ['a', { at: minute(0), value: 70 }]])
    expect(h.readings()).toEqual([[0, 70], [2, 62], [3, 63]].map(([i, value]) => `0 2026-08-17T06:0${i} ${value}`))
    rebuildEqualsLive()
  })

  it('weight: an entry that was deleted and restored, and then moved', () => {
    open('weight')
    h.moveClock(DAY_MS)
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.phoneDeletes('a')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.moveClock(-DAY_MS)
    h.upload([['a', { at: TUESDAY, value: 81_000 }]])
    expect(h.readings()).toEqual(['0 2026-08-18T06:00 81000'])
    rebuildEqualsLive()
  })

  it('a deletion after the correction does not count as one from before it', () => {
    open('heart-rate')
    h.moveClock(DAY_MS)
    h.upload([['a', { at: minute(0), value: 60 }]])
    h.phoneDeletes('a')
    h.upload([['a', { at: minute(0), value: 60 }]])
    h.moveClock(-DAY_MS)
    h.upload([['a', { at: minute(1), value: 61 }], ['b', { at: minute(2), value: 62 }]])
    h.phoneDeletes('a')
    h.upload([['a', { at: minute(3), value: 63 }]])
    h.upload([[null, { at: minute(0), value: 64 }]])
    expect(h.readings()).toEqual([[0, 64], [2, 62], [3, 63]].map(([i, value]) => `0 2026-08-17T06:0${i} ${value}`))
    rebuildEqualsLive()
  })

  // Nothing came back here, so no row says that a deletion was ended.
  it.each<['heart-rate' | 'weight', 'before' | 'after']>([
    ['heart-rate', 'after'], ['heart-rate', 'before'], ['weight', 'after'], ['weight', 'before'],
  ])('%s: a record from the time ahead, deleted %s the correction, on a reading of Google', async (type, when) => {
    open(type)
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync()
    h.moveClock(DAY_MS)
    h.upload([['a', { at: MONDAY, value: 80 }]])
    if (when === 'before') h.phoneDeletes('a')
    h.moveClock(-DAY_MS)
    if (when === 'after') h.phoneDeletes('a')
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
    rebuildEqualsLive()
    const rows = h.archivedRows()
    await h.sync()
    expect(h.archivedRows()).toBe(rows)
  })

  // Nothing in the archive has a time from then, so only the later answers show it was not that early.
  it('a deletion from a moment the clock was behind, with nothing archived in between', async () => {
    open('heart-rate')
    h.upload([['a', { at: MONDAY, value: 80 }]])
    h.upload([['a', { at: minute(1), value: 81 }], ['b', { at: minute(1), value: 81 }]])
    h.moveClock(-DAY_MS)
    h.phoneDeletes('a')
    h.moveClock(DAY_MS)
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 81'])
    rebuildEqualsLive()
  })

  it('the last value under the corrected clock stays the last', () => {
    open('weight')
    h.moveClock(DAY_MS)
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.moveClock(-DAY_MS)
    h.upload([['a', { at: MONDAY, value: 81_000 }]])
    rebuildEqualsLive()
  })

  it('a clock that was behind and is corrected', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    h.upload([['a', { at: MONDAY, value: 80 }]])
    h.moveClock(-DAY_MS)
    h.phoneDeletes('a')
    await h.sync()
    h.moveClock(DAY_MS)
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
    rebuildEqualsLive()
  })

  // Its time comes round again. Nothing names the record since, so the first of the two places counts.
  it('a deletion from before the correction, once the clock is that late again', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    h.moveClock(DAY_MS)
    h.upload([['a', { at: MONDAY, value: 80 }]])
    h.phoneDeletes('a')
    h.moveClock(-DAY_MS)
    await h.sync()
    h.moveClock(2 * DAY_MS)
    h.upload([['b', { at: minute(1), value: 61 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 61'])
    rebuildEqualsLive()
  })

  // Its time also fits between the answers from before the clock went ahead, when the record was not
  // there yet. What Google brought afterwards would then go with it at the end.
  it('a deletion right after the correction does not count as one from before the clock went ahead', async () => {
    open('heart-rate')
    h.upload([['c', { at: minute(3), value: 63 }]])
    h.googleHasUnnamed({ at: minute(2), value: 80 })
    h.moveClock(DAY_MS)
    h.upload([['b', { at: minute(1), value: 61 }]])
    h.phoneDeletes('b')
    h.upload([['b', { at: minute(1), value: 61 }]])
    h.upload([['a', { at: minute(0), value: 60 }], ['a', { at: minute(2), value: 70 }]])
    h.moveClock(-DAY_MS)
    h.phoneDeletes('a')
    await h.sync()
    expect(h.readings()).toEqual([[1, 61], [2, 80], [3, 63]].map(([i, value]) => `0 2026-08-17T06:0${i} ${value}`))
    rebuildEqualsLive()
  })

  // The minute is Google's by then, and it still has it.
  it('a deletion from before the correction does not take what Google brought after it', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: minute(0), value: 60 })
    h.moveClock(DAY_MS)
    h.upload([['a', { at: minute(0), value: 60 }], ['b', { at: minute(1), value: 61 }]])
    h.phoneDeletes('b')
    h.upload([['b', { at: minute(1), value: 61 }]])
    h.phoneDeletes('a')
    h.moveClock(-DAY_MS)
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 61'])
    rebuildEqualsLive()
  })
})

describe('a deletion whose time does not say where it belongs', () => {
  const HOUR_MS = 3_600_000

  it('while Google is answering', async () => {
    open('heart-rate')
    h.upload([['a', { at: MONDAY, value: 60 }]])
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync(undefined, () => h.phoneDeletes('a'))
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
    h.expectRebuildEqualsLive()
  })

  it('between two pages of an answer, of which the last is not archived again', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    h.googleHasUnnamed({ at: minute(0), value: 60 })
    h.googleHasUnnamed({ at: minute(1), value: 61 })
    await h.sync()
    h.googleDeletesUnnamed()
    h.googleHasUnnamed({ at: minute(0), value: 70 })
    h.googleHasUnnamed({ at: minute(1), value: 61 })
    h.upload([['a', { at: minute(0), value: 60 }]])
    let pages = 0
    await h.sync(undefined, () => { if (++pages === 2) h.phoneDeletes('a') })
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 70', '0 2026-08-17T06:01 61'])
    h.expectRebuildEqualsLive()
  })

  it('in a time ahead, with nothing archived between the two corrections', async () => {
    open('heart-rate')
    h.upload([['a', { at: MONDAY, value: 60 }]])
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    h.moveClock(24 * HOUR_MS)
    h.phoneDeletes('a')
    h.moveClock(-24 * HOUR_MS)
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
    h.expectRebuildEqualsLive()
  })

  // The sync moves the clock ten minutes on, so in the archive it went back by less than a slow answer.
  it('just before a small correction', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync()
    h.upload([['a', { at: MONDAY, value: 60 }]])
    h.phoneDeletes('a')
    h.moveClock(-18 * 60_000)
    await h.sync()
    // By now it is later than the deletion again.
    h.moveClock(10 * 60_000)
    h.upload([['b', { at: minute(1), value: 61 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 61'])
    h.expectRebuildEqualsLive()
  })

  it('goes on when the last row of the archive is damaged', () => {
    open('weight')
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.db.update(rawPayloads).set({ requestParams: 'no json' }).run()
    h.phoneDeletes('a')
    expect(h.readings()).toEqual([])
  })

  // The clock is set back so that both have the same time, with an answer of Google in between.
  it.each([['a', 'b'], ['b', 'a']])('at the same time as that of another record, %s first', async (first, second) => {
    open('heart-rate')
    h.upload([['a', { at: minute(0), value: 60 }], ['b', { at: minute(1), value: 61 }]])
    h.phoneDeletes(first)
    const at = h.now()
    for (const i of [0, 1]) h.googleHasUnnamed({ at: minute(i), value: 70 + i })
    await h.sync()
    h.moveClock(at - h.now() - 60_000)
    h.phoneDeletes(second)
    expect(h.now()).toBe(at)
    expect(h.readings()).toEqual([first === 'a' ? '0 2026-08-17T06:00 70' : '0 2026-08-17T06:01 71'])
    h.expectRebuildEqualsLive()
  })

  it('after a refused request, whose row a rebuild does not read', async () => {
    open('heart-rate')
    h.upload([['a', { at: MONDAY, value: 60 }]])
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync('2026-08-15', () => h.phoneDeletes('a'))
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
    h.expectRebuildEqualsLive()
  })
})

describe('a phone upload that is stored while Google is still answering', () => {
  it('a value: the answer that was written last stays', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync(undefined, () => h.upload([['a', { at: MONDAY, value: 80 }]]))
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60'])
    h.expectRebuildEqualsLive()
  })

  it('between two pages of one answer', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    for (const i of [0, 1]) h.googleHasUnnamed({ at: minute(i), value: 60 + i })
    let pages = 0
    await h.sync(undefined, () => { if (++pages === 2) h.upload([['a', { at: minute(0), value: 80 }]]) })
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 60', '0 2026-08-17T06:01 61'])
    h.expectRebuildEqualsLive()
  })

  // Asked for before the upload and stored after it, so the clock seems to go back.
  it('and a deletion much later still takes what both wrote', async () => {
    open('heart-rate')
    h.googleHasUnnamed({ at: MONDAY, value: 60 })
    await h.sync(undefined, () => h.upload([['a', { at: MONDAY, value: 80 }]]))
    h.phoneDeletes('a')
    expect(h.readings()).toEqual([])
    h.expectRebuildEqualsLive()
  })
})

describe('a clock set back between the pages of one answer', () => {
  const syncWithCorrection = async () => {
    let pages = 0
    await h.sync(undefined, () => { if (++pages === 1) h.moveClock(-20 * 60_000) })
  }

  it('leaves the last page last', async () => {
    open('weight')
    h.google.pageSize = 1
    for (const value of [60, 70]) h.googleHasUnnamed({ at: minute(0), value })
    await syncWithCorrection()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 70'])
    h.expectRebuildEqualsLive()
  })

  // Pages that came before are stored after the new one.
  it('leaves the pages in their order when only the middle one is new', async () => {
    open('weight')
    h.google.pageSize = 1
    const googleHas = (middle: number) => {
      h.googleDeletesUnnamed()
      for (const value of [60, middle]) h.googleHasUnnamed({ at: minute(0), value })
      h.googleHasUnnamed({ at: minute(1), value: 80 })
    }
    googleHas(70)
    await h.sync()
    googleHas(71)
    await syncWithCorrection()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 71', '0 2026-08-17T06:01 80'])
    h.expectRebuildEqualsLive()
  })
})

describe('a page of Google that comes again in another place of its answer', () => {
  const googleHas = (...readings: Array<[number, number]>) => {
    h.googleDeletesUnnamed()
    for (const [i, value] of readings) h.googleHasUnnamed({ at: minute(i), value })
  }

  it('as the only one', async () => {
    open('heart-rate')
    h.google.pageSize = 1
    googleHas([0, 60], [0, 80])
    await h.sync()
    googleHas([0, 80])
    await h.sync()
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80'])
    h.expectRebuildEqualsLive()
  })

  it('as the first one, ahead of a new page', async () => {
    open('heart-rate')
    const page = (value: number, nextPageToken?: string) => ({ dataPoints: [h.pointOf({ at: minute(0), value })], nextPageToken })
    await h.sync(undefined, undefined, { '': page(60, 'middle'), middle: page(80, 'last'), last: page(90) })
    await h.sync(undefined, undefined, { '': page(80, 'last'), last: page(91) })
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 85.5'])
    h.expectRebuildEqualsLive()
  })
})

describe('a record deleted as one type and restored as another', () => {
  it('stays when the other type has answers', () => {
    open('weight')
    const bodyFat = () => new RawArchive(h.db).put({
      personId: h.personId, dataType: 'body-fat', requestParams: { source: 'companion' }, windowStartMs: 0, windowEndMs: 1,
      fetchedAtMs: h.now(), httpStatus: 200, body: '{"dataPoints":[]}', deduplicate: 'latest',
    })
    bodyFat()
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    h.moveClock(1_000)
    h.db.transaction((tx) => new CompanionRecords(tx).applyDeletions(
      h.personId, [{ recordId: 'a', dataType: 'body-fat', deletedAtMs: h.now() }], new SampleKeys(tx),
    ))
    h.upload([['a', { at: MONDAY, value: 80_000 }]])
    expect(h.readings()).toEqual(['0 2026-08-17T06:00 80000'])
    h.expectRebuildEqualsLive()
  })
})
