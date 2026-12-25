import { describe, expect, it } from 'vitest'
import {
  lastDayOf, MOOD_SENTENCE_DAYS, overviewOf, PAGE_DAYS, pageOf, WINDOW_DAYS,
} from '../src/api/logbook.ts'
import type { LogbookEvent, LogbookSource } from '../src/api/logbook.ts'
import { localDateOf, shiftLocalDate } from '../src/derive/localDay.ts'
import { RECOVERY_HARVEST_EVENT_KIND } from '../src/api/recoveryIndex.ts'

const today = '2026-09-23'
// The window's first day is 2026-08-27; the 28 days before it start on 2026-07-30.

const OFFSET = 120
/** The instant a wall clock at `offset` minutes east shows `time` on `day`. */
const at = (day: string, time = '12:00', offset = OFFSET) => Date.parse(`${day}T${time}:00Z`) - offset * 60_000

let nextId = 0
function event(kind: string, day: string, more: Partial<LogbookEvent> & { time?: string } = {}): LogbookEvent {
  const { time, ...rest } = more
  nextId += 1
  const startedAtOffsetMinutes = rest.startedAtOffsetMinutes ?? OFFSET
  const startedAtMs = at(day, time, startedAtOffsetMinutes)
  return {
    id: `e${nextId}`, kind, startedAtMs, startedAtOffsetMinutes,
    localDate: localDateOf(startedAtMs, startedAtOffsetMinutes),
    endedAtMs: null, endedAtOffsetMinutes: null, value: null, note: null, ...rest,
  }
}
/** An event with an end, at 18:00 on `to` unless told otherwise. */
const span = (kind: string, from: string, to: string, time = '18:00') =>
  event(kind, from, { endedAtMs: at(to, time), endedAtOffsetMinutes: OFFSET })

const source = (more: Partial<LogbookSource> = {}): LogbookSource =>
  ({ moods: [], notes: [], events: [], presets: ['caffeine', 'alcohol', 'Sauna'], ...more })
const note = (localDate: string, body = 'a note') => ({ localDate, body })
/** `count` moods on days that follow each other, the last on `until`. */
const moods = (score: number, count: number, until = today) =>
  Array.from({ length: count }, (_, i) => ({ localDate: shiftLocalDate(until, -i), score }))
/** A first logged day far enough back for a comparison, that adds to no count. */
const longAgo = note('2026-01-01')

const all = { before: null, query: '', kinds: [] }
const never = () => false
const dates = (page: { days: { localDate: string }[] }) => page.days.map((day) => day.localDate)

it('keeps the numbers the design fixed', () => {
  expect([WINDOW_DAYS, PAGE_DAYS, MOOD_SENTENCE_DAYS]).toEqual([28, 14, 7])
})

describe('overviewOf: the window', () => {
  it('answers 28 empty days, oldest first, when nothing was ever logged', () => {
    const got = overviewOf(source(), today)
    expect(got.days).toHaveLength(28)
    expect(got.days[0]).toEqual({ localDate: '2026-08-27', logged: false, mood: null, events: [] })
    expect(got.days.at(-1)!.localDate).toBe(today)
    expect(got).toMatchObject({
      today, firstDay: null, loggedDays: 0, spans: [], rows: [], mood: null,
      logged: { now: 0, of: 28, before: null, since: null },
    })
  })

  it('counts an event on Aug 27 as now, on Aug 26 and Jul 30 as before, on Jul 29 as neither', () => {
    const got = overviewOf(source({
      events: ['2026-07-29', '2026-07-30', '2026-08-26', '2026-08-27'].map((day) => event('caffeine', day)),
    }), today)
    expect(got.rows).toEqual([{ kind: 'caffeine', now: 1, before: 2, since: null }])
    expect(got.logged).toEqual({ now: 1, of: 28, before: 2, since: null })
    expect(got).toMatchObject({ firstDay: '2026-07-29', loggedDays: 4 })
  })

  it('has no comparison with a first logged day of Jul 31, and one with Jul 30', () => {
    const from = (first: string) => overviewOf(source({ notes: [note(first)], events: [event('caffeine', today)] }), today)
    expect(from('2026-07-31').logged.before).toBeNull()
    expect(from('2026-07-31').rows[0]!.before).toBeNull()
    expect(from('2026-07-30').logged.before).toBe(1)
    expect(from('2026-07-30').rows[0]!.before).toBe(0)
  })

  it('says since when you started inside the window', () => {
    const got = overviewOf(source({ moods: [...moods(4, 4), { localDate: '2026-09-15', score: 3 }] }), today)
    expect(got.logged).toEqual({ now: 5, of: 9, before: null, since: '2026-09-15' })
  })

  it('does not say since when the first day is Aug 27', () => {
    expect(overviewOf(source({ notes: [note('2026-08-27')] }), today).logged)
      .toEqual({ now: 1, of: 28, before: null, since: null })
  })
})

