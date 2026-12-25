import { and, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import type { SampleKeys } from '../db/keys.ts'
import { DATA_TYPES, dataTypeById } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import { readEnvelope } from '../api/envelope.ts'
import { mapSamples, mapWindowSamples, recordIdsOf } from '../api/mapSamples.ts'
import type { SampleRow } from '../api/mapSamples.ts'
import { COMPANION_SOURCE, RawArchive } from '../store/rawArchive.ts'
import type { ArchivedPayload, PickedPage, PointRange } from '../store/rawArchive.ts'
import { SERIES_METRICS } from '../store/companionRecords.ts'
import type { SourceRegistry } from '../store/sources.ts'
import { readingsComparer } from '../sync/repeatedAnswer.ts'
import { requestedPageToken } from './answerOrder.ts'
import { isFatalRebuildError } from './fatalError.ts'

/** The mapping version of the first release that archives an answer again when it changed a reading. */
const REPEATS_SINCE_MAPPING = 7

/** Whether a person's archive can lack repeated answers, as every one written before 2.27.0 does. */
export function lacksRepeats(builtMappingVersion: number | null): boolean {
  return builtMappingVersion === null || builtMappingVersion < REPEATS_SINCE_MAPPING
}

/**
 * How often the readings are compared. A note can move an entry of the phone, and so take a reading from
 * where the entry was. The next comparison finds that one.
 */
const MAX_ROUNDS = 4

/** Part of an answer to write again: its pages as new archived rows. */
export interface NotedAnswer { dataType: DataType, pages: ArchivedPayload[] }

interface LiveInput {
  personId: string, payloads: readonly ArchivedPayload[], sources: SourceRegistry, keys: SampleKeys, nowMs: number
}

/** A reading of the live data that the rebuild lacks or has another value for. */
interface Missing extends Place {
  payloadRef: number, value: number | null, n: number, offset: number
  /** 1 when the rebuild has no reading there at all. */
  absent: number
}
interface Place { sourceRef: number, metricRef: number, utcMs: number, aggRef: number }

/**
 * The readings a person had before an upgrade emptied the live data, so that the first rebuild after it
 * ends with them.
 *
 * Until 2.27.0 an answer that came again was not archived again, not even when it changed a reading: it
 * put back one a deletion had taken, an older value, or an entry of the phone at its earlier place. The
 * archive does not say so, and a rebuild ends without it. The live data knows better, and says of each
 * reading which archived row wrote it last.
 *
 * So the rebuild compares what it made with what was there. For each reading that is gone or different
 * the archived row is mapped once more, and when that gives exactly this reading, only the points it
 * comes from are archived again (RawArchive.repeatPoints). Every later rebuild then ends the same.
 *
 * Nothing is noted for an entry of Google that a later answer has at another place: until 2.27.0 its old
 * place stayed in the live data, and a note would move the entry back there. When Google did move it back
 * the data looks the same, so then too only the next sync that asks for that day brings it back. A reading the rebuild has
 * and the live data had not is left alone, since Google can still have it. The next sync removes the
 * entries that Google no longer lists.
 *
 * Everything is in the transaction of the rebuild. When that fails or is interrupted the notes go with
 * it, and the next start makes them again from live data that is still whole.
 */
export class LiveReadings {
  readonly #tx: DbOrTx
  readonly #archive: RawArchive
  readonly #input: LiveInput
  readonly #byRef: ReadonlyMap<number, ArchivedPayload>
  readonly #differs: (rows: readonly SampleRow[]) => boolean
  readonly #liveLink: ReturnType<typeof linkOf>
  readonly #link: ReturnType<typeof linkOf>
  #rounds = 0

  /** Copies the readings, so call it before they are deleted. */
  constructor(tx: DbOrTx, input: LiveInput) {
    this.#tx = tx
    this.#archive = new RawArchive(tx)
    this.#input = input
    this.#differs = readingsComparer(tx, input.keys)
    this.#byRef = new Map(input.payloads.map((payload) => [payload.ref, payload]))
    this.drop()
    const personRef = input.keys.personRef(input.personId)
    tx.run(sql`create temp table live_samples as
      select source_ref, metric_ref, utc_ms, agg_ref, tz_offset_minutes, value, n, raw_payload_ref
      from main.samples s where person_ref = ${personRef} and raw_payload_ref is not null and ${this.#compared()}`)
    tx.run(sql`create temp table live_links as select record_id, source_ref, metric_ref, first_utc_ms, last_utc_ms
      from main.companion_record_samples where person_ref = ${personRef}`)
    tx.run(sql`create index temp.live_links_record on live_links (record_id)`)
    // Prepared once, since better-sqlite3 keeps every statement and these run for each name on a page.
    this.#liveLink = linkOf(tx, sql`temp.live_links`, sql`1`)
    this.#link = linkOf(tx, sql`main.companion_record_samples`, sql`person_ref = ${personRef}`)
  }

  /** Removes the copies. A rebuild that fails takes them along with everything else. */
  drop(): void {
    this.#tx.run(sql`drop table if exists temp.live_samples`)
    this.#tx.run(sql`drop table if exists temp.live_links`)
  }

  /**
   * Which readings are copied. A series is nearly all readings there are, and Google alone never goes back
   * to an older value of one. So of a series only what lies where the phone sent any.
   */
  #compared() {
    const { payloads, keys } = this.#input
    return and(sql`1`, ...DATA_TYPES.filter((t) => SERIES_METRICS.has(t.metric)).map((t) => {
      let [from, until] = [0, -1]
      for (const payload of payloads) {
        if (payload.dataType !== t.id || !isFromPhone(payload)) continue
        const start = payload.windowStartMs - MINUTE_MS
        ;[from, until] = until < from ? [start, payload.windowEndMs] : [Math.min(from, start), Math.max(until, payload.windowEndMs)]
      }
      return sql`(s.metric_ref <> ${keys.metricRef(t.metric)} or s.utc_ms between ${from} and ${until})`
    }))
  }

  /** Archives what is still missing, and answers what to write for it. Empty when nothing is left to note. */
  note(): NotedAnswer[] {
    if (this.#rounds++ >= MAX_ROUNDS) return []
    const missing = new Map<number, Missing[]>()
    for (const reading of this.#missing()) {
      const known = missing.get(reading.payloadRef)
      if (known) known.push(reading)
      else missing.set(reading.payloadRef, [reading])
    }
    const written: { dataType: DataType, ids: string[] }[] = []
    for (const [ref, readings] of missing) {
      const payload = this.#byRef.get(ref)
      const dataType = payload && dataTypeById(payload.dataType)
      if (!payload || !dataType) continue
      for (const answer of this.#answersWith(payload, dataType, readings)) {
        written.push({ dataType, ids: this.#archive.repeatPoints(this.#input.personId, answer) })
      }
    }
    if (written.length === 0) return []
    const rows = new Map(this.#archive.listFor(this.#input.personId).map((row) => [row.id, row]))
    return written.map(({ dataType, ids }) => ({ dataType, pages: ids.map((id) => rows.get(id)!) }))
  }

  #missing(): Missing[] {
    const personRef = this.#input.keys.personRef(this.#input.personId)
    return this.#tx.all<Missing>(sql`
      select l.raw_payload_ref payloadRef, l.source_ref sourceRef, l.metric_ref metricRef, l.utc_ms utcMs,
        l.agg_ref aggRef, l.value, l.n, l.tz_offset_minutes offset, s.person_ref is null absent
      from temp.live_samples l left join main.samples s on s.person_ref = ${personRef} and s.source_ref = l.source_ref
        and s.metric_ref = l.metric_ref and s.utc_ms = l.utc_ms and s.agg_ref = l.agg_ref
      where s.person_ref is null or s.value is not l.value or s.n <> l.n or s.tz_offset_minutes <> l.tz_offset_minutes
      order by l.raw_payload_ref, l.utc_ms`)
  }

  /**
   * The points of the archived row `payload` that give these readings. A reading it does not give, or
   * only along with a change to another one, is left out.
   *
   * A minute can be on two pages, and the live data names the first of them. So for a minute the row
   * does not give by itself, it is tried together with each page that can come after it.
   */
  #answersWith(payload: ArchivedPayload, t: DataType, readings: readonly Missing[]): PickedPage[][] {
    const wanted = new Map(readings.map((reading) => [keyOf(reading), reading]))
    const places = new Set(readings.map(placeOf))
    const answers = [this.#pick([payload], t, wanted, places)]
    if (t.downsampleToMinute && places.size > 0) {
      for (const next of this.#pagesAfter(payload)) {
        if (places.size === 0) break
        answers.push(this.#pick([payload, next], t, wanted, places))
      }
    }
    return answers.filter((answer) => answer.length > 0)
  }

  /** Takes what it finds out of `places`. */
  #pick(
    pages: readonly ArchivedPayload[], t: DataType, wanted: ReadonlyMap<string, Missing>, places: Set<string>,
  ): PickedPage[] {
    const { personId, sources, keys, nowMs } = this.#input
    const mapped = { dataType: t, personId, resolveSource: (source: unknown) => sources.resolve(personId, source, nowMs, this.#tx) }
    return readable(() => {
      // Read once: a page of heart rate has thousands of points, and one is mapped again for each minute.
      const answers = pages.map((page) => readAnswer(this.#archive.getBody(personId, page.id)))
      // The points at each place, in the order of the answer. A minute comes from all of its points. Any
      // other reading comes from one, and the last one in the answer is what was stored.
      const pointsAt = new Map<string, Point[]>()
      for (const [page, answer] of answers.entries()) {
        for (const index of answer.points.keys()) {
          for (const row of mapSamples({ ...mapped, body: answer.only([index]), rawPayloadId: pages[page]!.id })) {
            const place = placeOf({
              ...keys.sampleRefs({ ...row, rawPayloadId: null }),
              utcMs: t.downsampleToMinute ? Math.floor(row.utcMs / MINUTE_MS) * MINUTE_MS : row.utcMs,
            })
            if (!places.has(place)) continue
            const known = pointsAt.get(place)
            if (known) known.push({ page, index })
            else pointsAt.set(place, [{ page, index }])
          }
        }
      }
      const rowsOf = (points: readonly Point[]) => mapWindowSamples({
        ...mapped, pages: answers.map((answer, page) => ({
          body: answer.only(points.filter((point) => point.page === page).map((point) => point.index)),
          rawPayloadId: pages[page]!.id,
        })),
      })
      const picked: Point[] = []
      for (const [place, points] of pointsAt) {
        const choices = t.downsampleToMinute ? [points] : [...points].reverse().map((point) => [point])
        const fromPhone = isFromPhone(pages[0]!)
        // Two entries of the phone at one moment were one reading, with the value of the last. When that
        // one is deleted and the other is still there, the reading comes back with the value of the other.
        const choice = choices.find((some) => this.#fits(rowsOf(some), fromPhone, wanted, false))
          ?? (fromPhone && !t.downsampleToMinute
            ? choices.find((some) => this.#fits(rowsOf(some), fromPhone, wanted, true)) : undefined)
        if (choice === undefined) continue
        picked.push(...choice)
        places.delete(place)
      }
      return pages.map((page, i) => ({ payloadId: page.id, points: rangesOf(picked, i) }))
        .filter(({ points }) => points.length > 0)
    }) ?? []
  }

  /**
   * Whether writing these rows brings a missing reading back, and changes and moves nothing else. With
   * `anyValue` that can be with another value, where the rebuild has no reading.
   */
  #fits(
    rows: readonly SampleRow[], fromPhone: boolean, wanted: ReadonlyMap<string, Missing>, anyValue: boolean,
  ): boolean {
    const { keys } = this.#input
    return rows.length > 0 && rows.every((row) => {
      const refs = { ...keys.sampleRefs({ ...row, rawPayloadId: null }), value: row.value }
      const reading = wanted.get(keyOf(refs))
      if (reading === undefined ? this.#differs([row])
        : anyValue ? !reading.absent || recordIdsOf(row).length === 0 : reading.value !== refs.value || reading.n !== refs.n || reading.offset !== refs.tzOffsetMinutes) return false
      return recordIdsOf(row).every((name) => fromPhone ? this.#wasAt(name, refs) : !this.#isElsewhere(name, refs))
    })
  }

  /** Whether the live data had this record of the phone here. It says where each one was last. */
  #wasAt(recordId: string, { sourceRef, metricRef, utcMs }: Omit<Place, 'aggRef'>): boolean {
    const link = this.#liveLink.get({ recordId, sourceRef, metricRef })
    return link !== undefined && link.first <= utcMs && utcMs <= link.last
  }

  /** Whether the answer stored last with this entry of Google has it at another place. */
  #isElsewhere(recordId: string, { sourceRef, metricRef, utcMs }: Omit<Place, 'aggRef'>): boolean {
    const link = this.#link.get({ recordId, sourceRef, metricRef })
    return link !== undefined && (utcMs < link.first || link.last < utcMs)
  }

  /** The pages that were asked for with the token this page answered, the one stored last first. */
  #pagesAfter(page: ArchivedPayload): ArchivedPayload[] {
    const token = readable(() => {
      const envelope = readEnvelope(this.#archive.getBody(this.#input.personId, page.id), 'dataPoints')
      return envelope.readable ? envelope.body['nextPageToken'] : undefined
    })
    if (typeof token !== 'string' || token === '') return []
    return this.#input.payloads.filter((other) => other.dataType === page.dataType && other.id !== page.id
      && other.windowStartMs === page.windowStartMs && other.windowEndMs === page.windowEndMs
      && requestedPageToken(other.requestParams) === token).sort((a, b) => b.ref - a.ref)
  }
}

const MINUTE_MS = 60_000

/** Where a record is, by the links in `table`. */
function linkOf(tx: DbOrTx, table: SQL, which: SQL) {
  return tx.select({ first: sql<number>`first_utc_ms`, last: sql<number>`last_utc_ms` }).from(table)
    .where(sql`${which} and record_id = ${sql.placeholder('recordId')} and source_ref = ${sql.placeholder('sourceRef')}
      and metric_ref = ${sql.placeholder('metricRef')}`).prepare()
}

/** One point of an answer: the index of its page, and its own index on that page. */
interface Point { page: number, index: number }

const placeOf = ({ sourceRef, metricRef, utcMs }: Omit<Place, 'aggRef'>) => `${sourceRef} ${metricRef} ${utcMs}`
const keyOf = (place: Place) => `${placeOf(place)} ${place.aggRef}`

/** The points of one page as ranges of their indexes, since a minute or a day is mostly one run of them. */
function rangesOf(points: readonly Point[], page: number): PointRange[] {
  const ranges: PointRange[] = []
  for (const index of points.filter((point) => point.page === page).map((point) => point.index).sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && index <= last[1] + 1) last[1] = index
    else ranges.push([index, index])
  }
  return ranges
}

/** The points of an archived body, and the same body with only some of them. */
function readAnswer(body: string) {
  const { dataPoints, dataSource } = JSON.parse(body) as { dataPoints?: unknown, dataSource?: unknown }
  const points: unknown[] = Array.isArray(dataPoints) ? dataPoints : []
  return {
    points,
    only: (indexes: readonly number[]) => JSON.stringify({ dataPoints: indexes.map((index) => points[index]), dataSource }),
  }
}

function isFromPhone({ requestParams }: ArchivedPayload): boolean {
  // Nearly every row is of Google, and this is asked of every row.
  if (!requestParams.includes(`"${COMPANION_SOURCE}"`)) return false
  try {
    return (JSON.parse(requestParams) as { source?: unknown }).source === COMPANION_SOURCE
  } catch {
    return false
  }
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
