import { describe, expect, it } from 'vitest'
import { inReplayOrder, placesOfDeletion } from '../src/rebuild/answerOrder.ts'
import type { ArchivedPayload } from '../src/store/rawArchive.ts'

/** Rows as `listFor` answers them, each stored after the one with the `ref` below its own. */
const rows = (...all: Array<{ ref: number, at: number, type?: string, call?: string, lifted?: boolean, repeats?: string, asked?: string | null }>) =>
  all.map(({ ref, at, type = 'weight', call, lifted, repeats, asked }): ArchivedPayload => ({
    id: `r${ref}`, dataType: type, windowStartMs: 0, windowEndMs: 1, fetchedAtMs: at, fetchEpisodeId: call ?? null, ref,
    requestParams: JSON.stringify({ repeats, pageToken: asked, ...(lifted ? { lifted: [{ recordId: 'a', dataType: type, deletedAtMs: at - 1 }] } : {}) }),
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

  it('is that of storage for every type, with and without an ended deletion', () => {
    expect(order(rows(
      { ref: 1, at: 100 }, { ref: 2, at: 110, type: 'sleep' }, { ref: 3, at: 10, type: 'sleep' }, { ref: 4, at: 20 },
    ))).toEqual([1, 2, 3, 4])
  })

  it('puts a call at the last row stored for it', () => {
    expect(order(rows(
      { ref: 1, at: 10, call: 'x' }, { ref: 2, at: 11 }, { ref: 3, at: 12, call: 'x' }, { ref: 4, at: 13 },
    ))).toEqual([2, 1, 3, 4])
  })

  // The second page was new and the first came again, which is stored after it.
  it.each([
    ['their tokens', { r3: 'b', r2: 'c' } as Record<string, string>, [3, 2, 4]],
    ['their times when the tokens do not lead past all', { r3: 'b' } as Record<string, string>, [2, 4, 3]],
  ])('orders a call with new and repeated pages by %s', (_, answered, expected) => {
    const pages = rows(
      { ref: 3, at: 50, call: 'x', repeats: 'r0', asked: null }, { ref: 2, at: 10, call: 'x', asked: 'b' },
      { ref: 4, at: 11, call: 'x', repeats: 'r1', asked: 'c' },
    )
    expect(inReplayOrder(pages, undefined, (page) => answered[page.id] ?? null).map((row) => row.ref)).toEqual(expected)
  })

  it('goes by the times of one call when a page came again and no token tells more', () => {
    expect(order(rows(
      { ref: 1, at: 5, lifted: true }, { ref: 3, at: 10, call: 'x', repeats: 'r1' }, { ref: 2, at: 11, call: 'x' },
    ))).toEqual([1, 3, 2])
  })

  it('keeps new pages of one call as they were stored, also with an earlier time', () => {
    expect(order(rows({ ref: 1, at: 50, call: 'x' }, { ref: 2, at: 10, call: 'x' }, { ref: 3, at: 11, call: 'x' }))).toEqual([1, 2, 3])
  })
})

const hours = (n: number) => n * 3_600_000

describe('the places a deletion can have among the answers', () => {
  it.each([
    ['between two answers', [10, 20, 30], 40, 25, 3, [2]],
    ['after an answer of the same time', [10, 20, 30], 40, 20, 3, [2]],
    ['before all of them', [10, 20, 30], 40, 5, 3, [0]],
    ['at the end', [10, 20, 30], 40, 35, 3, [3]],
    ['no later than the answer that ended it', [10, 20, 30], 40, 25, 1, [1]],
    ['an answer that was asked for just before it', [100, 10, 20], 40, 21, 2, [2]],
    ['among the answers of when the clock was ahead', [100, 120, 10, 20], 40, 110, 4, [1]],
    ['after the last answer of when the clock was ahead', [100, 10, 20], 40, 110, 3, [1]],
    ['after the clock was corrected', [100, 120, 10, 20], 40, 15, 4, [3]],
    ['before the clock went ahead or right after the correction', [5, 100, 10, 20], 40, 7, 4, [1, 2]],
    ['long before the clock went ahead', [5, 8, 100, 10, 20], 40, 7, 5, [1]],
    ['after the correction with no answer since', [5, 100], 40, 30, 2, [1, 2]],
    ['when the clock was ahead or once it was that late again', [100, 10, 20, 110], 130, 105, 4, [1, 3]],
    ['long after the clock was ahead', [100, 10, 110, 120], 130, 115, 4, [3]],
  ])('%s', (_, times, nowMs, atMs, end, places) => {
    expect(placesOfDeletion(times.map(hours), hours(nowMs))(hours(atMs), end).map(({ index }) => index)).toEqual(places)
  })
  it('one that only a correction shorter than a slow answer explains is marked', () => {
    const minutes = (n: number) => n * 60_000
    expect(placesOfDeletion([5, 4, 90].map(minutes), minutes(100))(minutes(6), 3))
      .toEqual([{ index: 1, unlikely: true }, { index: 2, unlikely: false }])
  })
})
