import { dataTypeById } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import { parseInstant, valueAt } from '../api/parse.ts'
import { body, dailyRollupBody } from './payloads.ts'

type Point = Record<string, unknown>

/** One request to the data API, as an override sees it. */
export interface GoogleRequest {
  kind: 'list' | 'get' | 'rollup'
  dataType: string
  /** The entry asked for, on a `get` only. */
  name: string | null
  pageToken: string | null
  filter: string | null
}

export const jsonAnswer = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

export const notFound = (): Response =>
  jsonAnswer(404, { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } })

/**
 * One account at Google, holding made-up points that a test adds and removes. It answers a list by
 * the filter it is sent, reading each point's time the way Google's filter for the type does, and
 * one point by its name.
 */
export class FakeGoogle {
  /** Points per list page. Small enough values make a day span several pages. */
  pageSize = 10_000
  /** The names asked for one by one, in order. */
  readonly asked: string[] = []
  /** Every request, in order. */
  readonly requests: GoogleRequest[] = []
  /** Answers in place of the account when it returns something. May throw, as a dead network does. */
  override: (request: GoogleRequest) => Response | undefined | Promise<Response | undefined> = () => undefined

  readonly #points = new Map<string, Point[]>()

  add(dataType: string, ...points: Point[]): void {
    this.#points.set(dataType, [...(this.#points.get(dataType) ?? []), ...points])
  }

  /** Deletes the entry of that name, as a person does in the app. */
  remove(name: string): void {
    for (const [dataType, points] of this.#points) {
      this.#points.set(dataType, points.filter((point) => point['name'] !== name))
    }
  }

  readonly fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    const match = /\/(users\/[^/]+\/dataTypes\/([^/:]+)\/dataPoints)(?:\/([^/:]+))?(:dailyRollUp)?$/.exec(url.pathname)
    if (!match) return jsonAnswer(400, { error: { code: 400, status: 'INVALID_ARGUMENT' } })
    const dataType = match[2]!
    const name = match[3] === undefined ? null : `${match[1]}/${decodeURIComponent(match[3])}`
    const request: GoogleRequest = {
      kind: match[4] !== undefined ? 'rollup' : name === null ? 'list' : 'get',
      dataType, name, pageToken: url.searchParams.get('pageToken'), filter: url.searchParams.get('filter'),
    }
    this.requests.push(request)
    if (name !== null) this.asked.push(name)

    const overridden = await this.override(request)
    if (overridden) return overridden
    if (request.kind === 'rollup') return new Response(dailyRollupBody(dataType, []), { status: 200 })

    const points = this.#points.get(dataType) ?? []
    if (name !== null) {
      const point = points.find((p) => p['name'] === name)
      return point ? jsonAnswer(200, point) : notFound()
    }
    const listed = points.filter(matching(dataTypeById(dataType)!, request.filter ?? ''))
    const from = Number(request.pageToken ?? 0)
    const next = from + this.pageSize
    return new Response(body(listed.slice(from, next), next < listed.length ? String(next) : undefined), { status: 200 })
  }
}

/** Whether a point falls in a list filter: `<member> >= "<from>"`, mostly with ` AND <member> < "<to>"`. */
function matching(t: DataType, filter: string): (point: Point) => boolean {
  const from = / >= "([^"]+)"/.exec(filter)?.[1]
  const to = / < "([^"]+)"/.exec(filter)?.[1]
  const civil = t.filterMember === 'interval.civil_start_time'
  // A civil bound names no zone. Read as UTC on both sides it compares wall clocks.
  const bound = (text: string) => Date.parse(civil ? `${text}Z` : text)
  return (point) => {
    const at = timeOf(t, point[t.payloadKey])
    return at !== null && (from === undefined || at >= bound(from)) && (to === undefined || at < bound(to))
  }
}

function timeOf(t: DataType, payload: unknown): number | null {
  if (t.filterMember === 'sample_time.physical_time') return parseInstant(valueAt(payload, 'sampleTime'))?.utcMs ?? null
  if (t.filterMember === 'interval.end_time') {
    return parseInstant({ endTime: valueAt(payload, 'interval.endTime') })?.utcMs ?? null
  }
  const start = parseInstant(valueAt(payload, 'interval'))
  if (start === null) return null
  return t.filterMember === 'interval.civil_start_time' ? start.utcMs + start.tzOffsetMinutes * 60_000 : start.utcMs
}
