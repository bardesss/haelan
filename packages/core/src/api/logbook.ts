import { shiftLocalDate, localDateOf } from '../derive/localDay.ts'
import { kindMatcher, SEED_KINDS } from './eventKinds.ts'
import { RECOVERY_HARVEST_EVENT_KIND } from './recoveryIndex.ts'

// Every rule of the Logbook page: which days are logged, how the last 4 weeks are counted, what a
// search finds. Browser safe, and reached through the `@haelan/core/logbook` subpath: the server
// feeds these functions from the stores and the demo feeds them from its captured lists, so the
// same tap counts the same in both. Each function leaves the harvested recovery score out itself,
// so no caller can forget to (RECOVERY_HARVEST_EVENT_KIND's own comment says why).

/** The days "the last 4 weeks" covers, today included. The comparison is with as many before them. */
export const WINDOW_DAYS = 28
export const PAGE_DAYS = 14
/** Below this many days with a mood, no mood is named as the most common one. */
export const MOOD_SENTENCE_DAYS = 7
export const MAX_SEARCH_LENGTH = 100

/** The shape EventStore.listFor and GET /events answer. */
export interface LogbookEvent {
  id: string
  kind: string
  localDate: string
  startedAtMs: number
  startedAtOffsetMinutes: number
  endedAtMs: number | null
  endedAtOffsetMinutes: number | null
  value: number | null
  note: string | null
}

/** `kind` as shown: the chip's spelling where one matches. */
export interface KindCount { kind: string, count: number }

export interface LogbookOverview {
  today: string
  /** The earliest logged day up to today, or null when there is none. */
  firstDay: string | null
  /** All of them up to today, not only those in the window. */
  loggedDays: number
  /** Exactly WINDOW_DAYS, oldest first; the last is today. */
  days: {
    localDate: string
    logged: boolean
    mood: number | null
    /** Events that end on their own day. One that lasts longer is in `spans`. */
    events: KindCount[]
  }[]
  /** Events whose last day is after their first, clipped to the window. */
  spans: { id: string, kind: string, from: string, to: string, startedOn: string }[]
  /**
   * `now` and `before` count events by their first day. `before` is null without a comparison.
   * `since` is set only when `now` is 0 and an earlier event reaches into the window.
   */
  rows: { kind: string, now: number, before: number | null, since: string | null }[]
  /** The one most common mood of the window, or null when there are too few or two tie. */
  mood: { score: number, days: number, of: number } | null
  /** `since` is set, and `of` is shorter, when the first logged day lies inside the window. */
  logged: { now: number, of: number, before: number | null, since: string | null }
}

export interface LogbookDay {
  localDate: string
  mood: number | null
  note: string | null
  /** By start time. */
  events: LogbookEvent[]
  /** The same events, counted; first seen first. */
  counts: KindCount[]
  /** Whether the dashboard can open this day itself, rather than the nearest one with data. */
  dashboard: boolean
}

export interface LogbookPage {
  /** At most PAGE_DAYS, newest first, days after today included. */
  days: LogbookDay[]
  /** Pass as `before` for the following page; null on the last one. */
  next: string | null
  /** The days a search matched over all pages; null without a search. */
  found: number | null
}

/** What the log panel shows for one day. */
export interface DayLog {
  presets: string[]
  mood: number | null
  /**
   * The day's events per kind, by local start date. Kinds that are not presets count too. An
   * event counts under the preset whose name matches it ignoring case (kindMatcher), so a "sauna"
   * event lights a "Sauna" chip; with no such preset it keeps its own spelling. A harvested Google
   * recovery score is left out: nobody logged it (RECOVERY_HARVEST_EVENT_KIND's own comment).
   */
  counts: Record<string, number>
  note: string | null
  /**
   * The person's today as the server computes it, whichever day this log is for. The browser's
   * clock can disagree with it near midnight, and a glance for a past day names only that day, so
   * this is the one place the web app can learn which day a tap may still go to.
   */
  today: string
}

/** Everything a person logged, in any order. */
export interface LogbookSource {
  moods: readonly { localDate: string, score: number }[]
  notes: readonly { localDate: string, body: string }[]
  events: readonly LogbookEvent[]
  presets: readonly string[]
}