describe('overviewOf: counting', () => {
  it('counts Sauna, sauna and SAUNA under the chip Sauna', () => {
    const got = overviewOf(source({ events: ['Sauna', 'sauna', 'SAUNA'].map((kind) => event(kind, today)) }), today)
    expect(got.rows).toEqual([{ kind: 'Sauna', now: 3, before: null, since: null }])
    expect(got.days.at(-1)!.events).toEqual([{ kind: 'Sauna', count: 3 }])
  })

  it('orders rows as the chips, then the rest by name', () => {
    const kinds = ['walk', 'Sauna', 'Cold plunge', 'alcohol', 'bath', 'caffeine']
    expect(overviewOf(source({ events: kinds.map((kind) => event(kind, today)) }), today).rows.map((row) => row.kind))
      .toEqual(['caffeine', 'alcohol', 'Sauna', 'bath', 'Cold plunge', 'walk'])
  })

  const sixBefore = Array.from({ length: 6 }, (_, i) => event('alcohol', shiftLocalDate('2026-08-26', -i)))
  it('keeps a row for a kind logged only in the 28 days before, when there is a comparison', () => {
    expect(overviewOf(source({ notes: [longAgo], events: sixBefore }), today).rows)
      .toEqual([{ kind: 'alcohol', now: 0, before: 6, since: null }])
  })
  it('leaves that row out without a comparison', () => {
    expect(overviewOf(source({ events: sixBefore }), today).rows).toEqual([])
  })

  it('leaves the harvested score out of days, rows and logged days', () => {
    const got = overviewOf(source({ events: [event(RECOVERY_HARVEST_EVENT_KIND, today, { value: 52 })] }), today)
    expect(got).toMatchObject({ firstDay: null, loggedDays: 0, rows: [], logged: { now: 0 } })
    expect(got.days.at(-1)).toEqual({ localDate: today, logged: false, mood: null, events: [] })
  })
})

describe('overviewOf: moods', () => {
  it('names no mood with 6 days, names it with 7, and names none on a tie', () => {
    const moodOf = (list: LogbookSource['moods']) => overviewOf(source({ moods: list }), today).mood
    expect(moodOf(moods(4, 6))).toBeNull()
    expect(moodOf([...moods(4, 4), ...moods(3, 3, '2026-09-10')])).toEqual({ score: 4, days: 4, of: 7 })
    expect(moodOf([...moods(4, 4), ...moods(3, 4, '2026-09-10')])).toBeNull()
  })

  it('counts only moods of the 28 days, and shows each on its day', () => {
    const got = overviewOf(source({ moods: [...moods(4, 7), ...moods(1, 20, '2026-08-26')] }), today)
    expect(got.mood).toEqual({ score: 4, days: 7, of: 7 })
    expect(got.days.at(-1)).toMatchObject({ mood: 4, logged: true })
    expect(got.days[0]).toMatchObject({ mood: null, logged: false })
  })
})

