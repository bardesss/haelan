import type { ArchivedPayload } from '../store/rawArchive.ts'

/**
 * The archived answers in the order they were stored, which is the order the live data was written in.
 *
 * `ref` counts up with every row, whatever the server clock said. The fetch time does not: after a
 * clock that ran ahead was corrected, later answers have an earlier time, and replaying them first
 * would let a deletion take readings that the phone or Google still has. An answer of Google also
 * carries the time it was asked for, and a phone upload can be stored before it arrives.
 *
 * The rows of one call stay together and in the order they were asked for, at the last row that was
 * stored for it, since the call was written after that. Pages with the same time, as an upgrade stores
 * them, go in the order they were stored.
 */
export function inReplayOrder(payloads: readonly ArchivedPayload[]): ArchivedPayload[] {
  const callOf = (row: ArchivedPayload) => row.fetchEpisodeId ?? row.id
  const storedAt = new Map<string, number>()
  for (const row of payloads) storedAt.set(callOf(row), Math.max(storedAt.get(callOf(row)) ?? 0, row.ref))
  return [...payloads].sort((a, b) => storedAt.get(callOf(a))! - storedAt.get(callOf(b))!
    || a.fetchedAtMs - b.fetchedAtMs || a.ref - b.ref)
}

/**
 * How far a time may go back because an answer was slow. A page is asked for five times at most, with
 * up to a minute in between. Further back, the clock was corrected.
 */
const SLOW_ANSWER_MS = 10 * 60_000

/** A place a deletion can have: before the answer at this index. */
export interface Place {
  index: number
  /** Only possible when the clock was corrected by less than a slow answer takes. */
  unlikely: boolean
}

/**
 * Where a deletion can belong among answers with these `times`, in the order they were stored: before
 * the answer at which index, at most `end`, lowest first. There is always one.
 *
 * An answer at the same time comes first. Next to the place between an earlier and a later answer
 * there is each moment the clock went back, where the times say little: a deletion there is either
 * from after the last answer before that, or from before the first one since. `nowMs` is the time
 * at the end.
 *
 * A time that fits nowhere is from a moment the clock was elsewhere with nothing stored. The deletion
 * then goes next to the nearest time, the last one when several are as near. That is a guess: when it
 * is too late, the deletion can take a reading that Google still has.
 */
export function placesOfDeletion(times: readonly number[], nowMs: number): (atMs: number, end: number) => Place[] {
  const all = [...times, nowMs]
  const starts = all.flatMap((time, i) => i === 0 || time < all[i - 1]! ? [i] : [])
  const wentBack = starts.slice(1).map((index) => {
    const [last, first] = [all[index - 1]!, all[index]!]
    // The latest time before the clock went ahead, and the first one after it was that late again.
    let from = -Infinity
    for (let i = index - 1; i >= 0; i--) if (all[i]! <= first && all[i]! > from) from = all[i]!
    let until = Infinity
    for (let i = index; i < all.length; i++) if (all[i]! > last) { until = all[i]!; break }
    return { index, last, first, from, until, unlikely: last - first < SLOW_ANSWER_MS }
  })

  return (atMs, end) => {
    const places: Place[] = []
    for (const { index, last, first, from, until, unlikely } of wentBack) {
      if ((from <= atMs && atMs < first) || (last <= atMs && atMs < until)) places.push({ index, unlikely })
    }
    // Between two answers there is at most one place in each stretch where the times only go up.
    for (const [i, start] of starts.entries()) {
      const stop = starts[i + 1] ?? all.length
      if (atMs < all[start]! || atMs >= all[stop - 1]!) continue
      let [low, high] = [start, stop - 1]
      while (low < high) {
        const middle = (low + high) >> 1
        if (all[middle]! > atMs) high = middle
        else low = middle + 1
      }
      places.push({ index: low, unlikely: false })
    }
    const possible = places.filter(({ index }) => index <= end).sort((a, b) => a.index - b.index)
    if (possible.length > 0) return possible

    let best = end
    let least = Infinity
    for (let i = end; i >= 0; i--) {
      const off = Math.min(Math.abs(atMs - (all[i - 1] ?? -Infinity)), Math.abs(atMs - all[i]!))
      // Ahead of the first answer there was nothing to delete, but nothing before it fits better.
      if (off < least || (i === 0 && off === least)) [best, least] = [i, off]
    }
    return [{ index: best, unlikely: false }]
  }
}
