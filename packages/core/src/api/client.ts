import { randomUUID } from 'node:crypto'
import type { RawArchive } from '../store/rawArchive.ts'
import type { DataType } from './catalogue.ts'
import { DELETION_CHECKED_TYPES, supports } from './catalogue.ts'
import { readEnvelope } from './envelope.ts'
import { pointIdOf } from './pointName.ts'
import { ConfigError, HaelanError, RateLimitedError, TransientError, httpError } from '../errors.ts'
import type { RateLimiter } from '../sync/runJob.ts'

const API_ROOT = 'https://health.googleapis.com/v4'
const PAGE_SIZE = 10_000
const MAX_ATTEMPTS = 5
// How often one request may get no answer at all before that is thrown.
const MAX_UNANSWERED = 2
const BASE_BACKOFF_MS = 500
// A Retry-After beyond this is not waited out inside a sync run: the caller gets a RateLimitedError
// at once and the next run asks again.
const MAX_RETRY_AFTER_MS = 60_000
// volume.md's densest measured real day needed eight pages. Low hundreds is generous headroom
// while still catching a nextPageToken that never advances before it archives forever.
const MAX_PAGES = 200

export interface RollupInput {
  personId: string
  dataType: DataType
  /** Inclusive, `YYYY-MM-DD`. */
  fromLocalDate: string
  /**
   * Exclusive, `YYYY-MM-DD`. A walk whose `toLocalDate` is today's date therefore never requests
   * today itself, so today's provider row does not exist until tomorrow's run asks for it.
   */
  toLocalDate: string
}

export interface RollupResult { payloadId: string }

const civilRange = (localDate: string) => {
  const [year, month, day] = localDate.split('-').map(Number) as [number, number, number]
  return { date: { year, month, day } }
}

export interface ListInput {
  personId: string
  dataType: DataType
  windowStartMs: number
  windowEndMs: number
  /** IANA zone name, e.g. 'Europe/Amsterdam'. Required: see buildFilter. */
  timezone: string
}

export interface ListResult {
  payloadIds: string[]
  /** What each of `payloadIds` holds, as it came in. */
  bodies: string[]
  /** The pages whose body the archive already had, with the time each was asked for in this call. */
  repeated: { payloadId: string, atMs: number }[]
  /** The call's own id, which its pages are archived under. */
  fetchEpisodeId: string
  pointCount: number
  /**
   * Pages whose body was not a shape this code knows. Distinct from a page carrying no points:
   * a quiet window and a renamed `dataPoints` both count zero, and only this separates them.
   * runJob withholds its high-water mark while this is non-zero.
   */
  unreadablePages: number
  pagesFetched: number
  /** Fetch attempts across every page, including the ones a backoff retried. */
  attempts: number
  /**
   * The status of the most recent response that triggered a backoff, or null if none did.
   * Null with `attempts` above `pagesFetched` means the retries were on the token endpoint,
   * which answers with no data plane status of its own, or on a request that got no answer at all.
   */
  lastRetriedStatus: number | null
}

/** What Google says about one entry asked for by name. Only 'gone' may lead to removing it. */
export type PointAnswer = 'present' | 'gone' | 'unclear'

// Null for a body that is not JSON, which no caller can tell apart from one that says nothing.
function parseJson(body: string): { name?: unknown, error?: { status?: unknown } } | null {
  try {
    return JSON.parse(body) as ReturnType<typeof parseJson>
  } catch {
    return null
  }
}

export interface ClientDeps {
  fetch: typeof globalThis.fetch
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** Defaults to Math.random. Overridable so a test can pin or compare jitter sequences. */
  random: () => number
  /** Defaults to Google's v4 root. Overridable so a test can point the client at a stub. */
  apiRoot?: string
  /**
   * Takes one token before every HTTP attempt to the data API, retries and pages included, so the
   * household's shared quota is spent per request rather than per window. Token endpoint attempts
   * take none: they are not the quota this protects.
   */
  limiter?: RateLimiter
}

interface Tokens { accessTokenFor(personId: string): Promise<string> }

/** Delta-seconds or an HTTP-date. Null when absent or unparseable, so the caller's own backoff stands. */
function retryAfterMs(header: string | null, nowMs: number): number | null {
  if (header === null) return null
  const value = header.trim()
  // Clamped, so a delay too long to represent (enough digits make it Infinity) still compares as
  // past the cap and still prints as a number.
  if (/^\d+$/.test(value)) return Math.min(Number(value) * 1000, Number.MAX_SAFE_INTEGER)
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs)
}

// Name and message only: the request URL and token stay out of the record.
function networkError(err: unknown): TransientError {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
  return new TransientError(`network: ${detail}`, { cause: err })
}

const iso = (ms: number) => new Date(ms).toISOString()

