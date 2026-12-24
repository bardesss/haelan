import { describe, expect, it } from 'vitest'
import { inReplayOrder, placeOfDeletion } from '../src/rebuild/answerOrder.ts'
import type { ArchivedPayload } from '../src/store/rawArchive.ts'

/** Rows as `listFor` answers them, each stored after the one with the `ref` below its own. */
const rows = (...all: Array<{ ref: number, at: number, type?: string, call?: string, lifted?: boolean }>) =>
  all.map(({ ref, at, type = 'weight', call, lifted }): ArchivedPayload => ({
    id: `r${ref}`, dataType: type, windowStartMs: 0, windowEndMs: 1, fetchedAtMs: at, fetchEpisodeId: call ?? null, ref,
    requestParams: JSON.stringify(lifted ? { lifted: [{ recordId: 'a', dataType: type, deletedAtMs: at - 1 }] } : {}),
  })).sort((a, b) => a.fetchedAtMs - b.fetchedAtMs)
const order = (payloads: ArchivedPayload[]) => inReplayOrder(payloads).map((row) => row.ref)

describe('the order a replay takes the answers in', () => {
  it('is that of the fetch times under a clock that never went back', () => {
    expect(order(rows(
      { ref: 1, at: 10 }, { ref: 2, at: 20, lifted: true }, { ref: 3, at: 30, type: 'sleep' },
      { ref: 4, at: 40, call: 'x' }, { ref: 5, at: 41, call: 'x' }, { ref: 6, at: 50, lifted: true }, { ref: 7, at: 60 },
    ))).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('puts what was stored after an ended deletion behind it, also with an earlier time', () => {
    expect(order(rows(
      { ref: 1, at: 100 }, { ref: 2, at: 120, lifted: true }, { ref: 3, at: 130 }, { ref: 4, at: 10 }, { ref: 5, at: 20 },
    ))).toEqual([1, 2, 3, 4, 5])
  })

  it('leaves another type, and a type without an ended deletion, where they were', () => {
    expect(order(rows(
      { ref: 1, at: 100, lifted: true }, { ref: 2, at: 110, type: 'sleep' }, { ref: 3, at: 10, type: 'sleep' }, { ref: 4, at: 20 },
    ))).toEqual([3, 1, 4, 2])
    expect(order(rows({ ref: 1, at: 100 }, { ref: 2, at: 10 }))).toEqual([2, 1])
  })

  // The second page was new and the first came again, which is stored after it.
  it('keeps the pages of one call in their own order', () => {
    expect(order(rows(
      { ref: 1, at: 5, lifted: true }, { ref: 3, at: 10, call: 'x' }, { ref: 2, at: 11, call: 'x' },
    ))).toEqual([1, 3, 2])
  })
})

describe('the place of a deletion among the answers', () => {
  it.each([
    ['between two answers', [10, 20, 30], 25, 3, 2],
    ['after an answer of the same time', [10, 20, 30], 20, 3, 2],
    ['before all of them', [10, 20, 30], 5, 3, 0],
    ['at the end', [10, 20, 30], 35, 3, 3],
    ['no later than the answer that ended it', [10, 20, 30], 25, 1, 1],
    ['with the clock ahead, among the answers of then', [100, 120, 10, 20], 110, 4, 1],
    ['with the clock ahead, after the last answer of then', [100, 10, 20], 110, 3, 1],
    ['after the clock was corrected', [100, 120, 10, 20], 15, 4, 3],
    ['of an answer that was asked for just before it', [100, 10, 20], 21, 2, 2],
  ])('%s', (_, times, atMs, end, place) => {
    expect(placeOfDeletion(times, atMs, end, 40)).toBe(place)
  })
})
