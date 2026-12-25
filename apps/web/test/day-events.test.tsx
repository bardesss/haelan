// @vitest-environment happy-dom
// The day's events in the log form: listed, removed with ×, and put back with Undo. Against a small
// server that keeps the events themselves, so every count on screen is one a real answer gives.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { dayLogOf } from '@haelan/core/logbook'
import { LogBody } from '../src/components/logPanel/LogBody.js'
import { useDayLog } from '../src/data/useQuickLog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { StoredEvent } from '../src/data/useAnnotations.js'
import type { Session } from '../src/auth/session.js'
import { flush, pumpUntil } from './flush.js'

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true,
  birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}
const TODAY = '2026-09-23'
const OFFSET = 120

const at = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00Z`) - OFFSET * 60_000
let nextId = 1
function event(kind: string, hhmm: string, more: Partial<StoredEvent> = {}, day = TODAY): StoredEvent {
  return {
    id: `e${nextId++}`, kind, localDate: day, startedAtMs: at(day, hhmm), startedAtOffsetMinutes: OFFSET,
    endedAtMs: null, endedAtOffsetMinutes: null, value: null, note: null, ...more,
  }
}

interface Req { method: string, path: string, body: unknown }
let requests: Req[] = []
let events: StoredEvent[] = []
let presets: string[] = []
let mood: number | null = null
let note: string | null = null

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const failure = (message: string) => json({ error: { kind: 'bad_request', message } }, 400)

function server(req: Req): Response {
  const { method, path } = req
  const day = /\d{4}-\d{2}-\d{2}/.exec(path)?.[0] ?? TODAY
  if (path.startsWith('/quick-log/day/')) {
    return json(dayLogOf({
      moods: mood === null ? [] : [{ localDate: day, score: mood }],
      notes: note === null ? [] : [{ localDate: day, body: note }], events, presets,
    }, day, TODAY))
  }
  if (method === 'GET' && path.startsWith('/events?')) return json({ items: events.filter((e) => e.localDate === day) })
  if (method === 'POST' && path === '/quick-log') {
    const body = req.body as { kind: string, day: string }
    const added = event(body.kind, '12:00', {}, body.day)
    events = [...events, added]
    return json(added)
  }
  if (method === 'POST' && path === '/events') {
    const added = { ...(req.body as StoredEvent), id: `e${nextId++}`, localDate: TODAY }
    events = [...events, added]
    return json({ id: added.id })
  }
  if (method === 'DELETE' && path.startsWith('/events/')) {
    events = events.filter((e) => e.id !== path.slice('/events/'.length))
    return json({})
  }
  if (path.startsWith('/moods/')) { mood = (req.body as { score: number } | null)?.score ?? null; return json({}) }
  if (path.startsWith('/notes/')) { note = (req.body as { body: string } | null)?.body ?? null; return json({}) }
  return json({ items: [] })
}
let handler: (req: Req) => Response | Promise<Response> = server

let container: HTMLDivElement
let root: Root
let client: QueryClient
const realFetch = globalThis.fetch

beforeEach(() => {
  requests = []
  events = []
  presets = ['alcohol', 'caffeine', 'Sauna']
  mood = null
  note = null
  nextId = 1
  handler = server
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: Req = {
      method: init?.method ?? 'GET', path: String(input).replace('/api/v1/p/p1', ''),
      body: init?.body ? JSON.parse(String(init.body)) as unknown : null,
    }
    requests.push(req)
    return handler(req)
  }) as typeof fetch
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(queryKeys.session(), PERSON)
})

afterEach(async () => {
  vi.useRealTimers()
  act(() => { root.unmount() })
  // The unmount's own note save reaches fetch some microtasks later: let it land on this stub.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  container.remove()
  globalThis.fetch = realFetch
})

function Form({ day }: { day: string }) {
  const log = useDayLog(day)
  return log.data === undefined ? null : <LogBody key={day} day={day} today={TODAY} log={log.data} />
}

const settle = () => flush(client, () => container.innerHTML)
async function open({ day = TODAY, lng = 'en' } = {}): Promise<void> {
  act(() => {
    root.render(<I18nProvider lng={lng}><QueryClientProvider client={client}><Form day={day} /></QueryClientProvider></I18nProvider>)
  })
  await settle()
}
const rows = () => [...container.querySelectorAll('.log-event')].map((li) => li.textContent)
const chip = (name: string) => [...container.querySelectorAll('.log-chip')].find((b) => b.getAttribute('aria-label')!.startsWith(name))!
const count = (name: string) => chip(name).querySelector('.log-count')?.textContent ?? null
const line = () => container.querySelector('.log-undo-slot')!.textContent
const errors = () => [...container.querySelectorAll('.log-error')].map((p) => p.textContent)
const named = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const undo = () => container.querySelector('.log-undo button')!
const writes = () => requests.filter((r) => r.method !== 'GET')
const click = (el: Element) => { act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
/** Long enough after a removal for the next × to count as a press of its own. */
const aMomentLater = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 520)) })
const field = () => container.querySelector('textarea')!
function type(value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const enter = () => { act(() => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) }) }

describe('the day\'s events in the log form', () => {
  const DAY = () => [
    event('medication', '21:00', { value: 400, note: 'against the headache' }),
    event('caffeine', '08:10'),
    event('travel', '09:00', { endedAtMs: at('2026-09-25', '14:00'), endedAtOffsetMinutes: OFFSET }),
    event('Sauna', '17:20', { endedAtMs: at(TODAY, '18:00'), endedAtOffsetMinutes: null }),
  ]

  it('lists the day\'s events by time, with end, value and own note', async () => {
    events = DAY()
    await open()
    expect(rows()).toEqual([
      '08:10 Caffeine', '09:00 Travel, until Sep 25, 14:00', '17:20 Sauna, until 18:00',
      '21:00 Medication, 400, against the headache',
    ])
  })

  it('lists them in Dutch', async () => {
    events = DAY()
    await open({ lng: 'nl' })
    expect(rows()).toEqual([
      '08:10 Cafeïne', '09:00 Reis, tot 25 sep 14:00', '17:20 Sauna, tot 18:00',
      '21:00 Medicatie, 400, against the headache',
    ])
    expect(named('Reis verwijderen, 09:00')).not.toBeNull()
  })

  it('shows no list on a day without events', async () => {
    await open()
    expect(container.querySelector('.log-events')).toBeNull()
  })

  it.each([['en', 'Remove Alcohol, 23:05', 'Alcohol removed', 'Undo'], ['nl', 'Alcohol verwijderen, 23:05', 'Alcohol verwijderd', 'Ongedaan maken']])(
    'removes one, lowers its chip, and offers Undo (%s)', async (lng, name, removed, action) => {
      events = [event('alcohol', '23:05'), event('alcohol', '20:00')]
      await open({ lng })
      expect(count('Alcohol')).toBe('2')
      click(named(name))
      expect(rows()).toHaveLength(1)
      expect(count('Alcohol')).toBe('1')
      await settle()
      expect(writes()).toEqual([{ method: 'DELETE', path: '/events/e1', body: null }])
      expect(line()).toBe(`${removed}${action}`)
      expect(count('Alcohol')).toBe('1')
    })

  it('drops the line after 10 seconds', async () => {
    events = [event('alcohol', '23:05')]
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    click(named('Remove Alcohol, 23:05'))
    for (let i = 0; i < 200 && line() === ''; i++) await act(async () => { await Promise.resolve() })
    expect(line()).toBe('Alcohol removedUndo')
    act(() => { vi.advanceTimersByTime(9_999) })
    expect(line()).toBe('Alcohol removedUndo')
    act(() => { vi.advanceTimersByTime(1) })
    expect(line()).toBe('')
  })

  it('puts it back with its start, end, offsets, value and note', async () => {
    events = [event('alcohol', '23:05', { endedAtMs: at('2026-09-24', '01:00'), endedAtOffsetMinutes: 60, value: 2, note: 'at Sam\'s' })]
    const { id: _id, localDate: _day, ...held } = events[0]!
    await open()
    click(named('Remove Alcohol, 23:05'))
    await settle()
    click(undo())
    expect(count('Alcohol')).toBe('1')
    expect(line()).toBe('')
    await settle()
    expect(writes()[1]).toEqual({ method: 'POST', path: '/events', body: held })
    expect(rows()).toHaveLength(1)
    expect(count('Alcohol')).toBe('1')
  })

  it('keeps Undo when putting it back fails, so the entry is not lost', async () => {
    events = [event('alcohol', '23:05', { note: 'at Sam\'s' })]
    handler = (req) => req.method === 'POST' ? failure('try later') : server(req)
    await open()
    click(named('Remove Alcohol, 23:05'))
    await settle()
    click(undo())
    await settle()
    expect(errors()).toEqual(['try later'])
    expect(count('Alcohol')).toBeNull()
    expect(line()).toBe('Alcohol removedUndo')
  })

  it('removes once when × is pressed twice', async () => {
    events = [event('alcohol', '23:05')]
    await open()
    const button = named('Remove Alcohol, 23:05')
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await settle()
    expect(writes()).toHaveLength(1)
    expect(container.querySelectorAll('.log-undo')).toHaveLength(1)
  })

  it('leaves the next event alone when a double press on × lands on it', async () => {
    events = [event('caffeine', '08:10'), event('caffeine', '14:30'), event('alcohol', '23:05')]
    await open()
    const first = () => container.querySelector<HTMLButtonElement>('.log-event-remove')!
    first().focus()
    click(first())
    // The row above is gone, so this × is where the first one was, under the pointer and with the focus.
    click(first())
    await settle()
    click(first())
    await settle()
    expect(rows()).toEqual(['14:30 Caffeine', '23:05 Alcohol'])
    expect(line()).toBe('Caffeine removedUndo')
    await aMomentLater()
    click(first())
    await settle()
    expect(rows()).toEqual(['23:05 Alcohol'])
  })

  it('removes one event while Enter is held down on ×', async () => {
    events = [event('caffeine', '08:10'), event('alcohol', '23:05')]
    await open()
    const button = named('Remove Caffeine, 08:10')
    const down = (repeat: boolean) => {
      const key = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true })
      act(() => { button.dispatchEvent(key) })
      return key.defaultPrevented
    }
    // A browser presses the button on every Enter that is not prevented.
    expect([down(false), down(true)]).toEqual([false, true])
  })

  it('keeps the focus in the form after Undo, and when its line goes by itself', async () => {
    events = [event('alcohol', '23:05')]
    await open()
    const heading = () => [...container.querySelectorAll('.label')].find((el) => el.textContent === 'What happened?')
    named('Remove Alcohol, 23:05').focus()
    click(named('Remove Alcohol, 23:05'))
    await settle()
    expect(document.activeElement).toBe(undo())
    click(undo())
    await settle()
    expect(document.activeElement).toBe(heading())

    await aMomentLater()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    named('Remove Alcohol, 23:05').focus()
    click(named('Remove Alcohol, 23:05'))
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(document.activeElement).toBe(undo())
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(line()).toBe('')
    expect(document.activeElement).toBe(heading())
  })

  it('lowers the chip Sauna when an event sauna is removed', async () => {
    events = [event('sauna', '17:20')]
    await open()
    expect(count('Sauna')).toBe('1')
    click(named('Remove Sauna, 17:20'))
    expect(count('Sauna')).toBeNull()
    await settle()
    expect(count('Sauna')).toBeNull()
  })

  it('shows no count on a chip named constructor on an empty day, and 1 after a tap', async () => {
    presets = ['constructor', '__proto__']
    await open()
    expect(count('constructor')).toBeNull()
    expect(count('__proto__')).toBeNull()
    click(chip('constructor'))
    expect(count('constructor')).toBe('1')
    click(chip('__proto__'))
    expect(count('__proto__')).toBe('1')
    await settle()
    expect([count('constructor'), count('__proto__')]).toEqual(['1', '1'])
  })

  it('keeps one Undo line when the event just tapped is removed', async () => {
    await open()
    click(chip('Alcohol'))
    await settle()
    expect(line()).toBe('Alcohol loggedUndo')
    click(named('Remove Alcohol, 12:00'))
    await settle()
    expect(line()).toBe('Alcohol removedUndo')
    expect(container.querySelectorAll('.log-undo')).toHaveLength(1)
    expect(count('Alcohol')).toBeNull()
  })

  it('takes the row away at once when a tap is undone', async () => {
    await open()
    click(chip('Alcohol'))
    await settle()
    expect(rows()).toHaveLength(1)
    click(undo())
    expect(rows()).toHaveLength(0)
    await settle()
    expect(rows()).toHaveLength(0)
  })

  it('brings the row and the count back when the removal fails', async () => {
    events = [event('alcohol', '23:05')]
    handler = (req) => req.method === 'DELETE' ? failure('not now') : server(req)
    await open()
    click(named('Remove Alcohol, 23:05'))
    expect(rows()).toHaveLength(0)
    await settle()
    expect(rows()).toEqual(['23:05 Alcohol'])
    expect(count('Alcohol')).toBe('1')
    expect(errors()).toEqual(['not now'])
    expect(line()).toBe('')
  })

  it('moves the focus to the next × once a row is gone, and to Undo after the last', async () => {
    events = [event('caffeine', '08:10'), event('alcohol', '23:05')]
    await open()
    named('Remove Caffeine, 08:10').focus()
    click(named('Remove Caffeine, 08:10'))
    await settle()
    expect(document.activeElement).toBe(named('Remove Alcohol, 23:05'))
    await aMomentLater()
    click(named('Remove Alcohol, 23:05'))
    await settle()
    expect(document.activeElement).toBe(undo())
  })

  it.each([['en', 'Could not load what you logged.', 'Try again'], ['nl', 'Laden van wat je logde is niet gelukt.', 'Opnieuw proberen']])(
    'says so when the list fails, with a retry, while the rest works (%s)', async (lng, text, retry) => {
      events = [event('alcohol', '23:05')]
      handler = (req) => req.path.startsWith('/events?') ? failure('down') : server(req)
      await open({ lng })
      const failed = container.querySelector('.log-events-failed')!
      expect(failed.textContent).toBe(`${text} ${retry}`)
      click(chip('Sauna'))
      expect(count('Sauna')).toBe('1')
      handler = server
      click(failed.querySelector('button')!)
      await settle()
      expect(rows()).toHaveLength(2)
    })
})

describe('the note in the log form', () => {
  it.each([['en', 'Saved'], ['nl', 'Opgeslagen']])('says Saved after a save, and drops it at the next letter (%s)', async (lng, word) => {
    await open({ lng })
    const said = () => container.querySelector('.log-saved')!
    expect(said().getAttribute('aria-live')).toBe('polite')
    expect(said().textContent).toBe('')
    type('Late dinner')
    enter()
    expect(said().textContent).toBe('')
    await settle()
    expect(said().textContent).toBe(word)
    type('Late dinner,')
    expect(said().textContent).toBe('')
  })

  it('does not say Saved for a save that fails', async () => {
    handler = (req) => req.method === 'PUT' ? failure('too long') : server(req)
    await open()
    type('Late dinner')
    enter()
    await settle()
    expect(container.querySelector('.log-saved')!.textContent).toBe('')
    expect(errors()).toEqual(['too long'])
  })

  it('does not say Saved over a letter typed during the save', async () => {
    let release = () => {}
    handler = (req) => req.method === 'PUT'
      ? new Promise<Response>((resolve) => { release = () => resolve(server(req)) }) : server(req)
    await open()
    type('Late')
    enter()
    await pumpUntil(() => writes().length === 1, 'the save')
    type('Late dinner')
    release()
    await settle()
    expect(container.querySelector('.log-saved')!.textContent).toBe('')
  })
})

describe('the question about the mood', () => {
  it.each([['en', 'How do you feel?', 'How did you feel?'], ['nl', 'Hoe voel je je?', 'Hoe voelde je je?']])(
    'asks How did you feel? on an earlier day (%s)', async (lng, today, earlier) => {
      await open({ lng })
      expect(container.querySelector('.label')!.textContent).toBe(today)
      await open({ lng, day: '2026-09-20' })
      expect(container.querySelector('.label')!.textContent).toBe(earlier)
    })
})