// en-CA yields ISO ordered parts (year, month, day), so formatToParts assembles a civil
// date and time without string-slicing a UTC instant and without a date library.
function civilParts(ms: number, timeZone: string): { date: string, time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(ms)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}:${get('second')}` }
}

const day = (ms: number, timeZone: string) => civilParts(ms, timeZone).date
const civil = (ms: number, timeZone: string) => {
  const { date, time } = civilParts(ms, timeZone)
  return `${date}T${time}`
}

function buildFilter(t: DataType, startMs: number, endMs: number, timezone: string): string {
  // Unreachable through listDataPoints, which refuses a type that does not support list before
  // it gets here. Stated rather than assumed, because the alternative to a null member is the
  // string "null" inside a filter the API would reject with a message about grammar.
  if (t.filterMember === null) {
    throw new ConfigError(`${t.id} has no filter member: it answers ${t.actions.join(', ')}, and none of those takes a filter`)
  }
  const member = `${t.filterRoot}.${t.filterMember}`
  // date and interval.civil_start_time carry no offset, so the same instant names a different
  // day depending on where the person is. iso is an absolute instant and is zone independent.
  const fmt = t.filterMember === 'date' ? (ms: number) => day(ms, timezone)
    : t.filterMember === 'interval.civil_start_time' ? (ms: number) => civil(ms, timezone)
    : iso
  // ECG's documented grammar supports only `>=`, with no upper bound and no AND - see
  // filterLowerBoundOnly's own doc comment in catalogue.ts. Every other type gets the bounded
  // form, which is what keeps a window's fetch (and the archive row it produces) scoped to the
  // range runJob actually asked for.
  if (t.filterLowerBoundOnly) return `${member} >= "${fmt(startMs)}"`
  return `${member} >= "${fmt(startMs)}" AND ${member} < "${fmt(endMs)}"`
}

export class HealthClient {
  readonly #tokens: Tokens
  readonly #archive: RawArchive
  readonly #deps: ClientDeps

  constructor(
    tokens: Tokens,
    archive: RawArchive,
    deps: ClientDeps = {
      fetch: globalThis.fetch,
      now: Date.now,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      random: Math.random,
    },
  ) {
    this.#tokens = tokens
    this.#archive = archive
    this.#deps = deps
  }

  async listDataPoints(input: ListInput): Promise<ListResult> {
    const { dataType: t } = input
    if (!supports(t, 'list')) {
      throw new ConfigError(`${t.id} does not support list, only ${t.actions.join(', ')}`)
    }
    // A reversed or empty window builds a filter that is always false. The API would answer it
    // with a legitimate looking empty page, and an empty page recorded as "no data" for a range
    // never actually queried is a wrong answer a rebuild has no way to tell from a real one.
    if (input.windowStartMs >= input.windowEndMs) {
      throw new ConfigError(`window must be ordered and non-empty: start ${input.windowStartMs}, end ${input.windowEndMs}`)
    }

    const filter = buildFilter(t, input.windowStartMs, input.windowEndMs, input.timezone)
    // Minted once, outside the loop, because the loop below IS one fetch episode: every page it
    // walks is part of a single call, and a replay has to map them together or the per minute
    // downsampling that mapWindowSamples applies across a call would run on a fragment of one.
    // Recorded rather than left to be inferred from a null pageToken, because dedup of an
    // identical first page, a fetch time tie and a westward timezone change each break that
    // inference (issue 54).
    const fetchEpisodeId = randomUUID()
    const payloadIds: string[] = []
    const bodies: string[] = []
    const repeated: ListResult['repeated'] = []
    let pointCount = 0
    let unreadablePages = 0
    let pagesFetched = 0
    let attempts = 0
    let lastRetriedStatus: number | null = null
    let pageToken: string | undefined

    do {
      // A nextPageToken that never advances would otherwise archive and grow payloadIds
      // forever. In M1c this runs unattended, so a hang here is worse than a thrown error.
      if (pagesFetched >= MAX_PAGES) {
        throw new TransientError(`${t.id} exceeded ${MAX_PAGES} pages without exhausting pagination`)
      }

      const url = new URL(`${this.#deps.apiRoot ?? API_ROOT}/users/me/dataTypes/${t.id}/dataPoints`)
      url.searchParams.set('filter', filter)
      url.searchParams.set('pageSize', String(PAGE_SIZE))
      if (pageToken) url.searchParams.set('pageToken', pageToken)

      // Before the request, and before the token for it is read: an answer that arrives after the
      // person connected another account can still be the old account's. Stamped on arrival it would
      // count as listed by the new one, and removeDeleted would trust it. Pages are asked for one
      // after the other, so their times keep their order.
      const askedAtMs = this.#deps.now()
      const fetched = await this.fetchWithRetry(url, input.personId)
      const { body, status } = fetched
      // Carried out rather than discarded: the retried bodies are deliberately not archived, so
      // sync_state.last_error is the only place the episode can be recorded at all.
      attempts += fetched.attempts
      if (fetched.retriedStatus !== null) lastRetriedStatus = fetched.retriedStatus

      // Archived before parsing, so a payload Google changed the shape of is kept as evidence
      // rather than lost with the exception. Spec section 13, schema drift.
      const { id, deduplicated } = this.#archive.put({
        personId: input.personId,
        dataType: t.id,
        requestParams: { filter, pageSize: PAGE_SIZE, pageToken: pageToken ?? null },
        fetchEpisodeId,
        windowStartMs: input.windowStartMs,
        windowEndMs: input.windowEndMs,
        fetchedAtMs: askedAtMs,
        httpStatus: status,
        body,
        // A type whose deletions are checked has to replay an answer that comes back.
        deduplicate: DELETION_CHECKED_TYPES.has(t.id) ? 'window' : 'any',
      })

      if (status !== 200) {
        throw httpError(status, `listing ${t.id}`, body)
      }

      payloadIds.push(id)
      bodies.push(body)
      if (deduplicated) repeated.push({ payloadId: id, atMs: askedAtMs })
      pagesFetched++

      // A 200 whose body is not JSON, an HTML proxy error page, say, is already archived above,
      // so the evidence survives. The run continues rather than dying to a SyntaxError, but the
      // page is counted as unreadable: continuing is not the same as understanding, and the old
      // code conflated the two by folding it into a zero point count.
      const envelope = readEnvelope(body, 'dataPoints')
      if (envelope.readable) pointCount += envelope.points.length
      else unreadablePages += 1

      // A body we could not read carries no token we would trust, so pagination ends here and
      // the window is reported unreadable rather than followed into a shape we do not know.
      const token = envelope.readable ? envelope.body['nextPageToken'] : undefined
      pageToken = typeof token === 'string' ? token : undefined
    } while (pageToken)

    return { payloadIds, bodies, repeated, fetchEpisodeId, pointCount, unreadablePages, pagesFetched, attempts, lastRetriedStatus }
  }

  /**
   * The rollup read. It takes a civil interval rather than a filter, and it does not paginate:
   * `pageSize` is a floor the request must clear, not a page size, so the per type range cap is
   * the only lever a walk has. Measured in probe/findings/rollup-methods.md.
   */
  async dailyRollUpDataPoints(input: RollupInput): Promise<RollupResult> {
    const t = input.dataType
    if (!supports(t, 'dailyRollUp')) {
      throw new ConfigError(`${t.id} does not support dailyRollUp, only ${t.actions.join(', ')}`)
    }
    const url = new URL(`${this.#deps.apiRoot ?? API_ROOT}/users/me/dataTypes/${t.id}/dataPoints:dailyRollUp`)
    const request = {
      range: { start: civilRange(input.fromLocalDate), end: civilRange(input.toLocalDate) },
    }
    const fetched = await this.fetchWithRetry(url, input.personId, { method: 'POST', body: request })
    const { id } = this.#archive.put({
      personId: input.personId,
      dataType: t.id,
      requestParams: request,
      // A rollup does not paginate, so one call is one page and the id is minted here per call.
      // Recorded all the same, so that no reader of raw_payloads has to know which kinds of call
      // carry a grouping and which do not.
      fetchEpisodeId: randomUUID(),
      windowStartMs: Date.parse(`${input.fromLocalDate}T00:00:00Z`),
      windowEndMs: Date.parse(`${input.toLocalDate}T00:00:00Z`),
      fetchedAtMs: this.#deps.now(),
      httpStatus: fetched.status,
      body: fetched.body,
    })
    if (fetched.status !== 200) {
      throw httpError(fetched.status, `rolling up ${t.id}`, fetched.body)
    }
    return { payloadId: id }
  }

  /**
   * Asks for one entry by its Google name. Nothing is archived: a rebuild replays every archived
   * 200 as a list page. A spent rate limit and a revoked connection are thrown, since they say
   * nothing about this entry and the next one would fare no better. A body that breaks off is retried
   * like a 5xx, and is 'unclear' when every attempt ends that way.
   */
  async askDataPoint(input: { personId: string, dataType: DataType, name: string }): Promise<PointAnswer> {
    const { dataType: t, name } = input
    const id = pointIdOf(name, t.id)
    if (id === null) throw new ConfigError(`not a ${t.id} data point name: ${name}`)
    const user = name.split('/')[1]!
    const url = new URL(`${this.#deps.apiRoot ?? API_ROOT}/users/${encodeURIComponent(user)}`
      + `/dataTypes/${t.id}/dataPoints/${encodeURIComponent(id)}`)

    let fetched: { body: string, status: number }
    try {
      fetched = await this.fetchWithRetry(url, input.personId)
    } catch (err) {
      if (err instanceof TransientError && !(err instanceof RateLimitedError)) return 'unclear'
      throw err
    }

    const body = parseJson(fetched.body)
    if (fetched.status === 404 && body?.error?.status === 'NOT_FOUND') return 'gone'
    if (fetched.status === 200 && typeof body?.name === 'string' && pointIdOf(body.name, t.id) === id) {
      return 'present'
    }
    return 'unclear'
  }

  private async fetchWithRetry(url: URL, personId: string, init?: {
    method: string, body: unknown,
  }): Promise<{
    body: string, status: number, attempts: number, retriedStatus: number | null,
  }> {
    let lastStatus = 0
    let lastBody = ''
    let attempts = 0
    let retriedStatus: number | null = null
    let unanswered = 0

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      attempts++
      let token: string
      try {
        token = await this.#tokens.accessTokenFor(personId)
      } catch (err) {
        // Only a transient class is worth another attempt. Revocation, a person who is not
        // connected and a malformed token response are all settled answers, and retrying each
        // of eighteen listable types through four backoff sleeps is minutes of sleeping per
        // person per run to reach the same conclusion. RevokedError is an AuthError, so this
        // covers it too.
        if (err instanceof HaelanError && err.kind !== 'transient') throw err
        // An unclassified failure here is Google's token endpoint having a bad day, the same
        // shape the data endpoint below already gets five attempts for.
        if (attempt === MAX_ATTEMPTS - 1) throw err
        await this.#deps.sleep(this.backoffMs(attempt))
        continue
      }

      const headers: Record<string, string> = { authorization: `Bearer ${token}` }
      if (init) headers['content-type'] = 'application/json'
      // Outside the try, so a limiter that throws is not dressed up as a network failure.
      await this.#deps.limiter?.take()
      let res: Response
      try {
        res = await this.#deps.fetch(url.toString(), {
          method: init?.method,
          headers,
          body: init ? JSON.stringify(init.body) : undefined,
        })
      } catch (err) {
        // A rejection here is the network (fetch TypeError, DNS, timeout), never a verdict on
        // the day being fetched. Raised as transient so sync does not count it toward skipping
        // the window. Tried once more and no oftener: one retry covers a short drop, and a long
        // outage must not make a sync slow.
        unanswered++
        if (unanswered === MAX_UNANSWERED || attempt === MAX_ATTEMPTS - 1) throw networkError(err)
        await this.#deps.sleep(this.backoffMs(attempt))
        continue
      }
      lastStatus = res.status
      const retriable = res.status === 429 || res.status >= 500
      try {
        lastBody = await res.text()
      } catch (err) {
        // The connection dropped after the headers. A 429 or 5xx is retried on its status below and
        // needs no body. Any other answer is incomplete, so it is asked for again.
        lastBody = ''
        if (!retriable) {
          if (attempt === MAX_ATTEMPTS - 1) throw networkError(err)
          retriedStatus = res.status
          await this.#deps.sleep(this.backoffMs(attempt))
          continue
        }
      }

      // Contract evidence, a shape or filter Google changed, only ever arrives on a terminal
      // response, so only a terminal response reaches the archive call in listDataPoints. A
      // retriable status here is transient infrastructure noise, not schema drift, and is
      // deliberately left unarchived; sync_state.last_error is its home instead.
      if (!retriable) return { body: lastBody, status: lastStatus, attempts, retriedStatus }
      retriedStatus = res.status

      const asked = res.status === 429 ? retryAfterMs(res.headers.get('retry-after'), this.#deps.now()) : null
      if (asked !== null && asked > MAX_RETRY_AFTER_MS) {
        throw new RateLimitedError(`429 with Retry-After ${Math.ceil(asked / 1000)}s`, asked)
      }
      if (attempt < MAX_ATTEMPTS - 1) {
        // Jittered, because the household shares one project quota and a fleet of syncs
        // retrying in lockstep is how a transient 429 becomes a sustained one.
        await this.#deps.sleep(Math.max(this.backoffMs(attempt), asked ?? 0))
      } else if (res.status === 429) {
        // Returning the body would let the caller read a spent budget as one more ordinary 429.
        throw new RateLimitedError(`429 after ${MAX_ATTEMPTS} attempts`, asked)
      }
    }

    return { body: lastBody, status: lastStatus, attempts, retriedStatus }
  }

  private backoffMs(attempt: number): number {
    const backoff = BASE_BACKOFF_MS * 2 ** attempt
    return backoff + Math.floor(backoff * this.#deps.random())
  }
}
