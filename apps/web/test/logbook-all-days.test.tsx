// @vitest-environment happy-dom
// The third card: every logged day, the search over them, and the ways into one.
import { describe, it, expect, vi } from 'vitest'
import { act } from 'react'
import { addDays } from '../src/controls/range.js'
import { marked, matchingKinds } from '../src/pages/logbook/logbookText.js'
import { event, instant } from './logbookServer.js'
import { LogbookPage, buttonIn, click } from './logbookPage.js'
import { pumpUntil } from './flush.js'

const TODAY = '2026-09-23'
const ago = (days: number) => addDays(TODAY, -days)
const page = new LogbookPage(TODAY, {
  set: (now) => { vi.useFakeTimers({ toFake: ['Date'], now }) }, reset: () => { vi.useRealTimers() },
})

const card = () => (page.card('All days') ?? page.card('Alle dagen'))!
const blocks = () => [...card().querySelectorAll<HTMLElement>('.logbook-day')]
const block = (date: string) => blocks().find((el) => el.querySelector('h3')!.textContent!.endsWith(date))!
const dates = () => blocks().map((el) => el.querySelector('h3 span')!.textContent)
const field = () => card().querySelector<HTMLInputElement>('input[type="search"]')!
const status = () => card().querySelector('[role="status"]')!.textContent
const marks = () => [...card().querySelectorAll('mark')].map((el) => el.textContent)
const searches = () => page.server.requests.filter((req) => req.path.startsWith('/logbook?') && req.path.includes('q='))
  .map((req) => Object.fromEntries(new URLSearchParams(req.path.split('?')[1])))
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
function type(text: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function search(text: string): Promise<void> {
  type(text)
  await wait(320)
  await page.settle()
}
const close = async () => {
  click(document.querySelector('dialog button[aria-label="Close"]')!)
  await page.settle()
}

describe('the days', () => {
  it('shows a block per day with its chips, lines and note', async () => {
    page.server.moods.set('2026-09-22', 4)
    page.server.notes.set('2026-09-22', 'Line one\nline two')
    page.server.events = [
      event('caffeine', '2026-09-22', '08:00'), event('caffeine', '2026-09-22', '14:00'),
      event('medication', '2026-09-22', '09:00', { value: 400, note: 'against the headache' }),
      event('travel', '2025-12-30', '09:00', { endedAtMs: instant('2026-01-02', '18:00'), endedAtOffsetMinutes: 120 }),
    ]
    page.server.moods.set(TODAY, 5)
    await page.open()
    expect(blocks().map((el) => el.querySelector('h3')!.textContent)).toEqual(['Today Sep 23', 'Tue Sep 22', 'Tue Dec 30, 2025'])
    const day = block('Sep 22')
    expect(day.querySelector('.logbook-day-mood')!.textContent).toBe('Good')
    expect([...day.querySelectorAll('.day-log-chip')].map((el) => el.textContent)).toEqual(['Caffeine ×2', 'Medication'])
    expect([...day.querySelectorAll('.logbook-day-event')].map((el) => el.textContent)).toEqual(['Medication: 400, against the headache'])
    expect(day.querySelector('.logbook-day-note')!.textContent).toBe('Line one\nline two')
    expect([...block('2025').querySelectorAll('.logbook-day-event')].map((el) => el.textContent)).toEqual(['Travel: until Jan 2, 2026, 18:00'])
  })

  it('adds 14 days with Show older days, and hides the button at the end', async () => {
    for (let i = 0; i < 20; i++) page.server.notes.set(ago(i), `day ${i}`)
    await page.open()
    expect(blocks()).toHaveLength(14)
    const older = buttonIn(card(), 'Show older days')
    older.focus()
    click(older)
    await page.settle()
    expect(blocks()).toHaveLength(20)
    expect(new Set(dates()).size).toBe(20)
    expect(buttonIn(card(), 'Show older days')).toBeUndefined()
    // The button took the focus with it, so it goes to the first of the days it brought.
    expect(blocks()[14]!.contains(document.activeElement)).toBe(true)
  })

  it('links View day to the dashboard on that day, and leaves it out where dashboard is false', async () => {
    for (const day of [TODAY, ago(1), ago(2)]) page.server.notes.set(day, 'x')
    page.server.withoutDashboard.add(ago(2))
    await page.open()
    expect(blocks().map((el) => el.querySelector('a')?.getAttribute('href') ?? null)).toEqual(['/', `/?day=${ago(1)}`, null])
    expect(blocks()[1]!.querySelector('a')!.textContent).toBe('View day')
    expect(blocks().every((el) => buttonIn(el, 'Edit') !== undefined)).toBe(true)
  })
})

describe('a day in another year', () => {
  it('says its year in the names of its buttons', async () => {
    page.server.notes.set('2025-09-10', 'x')
    await page.open()
    expect([...blocks()[0]!.querySelectorAll('.logbook-day-ways > *')].map((el) => el.getAttribute('aria-label')))
      .toEqual(['Edit, Wednesday, September 10, 2025', 'View day, Wednesday, September 10, 2025'])
  })
})

describe('the search', () => {
  it('starts 300 ms after typing, says 4 days found and marks the words', async () => {
    for (let i = 0; i < 4; i++) page.server.notes.set(ago(i), 'My Knee hurts, that knee')
    page.server.notes.set(ago(5), 'fine')
    await page.open()
    type('kn')
    await wait(100)
    type('knee')
    await wait(200)
    expect(searches()).toEqual([])
    await wait(120)
    await page.settle()
    expect(searches()).toEqual([{ q: 'knee' }])
    expect(status()).toBe('4 days found')
    expect(blocks()).toHaveLength(4)
    expect(marks()).toEqual(['Knee', 'knee', 'Knee', 'knee', 'Knee', 'knee', 'Knee', 'knee'])
  })

  it('finds Illness through ziekte in Dutch', async () => {
    page.server.events = [event('illness', ago(3)), event('sauna', ago(4))]
    await page.open('nl')
    await search('ZIEK')
    expect(searches()).toEqual([{ q: 'ZIEK', kinds: 'illness' }])
    expect(status()).toBe('1 dag gevonden')
    expect(marks()).toEqual(['Ziek'])
  })

  it('never lets a slow answer replace a newer search', async () => {
    page.server.notes.set(ago(1), 'knee')
    page.server.notes.set(ago(2), 'elbow')
    await page.open()
    let release = () => {}
    page.server.handler = (req) => req.path.includes('q=knee')
      ? new Promise<Response>((resolve) => { release = () => resolve(page.server.answer(req)) })
      : page.server.answer(req)
    type('knee')
    await wait(320)
    // The list stays while the search is on its way.
    expect(blocks()).toHaveLength(2)
    type('elbow')
    await wait(320)
    await pumpUntil(() => marks()[0] === 'elbow', 'the second search')
    release()
    await page.settle()
    expect(blocks()).toHaveLength(1)
    expect(marks()).toEqual(['elbow'])
  })

  it.each([
    ['en', 'Nothing found for “knee”.', 'Clear the search'],
    ['nl', 'Niets gevonden voor “knee”.', 'Zoekopdracht wissen'],
  ])('says when nothing is found, and clears with × (%s)', async (lng, text, label) => {
    page.server.notes.set(ago(1), 'fine')
    await page.open(lng)
    expect(card().querySelector(`[aria-label="${label}"]`)).toBeNull()
    await search('knee')
    expect(card().textContent).toContain(text)
    expect(blocks()).toHaveLength(0)
    click(card().querySelector(`[aria-label="${label}"]`)!)
    await page.settle()
    expect(field().value).toBe('')
    expect(document.activeElement).toBe(field())
    expect(blocks()).toHaveLength(1)
    expect(status()).toBe('')
  })

  it('takes no more than 100 characters', async () => {
    page.server.notes.set(ago(1), 'fine')
    await page.open()
    expect(field().maxLength).toBe(100)
  })

  it('marks % and é as they are written', () => {
    expect(marked('100% sure', '%')).toEqual([{ text: '100', hit: false }, { text: '%', hit: true }, { text: ' sure', hit: false }])
    // The same letter stored in two parts, which keeps both.
    expect(marked('CAFE\u0301!', 'fé')).toEqual([{ text: 'CA', hit: false }, { text: 'FE\u0301', hit: true }, { text: '!', hit: false }])
    expect(marked('nothing', '')).toEqual([{ text: 'nothing', hit: false }])
    // A letter that grows when it is made small does not move the mark.
    expect(marked('İİ knee', 'knee').at(-1)).toEqual({ text: 'knee', hit: true })
  })

  it('names no kind for an empty search', () => {
    expect(matchingKinds(((key: string) => key) as never, ' ')).toEqual([])
  })
})

describe('correcting a day', () => {
  it('drops a day once its last entry is gone and the window closes, and moves the focus on', async () => {
    for (const day of [TODAY, ago(1), ago(2)]) page.server.events.push(event('sauna', day))
    await page.open()
    buttonIn(blocks()[1]!, 'Edit').focus()
    click(buttonIn(blocks()[1]!, 'Edit'))
    await page.settle()
    expect(document.querySelector('dialog h2')!.textContent).toBe('Log for yesterday')
    click(document.querySelector('dialog .log-event-remove')!)
    await page.settle()
    expect(document.querySelector('dialog')).not.toBeNull()
    await close()
    expect(dates()).toEqual(['Sep 23', 'Sep 21'])
    expect(document.activeElement).toBe(buttonIn(blocks()[1]!, 'Edit'))
  })

  it('gives the focus back to Edit when the day is still there', async () => {
    for (const day of [TODAY, ago(1)]) page.server.notes.set(day, 'x')
    await page.open()
    click(buttonIn(blocks()[1]!, 'Edit'))
    await page.settle()
    await close()
    expect(document.activeElement).toBe(buttonIn(blocks()[1]!, 'Edit'))
  })

  it('shows a future day, with an Edit that can empty it', async () => {
    page.server.notes.set('2026-09-26', 'Flight')
    page.server.withoutDashboard.add('2026-09-26')
    await page.open()
    expect(dates()).toEqual(['Sep 26'])
    click(buttonIn(blocks()[0]!, 'Edit'))
    await page.settle()
    const note = document.querySelector<HTMLTextAreaElement>('dialog textarea')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, '')
      note.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await close()
    expect(page.server.notes.size).toBe(0)
    expect(page.card('All days')).toBeNull()
  })
})
