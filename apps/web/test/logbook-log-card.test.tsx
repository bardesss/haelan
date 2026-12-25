// @vitest-environment happy-dom
// The Logbook's first card on the page itself: which day the form is for, and what midnight does to it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Logbook } from '../src/pages/Logbook.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { LogbookServer, PERSON, failure } from './logbookServer.js'

const TODAY = '2026-09-23'
const TOMORROW = '2026-09-24'

let container: HTMLDivElement
let root: Root
let client: QueryClient
let server: LogbookServer
let uninstall: () => void
let phone = false
const realMatchMedia = window.matchMedia

beforeEach(() => {
  // Two minutes to midnight in Amsterdam is where the midnight cases start; the rest do not mind.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: new Date('2026-09-23T21:58:00Z') })
  phone = false
  window.matchMedia = ((query: string) => ({
    get matches() { return phone && query === PHONE_MEDIA_QUERY },
    media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  server = new LogbookServer(TODAY)
  uninstall = server.install()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(queryKeys.session(), PERSON)
  window.history.replaceState(null, '', '/logbook')
})

afterEach(async () => {
  act(() => { root.unmount() })
  await settle()
  container.remove()
  uninstall()
  window.matchMedia = realMatchMedia
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
})

/** Lets answers land and queries report them, without moving the clock by more than a moment. */
async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1) })
}
async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await settle()
}
async function open(lng = 'en'): Promise<void> {
  act(() => {
    root.render(<I18nProvider lng={lng}><QueryClientProvider client={client}><Logbook /></QueryClientProvider></I18nProvider>)
  })
  await settle()
}
const days = () => [...container.querySelectorAll<HTMLButtonElement>('.logbook-day-pick')]
const words = () => days().map((button) => [...button.querySelectorAll('span, small')].map((part) => part.textContent).join(' ').trim())
const pressed = () => days().filter((button) => button.getAttribute('aria-pressed') === 'true')
const dayButton = (name: string) => days().find((button) => button.getAttribute('aria-label')!.startsWith(name))!
const input = () => container.querySelector<HTMLInputElement>('.logbook-date')!
const click = (el: Element) => { act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
const face = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === name)!
const question = () => container.querySelector('.logbook-log .log-body .label')?.textContent
function change(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const note = () => container.querySelector<HTMLTextAreaElement>('.logbook-log textarea')!

describe('the days above the form', () => {
  it('shows 7 days on a computer, the last two as Yesterday and Today', async () => {
    await open()
    expect(words()).toEqual(['Thu 17', 'Fri 18', 'Sat 19', 'Sun 20', 'Mon 21', 'Yesterday 22', 'Today 23', 'Earlier'])
  })

  it('shows 5 on a phone, and Yesterday by its weekday', async () => {
    phone = true
    await open('nl')
    expect(words()).toEqual(['za 19', 'zo 20', 'ma 21', 'di 22', 'Vandaag 23', 'Eerder'])
  })

  it.each([
    ['en', 'Tuesday, September 22, Good', 'Monday, September 21, no mood', 'Pick an earlier day'],
    ['nl', 'dinsdag 22 september, Goed', 'maandag 21 september, geen stemming', 'Kies een eerdere dag'],
  ])('names each day by its date and its mood (%s)', async (lng, good, none, pick) => {
    server.moods.set('2026-09-22', 4)
    await open(lng)
    const names = days().map((button) => button.getAttribute('aria-label'))
    expect(names).toContain(good)
    expect(names).toContain(none)
    expect(names.at(-1)).toBe(pick)
    expect(dayButton(none).querySelector('.logbook-no-mood')).not.toBeNull()
    expect(dayButton(good).querySelector('.logbook-no-mood')).toBeNull()
  })

  it('fills the form with the day you tap', async () => {
    server.moods.set('2026-09-20', 2)
    server.notes.set('2026-09-20', 'Slept in')
    await open()
    expect(pressed()).toEqual([dayButton('Wednesday, September 23')])
    expect(question()).toBe('How do you feel?')
    click(dayButton('Sunday, September 20'))
    await settle()
    expect(pressed()).toEqual([dayButton('Sunday, September 20')])
    expect(question()).toBe('How did you feel?')
    expect(face('Poor').getAttribute('aria-checked')).toBe('true')
    expect(note().value).toBe('Slept in')
    click(face('Great'))
    await settle()
    expect(server.writes()).toEqual([{ method: 'PUT', path: '/moods/2026-09-20', body: { score: 5 } }])
    expect(dayButton('Sunday, September 20').getAttribute('aria-label')).toBe('Sunday, September 20, Great')
  })

  it('opens the date field from Earlier, and shows the picked day in its place', async () => {
    server.moods.set('2026-08-10', 3)
    await open()
    let shown = 0
    input().showPicker = () => { shown += 1 }
    click(days().at(-1)!)
    expect(shown).toBe(1)
    change(input(), '2026-08-10')
    await settle()
    expect(words().at(-1)).toBe('Mon Aug 10')
    expect(pressed()).toEqual([days().at(-1)])
    expect(days().at(-1)!.getAttribute('aria-label')).toBe('Monday, August 10, Okay')
    click(days().at(-1)!)
    expect(shown).toBe(2)
    click(dayButton('Wednesday, September 23'))
    await settle()
    expect(words().at(-1)).toBe('Earlier')
  })

  it('says the year of a picked day in another year', async () => {
    await open()
    change(input(), '2025-09-10')
    await settle()
    expect(days().at(-1)!.getAttribute('aria-label')).toBe('Wednesday, September 10, 2025, no mood')
  })

  it('focuses the date field where a browser cannot open it', async () => {
    await open()
    ;(input() as { showPicker?: unknown }).showPicker = undefined
    click(days().at(-1)!)
    expect(document.activeElement).toBe(input())
  })

  it('marks a picked day that is one of the days shown in its own place', async () => {
    await open()
    change(input(), '2026-09-21')
    await settle()
    expect(pressed()).toEqual([dayButton('Monday, September 21')])
    expect(words().at(-1)).toBe('Earlier')
  })

  it('offers no day after today', async () => {
    await open()
    expect(input().max).toBe(TODAY)
    change(input(), '2026-09-25')
    await settle()
    expect(pressed()).toEqual([dayButton('Wednesday, September 23')])
    expect(server.requests.some((req) => req.path.includes('2026-09-25'))).toBe(false)
  })

  it('works while the overview fails', async () => {
    server.handler = (req) => req.path === '/logbook/overview' ? failure('down', 500) : server.answer(req)
    await open()
    expect(words()).toHaveLength(8)
    expect(container.querySelectorAll('.logbook-no-mood')).toHaveLength(7)
    click(face('Good'))
    await settle()
    expect(server.moods.get(TODAY)).toBe(4)
  })

  it('offers a retry of its own when the day does not load', async () => {
    server.handler = (req) => req.path.startsWith('/quick-log/day/') ? failure('down', 500) : server.answer(req)
    await open()
    const card = container.querySelector('.logbook-log')!
    expect(card.querySelector('.log-body')).toBeNull()
    server.handler = (req) => server.answer(req)
    click([...card.querySelectorAll('button')].find((button) => button.textContent === 'Try again')!)
    await settle()
    expect(card.querySelector('.log-body')).not.toBeNull()
  })
})

describe('midnight', () => {
  it('moves today on, and saves the half-typed note to the old day', async () => {
    await open()
    change(note(), 'Late dinner')
    server.today = TOMORROW
    await pass(3 * 60_000)
    expect(server.writes()).toEqual([{ method: 'PUT', path: `/notes/${TODAY}`, body: { body: 'Late dinner' } }])
    expect(words().slice(-3)).toEqual(['Yesterday 23', 'Today 24', 'Earlier'])
    expect(note().value).toBe('')
    click(face('Good'))
    await settle()
    expect(server.moods.get(TOMORROW)).toBe(4)
  })

  it('keeps a picked day', async () => {
    await open()
    click(dayButton('Sunday, September 20'))
    await settle()
    server.today = TOMORROW
    await pass(3 * 60_000)
    expect(words()).toContain('Today 24')
    expect(pressed()).toEqual([dayButton('Sunday, September 20')])
  })

  it('moves on when the page is looked at again after midnight', async () => {
    await open()
    server.today = TOMORROW
    // The clock moves without a timer running, as it does while a computer sleeps.
    vi.setSystemTime(new Date('2026-09-24T06:00:00Z'))
    await settle()
    expect(words()).toContain('Today 23')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await settle()
    expect(words()).toContain('Today 24')
  })

  const asked = () => server.requests.filter((req) => req.path === '/logbook/overview').length

  it('asks again while the server still names yesterday, and calls no day Today until it agrees', async () => {
    await open()
    await pass(60_000)
    expect(words()).toContain('Today 23')
    await pass(61_500)
    expect(words().slice(-3)).toEqual(['Tue 22', 'Wed 23', 'Earlier'])
    expect(question()).toBe('How did you feel?')
    const before = asked()
    server.today = TOMORROW
    await pass(5_000)
    expect(asked()).toBe(before + 1)
    expect(words()).toContain('Today 24')
    await pass(60_000)
    expect(asked()).toBe(before + 1)
  })

  it('stops after 12 times, and takes the server\'s day from then on', async () => {
    await open()
    await pass(3 * 60_000)
    await pass(60_000)
    const before = asked()
    // One as the page opened, one for the new day, and the 12.
    expect(before).toBe(14)
    expect(words()).toContain('Today 23')
    await pass(60_000)
    expect(asked()).toBe(before)
  })
})
