import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { companionDeletions } from '../db/schema/index.ts'
import { dataTypeById } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import { readEnvelope } from '../api/envelope.ts'
import { mapWindowSamples, recordIdsOf } from '../api/mapSamples.ts'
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

/**
 * Notes, once and before an upgrade empties the live data, which of Google's newest answers that data
 * still shows. Answers how many it noted.
 *
 * Until 2.27.0 an answer that came again was not archived again, also when it put back a reading that
 * a deletion had taken. A rebuild of such an archive ends without that reading, although Google still
 * has it. The live data knows better: when each reading of the newest answer of a window is there
 * with the same value, that answer was right at the end, and a repeat of it (RawArchive.repeat) makes
 * the replay end there too. An answer with a reading that is gone or different says nothing about
 * when that happened and gets no note, so an entry that was deleted does not come back.
 *
 * Only a phone deletes or moves records in an older archive, so only an answer with a source the phone
 * also sent under can have lost something. Uploads of the phone get no note: the status page and the
 * cursors route read their time as the last time the phone was there.
 *
 * Runs in the transaction of the rebuild. When that fails or is interrupted the notes go with it, and
 * the next start makes them again from live data that is still whole.
 */
export function noteLiveAnswers(tx: DbOrTx, input: {
  personId: string, payloads: readonly ArchivedPayload[], sources: SourceRegistry, keys: SampleKeys, nowMs: number,
}): number {
  const { personId, sources, keys, nowMs } = input
  const archive = new RawArchive(tx)
  const pagesOf = new Map<string, Page[]>()
  const phoneSources = new Map<string, Set<string | null>>()
  for (const payload of [...input.payloads].sort((a, b) => b.ref - a.ref)) {
    const params = paramsOf(payload.requestParams)
    if (params === undefined || 'range' in params) continue
    if (params['source'] === COMPANION_SOURCE) {
      const source = typeof params['dataSource'] === 'string' ? params['dataSource'] : null
      phoneSources.set(payload.dataType, (phoneSources.get(payload.dataType) ?? new Set()).add(source))
      continue
    }
    const key = `${payload.dataType} ${payload.windowStartMs} ${payload.windowEndMs}`
    const token = typeof params['pageToken'] === 'string' ? params['pageToken'] : null
    const pages = pagesOf.get(key)
    if (pages) pages.push({ payload, token })
    else pagesOf.set(key, [{ payload, token }])
  }
  if (phoneSources.size === 0) return 0

  const deletedTypes = new Set(tx.selectDistinct({ dataType: companionDeletions.dataType }).from(companionDeletions)
    .where(eq(companionDeletions.personId, personId)).all().map((row) => row.dataType))
  /** Whether something in this archive can have taken a reading of the type. */
  const canLose = (t: DataType | undefined): t is DataType =>
    t?.target === 'samples' && phoneSources.has(t.id)
    // A record of one reading takes its old one along when it moves. A series never moves.
    && (!SERIES_METRICS.has(t.metric) || deletedTypes.has(t.id))

  const differs = readingsComparer(tx, keys)
  const noted: ArchivedPayload[][] = []
  // By record, over every newest answer stored later than the one at hand.
  const namedLater = new Set<string>()
  // The one stored last first, as `payloads` was sorted.
  for (const pages of pagesOf.values()) {
    const t = dataTypeById(pages[0]!.payload.dataType)
    if (!canLose(t)) continue
    try {
      const answer = newestAnswer(pages, (id) => archive.getBody(personId, id))
      if (answer === undefined) continue
      const rows = mapWindowSamples({
        dataType: t, personId,
        resolveSource: (dataSource) => sources.resolve(personId, dataSource, nowMs, tx),
        pages: answer.map(({ payload, body }) => ({ body, rawPayloadId: payload.id })),
      })
      const names = new Set(rows.flatMap(recordIdsOf))
      // A repeat of the older one would move the record back, and take the reading at its new place.
      const movedSince = [...names].some((name) => namedLater.has(name))
      for (const name of names) namedLater.add(name)
      const ofPhone = phoneSources.get(t.id)!
      if (movedSince || !rows.some((row) => ofPhone.has(null) || ofPhone.has(row.sourceId))) continue
      if (!differs(rows)) noted.push(answer.map(({ payload }) => payload))
    } catch (error) {
      // The replay counts and reports a page that cannot be read.
      if (isFatalRebuildError(error)) throw error
    }
  }

  // In the order they were stored, which is the order a replay without them writes them in.
  for (const answer of noted.reverse()) archive.repeatForUpgrade(personId, answer.map((page) => page.id), nowMs)
  return noted.length
}

interface Page { payload: ArchivedPayload, token: string | null }
interface PageWithBody extends Page { body: string }

/**
 * The pages of the newest answer of one window, first page first, or undefined when they are not all
 * found. `pages` is every list page of the window, the one stored last first.
 *
 * A page that came again is only in the archive where it first came, so an answer can be spread over
 * the rows of several calls. Tokens put it together: a page names the one after it, and is archived
 * with the token it was asked for with. Whether it is what the live data has, that data decides.
 */
function newestAnswer(pages: readonly Page[], bodyOf: (id: string) => string): PageWithBody[] | undefined {
  const read = new Map<Page, { body: string, next: string | null }>()
  const open = (page: Page) => {
    let known = read.get(page)
    if (known === undefined) {
      const body = bodyOf(page.payload.id)
      const envelope = readEnvelope(body, 'dataPoints')
      const next = envelope.readable ? envelope.body['nextPageToken'] : undefined
      known = { body, next: typeof next === 'string' && next !== '' ? next : null }
      read.set(page, known)
    }
    return known
  }
  const answer = [pages[0]!]
  while (answer[0]!.token !== null) {
    const before = pages.find((page) => !answer.includes(page) && open(page).next === answer[0]!.token)
    if (before === undefined) return undefined
    answer.unshift(before)
  }
  for (let next = open(answer.at(-1)!).next; next !== null; next = open(answer.at(-1)!).next) {
    const after = pages.find((page) => !answer.includes(page) && page.token === next)
    if (after === undefined) return undefined
    answer.push(after)
  }
  return answer.map((page) => ({ ...page, body: open(page).body }))
}

function paramsOf(requestParams: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(requestParams)
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}
