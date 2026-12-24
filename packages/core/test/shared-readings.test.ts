import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MONDAY, TUESDAY, openHousehold } from './sharedReadingsHarness.ts'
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
