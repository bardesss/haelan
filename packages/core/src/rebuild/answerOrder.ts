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
 * Where a deletion of `atMs` belongs among answers fetched at `times`: the index of the answer it
 * comes before, at most `end`. An answer at the same time comes first.
 *
 * With times that only go up there is one such place. After a clock was corrected there can be none
 * or more. Then it is the last one next to which the deletion's own time fits best, so a deletion
 * from the time the clock was ahead stays with the answers of that time. `endMs` is the time at the
 * end of `times`.
 */
export function placeOfDeletion(times: readonly number[], atMs: number, end: number, endMs: number): number {
  let best = end
  let least = Infinity
  for (let i = end; i >= 0 && least > 0; i--) {
    const before = times[i - 1]
    const after = times[i] ?? endMs
    // Ahead of the first answer there was nothing to delete, so that is never a perfect fit.
    const off = before === undefined ? (atMs < after ? after - atMs : Infinity)
      : before <= atMs && atMs < after ? 0 : Math.min(Math.abs(atMs - before), Math.abs(atMs - after)) + 1
    if (off < least) [best, least] = [i, off]
  }
  return best
}
