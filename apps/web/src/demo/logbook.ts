import type { DayLog, LogbookEvent, LogbookSource } from '@haelan/core/logbook'
import { dayLogOf, overviewOf, pageOf } from '@haelan/core/logbook'

// Everything the demo says about what was logged, worked out from the captured lists by core's own
// rules, as the server works it out from its stores. The lists are read with this session's writes
// over them, so a tap, a mood or a note counts everywhere at once, a captured event that is removed
// stops counting, a search looks through all of it, and any day opens, captured or not.

/** Wider than anybody logs. record.tsx captures the three lists over exactly this. */
export const LOG_SPAN = { from: '2000-01-01', to: '2099-12-31' } as const
const SPAN_QUERY = `from=${LOG_SPAN.from}&to=${LOG_SPAN.to}`

type Read = (path: string) => Promise<unknown>

/** The captured reads the answers here are worked out from. `person` is the `/api/v1/p/:personId` they start with. */
export const logLists = (person: string): string[] => [
  `${person}/moods?${SPAN_QUERY}`, `${person}/notes?${SPAN_QUERY}`, `${person}/events?${SPAN_QUERY}`, `${person}/quick-log/presets`,
]

async function sourceOf(person: string, read: Read): Promise<LogbookSource> {
  const [moods, notes, events, presets] = await Promise.all(logLists(person).map(read))
  return {
    moods: (moods as { items: LogbookSource['moods'] }).items,
    notes: (notes as { items: LogbookSource['notes'] }).items,
    events: (events as { items: LogbookEvent[] }).items,
    presets: (presets as { kinds: string[] }).kinds,
  }
}

const LOG_PATH = /^(\/api\/v1\/p\/[^/]+)\/(?:(logbook)|(logbook\/overview)|quick-log\/day\/([^/]+)|(notes|events))$/

function parse(url: string) {
  const [path = '', search = ''] = url.split('?')
  const match = path.match(LOG_PATH)
  if (match === null) return null
  const params = new URLSearchParams(search)
  const [, person, page, , logDay, list] = match
  // A list over more than one day is a chart's own read, which is captured for that period.
  if (list !== undefined && (params.get('from') === null || params.get('from') !== params.get('to'))) return null
  return { person: person!, params, page, logDay, list, day: params.get('from') ?? '' }
}

/** Whether `answerLogbook` answers this read, so nothing has to be captured for it. */
export const answersLogbook = (url: string): boolean => parse(url) !== null

/** The logbook's reads, one day's log, and one day's notes or events. Null for any other path. */
export function answerLogbook(url: string, { today, read, hasGlance }: {
  today: string
  /** The captured read of a path, with this session's writes over it. */
  read: Read
  /** Whether the demo has captured this day's dashboard. */
  hasGlance: (localDate: string) => boolean
}): Promise<unknown> | null {
  const asked = parse(url)
  if (asked === null) return null
  const { person, params, page, logDay, list, day } = asked
  return (async () => {
    if (list !== undefined) {
      const { items } = await read(`${person}/${list}?${SPAN_QUERY}`) as { items: { localDate: string, startedAtMs?: number }[] }
      return { items: items.filter((item) => item.localDate === day).sort((a, b) => (a.startedAtMs ?? 0) - (b.startedAtMs ?? 0)) }
    }
    const source = await sourceOf(person, read)
    if (logDay !== undefined) return dayLogOf(source, logDay, today)
    if (page === undefined) return overviewOf(source, today)
    const kinds = params.get('kinds')
    return pageOf(source, {
      before: params.get('before'), query: params.get('q') ?? '', kinds: kinds === null ? [] : kinds.split(','),
    }, (localDate) => localDate === today || hasGlance(localDate))
  })()
}

/** A captured glance with its day's log worked out the same way. One captured without a log keeps none. */
export async function withLog(url: string, glance: unknown, { today, read }: { today: string, read: Read }): Promise<unknown> {
  const person = url.match(/^(\/api\/v1\/p\/[^/]+)\/glance(?:\?|$)/)?.[1]
  const captured = glance as { today: string, log?: DayLog }
  if (person === undefined || captured.log === undefined) return glance
  // A past day's glance names that day as its today.
  return { ...captured, log: dayLogOf(await sourceOf(person, read), captured.today, today) }
}