describe('overviewOf: events with an end', () => {
  const trip = span('travel', '2026-09-10', '2026-09-12')

  it('draws a trip of 3 days once, counted on its first day', () => {
    const got = overviewOf(source({ events: [trip] }), today)
    expect(got.spans).toEqual([
      { id: trip.id, kind: 'travel', from: '2026-09-10', to: '2026-09-12', startedOn: '2026-09-10' },
    ])
    expect(got.rows).toEqual([{ kind: 'travel', now: 1, before: null, since: null }])
    expect(got.days.flatMap((day) => day.events)).toEqual([])
  })

  it('does not make the later days of a trip logged days', () => {
    const got = overviewOf(source({ events: [trip] }), today)
    expect(got.days.filter((day) => day.logged).map((day) => day.localDate)).toEqual(['2026-09-10'])
    expect(got.loggedDays).toBe(1)
  })

  it('clips a trip begun Aug 20 and says since Aug 20', () => {
    const got = overviewOf(source({ events: [span('travel', '2026-08-20', '2026-08-29')] }), today)
    expect(got.spans).toMatchObject([{ from: '2026-08-27', to: '2026-08-29', startedOn: '2026-08-20' }])
    expect(got.rows).toEqual([{ kind: 'travel', now: 0, before: null, since: '2026-08-20' }])
  })

  it('names the latest of two that reach into the window', () => {
    const got = overviewOf(source({
      events: [span('travel', '2026-08-22', '2026-08-28'), span('travel', '2026-08-10', '2026-09-01')],
    }), today)
    expect(got.rows).toMatchObject([{ since: '2026-08-22' }])
  })

  it('says 0 now and 1 before for a trip of Aug 1 to 3, without since', () => {
    const got = overviewOf(source({ notes: [longAgo], events: [span('travel', '2026-08-01', '2026-08-03')] }), today)
    expect(got.rows).toEqual([{ kind: 'travel', now: 0, before: 1, since: null }])
    expect(got.spans).toEqual([])
  })

  it('drops since once a new one was logged in the window', () => {
    const got = overviewOf(source({
      events: [span('travel', '2026-08-20', '2026-08-29'), event('travel', '2026-09-20')],
    }), today)
    expect(got.rows).toEqual([{ kind: 'travel', now: 1, before: null, since: null }])
    expect(got.spans).toHaveLength(1)
  })

  it('ends an event that stops at 00:00 on the day before', () => {
    expect(lastDayOf(span('travel', '2026-09-10', '2026-09-12', '00:00'))).toBe('2026-09-11')
    expect(lastDayOf(span('travel', '2026-09-10', '2026-09-12', '00:01'))).toBe('2026-09-12')
  })

  it('treats an end before the start as a single day', () => {
    const wrong = span('travel', '2026-09-10', '2026-09-08')
    expect(lastDayOf(wrong)).toBe('2026-09-10')
    const got = overviewOf(source({ events: [wrong] }), today)
    expect(got.spans).toEqual([])
    expect(got.days.find((day) => day.localDate === '2026-09-10')!.events).toEqual([{ kind: 'travel', count: 1 }])
  })

  it('treats an end before the start as a single day when its offset names a later one', () => {
    // 23:00 at +0, ended half an hour earlier at +120: that clock already reads the next day.
    const wrong = event('travel', '2026-09-10', {
      time: '23:00', startedAtOffsetMinutes: 0, endedAtMs: at('2026-09-10', '22:30', 0), endedAtOffsetMinutes: 120,
    })
    expect(lastDayOf(wrong)).toBe('2026-09-10')
  })

  it('clips an end with a mistyped year of five digits to today', () => {
    for (const endedAtMs of [Date.UTC(12026, 8, 12), Date.UTC(20206, 8, 12), Number.MAX_SAFE_INTEGER]) {
      expect(overviewOf(source({ events: [event('travel', '2026-09-10', { endedAtMs })] }), today).spans)
        .toMatchObject([{ from: '2026-09-10', to: today }])
    }
  })

  it('draws a trip begun before both windows, and counts it in neither', () => {
    const got = overviewOf(source({ events: [span('travel', '2026-07-20', '2026-08-27')] }), today)
    expect(got.spans).toMatchObject([{ from: '2026-08-27', to: '2026-08-27', startedOn: '2026-07-20' }])
    expect(got.rows).toEqual([{ kind: 'travel', now: 0, before: 0, since: '2026-07-20' }])
  })

  it('leaves out a trip that ended the day before the window', () => {
    const got = overviewOf(source({ events: [span('travel', '2026-07-20', '2026-08-26')] }), today)
    expect([got.spans, got.rows]).toEqual([[], []])
  })

  it('names a span as its chip', () => {
    expect(overviewOf(source({ events: [span('sauna', '2026-09-10', '2026-09-12')] }), today).spans)
      .toMatchObject([{ kind: 'Sauna' }])
  })

  it('clips an end in the future to today', () => {
    expect(overviewOf(source({ events: [span('travel', '2026-09-20', '2026-10-04')] }), today).spans)
      .toMatchObject([{ from: '2026-09-20', to: today }])
  })

  it('reads an end without an offset of its own under the start’s', () => {
    const open = { ...span('travel', '2026-09-10', '2026-09-12', '00:30'), endedAtOffsetMinutes: null }
    expect(lastDayOf(open)).toBe('2026-09-12')
  })
})

