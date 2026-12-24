import { liftedBy } from '../store/rawArchive.ts'
import type { ArchivedPayload } from '../store/rawArchive.ts'

/**
 * The archived answers in the order a replay takes them: by fetch time, as `listFor` answers them,
 * except after a deletion that was ended.
 *
 * A server clock that ran ahead and was corrected gives later answers an earlier time. For most of
 * them that is only a matter of which value is last. When one of them came after the answer that
 * brought a deleted record back, replaying it before would let the deletion take its readings, which
 * the phone or Google still has. `ref` counts up with every row that is stored, whatever the clock
 * says, so from the first such answer on the answers of that type go by `ref`. The rows of one call
 * stay together and in their own order, at the last row that was stored for it.
 *
 * Each type keeps the places it had among the others, and a type without an ended deletion keeps
 * the order it came in.
 */
export function inReplayOrder(payloads: readonly ArchivedPayload[]): readonly ArchivedPayload[] {
  const callOf = (row: ArchivedPayload) => row.fetchEpisodeId ?? row.id
  const noted = new Set(payloads.filter((row) => liftedBy(row.requestParams).length > 0).map((row) => row.dataType))
  if (noted.size === 0) return payloads
  const ordered = [...payloads]
  for (const dataType of noted) {
    const places = payloads.flatMap((row, i) => row.dataType === dataType ? [i] : [])
    const rows = places.map((i) => payloads[i]!)
    const storedAt = new Map<string, number>()
    for (const row of rows) storedAt.set(callOf(row), Math.max(storedAt.get(callOf(row)) ?? 0, row.ref))
    const at = (row: ArchivedPayload) => storedAt.get(callOf(row))!
    const from = rows.reduce((least, row) => liftedBy(row.requestParams).length > 0 ? Math.min(least, at(row)) : least, Infinity)
    const sorted = [
      ...rows.filter((row) => at(row) < from),
      ...rows.filter((row) => at(row) >= from).sort((a, b) => at(a) - at(b)),
    ]
    for (const [i, place] of places.entries()) ordered[place] = sorted[i]!
  }
  return ordered
}

/**
 * Where a deletion can belong among answers fetched at `times`, when the clock may have gone back:
 * the index of the answer it comes before, at most `end`, lowest first. There is always one.
 *
 * An answer at the same time comes first. Next to the place between an earlier and a later answer
 * there is the moment the clock was corrected, where the times say little: a deletion there is either
 * from after the last answer of when the clock was ahead, or from before the first one since. When the
 * time fits nowhere, it is the last place next to which it fits best. `nowMs` is the time at the end.
 */
export function placesOfDeletion(times: readonly number[], nowMs: number): (atMs: number, end: number) => number[] {
  const all = [...times, nowMs]
  const corrections = all.flatMap((first, at) => {
    const last = all[at - 1]
    if (last === undefined || first >= last) return []
    return [{
      at, first, last,
      // The latest time before the clock went ahead, and the earliest one after it was that late again.
      from: all.slice(0, at).reduce((most, time) => time <= first ? Math.max(most, time) : most, -Infinity),
      until: all.slice(at).reduce((least, time) => time > last ? Math.min(least, time) : least, Infinity),
    }]
  })
  return (atMs, end) => {
    const places = new Set(corrections
      .filter(({ first, last, from, until }) => (from <= atMs && atMs < first) || (last <= atMs && atMs < until))
      .map(({ at }) => at))
    let best = end
    let least = Infinity
    for (let i = end; i >= 0; i--) {
      const before = all[i - 1] ?? -Infinity
      const after = all[i]!
      // Ahead of the first answer there was nothing to delete, so that is only for when nothing fits.
      if (i > 0 && before <= atMs && atMs < after) places.add(i)
      const off = Math.min(Math.abs(atMs - before), Math.abs(atMs - after))
      if (off < least || (i === 0 && off === least)) [best, least] = [i, off]
    }
    const possible = [...places].filter((place) => place <= end).sort((a, b) => a - b)
    return possible.length > 0 ? possible : [best]
  }
}
