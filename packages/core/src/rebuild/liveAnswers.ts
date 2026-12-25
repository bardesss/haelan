import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { companionDeletions } from '../db/schema/index.ts'
import { dataTypeById } from '../api/catalogue.ts'
import { readEnvelope } from '../api/envelope.ts'
import { mapWindowSamples, recordIdsOf } from '../api/mapSamples.ts'
import type { SampleRow } from '../api/mapSamples.ts'
import { COMPANION_SOURCE, RawArchive } from '../store/rawArchive.ts'
import type { ArchivedPayload } from '../store/rawArchive.ts'
import { SERIES_METRICS } from '../store/companionRecords.ts'
import type { SourceRegistry } from '../store/sources.ts'
import { readingsComparer } from '../sync/repeatedAnswer.ts'
import { isFatalRebuildError } from './fatalError.ts'

/** The mapping version of the first release that archives an answer again when it changed a reading. */
const REPEATS_SINCE_MAPPING = 7

/** Whether a person's archive can lack repeated answers, as every one written before 2.27.0 does. */
export function lacksRepeats(builtMappingVersion: number | null): boolean {
  return builtMappingVersion === null || builtMappingVersion < REPEATS_SINCE_MAPPING
}

/** How many answers of a window are compared with the live data, the one stored last first. */
const MAX_TRIED = 3

/**
 * Notes, once and before an upgrade empties the live data, which of Google's answers that data still
 * shows. Answers how many it noted.
 *
 * Until 2.27.0 an answer that came again was not archived again, also when it put back a reading that
 * a deletion had taken. A rebuild of such an archive ends without that reading, although Google still
 * has it. The live data knows better: when each reading of an answer is there with the same value, a
 * repeat of that answer (RawArchive.repeat) makes the replay end with those readings too. An answer
 * with a reading that is gone or different says nothing about when that happened and gets no note, so
 * an entry that was deleted does not come back.
 *
 * Of each window that is the last such answer among the few that were stored last. It need not be the
 * very last: when Google came back to an earlier answer, that one was not stored again either.
 *
 * A note must never do harm. The replay moves an entry of Google that has another time or source in a
 * later answer, and 2.26.0 left its old place in the live data. A note of the older answer would move
 * the entry back. So there is none when any page stored later has an entry of it somewhere else.
 *
 * Only an answer with a source the phone also sent under gets one, since in an older archive only the
 * phone deletes or moves records in the live data. Uploads of the phone get none: the status page and
 * the cursors route read their time as the last time the phone was there.
 *
 * Runs in the transaction of the rebuild. When that fails or is interrupted the notes go with it, and
 * the next start makes them again from live data that is still whole.
 */
export function noteLiveAnswers(tx: DbOrTx, input: {
  personId: string, payloads: readonly ArchivedPayload[], sources: SourceRegistry, keys: SampleKeys, nowMs: number,
}): number {
  const { personId, sources, keys, nowMs } = input
  const archive = new RawArchive(tx)
  const pagesByType = new Map<string, Page[]>()
  const phoneSources = new Map<string, Set<string | null>>()
  for (const payload of [...input.payloads].sort((a, b) => b.ref - a.ref)) {
    const params = paramsOf(payload.requestParams)
    if (params === undefined || 'range' in params) continue
    if (params['source'] === COMPANION_SOURCE) {
      const source = typeof params['dataSource'] === 'string' ? params['dataSource'] : null
      phoneSources.set(payload.dataType, (phoneSources.get(payload.dataType) ?? new Set()).add(source))
      continue
    }
    const page = { payload, token: typeof params['pageToken'] === 'string' ? params['pageToken'] : null }
    const pages = pagesByType.get(payload.dataType)
    if (pages) pages.push(page)
    else pagesByType.set(payload.dataType, [page])
  }

  const deletedTypes = new Set(tx.selectDistinct({ dataType: companionDeletions.dataType }).from(companionDeletions)
    .where(eq(companionDeletions.personId, personId)).all().map((row) => row.dataType))
  const differs = readingsComparer(tx, keys)
  const bodyOf = (page: Page) => archive.getBody(personId, page.payload.id)
  const noted: Page[][] = []
  for (const [dataType, pages] of pagesByType) {
    const t = dataTypeById(dataType)
    const ofPhone = phoneSources.get(dataType)
    if (t?.target !== 'samples' || ofPhone === undefined) continue
    // A record of one reading takes its old one along when it moves. A series never moves.
    const series = SERIES_METRICS.has(t.metric)
    if (series && !deletedTypes.has(t.id)) continue

    const rowsOf = (answer: readonly Page[]) => mapWindowSamples({
      dataType: t, personId, resolveSource: (dataSource) => sources.resolve(personId, dataSource, nowMs, tx),
      pages: answer.map((page) => ({ body: bodyOf(page), rawPayloadId: page.payload.id })),
    })
    const shown = [...byWindow(pages)].flatMap((ofWindow) => {
      for (const answer of lastAnswers(ofWindow, bodyOf)) {
        const rows = readable(() => rowsOf(answer))
        if (rows === undefined || rows.length === 0) continue
        if (!rows.some((row) => ofPhone.has(null) || ofPhone.has(row.sourceId))) continue
        // Without the rows: all heart rate of a few years is too much to keep.
        if (!differs(rows)) return [{ answer, places: series ? NO_PLACES : placesIn(rows) }]
      }
      return []
    })
    noted.push(...withoutMoved(shown, pages, rowsOf))
  }

  // In the order they were stored, which is the order a replay without them writes them in.
  noted.sort((a, b) => storedAt(a) - storedAt(b))
  for (const answer of noted) archive.repeatForUpgrade(personId, answer.map(({ payload }) => payload.id), nowMs)
  return noted.length
}