describe('days outside the usual', () => {
  it('leaves a day after today out of the overview, and keeps it in the pages', () => {
    const later = source({
      notes: [note('2026-09-24')], events: [event('caffeine', '2026-09-25'), span('travel', '2026-09-26', '2026-09-28')],
    })
    expect(overviewOf(later, today)).toEqual(overviewOf(source(), today))
    expect(dates(pageOf(later, all, never))).toEqual(['2026-09-26', '2026-09-25', '2026-09-24'])
  })

  it('keeps each event on the day of its own offset when the clocks change', () => {
    // 02:30 comes twice on this day, and it is 25 hours long.
    const both = [120, 60].map((startedAtOffsetMinutes) =>
      event('caffeine', '2026-10-25', { time: '02:30', startedAtOffsetMinutes }))
    const evening = event('travel', '2026-10-25', {
      time: '01:00', endedAtMs: at('2026-10-25', '23:30', 60), endedAtOffsetMinutes: 60,
    })
    const got = overviewOf(source({ events: [...both, evening] }), '2026-10-25')
    expect(got.days.at(-1)!.events).toEqual([{ kind: 'travel', count: 1 }, { kind: 'caffeine', count: 2 }])
    expect(got.spans).toEqual([])
    expect(got.loggedDays).toBe(1)
  })
})

describe('pageOf', () => {
  it('gives a day its mood, note, events by start time and their counts', () => {
    const [late, early, mid] = [
      event('SAUNA', today, { time: '20:00' }), event('caffeine', today, { time: '08:10', value: 2, note: 'double' }),
      event('sauna', today, { time: '12:00' }),
    ]
    const page = pageOf(source({ moods: moods(4, 1), notes: [note(today, 'fine')], events: [late, early, mid] }), all, () => true)
    expect(page).toEqual({
      days: [{
        localDate: today, mood: 4, note: 'fine', events: [early, mid, late],
        counts: [{ kind: 'caffeine', count: 1 }, { kind: 'Sauna', count: 2 }], dashboard: true,
      }],
      next: null, found: null,
    })
  })

  it('pages 30 days as 14, 14 and 2 without a gap or a double', () => {
    const thirty = source({ moods: moods(3, 30) })
    const first = pageOf(thirty, all, never)
    const second = pageOf(thirty, { ...all, before: first.next }, never)
    const third = pageOf(thirty, { ...all, before: second.next }, never)
    expect([first, second, third].map((page) => page.days.length)).toEqual([14, 14, 2])
    expect(first.next).toBe('2026-09-10')
    expect(third.next).toBeNull()
    expect([first, second, third].flatMap(dates)).toEqual(moods(3, 30).map((mood) => mood.localDate))
  })

  it('has no next page after exactly 14 days', () => {
    expect(pageOf(source({ moods: moods(3, 14) }), all, never).next).toBeNull()
  })

  it('asks for the dashboard only for the days on the page', () => {
    const asked: string[] = []
    const page = pageOf(source({ moods: moods(3, 30) }), all, (day) => { asked.push(day); return day === today })
    expect(asked).toEqual(dates(page))
    expect(page.days.map((day) => day.dashboard)).toEqual([true, ...Array<boolean>(13).fill(false)])
  })

  it('leaves the harvested score out', () => {
    const score = event(RECOVERY_HARVEST_EVENT_KIND, today, { note: 'harvest' })
    expect(pageOf(source({ events: [score] }), all, never).days).toEqual([])
    expect(pageOf(source({ events: [score], notes: [note(today)] }), all, never).days)
      .toMatchObject([{ events: [], counts: [] }])
    expect(pageOf(source({ events: [score] }), { ...all, query: 'harvest' }, never).found).toBe(0)
  })
})

