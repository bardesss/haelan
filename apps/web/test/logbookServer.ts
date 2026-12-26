import { MAX_SEARCH_LENGTH, dayLogOf, overviewOf, pageOf } from '@haelan/core/logbook'
import type { LogbookEvent } from '@haelan/core/logbook'
import type { Session } from '../src/auth/session.js'

/** What the Logbook's tests sign in as. */
export const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true,
  birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

export interface Req { method: string, path: string, body: unknown }

export const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
export const failure = (message: string, status = 400): Response =>
  json({ error: { kind: status === 400 ? 'bad_request' : 'internal', message } }, status)

const OFFSET = 120
let made = 0

/** An event at a wall clock time in Amsterdam's summer. */
export function event(kind: string, localDate: string, hhmm = '12:00', more: Partial<LogbookEvent> = {}): LogbookEvent {
  made += 1
  return {
    id: `made-${made}`, kind, localDate, startedAtMs: instant(localDate, hhmm), startedAtOffsetMinutes: OFFSET,
    endedAtMs: null, endedAtOffsetMinutes: null, value: null, note: null, ...more,
  }
}
export const instant = (localDate: string, hhmm: string): number => Date.parse(`${localDate}T${hhmm}:00Z`) - OFFSET * 60_000

/**
 * The routes the Logbook page calls, over entries kept in memory and answered with core's own rules,
 * so what a test sees after a write is what the server would send. `handler` replaces the answer to
 * any request; `install` puts it behind fetch and gives back what takes it out again.
 */
export class LogbookServer {
  today: string
  moods = new Map<string, number>()
  notes = new Map<string, string>()
  events: LogbookEvent[] = []
  presets = ['illness', 'travel', 'alcohol', 'medication', 'caffeine', 'sauna']
  /** The days the dashboard cannot open. */
  withoutDashboard = new Set<string>()
  requests: Req[] = []
  handler: (req: Req) => Response | Promise<Response> = (req) => this.answer(req)

  constructor(today: string) { this.today = today }

  install(): () => void {
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req: Req = {
        method: init?.method ?? 'GET', path: String(input).replace('/api/v1/p/p1', ''),
        body: init?.body ? JSON.parse(String(init.body)) as unknown : null,
      }
      this.requests.push(req)
      return this.handler(req)
    }) as typeof fetch
    return () => { globalThis.fetch = original }
  }

  writes(): Req[] { return this.requests.filter((req) => req.method !== 'GET') }

  private source() {
    return {
      moods: [...this.moods].map(([localDate, score]) => ({ localDate, score })),
      notes: [...this.notes].map(([localDate, body]) => ({ localDate, body })),
      events: this.events, presets: this.presets,
    }
  }

  answer({ method, path, body }: Req): Response {
    // Asked by whatever shows an empty or failed read.
    if (path.startsWith('/api/sync/status')) return json({ running: false, lastFinishedAtMs: null, rebuild: { quarantined: false, droppedPages: 0, lastError: null, drops: [] } })
    const [route = '', search = ''] = path.split('?')
    const params = new URLSearchParams(search)
    const last = route.split('/').at(-1)!
    if (method === 'GET') {
      if (route === '/logbook/overview') return json(overviewOf(this.source(), this.today))
      if (route === '/logbook') {
        const query = params.get('q') ?? ''
        if (query.length > MAX_SEARCH_LENGTH) return failure('q is too long')
        const kinds = (params.get('kinds') ?? '').split(',').filter((kind) => kind !== '')
        return json(pageOf(this.source(), { before: params.get('before'), query, kinds },
          (day) => day <= this.today && !this.withoutDashboard.has(day)))
      }
      // The day log refuses a day after today, as the route does.
      if (route.startsWith('/quick-log/day/')) return last > this.today ? failure('day is after today') : json(dayLogOf(this.source(), last, this.today))
      const inside = (day: string) => day >= (params.get('from') ?? '') && day <= (params.get('to') ?? '')
      if (route === '/events') return json({ items: this.events.filter((item) => inside(item.localDate)) })
      if (route === '/notes') {
        return json({ items: [...this.notes].filter(([day]) => inside(day)).map(([localDate, text]) => ({ id: localDate, localDate, body: text, updatedAtMs: 0 })) })
      }
      return json({ items: [] })
    }
    if (route.startsWith('/moods/')) {
      if (method === 'DELETE') this.moods.delete(last)
      else this.moods.set(last, (body as { score: number }).score)
    } else if (route.startsWith('/notes/')) {
      if (method === 'DELETE') this.notes.delete(last)
      else this.notes.set(last, (body as { body: string }).body)
    } else if (route === '/quick-log') {
      const { kind, day } = body as { kind: string, day: string }
      const added = event(kind, day)
      this.events = [...this.events, added]
      return json(added)
    } else if (route === '/events') {
      const sent = body as LogbookEvent
      const day = new Date(sent.startedAtMs + sent.startedAtOffsetMinutes * 60_000).toISOString().slice(0, 10)
      const added = event(sent.kind, day, '12:00', sent)
      this.events = [...this.events, added]
      return json({ id: added.id })
    } else if (route.startsWith('/events/')) {
      this.events = this.events.filter((item) => item.id !== last)
    }
    return json({})
  }
}