// Dates are compared as text, which holds up to the year 9999. An end mistyped past it is read as
// this one: later than any today, so it is clipped the same way.
const LAST_END_MS = Date.parse('9999-12-30T00:00:00Z')

/**
 * The local day an event ends on. An end at 00:00 belongs to the day before it, and an end before
 * the start counts as no end: the event then stays on its own day.
 */
export function lastDayOf(event: LogbookEvent): string {
  if (event.endedAtMs === null || event.endedAtMs <= event.startedAtMs) return event.localDate
  const endedAtMs = Math.min(event.endedAtMs - 1, LAST_END_MS)
  const last = localDateOf(endedAtMs, event.endedAtOffsetMinutes ?? event.startedAtOffsetMinutes)
  return last > event.localDate ? last : event.localDate
}

interface LoggedDay { mood: number | null, note: string | null, events: LogbookEvent[] }

/** The logged days by local date: a day is in here when it has a mood, a note or an event. */
function byDay(source: LogbookSource): Map<string, LoggedDay> {
  const days = new Map<string, LoggedDay>()
  const dayOf = (localDate: string): LoggedDay => {
    let day = days.get(localDate)
    if (day === undefined) {
      day = { mood: null, note: null, events: [] }
      days.set(localDate, day)
    }
    return day
  }
  for (const mood of source.moods) dayOf(mood.localDate).mood = mood.score
  for (const note of source.notes) dayOf(note.localDate).note = note.body
  for (const event of source.events) {
    if (event.kind !== RECOVERY_HARVEST_EVENT_KIND) dayOf(event.localDate).events.push(event)
  }
  for (const day of days.values()) day.events.sort((a, b) => a.startedAtMs - b.startedAtMs)
  return days
}

function countsOf(events: readonly LogbookEvent[], shownAs: (kind: string) => string): KindCount[] {
  const counts = new Map<string, number>()
  for (const event of events) {
    const kind = shownAs(event.kind)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [...counts].map(([kind, count]) => ({ kind, count }))
}

function commonestMood(scores: readonly number[]): LogbookOverview['mood'] {
  if (scores.length < MOOD_SENTENCE_DAYS) return null
  const counts = new Map<number, number>()
  for (const score of scores) counts.set(score, (counts.get(score) ?? 0) + 1)
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1])
  if (first === undefined || first[1] === second?.[1]) return null
  return { score: first[0], days: first[1], of: scores.length }
}

export function overviewOf(source: LogbookSource, today: string): LogbookOverview {
  const shownAs = kindMatcher(source.presets)
  const byDate = byDay(source)
  const loggedDates = [...byDate.keys()].filter((date) => date <= today).sort()
  const firstDay = loggedDates[0] ?? null

  const from = shiftLocalDate(today, 1 - WINDOW_DAYS)
  const beforeFrom = shiftLocalDate(from, -WINDOW_DAYS)
  // Without a full earlier window, "before that" would only measure that the person had not begun.
  const compared = firstDay !== null && firstDay <= beforeFrom
  const startedInside = firstDay !== null && firstDay > from

  const days: LogbookOverview['days'] = []
  for (let i = 0; i < WINDOW_DAYS; i += 1) {
    const localDate = shiftLocalDate(from, i)
    const day = byDate.get(localDate)
    days.push({
      localDate,
      logged: day !== undefined,
      mood: day?.mood ?? null,
      events: countsOf((day?.events ?? []).filter((event) => lastDayOf(event) === localDate), shownAs),
    })
  }

  const spans: LogbookOverview['spans'] = []
  const rowOf = new Map<string, { now: number, before: number, reachedFrom: string | null }>()
  for (const localDate of loggedDates) {
    for (const event of byDate.get(localDate)!.events) {
      const lastDay = lastDayOf(event)
      const reaches = lastDay > localDate && lastDay >= from
      if (localDate < beforeFrom && !reaches) continue
      const kind = shownAs(event.kind)
      const row = rowOf.get(kind) ?? { now: 0, before: 0, reachedFrom: null }
      rowOf.set(kind, row)
      if (localDate >= from) row.now += 1
      else if (localDate >= beforeFrom) row.before += 1
      if (!reaches) continue
      // Dates come oldest first, so the latest one stays.
      if (localDate < from) row.reachedFrom = localDate
      spans.push({
        id: event.id, kind,
        from: localDate < from ? from : localDate,
        to: lastDay > today ? today : lastDay,
        startedOn: localDate,
      })
    }
  }

  const chipAt = new Map(source.presets.map((preset, i) => [preset, i]))
  const placeOf = (kind: string): number => chipAt.get(kind) ?? source.presets.length
  const textOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
  const rows = [...rowOf]
    .map(([kind, row]) => ({
      kind,
      now: row.now,
      before: compared ? row.before : null,
      since: row.now === 0 ? row.reachedFrom : null,
    }))
    .filter((row) => row.now > 0 || (row.before ?? 0) > 0 || row.since !== null)
    .sort((a, b) => placeOf(a.kind) - placeOf(b.kind)
      || textOrder(a.kind.toLowerCase(), b.kind.toLowerCase()) || textOrder(a.kind, b.kind))

  return {
    today,
    firstDay,
    loggedDays: loggedDates.length,
    days,
    spans,
    rows,
    mood: commonestMood(days.flatMap((day) => day.mood ?? [])),
    logged: {
      now: days.filter((day) => day.logged).length,
      of: startedInside ? days.filter((day) => day.localDate >= firstDay).length : WINDOW_DAYS,
      before: compared ? loggedDates.filter((date) => date >= beforeFrom && date < from).length : null,
      since: startedInside ? firstDay : null,
    },
  }
}

