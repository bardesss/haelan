import { answerRowOf, deletedAfter } from '../store/rawArchive.ts'
import type { ArchivedPayload, NotedDeletion } from '../store/rawArchive.ts'
import type { Deletion } from '../store/companionRecords.ts'

/**
 * The archived answers in the order they were stored, which is the order the live data was written in.
 *
 * `ref` counts up with every row, whatever the server clock said. The fetch time does not: after a
 * clock that ran ahead was corrected, later answers have an earlier time, and replaying them first
 * would let a deletion take readings that the phone or Google still has. An answer of Google also
 * carries the time it was asked for, and a phone upload can be stored before it arrives.
 *
 * The rows of one call stay together and in the order they were asked for, at the last row that was
 * stored for it, since the call was written after that.
 */
export function inReplayOrder(
  payloads: readonly ArchivedPayload[], { writtenAt }: ArchiveOrder = archiveOrder(payloads),
  nextPageTokenOf: (page: ArchivedPayload) => string | null = () => null,
): ArchivedPayload[] {
  const sorted = [...payloads].sort((a, b) => writtenAt(a) - writtenAt(b) || a.ref - b.ref)
  const ordered: ArchivedPayload[] = []
  for (let from = 0, to = 0; from < sorted.length; from = to) {
    while (to < sorted.length && writtenAt(sorted[to]!) === writtenAt(sorted[from]!)) to++
    for (const page of pagesInOrder(sorted.slice(from, to), nextPageTokenOf)) ordered.push(page)
  }
  return ordered
}

/**
 * The pages of one call as they were asked for, from the order they were stored in. That is the same,
 * except that pages which came before are stored again behind the new ones. Then each page is found by
 * the token the one before it answered. The times decide only when those do not lead past every page,
 * since the clock can be set back between two pages.
 */
function pagesInOrder(
  pages: readonly ArchivedPayload[], nextPageTokenOf: (page: ArchivedPayload) => string | null,
): readonly ArchivedPayload[] {
  const again = pages.filter((page) => answerRowOf(page) !== page.id).length
  if (again === 0 || again === pages.length) return pages

  const askedWith = new Map(pages.map((page) => [requestedPageToken(page.requestParams), page]))
  const ordered = new Set<ArchivedPayload>()
  let page = askedWith.get(null)
  while (page !== undefined && !ordered.has(page)) {
    ordered.add(page)
    const token = nextPageTokenOf(page)
    page = token === null ? undefined : askedWith.get(token)
  }
  return ordered.size === pages.length ? [...ordered]
    : [...pages].sort((a, b) => a.fetchedAtMs - b.fetchedAtMs || a.ref - b.ref)
}

/** The pageToken a list page was requested with, or null when it has none. */
export function requestedPageToken(requestParams: string): string | null {
  try {
    const parsed: unknown = JSON.parse(requestParams)
    if (typeof parsed !== 'object' || parsed === null || !('pageToken' in parsed)) return null
    const token = (parsed as { pageToken: unknown }).pageToken
    return typeof token === 'string' ? token : null
  } catch {
    return null
  }
}

/** The order in which answers were written and records deleted, as far as the archive has it. */
export interface ArchiveOrder {
  /** The step in which the answer of a row was written. */
  writtenAt: (row: ArchivedPayload) => number
  /** The steps of a deletion. None when no row notes it, as before 2.27.0. */
  deletedAt: (deletion: Deletion) => readonly number[]
}

/** Counts a step for each row, and for each deletion noted on it, in the order they happened. */
export function archiveOrder(payloads: readonly ArchivedPayload[]): ArchiveOrder {
  const callOf = (row: ArchivedPayload) => row.fetchEpisodeId ?? row.id
  const written = new Map<string, number>()
  const deleted = new Map<number, Array<{ note: NotedDeletion, step: number }>>()
  let step = 0
  for (const row of [...payloads].sort((a, b) => a.ref - b.ref)) {
    written.set(callOf(row), ++step)
    for (const note of deletedAfter(row.requestParams)) {
      deleted.set(note.atMs, [...deleted.get(note.atMs) ?? [], { note, step: ++step }])
    }
  }
  return {
    writtenAt: (row) => written.get(callOf(row))!,
    deletedAt: ({ recordId, deletedAtMs }) =>
      (deleted.get(deletedAtMs) ?? []).filter(({ note }) => note.has(recordId)).map(({ step: at }) => at),
  }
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
 * Where a deletion can belong that the archive has no step for, as from before 2.27.0. Among answers
 * with these `times`, in the order they were stored, that is before the answer at which index, at most
 * `end`, lowest first. There is always one.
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
