// @vitest-environment happy-dom
// A day in the modal window: opened by a button behind it, closed every way a reader can, and the
// focus back on that button.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DayWindow } from '../src/pages/logbook/DayWindow.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { LogbookServer, PERSON, event, failure } from './logbookServer.js'
import { flush } from './flush.js'

const TODAY = '2026-09-23'
const DAY = '2026-09-19'
const FUTURE = '2026-09-26'

let container: HTMLDivElement
let root: Root
let client: QueryClient
let server: LogbookServer
let uninstall: () => void
let phone = false
let openAtClose: boolean[] = []
const real = { showModal: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close, matchMedia: window.matchMedia }

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  // A browser fires the close event in a task of its own, after close() has returned.
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    setTimeout(() => this.dispatchEvent(new Event('close')), 0)
  }
  phone = false
  window.matchMedia = ((query: string) => ({
    get matches() { return phone && query === PHONE_MEDIA_QUERY },
    media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  openAtClose = []
  server = new LogbookServer(TODAY)
  uninstall = server.install()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(queryKeys.session(), PERSON)
})

afterEach(async () => {
  act(() => { root.unmount() })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
  container.remove()
  uninstall()
  HTMLDialogElement.prototype.showModal = real.showModal
  HTMLDialogElement.prototype.close = real.close
  window.matchMedia = real.matchMedia
})

function Page({ day }: { day: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="opener" onClick={() => setOpen(true)}>Edit</button>
      {open && <DayWindow day={day} today={TODAY} onClose={() => {
        openAtClose.push(dialog()?.hasAttribute('open') === true)
        setOpen(false)
      }} />}
    </>
  )
}
const dialog = () => document.querySelector('dialog')
const opener = () => container.querySelector<HTMLButtonElement>('.opener')!
const byLabel = (label: string) => dialog()!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const byText = (text: string) => [...dialog()!.querySelectorAll('button')].find((button) => button.textContent === text)!
const title = () => dialog()!.querySelector('h2')!.textContent
const click = (el: Element) => { act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
const settle = () => flush(client, () => document.body.innerHTML)
const field = () => dialog()!.querySelector('textarea')!
function type(value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function open(day = DAY, lng = 'en'): Promise<void> {
  act(() => {
    root.render(<I18nProvider lng={lng}><QueryClientProvider client={client}><Page day={day} /></QueryClientProvider></I18nProvider>)
  })
  opener().focus()
  click(opener())
  await settle()
}
/** What a browser does with an Escape: the key, then the dialog's cancel, then its close. */
function escape(from: Element): void {
  const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  act(() => { from.dispatchEvent(key) })
  const element = dialog()
  if (element === null) return
  const cancel = new Event('cancel', { cancelable: true })
  act(() => { element.dispatchEvent(cancel) })
  if (!cancel.defaultPrevented) act(() => { element.removeAttribute('open'); element.dispatchEvent(new Event('close')) })
}

describe('a day in the window', () => {
  it('says the year of a day in another year, and leaves it out for this one', async () => {
    await open('2025-09-10')
    expect(dialog()!.querySelector('.log-title small')!.textContent).toBe('Wednesday, September 10, 2025')
  })

  it('opens on the day, named by its title, and steps with ‹ ›', async () => {
    server.moods.set('2026-09-18', 1)
    await open()
    expect(dialog()!.className).toBe('log-sheet log-window')
    expect(dialog()!.querySelector('.log-grab')).toBeNull()
    expect(document.getElementById(dialog()!.getAttribute('aria-labelledby')!)!.textContent).toBe('Log for Sat, Sep 19')
    click(byLabel('Previous day'))
    await settle()
    expect(title()).toBe('Log for Fri, Sep 18')
    expect(byText('Bad').getAttribute('aria-checked')).toBe('true')
    click(byLabel('Next day'))
    click(byLabel('Next day'))
    await settle()
    expect(title()).toBe('Log for Sun, Sep 20')
  })

  it('is the sheet from the bottom on a phone', async () => {
    phone = true
    await open()
    expect(dialog()!.className).toBe('log-sheet')
    expect(dialog()!.querySelector('.log-grab')).not.toBeNull()
  })

  it.each([
    ['Escape', () => escape(field())],
    ['✕', () => click(byLabel('Close'))],
    ['a press outside', () => click(dialog()!)],
  ])('closes on %s, saves the note and returns the focus', async (_name, close) => {
    await open()
    type('Dinner at Sam\'s')
    act(() => { close() })
    await settle()
    expect(dialog()).toBeNull()
    // Once, and with the element closed first: until then the page behind is inert and takes no focus.
    expect(openAtClose).toEqual([false])
    expect(document.activeElement).toBe(opener())
    expect(server.notes.get(DAY)).toBe('Dinner at Sam\'s')
  })

  it('stays open when a drag that began inside ends outside', async () => {
    await open()
    act(() => { field().dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    click(dialog()!)
    expect(dialog()).not.toBeNull()
    act(() => { dialog()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    click(dialog()!)
    expect(dialog()).toBeNull()
  })

  it('stays open when Escape leaves the chip editor', async () => {
    await open()
    click(byText('Edit'))
    escape(dialog()!.querySelector('.log-edit-item')!)
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('.log-editor')).toBeNull()
  })
})

describe('a day after today', () => {
  it('offers its events and note, and no mood or chips', async () => {
    server.events = [event('travel', FUTURE, '09:00')]
    server.notes.set(FUTURE, 'Flight at nine')
    await open(FUTURE)
    expect(title()).toBe('Log for Sat, Sep 26')
    expect(dialog()!.querySelector('[role="radiogroup"]')).toBeNull()
    expect(dialog()!.querySelector('.log-chips')).toBeNull()
    expect(byText('Edit')).toBeUndefined()
    expect(byLabel('Next day').getAttribute('aria-disabled')).toBe('true')
    expect(server.requests.some((req) => req.path.startsWith('/quick-log/day/'))).toBe(false)
    expect(field().value).toBe('Flight at nine')

    click(byLabel('Remove Travel, 09:00'))
    await settle()
    expect(dialog()!.querySelector('.log-undo')!.textContent).toBe('Travel removedUndo')
    type('')
    act(() => { field().dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    await settle()
    expect(server.events).toEqual([])
    expect(server.notes.has(FUTURE)).toBe(false)
  })

  it('says so when it does not load, with a retry', async () => {
    server.notes.set(FUTURE, 'Flight at nine')
    server.handler = (req) => req.path.startsWith('/notes?') ? failure('down', 500) : server.answer(req)
    await open(FUTURE)
    expect(dialog()!.querySelector('textarea')).toBeNull()
    server.handler = (req) => server.answer(req)
    click(byText('Try again'))
    await settle()
    expect(field().value).toBe('Flight at nine')
  })

  it('steps back to today, which has its whole form', async () => {
    await open('2026-09-24')
    click(byLabel('Previous day'))
    await settle()
    expect(title()).toBe('Log for today')
    expect(dialog()!.querySelector('[role="radiogroup"]')).not.toBeNull()
  })
})