// One spelling for a search and what it looks through: an accent can be stored composed or not.
const searchable = (text: string): string => text.toLowerCase().normalize('NFC')

/**
 * `opensDashboard` is asked only for the days on the page. A kind with a translation (SEED_KINDS)
 * matches only through `ask.kinds`, since the reader sees its translated name, not the stored one;
 * a name the person made up matches on its text.
 */
export function pageOf(
  source: LogbookSource,
  ask: { before: string | null, query: string, kinds: readonly string[] },
  opensDashboard: (localDate: string) => boolean,
): LogbookPage {
  const shownAs = kindMatcher(source.presets)
  const byDate = byDay(source)
  let dates = [...byDate.keys()].sort().reverse()

  const text = searchable(ask.query.trim())
  if (text !== '') {
    const holds = (value: string | null): boolean => value !== null && searchable(value).includes(text)
    const kindMatches = (kind: string): boolean =>
      (SEED_KINDS.includes(kind) ? ask.kinds.includes(kind) : holds(kind))
    dates = dates.filter((date) => {
      const day = byDate.get(date)!
      return holds(day.note) || day.events.some((event) => holds(event.note) || kindMatches(shownAs(event.kind)))
    })
  }

  const { before } = ask
  const left = before === null ? dates : dates.filter((date) => date < before)
  const shown = left.slice(0, PAGE_DAYS)
  return {
    days: shown.map((localDate) => {
      const day = byDate.get(localDate)!
      return { localDate, ...day, counts: countsOf(day.events, shownAs), dashboard: opensDashboard(localDate) }
    }),
    next: left.length > shown.length ? shown.at(-1)! : null,
    found: text === '' ? null : dates.length,
  }
}

/** How many things were logged on a day: its mood, its note, and every event that began on it. */
export function loggedOn(source: LogbookSource, localDate: string): number {
  const day = byDay(source).get(localDate)
  if (day === undefined) return 0
  return (day.mood === null ? 0 : 1) + (day.note === null ? 0 : 1) + day.events.length
}

export function dayLogOf(source: LogbookSource, localDate: string, today: string): DayLog {
  const day = byDay(source).get(localDate)
  const counts = countsOf(day?.events ?? [], kindMatcher(source.presets))
  return {
    presets: [...source.presets],
    mood: day?.mood ?? null,
    // fromEntries defines each name as the object's own, so a chip named __proto__ is counted too.
    counts: Object.fromEntries(counts.map(({ kind, count }) => [kind, count])),
    note: day?.note ?? null,
    today,
  }
}