describe('pageOf: search', () => {
  const find = (from: LogbookSource, query: string, kinds: string[] = []) =>
    dates(pageOf(from, { before: null, query, kinds }, never))

  it('finds a word in a note, in an event note and in a free kind, whatever its capitals', () => {
    const from = source({
      notes: [note('2026-09-01', 'My KNEE hurts')],
      events: [
        event('medication', '2026-09-02', { note: 'for the knee' }), event('Knee exercises', '2026-09-03'),
        event('caffeine', '2026-09-04'),
      ],
    })
    expect(find(from, ' Knee ')).toEqual(['2026-09-03', '2026-09-02', '2026-09-01'])
  })

  it('finds a seed kind only through kinds', () => {
    const from = source({ events: [event('illness', '2026-09-01')] })
    expect(find(from, 'ziekte', ['illness'])).toEqual(['2026-09-01'])
    expect(find(from, 'illness')).toEqual([])
  })

  it('finds an event under the chip it is shown as', () => {
    // A chip the person spelled Sauna is their own word, shown as it is; without it, sauna is the seed kind.
    const events = [event('sauna', '2026-09-01')]
    expect(find(source({ events }), 'saun')).toEqual(['2026-09-01'])
    expect(find(source({ events }), 'x', ['sauna'])).toEqual([])
    expect(find(source({ events, presets: [] }), 'saun')).toEqual([])
    expect(find(source({ events, presets: [] }), 'x', ['sauna'])).toEqual(['2026-09-01'])
  })

  it('takes % and _ as they are written, and finds é written either way', () => {
    const from = source({
      notes: [
        note('2026-09-01', 'felt 100% fine'), note('2026-09-02', 'felt 1000 fine'), note('2026-09-03', 'snake_case'),
        note('2026-09-04', 'caf\u00e9'), note('2026-09-05', 'CAFE\u0301'),
      ],
    })
    expect(find(from, '100%')).toEqual(['2026-09-01'])
    expect(find(from, '_')).toEqual(['2026-09-03'])
    expect(find(from, 'caf\u00e9')).toEqual(['2026-09-05', '2026-09-04'])
    expect(find(from, 'cafe\u0301')).toEqual(['2026-09-05', '2026-09-04'])
  })

  it('counts the days found over all pages, and answers null without a search', () => {
    const from = source({ notes: moods(3, 30).map((mood) => note(mood.localDate, 'knee')), moods: moods(3, 40) })
    const first = pageOf(from, { before: null, query: 'knee', kinds: [] }, never)
    expect(first).toMatchObject({ found: 30, next: '2026-09-10' })
    expect(pageOf(from, { before: first.next, query: 'knee', kinds: [] }, never)).toMatchObject({ found: 30 })
    expect(pageOf(from, all, never).found).toBeNull()
    expect(pageOf(from, { before: null, query: '  ', kinds: ['illness'] }, never)).toMatchObject({ found: null })
  })
})