interface Page { payload: ArchivedPayload, token: string | null }

/** Which readings each named entry has, by its name. */
type Places = ReadonlyMap<string, ReadonlySet<string>>
const NO_PLACES: Places = new Map()

/** An answer was written after the last of its pages was stored. */
const storedAt = (answer: readonly Page[]) => Math.max(...answer.map(({ payload }) => payload.ref))
const firstStoredAt = (answer: readonly Page[]) => Math.min(...answer.map(({ payload }) => payload.ref))

/** The pages of each window, in the order they were given. */
function byWindow(pages: readonly Page[]): Iterable<Page[]> {
  const windows = new Map<string, Page[]>()
  for (const page of pages) {
    const key = `${page.payload.windowStartMs} ${page.payload.windowEndMs}`
    const known = windows.get(key)
    if (known) known.push(page)
    else windows.set(key, [page])
  }
  return windows.values()
}

/**
 * Leaves out each answer with an entry that a page stored later has at another place. `pages` is
 * every list page of the type, the one stored last first.
 *
 * Every page counts, not only those of the answers a window ended with: the replay writes them all, and
 * moves the entry for each. One that cannot be read could name anything. Later is after the first page
 * of the answer that was stored: a call that broke off can fit a second page from long before it.
 */
function withoutMoved(
  shown: readonly { answer: Page[], places: Places }[], pages: readonly Page[],
  rowsOf: (answer: readonly Page[]) => SampleRow[],
): Page[][] {
  // Google does not name most readings, and then there is nothing to look for.
  const free = shown.filter(({ places }) => places.size === 0).map(({ answer }) => answer)
  const named = shown.filter(({ places }) => places.size > 0)
    .sort((a, b) => firstStoredAt(b.answer) - firstStoredAt(a.answer))
  const placesLater = new Map<string, Set<string>>()
  let next = 0
  for (const { answer, places } of named) {
    for (; next < pages.length && pages[next]!.payload.ref > firstStoredAt(answer); next++) {
      const later = readable(() => rowsOf([pages[next]!]))
      if (later === undefined) return free
      for (const [name, there] of placesIn(later)) {
        const known = placesLater.get(name)
        if (known) for (const place of there) known.add(place)
        else placesLater.set(name, there)
      }
    }
    const moved = [...places].some(([name, here]) => [...placesLater.get(name) ?? []].some((place) => !here.has(place)))
    if (!moved) free.push(answer)
  }
  return free
}

function placesIn(rows: readonly SampleRow[]): Map<string, Set<string>> {
  const placesOf = new Map<string, Set<string>>()
  for (const row of rows) {
    for (const name of recordIdsOf(row)) {
      const places = placesOf.get(name) ?? new Set()
      placesOf.set(name, places.add(`${row.sourceId} ${row.metric} ${row.utcMs}`))
    }
  }
  return placesOf
}

/**
 * The answers of one window that were stored last, latest first, each with its first page first.
 * `pages` is every list page of the window, the one stored last first.
 *
 * A page that came again is only in the archive where it first came, so an answer can be spread over
 * the rows of several calls. Tokens put it together: a page names the one after it, and is archived
 * with the token it was asked for with. An answer of which a page is not found is left out. Whether
 * one is what the live data has, that data decides.
 */
function* lastAnswers(pages: readonly Page[], bodyOf: (page: Page) => string): Generator<Page[]> {
  // Only the token is kept: a day of heart rate can be here many times.
  const tokens = new Map<Page, string | null | undefined>()
  /** The token of the page after this one, null for a last page, undefined for one that cannot be read. */
  const nextOf = (page: Page): string | null | undefined => {
    if (!tokens.has(page)) {
      const envelope = readable(() => readEnvelope(bodyOf(page), 'dataPoints'))
      const next = envelope?.readable ? envelope.body['nextPageToken'] : undefined
      tokens.set(page, envelope?.readable ? (typeof next === 'string' && next !== '' ? next : null) : undefined)
    }
    return tokens.get(page)
  }
  // A page can be in several answers, so only the same pages together count as tried.
  const tried = new Set<string>()
  for (let i = 0; i < pages.length && tried.size < MAX_TRIED; i++) {
    const answer = answerWith(pages.slice(i), nextOf)
    const key = (answer ?? [pages[i]!]).map(({ payload }) => payload.ref).join(' ')
    if (tried.has(key)) continue
    tried.add(key)
    if (answer !== undefined) yield answer
  }
}

/** The answer the first of `pages` belongs to, made of these pages, or undefined when one is missing. */
function answerWith(pages: readonly Page[], nextOf: (page: Page) => string | null | undefined): Page[] | undefined {
  const answer = [pages[0]!]
  while (answer[0]!.token !== null) {
    const before = pages.find((page) => !answer.includes(page) && nextOf(page) === answer[0]!.token)
    if (before === undefined) return undefined
    answer.unshift(before)
  }
  for (let next = nextOf(answer.at(-1)!); next !== null; next = nextOf(answer.at(-1)!)) {
    const after = pages.find((page) => !answer.includes(page) && page.token === next)
    if (next === undefined || after === undefined) return undefined
    answer.push(after)
  }
  return answer
}

/** What `read` answers, or undefined when an archived body is damaged. The replay reports such a page. */
function readable<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch (error) {
    if (isFatalRebuildError(error)) throw error
    return undefined
  }
}

function paramsOf(requestParams: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(requestParams)
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}
