// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act, StrictMode, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { dayMetricTarget, sampleTarget, sessionTarget } from '@haelan/core/target-key'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { noteDialog, pressEscape } from './noteDialog.js'
import { AnnotatePanel } from '../src/components/AnnotatePanel.js'
import type { AnnotateTarget } from '../src/components/AnnotatePanel.js'
import { atRest } from './flush.js'

let container: HTMLDivElement | null = null
let root: Root | null = null
/** The client the last panel was mounted with. */
let client: QueryClient

const realFetch = globalThis.fetch

beforeEach(() => {
  // The panel reads the day's note on mount; tests that stub nothing themselves must not reach the network.
  globalThis.fetch = (async () => new Response(JSON.stringify({ items: [] }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })) as typeof fetch
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  // Before the fetch goes back: closing reads again what an exclusion changed.
  act(() => { root?.unmount() })
  globalThis.fetch = realFetch
  container?.remove()
  container = null
  root = null
})

/**
 * Mounts a tree inside a real I18nProvider, following control-row-actions.test.tsx's own pattern:
 * this component sets real click, change and submit handlers, which only exist once the tree is
 * mounted for real, and using the real English copy is what lets the segment and message
 * assertions below key off actual reader-facing text rather than i18next fallback keys.
 */
function mount(node: ReactNode): void {
  act(() => { root?.render(<I18nProvider lng="en">{node}</I18nProvider>) })
}

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

function withSession(node: ReactNode): ReactNode {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  })
  client.setQueryData(queryKeys.session(), PERSON)
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** `held` is how many requests the test itself keeps open. */
const settle = (held = 0) => atRest(client, { held })

// Same device control-row.test.tsx's own copy of this helper uses: assigning .value directly goes
// through React's own tracked setter and leaves onChange never firing, pass or fail, no matter
// what the handler does. The native prototype setter bypasses that tracking the way a real
// keystroke would.
function type(input: HTMLInputElement, value: string): void {
  const nativeValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  nativeValueSetter.call(input, value)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}

function click(el: Element): void {
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

function submitButton(): HTMLButtonElement {
  return container!.querySelector('button[type="submit"]') as HTMLButtonElement
}

function segment(label: string): HTMLButtonElement {
  const buttons = [...container!.querySelectorAll('.segment')] as HTMLButtonElement[]
  const found = buttons.find((b) => b.textContent === label)
  if (!found) throw new Error(`no segment labelled '${label}' among [${buttons.map((b) => b.textContent).join(', ')}]`)
  return found
}

function fields(): HTMLInputElement[] {
  return [...container!.querySelectorAll('input.input')] as HTMLInputElement[]
}

// By label rather than by position: the exclude and correct actions now share the reason field,
// so a test that wants to fill in one field among several reads the same way regardless of what
// else the current action happens to render around it.
function fieldFor(label: string): HTMLInputElement {
  const found = [...container!.querySelectorAll('.field')].find(
    (field) => field.querySelector('.label')?.textContent === label,
  )
  if (!found) throw new Error(`no field labelled '${label}'`)
  return found.querySelector('input') as HTMLInputElement
}

function mountPanel(target: AnnotateTarget): void {
  mount(withSession(<AnnotatePanel target={target} onClose={() => {}} />))
}

// Real rendered copy, the same thing a reader sees and the same thing the sibling assertion in
// 'the actions the panel offers' below reads: a test hook that title-cased the raw action id would
// pass 'Note' when the segment actually says "Add a note", which is not a check on what renders.
function actionLabels(): (string | null)[] {
  return [...container!.querySelectorAll('.segment')].map((b) => b.textContent)
}

function withheldText(): string | null {
  return container!.querySelector('.annotate-note-withheld')?.textContent ?? null
}

const TARGET: AnnotateTarget = { scope: 'day_metric', localDate: '2026-08-15', metric: 'steps' }

describe('the target key the panel writes with', () => {
  // The panel carries no field a reader could type a target key into at all: this asserts that
  // what actually reaches the route is exactly what dayMetricTarget builds from the click's own
  // day and metric, the same encoder the store and the route read back with, not a hand rolled
  // copy of its JSON shape living in apps/web.
  it('is built from the clicked point alone, with nothing typed', async () => {
    let posted: Record<string, unknown> | null = null
    const original = globalThis.fetch
    globalThis.fetch = (async (_input, init) => {
      if (init?.method === 'GET') return respond(200, { items: [] })
      posted = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      return respond(200, { id: 'o1', affected: null, applied: true })
    }) as typeof fetch

    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    type(fields()[0]!, 'phone charging in another room')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    expect(posted).not.toBeNull()
    expect(posted!['targetKey']).toBe(dayMetricTarget(TARGET))
  })
})

describe('exclude requires a reason', () => {
  it('keeps the submit button disabled until a reason is typed', () => {
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    expect(submitButton().disabled).toBe(true)
    type(fields()[0]!, 'travelling')
    expect(submitButton().disabled).toBe(false)
  })
})

describe('the actions the panel offers', () => {
  // The blocker the whole branch review found: the panel posted a day_metric correction that
  // OverrideStore.validate refuses at any scope but sample, so every correction 400d and the
  // reader was told it did not save. Dropping the tab at day_metric scope is still the fix for
  // that target, and this is what keeps it dropped there specifically: correct has since gained a
  // real home at sample scope (see the describe block below), but a day_metric click still has no
  // single instant a sample override could name, so this segment list stays three long regardless.
  it('offers exclude, note and event, and no correct', () => {
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    const labels = [...container!.querySelectorAll('.segment')].map((b) => b.textContent)
    expect(labels).toEqual(['Exclude', 'Add a note', 'Add an event'])
  })

  // The segment list above is the surface; this is the wire. A tab could be dropped from
  // actionsFor's day_metric branch while a correct-shaped write stayed reachable from this same
  // target regardless, and the only thing that actually matters is that no day_metric target ever
  // posts a correction, whatever the segment list currently offers.
  it('posts action exclude, the one override action a day_metric target accepts', async () => {
    let posted: Record<string, unknown> | null = null
    const original = globalThis.fetch
    globalThis.fetch = (async (_input, init) => {
      if (init?.method === 'GET') return respond(200, { items: [] })
      posted = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      return respond(200, { id: 'o1', affected: null, applied: true })
    }) as typeof fetch

    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    type(fields()[0]!, 'phone charging in another room')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    expect(posted).not.toBeNull()
    expect(posted!['action']).toBe('exclude')
    expect(posted!['scope']).toBe('day_metric')
    expect(posted!['correctedValue']).toBeUndefined()
  })
})

// Task 5's own coverage: correct gets its home at sample scope, guarded by `n` (the number of
// stored rows a plotted point stands in for). Both branches of that guard, plus the write it
// finally unlocks, none of which the day_metric-only suite above ever exercises.
describe('the panel\'s actions depend on what the click named', () => {
  it('offers three actions for a day click', () => {
    mountPanel({ scope: 'day_metric', localDate: '2026-08-21', metric: 'heart_rate' })
    expect(actionLabels()).toEqual(['Exclude', 'Add a note', 'Add an event'])
  })

  // One stored row behind the point means one instant to correct, which is the only thing a
  // sample override can name.
  it('offers correct for a sample click with one row behind it', () => {
    mountPanel({ scope: 'sample', localDate: '2026-08-21', metric: 'heart_rate', sourceId: 'watch', utcMs: 1, n: 1 })
    expect(actionLabels()).toEqual(['Exclude', 'Correct', 'Add a note', 'Add an event'])
  })

  it('withholds correct when the point stands for several readings, and says why', () => {
    mountPanel({ scope: 'sample', localDate: '2026-08-21', metric: 'spo2', sourceId: 'watch', utcMs: 1, n: 6 })
    expect(actionLabels()).toEqual(['Exclude', 'Add a note', 'Add an event'])
    expect(withheldText()).toBe('This point combines 6 readings, so there is no single value to correct.')
  })

  // Every metric a page opens it for today: Activity, Sleep, Weight, Nutrition, and the rows of
  // Recovery and Health.
  it.each([
    ['steps', 'Steps', 'Stappen'], ['sleep_asleep_minutes', 'Time asleep', 'Tijd in slaap'], ['weight', 'Weight', 'Gewicht'],
    ['nutrition', 'Calories eaten', 'Gegeten calorieën'], ['hydration', 'Drinks', 'Drinken'], ['heart_rate', 'Heart rate', 'Hartslag'],
    ['resting_heart_rate', 'Resting heart rate', 'Rusthartslag'], ['daily_hrv', 'HRV', 'HRV'],
    ['respiratory_rate', 'Breathing rate', 'Ademhalingsfrequentie'], ['sleep_respiratory_rate', 'Breathing in sleep', 'Ademhaling in slaap'],
    ['daily_spo2', 'Oxygen (SpO2)', 'Zuurstof (SpO2)'], ['spo2', 'Blood oxygen', 'Zuurstof'], ['sleep_temperature', 'Skin temperature', 'Huidtemperatuur'],
    ['not_named_yet', 'not_named_yet', 'not_named_yet'],
  ])('names what was measured in its heading: %s', (metric, en, nl) => {
    for (const [lng, heading] of [['en', `${en} on Aug 21, 2026`], ['nl', `${nl} op 21 aug 2026`]] as const) {
      act(() => { root?.render(<I18nProvider key={lng} lng={lng}>{withSession(<AnnotatePanel target={{ scope: 'day_metric', localDate: '2026-08-21', metric }} onClose={() => {}} />)}</I18nProvider>) })
      expect(container!.querySelector('h2')?.textContent).toBe(heading)
    }
  })

  // A day itself (the Recovery overview's index): nothing stored to exclude or correct, so neither
  // is offered, the panel opens on the note, and the note is written against that day.
  it('offers only a note and an event for a day, and writes the note against it', async () => {
    let posted: { url: string, body: Record<string, unknown> | null } | null = null
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'GET') return respond(200, { items: [] })
      posted = { url: String(input), body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null }
      return respond(200, { id: 'n1' })
    }) as typeof fetch

    mountPanel({ scope: 'day', localDate: '2026-08-21' })
    // The submit waits for the day's stored note to be known.
    await settle()
    expect(actionLabels()).toEqual(['Add a note', 'Add an event'])
    expect(container!.querySelector('h2')?.textContent).toBe('This day, Aug 21, 2026')
    type(fieldFor('Note'), 'slept badly')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    expect(posted!.url).toContain('/notes/2026-08-21')
    expect(posted!.body).toEqual({ body: 'slept badly' })
  })

  it('writes a sample scoped override for a sample click', async () => {
    let posted: Record<string, unknown> | null = null
    const original = globalThis.fetch
    globalThis.fetch = (async (_input, init) => {
      if (init?.method === 'GET') return respond(200, { items: [] })
      posted = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      return respond(200, { id: 'o1', affected: null, applied: true })
    }) as typeof fetch

    mountPanel({ scope: 'sample', localDate: '2026-08-21', metric: 'heart_rate', sourceId: 'watch', utcMs: 1, n: 1 })
    click(segment('Correct'))
    type(fieldFor('Reason'), 'strap glitch')
    type(fieldFor('Corrected value'), '62')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    // Built with sampleTarget itself, not a hand written literal: the two sides of this assertion
    // agree by construction on what a (source, metric, utcMs) triple encodes to, rather than one
    // of them silently drifting from targetKey.ts's own JSON shape.
    expect(posted).toEqual({
      scope: 'sample',
      targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: 1 }),
      action: 'correct',
      correctedValue: 62,
      reason: 'strap glitch',
      replaces: null,
    })
  })
})

describe('the event kind field', () => {
  it('offers the seed set from the schema comment as datalist options', () => {
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    click(segment('Add an event'))
    const options = [...container!.querySelectorAll('datalist option')] as HTMLOptionElement[]
    expect(options.map((o) => o.value)).toEqual([
      'illness', 'travel', 'alcohol', 'medication', 'injury', 'caffeine',
      'meditation', 'sauna', 'reading', 'screen_free', 'stretching',
    ])
  })

  // The person's own chips (M9c), offered ahead of the seed set once GET /quick-log/presets has
  // answered: 'yoga' is not in SEED_KINDS, so it is labelled with itself, while 'alcohol' is,
  // so it keeps its translated label (the same rule NotesList.tsx's own kindLabel applies).
  it('offers the person\'s own presets once they have loaded, labelling only the seed ones', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('quick-log/presets')) return respond(200, { kinds: ['yoga', 'alcohol'] })
      return respond(200, {})
    }) as typeof fetch

    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    click(segment('Add an event'))
    await settle()
    globalThis.fetch = original

    const options = [...container!.querySelectorAll('datalist option')] as HTMLOptionElement[]
    expect(options.map((o) => [o.value, o.getAttribute('label')])).toEqual([
      ['yoga', 'yoga'],
      ['alcohol', 'Alcohol'],
    ])
  })

  // While the presets request is still pending, or once it has failed, the field falls back to the
  // seed set - the same options a reader saw before presets existed at all, rather than an empty
  // datalist.
  it('falls back to the seed set while presets are pending or have failed', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('quick-log/presets')) return respond(500, { error: 'internal' })
      return respond(200, {})
    }) as typeof fetch

    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    click(segment('Add an event'))

    // Pending: no request has resolved yet, so the panel already shows the seed set.
    let options = [...container!.querySelectorAll('datalist option')] as HTMLOptionElement[]
    expect(options.map((o) => o.value)).toEqual([
      'illness', 'travel', 'alcohol', 'medication', 'injury', 'caffeine',
      'meditation', 'sauna', 'reading', 'screen_free', 'stretching',
    ])

    await settle()
    globalThis.fetch = original

    // Failed: still the seed set, not an empty list.
    options = [...container!.querySelectorAll('datalist option')] as HTMLOptionElement[]
    expect(options.map((o) => o.value)).toEqual([
      'illness', 'travel', 'alcohol', 'medication', 'injury', 'caffeine',
      'meditation', 'sauna', 'reading', 'screen_free', 'stretching',
    ])
  })

  it('accepts a kind outside the seed set and sends exactly what was typed', async () => {
    let posted: Record<string, unknown> | null = null
    const original = globalThis.fetch
    globalThis.fetch = (async (_input, init) => {
      if (init?.method === 'GET') return respond(200, { items: [] })
      posted = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      return respond(200, { id: 'e1' })
    }) as typeof fetch

    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    click(segment('Add an event'))
    // Kind is the first field on this tab; startedAt already carries a default from the clicked
    // day, so typing a kind alone is enough to satisfy this tab's own required fields.
    type(fields()[0]!, 'sauna')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    expect(posted).not.toBeNull()
    expect(posted!['kind']).toBe('sauna')
  })
})

describe('the years an event can have', () => {
  const started = () => fieldFor('Started')
  const ended = () => fieldFor('Ended, optional')
  /** Straight to the form, past the browser's own check of min and max. */
  const submitForm = async () => {
    await act(async () => { container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await settle()
  }
  async function openEvent(): Promise<unknown[]> {
    const sent: unknown[] = []
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== 'POST') return respond(200, { items: [] })
      sent.push(JSON.parse(String(init.body)))
      return respond(200, { id: 'e1' })
    }) as typeof fetch
    mount(withSession(<AnnotatePanel target={{ scope: 'day', localDate: '2026-08-15' }} onClose={() => {}} />))
    await settle()
    click(segment('Add an event'))
    type(fieldFor('Kind'), 'travel')
    return sent
  }

  it('tells the browser the first and last minute of both fields', async () => {
    await openEvent()
    for (const field of [started(), ended()]) {
      expect([field.min, field.max]).toEqual(['1900-01-01T00:00', '2099-12-31T23:59'])
    }
  })

  it.each([
    ['Started', '0202-08-15T12:00'], ['Started', '1899-12-31T23:59'],
    ['Ended, optional', '0202-08-16T12:00'], ['Ended, optional', '2100-01-01T00:00'],
  ])('sends nothing while %s is %s, and sends it once put right', async (label, value) => {
    const sent = await openEvent()
    type(fieldFor(label), value)
    await submitForm()
    expect(sent).toEqual([])
    type(fieldFor(label), '2099-12-31T23:59')
    await submitForm()
    expect(sent).toHaveLength(1)
  })
})

describe('the two applied outcomes render differently', () => {
  it('closes the panel once the write has applied', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () => respond(200, {
      id: 'o1', affected: { from: '2026-08-15', to: '2026-08-15' }, applied: true,
    })) as typeof fetch

    let closed = false
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => { closed = true }} />))
    type(fields()[0]!, 'illness')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    expect(closed).toBe(true)
  })

  // The one state the brief calls out by name: the write is saved, the drain has not caught up,
  // and closing here would let a reader walk away believing a number that has not moved.
  it('stays open and reports the exclusion is saved but not yet applied', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () => respond(200, {
      id: 'o1', affected: { from: '2026-08-15', to: '2026-08-15' }, applied: false,
    })) as typeof fetch

    let closed = false
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => { closed = true }} />))
    type(fields()[0]!, 'illness')
    click(submitButton())
    await settle()
    globalThis.fetch = original

    expect(closed).toBe(false)
    expect(container!.textContent).toContain('The exclusion is saved. The numbers behind it have not caught up yet.')
  })
})

describe('the dialog', () => {
  // A click on the backdrop is dispatched on the <dialog> itself, one inside it on what it holds.
  // With a press and a release in two places the browser clicks what holds both: the dialog.
  const drag = (from: Element, to: Element) => act(() => {
    from.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    to.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    ;(from === to ? from : noteDialog()!).dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const backdrop = () => drag(noteDialog()!, noteDialog()!)
  const closeButton = () => noteDialog()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!
  /** The panel under a button that opens it, as a page has it; `stored` is the day's note. */
  async function opened(target: AnnotateTarget = TARGET, stored: string | null = null, wrap = (page: ReactNode) => page): Promise<HTMLButtonElement> {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== undefined && init.method !== 'GET') return respond(200, { id: 'x', affected: null, applied: true })
      return respond(200, { items: stored === null || !String(input).includes('/notes') ? [] : [{ id: 'n1', localDate: target.localDate, body: stored, updatedAtMs: 1 }] })
    }) as typeof fetch
    function Page(): ReactNode {
      const [open, setOpen] = useState(false)
      return <main><button type="button" data-testid="opener" onClick={() => setOpen(true)} />{open && <AnnotatePanel target={target} onClose={() => setOpen(false)} />}</main>
    }
    mount(wrap(withSession(<Page />)))
    const opener = container!.querySelector<HTMLButtonElement>('[data-testid="opener"]')!
    click(opener)
    await settle()
    expect(document.activeElement).toBe(noteDialog()!.querySelector('h2'))
    return opener
  }
  const status = () => noteDialog()!.querySelector('[role="status"]')!.textContent
  const SAMPLE: AnnotateTarget = { scope: 'sample', localDate: '2026-08-15', metric: 'heart_rate', sourceId: 'watch', utcMs: Date.UTC(2026, 7, 15, 8), n: 1 }
  const DAY: AnnotateTarget = { scope: 'day', localDate: '2026-08-21' }

  it('is a modal one, named by its heading', async () => {
    await opened()
    expect(document.getElementById(noteDialog()!.getAttribute('aria-labelledby')!)).toBe(noteDialog()!.querySelector('h2'))
  })

  it('stays open for a click inside it, its padding included', async () => {
    await opened()
    click(noteDialog()!.querySelector('.annotate-body')!)
    expect(noteDialog()).not.toBeNull()
  })

  it.each([['Escape', () => pressEscape()], ['the back gesture', () => pressEscape({ withKey: false })], ['a press outside', backdrop], ['its button', () => click(closeButton())]])(
    'closes with %s while nothing is typed, and gives the focus back', async (_name, close) => {
      const opener = await opened()
      close()
      expect(noteDialog()).toBeNull()
      expect(document.activeElement).toBe(opener)
    })

  it.each([['Escape', () => pressEscape()], ['the back gesture', () => pressEscape({ withKey: false })], ['a press outside', backdrop]])(
    'keeps typed text from %s, says so until the next typing and leaves the focus in the field', async (_name, close) => {
      const opener = await opened()
      type(fieldFor('Reason'), 'on holiday')
      act(() => { fieldFor('Reason').focus() })
      expect(status()).toBe('')
      close()
      expect(fieldFor('Reason').value).toBe('on holiday')
      expect(document.activeElement).toBe(fieldFor('Reason'))
      expect(status()).toMatch(/^Not saved yet\./)
      type(fieldFor('Reason'), 'on holiday.')
      expect(status()).toBe('')
      click(closeButton())
      expect(noteDialog()).toBeNull()
      expect(document.activeElement).toBe(opener)
    })

  it('cannot be closed by a key typed after a refused Escape', async () => {
    await opened()
    type(fieldFor('Reason'), 'on holiday')
    for (const from of [fieldFor('Reason'), document.body]) {
      act(() => { (document.activeElement as HTMLElement).blur(); if (from !== document.body) from.focus() })
      pressEscape()
      // What a space or Enter does to a button that has the focus.
      if (document.activeElement instanceof HTMLButtonElement) click(document.activeElement)
      expect(fieldFor('Reason').value).toBe('on holiday')
    }
  })

  it('moves the focus to the heading when a refused Escape finds it on nothing', async () => {
    await opened()
    type(fieldFor('Reason'), 'on holiday')
    act(() => { (document.activeElement as HTMLElement).blur() })
    pressEscape()
    expect(document.activeElement).toBe(noteDialog()!.querySelector('h2'))
    // Chromium gives it to the dialog itself after a press on its own ground.
    act(() => { noteDialog()!.tabIndex = -1; noteDialog()!.focus() })
    expect(document.activeElement).toBe(noteDialog())
    pressEscape()
    expect(document.activeElement).toBe(noteDialog()!.querySelector('h2'))
  })

  // A browser lets a page refuse one back gesture, not the next.
  it('goes along with the second back gesture, which it cannot refuse', async () => {
    const opener = await opened()
    type(fieldFor('Reason'), 'on holiday')
    pressEscape({ withKey: false })
    expect(noteDialog()).not.toBeNull()
    pressEscape({ withKey: false, refusable: false })
    expect(container!.querySelector('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('stays open for a press that starts or ends inside it', async () => {
    await opened()
    drag(fieldFor('Reason'), noteDialog()!)
    expect(noteDialog()).not.toBeNull()
    drag(noteDialog()!, fieldFor('Reason'))
    expect(noteDialog()).not.toBeNull()
  })

  it('opens once and keeps the focus under StrictMode, which runs its effects twice', async () => {
    const opener = await opened(TARGET, null, (page) => <StrictMode>{page}</StrictMode>)
    expect(document.querySelectorAll('dialog')).toHaveLength(1)
    pressEscape()
    expect(document.activeElement).toBe(opener)
  })

  it('goes back to the action that holds the text, so that the line names the right button', async () => {
    await opened(SAMPLE)
    const current = () => noteDialog()!.querySelector('.segment[aria-pressed="true"]')!.textContent
    for (const [holds, field] of [['Exclude', 'Reason'], ['Correct', 'Reason'], ['Correct', 'Corrected value']] as const) {
      click(segment(holds))
      type(fieldFor(field), '58')
      click(segment('Add a note'))
      act(() => { fieldFor('Note').focus() })
      pressEscape()
      expect(current()).toBe(holds)
      expect(fieldFor(field).value).toBe('58')
      expect(status()).toMatch(/^Not saved yet\./)
      // The field it was in has gone with the other action.
      expect(document.activeElement).toBe(noteDialog()!.querySelector('h2'))
      click(segment('Add an event'))
      expect(status()).toBe('')
      click(segment(holds))
      type(fieldFor(field), '')
    }
  })

  it('stays with the action in view when that holds text of its own', async () => {
    await opened()
    type(fieldFor('Reason'), 'on holiday')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'by train')
    pressEscape()
    expect(fieldFor('Note').value).toBe('by train')
    expect(status()).toMatch(/^Not saved yet\./)
  })

  it.each([['refused', 409, {}], ['saved with another reason', 200, { id: 'o1', affected: null, applied: false }]])(
    'names no button to save with once the exclusion is %s', async (_name, code, body) => {
      await opened()
      globalThis.fetch = (async (_: RequestInfo | URL, init?: RequestInit) => ((init?.method ?? 'GET') === 'GET' ? respond(200, { items: [] })
        : respond(code, code === 409 ? { error: { kind: 'conflict', code: 'override_changed', message: 'x' } } : body))) as typeof fetch
      type(fieldFor('Reason'), 'on holiday')
      click(submitButton())
      await settle()
      if (code === 200) type(fieldFor('Reason'), 'at home')
      pressEscape()
      expect(noteDialog()).not.toBeNull()
      expect(submitButton().disabled).toBe(true)
      expect(status()).toBe('Your text is still here and not saved. Close with ×.')
    })

  it('stays busy from one copy of a workout to the next', async () => {
    await opened({ scope: 'session', localDate: '2026-08-15', sessionId: 'a', alsoSessionIds: ['b'] })
    const answers: ((response: Response) => void)[] = []
    globalThis.fetch = ((_: RequestInfo | URL, init?: RequestInit) => ((init?.method ?? 'GET') === 'GET' ? Promise.resolve(respond(200, { items: [] }))
      : new Promise<Response>((resolve) => { answers.push(resolve) }))) as typeof fetch
    type(fieldFor('Reason'), 'recorded twice')
    act(() => { submitButton().focus() })
    click(submitButton())
    await settle(1)
    const seen: (string | null)[] = []
    const watch = new MutationObserver((changes) => { for (const change of changes) seen.push((change.target as Element).getAttribute('aria-disabled')) })
    watch.observe(submitButton(), { attributes: true, attributeFilter: ['aria-disabled'] })
    answers[0]!(respond(200, { id: 'o1', affected: null, applied: true }))
    await settle(1)
    expect(answers).toHaveLength(2)
    expect(seen).toEqual([])
    // Nothing to save with either while the button says it is saving.
    pressEscape()
    expect(status()).toBe('')
    click(submitButton())
    await settle(1)
    expect(answers).toHaveLength(2)
    expect(document.activeElement).toBe(submitButton())
    watch.disconnect()
    answers[1]!(respond(200, { id: 'o2', affected: null, applied: true }))
    await settle()
    expect(noteDialog()).toBeNull()
  })

  // The page behind stops scrolling meanwhile, and would grow by the width of its scrollbar.
  it('keeps the room of the page\'s scrollbar only while it is open', async () => {
    const page = document.documentElement
    await opened()
    expect(page.style.getPropertyValue('scrollbar-gutter')).toBe('stable')
    pressEscape()
    expect(page.style.getPropertyValue('scrollbar-gutter')).toBe('')
  })

  it('keeps that room under StrictMode too, though its second run finds the scrollbar gone', async () => {
    const page = document.documentElement
    Object.defineProperty(page, 'clientWidth', { configurable: true, get: () => window.innerWidth - (noteDialog() === null ? 15 : 0) })
    try {
      await opened(TARGET, null, (node) => <StrictMode>{node}</StrictMode>)
      expect(page.style.getPropertyValue('scrollbar-gutter')).toBe('stable')
      pressEscape()
      expect(page.style.getPropertyValue('scrollbar-gutter')).toBe('')
    } finally { Reflect.deleteProperty(page, 'clientWidth') }
  })

  it('leaves the focus on the button that saves, which does nothing twice, and through a failure', async () => {
    await opened()
    let posts = 0
    let answer = (_: Response) => {}
    globalThis.fetch = (() => { posts += 1; return new Promise<Response>((resolve) => { answer = resolve }) }) as typeof fetch
    type(fieldFor('Reason'), 'on holiday')
    act(() => { submitButton().focus() })
    click(submitButton())
    await settle(1)
    expect(submitButton().getAttribute('aria-disabled')).toBe('true')
    expect(submitButton().disabled).toBe(false)
    click(submitButton())
    await settle(1)
    expect(posts).toBe(1)
    answer(respond(500, {}))
    await settle()
    expect(noteDialog()!.querySelector('[role="alert"]')).not.toBeNull()
    expect(submitButton().getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(submitButton())
  })

  it.each([['Kind', 'yoga'], ['Note', 'felt fine'], ['Ended', '2026-08-15T13:00'], ['Started', '2026-08-15T09:00']])('keeps what an event says too: %s', async (label, value) => {
    await opened()
    click(segment('Add an event'))
    const field = [...noteDialog()!.querySelectorAll('.field')].find((one) => one.querySelector('.label')!.textContent!.startsWith(label))!
    type(field.querySelector('input')!, value)
    pressEscape()
    expect(noteDialog()).not.toBeNull()
  })

  it('does not count a stored note it only shows, nor spaces', async () => {
    await opened(DAY, 'slept badly')
    expect(fieldFor('Note').value).toBe('slept badly')
    pressEscape()
    expect(noteDialog()).toBeNull()
    await opened()
    type(fieldFor('Reason'), '  ')
    backdrop()
    expect(noteDialog()).toBeNull()
  })

  it('counts a change to a stored note, until it is what was stored again', async () => {
    await opened(DAY, 'slept badly')
    type(fieldFor('Note'), 'slept badly, late coffee')
    pressEscape()
    expect(noteDialog()).not.toBeNull()
    type(fieldFor('Note'), 'slept badly')
    pressEscape()
    expect(noteDialog()).toBeNull()
  })

  it('gives the focus back once a save closes it', async () => {
    const opener = await opened()
    type(fieldFor('Reason'), 'on holiday')
    act(() => { fieldFor('Reason').focus() })
    click(submitButton())
    await settle()
    expect(noteDialog()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('does not hold on to a reason that is saved and waits for its numbers', async () => {
    await opened()
    globalThis.fetch = (async () => respond(200, { id: 'o1', affected: null, applied: false })) as typeof fetch
    type(fieldFor('Reason'), 'illness')
    click(submitButton())
    await settle()
    expect(noteDialog()!.textContent).toContain('have not caught up yet')
    type(fieldFor('Reason'), 'illness, at home')
    pressEscape()
    expect(noteDialog()).not.toBeNull()
    type(fieldFor('Reason'), 'illness')
    pressEscape()
    expect(noteDialog()).toBeNull()
  })

  it('says one thing at a time about text that a save left behind, and gives the focus back after the last', async () => {
    const opener = await opened()
    type(fieldFor('Reason'), 'on holiday')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'by train')
    // Refused while the note is still unsaved: once it is saved, the line about that is out of date.
    pressEscape()
    expect(status()).toMatch(/^Not saved yet\./)
    click(submitButton())
    await settle()
    expect(fieldFor('Reason').value).toBe('on holiday')
    expect(status()).toBe('That is saved. What you typed here is not saved yet.')
    pressEscape()
    expect(noteDialog()).not.toBeNull()
    expect(status()).toBe('Not saved yet. Save it with the button below, or close with ×.')
    click(submitButton())
    await settle()
    expect(noteDialog()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('does not hold on to a note that is saved while it stays open for another text', async () => {
    await opened()
    type(fieldFor('Reason'), 'on holiday')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'by train')
    click(submitButton())
    await settle()
    type(fieldFor('Reason'), '')
    pressEscape()
    expect(noteDialog()).toBeNull()
  })

  it('counts a corrected value typed after its reason was saved', async () => {
    await opened(SAMPLE)
    globalThis.fetch = (async () => respond(200, { id: 'o1', affected: null, applied: false })) as typeof fetch
    type(fieldFor('Reason'), 'strap slipped')
    click(submitButton())
    await settle()
    click(segment('Correct'))
    type(fieldFor('Corrected value'), '58')
    pressEscape()
    expect(noteDialog()).not.toBeNull()
    type(fieldFor('Corrected value'), '')
    pressEscape()
    expect(noteDialog()).toBeNull()
  })
})

describe('the focus once the dialog has closed', () => {
  // The page as it is by the time the dialog closes.
  function Later({ button }: { button: 'on' | 'off' | 'gone' | 'other page' }): ReactNode {
    const [open, setOpen] = useState(false)
    if (button === 'other page') return <main key="main"><section><a href="/elsewhere">other</a></section></main>
    return (
      <main key="main">
        <div>
          <a href="/elsewhere">far</a>
          <div>
            {button !== 'gone' && <button type="button" data-testid="opener" disabled={button === 'off'} onClick={() => setOpen(true)} />}
            <a href="/near" data-testid="near">near</a>
          </div>
          {open && <AnnotatePanel target={TARGET} onClose={() => setOpen(false)} />}
        </div>
      </main>
    )
  }
  const near = () => container!.querySelector('[data-testid="near"]')
  const openThen = (button: 'off' | 'gone' | 'other page') => {
    withSession(null)
    const show = (as: Parameters<typeof Later>[0]['button']) => mount(<QueryClientProvider client={client}><Later button={as} /></QueryClientProvider>)
    show('on')
    click(container!.querySelector('[data-testid="opener"]')!)
    expect(noteDialog()).not.toBeNull()
    show(button)
  }

  it.each(['off', 'gone'] as const)('goes to what is nearest when its opener is %s by then', (button) => {
    openThen(button)
    pressEscape()
    expect(near()).not.toBeNull()
    expect(document.activeElement).toBe(near())
  })

  it('leaves another page alone when the reader went there with the dialog open', () => {
    openThen('other page')
    expect(noteDialog()).toBeNull()
    expect(container!.querySelector('a')).not.toBeNull()
    expect(document.activeElement).toBe(document.body)
  })
})

// A merged workout is one event recorded by several sources (packages/core/src/query/
// mergedWorkouts.ts), and the server marks it excluded only once every copy is, because that is
// when workout_count stops counting it: derivation drops excluded sessions before grouping, so an
// excluded primary just hands the event to the phone's copy. Excluding the workout from its page
// therefore has to exclude every copy, or the reader's exclusion would appear to do nothing.
describe('excluding a workout several sources recorded', () => {
  it('excludes every copy, the workout\'s own id first, with the same reason', async () => {
    const posted: Record<string, unknown>[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (_input, init) => {
      posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return respond(200, { id: `o${posted.length}`, affected: null, applied: true })
    }) as typeof fetch

    let closed = false
    mount(withSession(<AnnotatePanel
      target={{ scope: 'session', localDate: '2026-08-03', sessionId: 'google-run', alsoSessionIds: ['phone-run'] }}
      onClose={() => { closed = true }} />))
    type(fields()[0]!, 'treadmill glitch')
    click(submitButton())
    // One settle per write: the second is sent only once the first has answered.
    await settle()
    globalThis.fetch = original

    expect(posted.map((body) => [body['scope'], body['targetKey'], body['action'], body['reason']])).toEqual([
      ['session', sessionTarget('google-run'), 'exclude', 'treadmill glitch'],
      ['session', sessionTarget('phone-run'), 'exclude', 'treadmill glitch'],
    ])
    expect(closed).toBe(true)
  })
})

describe('a day that already has a note', () => {
  const NOTE = { id: 'n1', localDate: '2026-08-21', body: 'slept badly', updatedAtMs: 1 }

  it('prefills the note and offers to edit it rather than add one', async () => {
    const writes: { url: string, body: unknown }[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === 'GET' && url.includes('/notes?')) return respond(200, { items: [NOTE] })
      if (init?.method !== 'GET') writes.push({ url, body: JSON.parse(String(init?.body)) })
      return respond(200, { id: 'n1' })
    }) as typeof fetch
    mountPanel({ scope: 'day', localDate: '2026-08-21' })
    await settle()
    expect(actionLabels()).toEqual(['Edit note', 'Add an event'])
    expect(fieldFor('Note').value).toBe('slept badly')
    expect(submitButton().textContent).toBe('Edit note')
    type(fieldFor('Note'), 'slept badly, woke at four')
    click(submitButton())
    await settle()
    globalThis.fetch = original
    expect(writes).toEqual([{ url: '/api/v1/p/p1/notes/2026-08-21', body: { body: 'slept badly, woke at four' } }])
  })

  it('still says "Add a note" with an empty field on a day with no note', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () => respond(200, { items: [] })) as typeof fetch
    mountPanel({ scope: 'day', localDate: '2026-08-21' })
    await settle()
    globalThis.fetch = original
    expect(actionLabels()).toEqual(['Add a note', 'Add an event'])
    expect(fieldFor('Note').value).toBe('')
  })

  it("keeps a draft typed before the day's note arrives", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'GET' && String(input).includes('/notes?')) {
        await gate
        return respond(200, { items: [NOTE] })
      }
      return respond(200, {})
    }) as typeof fetch
    mountPanel({ scope: 'day', localDate: '2026-08-21' })
    type(fieldFor('Note'), 'my own words')
    release()
    await settle()
    globalThis.fetch = original
    expect(fieldFor('Note').value).toBe('my own words')
  })

  it("sends nothing while the day's note failed to load", async () => {
    const writes: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'GET' && String(input).includes('/notes?')) return respond(500, { error: { kind: 'internal', message: 'down' } })
      if (init?.method === 'PUT') writes.push(String(input))
      return respond(200, { items: [] })
    }) as typeof fetch
    mountPanel({ scope: 'day', localDate: '2026-08-21' })
    await settle()
    type(fieldFor('Note'), 'my own words')
    expect(submitButton().disabled).toBe(true)
    click(submitButton())
    await settle()
    globalThis.fetch = original
    expect(writes).toEqual([])
  })
})

describe('what an exclusion says it takes the place of', () => {
  const nutrition = (replaces: string | null): AnnotateTarget => ({ scope: 'day_metric', localDate: '2026-08-15', metric: 'nutrition', replaces })
  const RUN: AnnotateTarget = { scope: 'session', localDate: '2026-08-15', sessionId: 'a', alsoSessionIds: ['b', 'c'] }
  const SAMPLE: AnnotateTarget = { scope: 'sample', localDate: '2026-08-15', metric: 'heart_rate', sourceId: 'watch', utcMs: 1, n: 1 }
  const LIST = queryKeys.resource('p1', 'overrides')
  type Answer = 'conflict' | 'fail' | 'applied' | 'saved'

  /** Answers each override in turn, the last answer standing for the rest, or by what is asked. */
  function open(target: AnnotateTarget, answers: Answer[] | ((targetKey: string) => Answer), lng = 'en') {
    const posted: Record<string, unknown>[] = []
    const others: string[] = []
    let closed = 0
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return respond(200, { items: [] })
      if (!String(input).endsWith('/overrides')) { others.push(String(input)); return respond(200, { id: 'x' }) }
      posted.push(JSON.parse(String(init!.body)) as Record<string, unknown>)
      const answer = typeof answers === 'function' ? answers(posted.at(-1)!['targetKey'] as string) : answers[Math.min(posted.length, answers.length) - 1]
      if (answer === 'conflict') return respond(409, { error: { kind: 'conflict', code: 'override_changed', message: 'changed' } })
      if (answer === 'fail') return respond(500, { error: { kind: 'internal', code: 'internal_error', message: 'x' } })
      return respond(200, { id: `o${posted.length}`, affected: { from: '2026-08-15', to: '2026-08-15' }, applied: answer === 'applied' })
    }) as typeof fetch
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
    client.setQueryData(queryKeys.session(), PERSON)
    client.setQueryData(LIST, { items: [] })
    const show = (shown: AnnotateTarget) => act(() => {
      root?.render(<I18nProvider lng={lng}><QueryClientProvider client={client}>
        <AnnotatePanel target={shown} onClose={() => { closed += 1 }} />
      </QueryClientProvider></I18nProvider>)
    })
    show(target)
    const submit = async (reason = 'a feast') => {
      type(fields()[0]!, reason)
      click(submitButton())
      await settle()
    }
    return { client, posted, others, show, submit, closed: () => closed }
  }
  const alerts = () => [...container!.querySelectorAll('[role="alert"]')].map((node) => node.textContent)
  const SAVED = 'The exclusion is saved. The numbers behind it have not caught up yet.'

  it.each([
    ['what the page saw on a day of nutrition', nutrition('c1'), 'c1'], ['none where nothing stood', nutrition(null), null],
    ['none on another metric, which never gives way to a second one', TARGET, null],
  ])('names %s', async (_label, target, replaces) => {
    const { posted, submit, closed } = open(target, ['applied'])
    await submit()
    expect(posted).toMatchObject([{ action: 'exclude', replaces }])
    expect(closed()).toBe(1)
  })

  it('takes the place of its own exclusion when a better reason follows one that is not applied yet', async () => {
    const { posted, submit } = open(nutrition('c1'), ['saved'])
    await submit('a feast')
    expect(container!.textContent).toContain(SAVED)
    await submit('a wedding')
    await submit('a wedding, all day')
    expect(posted.map(({ reason, replaces }) => [reason, replaces])).toEqual([['a feast', 'c1'], ['a wedding', 'o1'], ['a wedding, all day', 'o2']])
    expect(alerts()).toEqual([])
    expect(container!.textContent).toContain(SAVED)
  })

  it.each([['a day of steps', TARGET], ['a sample', SAMPLE], ['a workout', RUN]])('offers no second exclusion of %s once it is saved, and goes on saying it is', async (_label, target) => {
    const { posted, submit } = open(target, ['saved'])
    await submit()
    const sent = posted.length
    expect(submitButton().disabled).toBe(true)
    act(() => { container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await settle()
    expect(posted).toHaveLength(sent)
    expect(container!.textContent).toContain(SAVED)
    if (target.scope === 'sample') {
      click(segment('Correct'))
      type(fieldFor('Corrected value'), '62')
      expect(submitButton().disabled).toBe(true)
    }
    click(segment('Add a note'))
    type(fieldFor('Note'), 'strap was loose')
    expect(submitButton().disabled).toBe(false)
    expect(container!.textContent).toContain(SAVED)
  })

  it.each([
    ['en', nutrition(null), 'That did not save: this day was already changed, here or on another device. Close this to see what is stored now.'],
    ['nl', nutrition(null), 'Dat is niet opgeslagen: deze dag was al gewijzigd, hier of op een ander apparaat. Sluit dit venster om te zien wat er nu staat.'],
    ['en', TARGET, 'That did not save: there is already a correction or exclusion here. Remove it first on the Account page, under “Corrections and exclusions”.'],
    ['nl', TARGET, 'Dat is niet opgeslagen: hier staat al een correctie of uitsluiting. Verwijder die eerst op de pagina Account, onder “Correcties en uitsluitingen”.'],
  ])('says on a 409 what to do next, keeps the words and sends nothing more (%s, %o)', async (lng, target, message) => {
    const { client, posted, submit, closed } = open(target, ['conflict'], lng)
    await submit('a feast')
    expect(alerts()).toEqual([message])
    expect(fields()[0]!.value).toBe('a feast')
    expect(submitButton().disabled).toBe(true)
    act(() => { container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await settle()
    expect(posted).toHaveLength(1)
    expect(closed()).toBe(0)
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(false)
    act(() => { root!.render(null) })
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true)
  })

  it('still takes a note after a 409', async () => {
    const { others, submit, closed } = open(nutrition(null), ['conflict'])
    await submit()
    click(segment('Add a note'))
    expect(alerts()).toEqual([])
    type(fieldFor('Note'), 'a feast')
    click(submitButton())
    await settle()
    expect(others).toHaveLength(1)
    expect(closed()).toBe(1)
  })

  /** A server that holds one exclusion a copy, and fails the first write of each copy named. */
  function copies({ excluded = [] as string[], failsOnce = [] as string[], late = [] as string[] }) {
    const held = new Set(excluded.map((id) => sessionTarget(id)))
    const failing = new Set(failsOnce.map((id) => sessionTarget(id)))
    const answer = (key: string): Answer => {
      if (held.has(key)) return 'conflict'
      if (failing.delete(key)) return 'fail'
      held.add(key)
      return late.some((id) => sessionTarget(id) === key) ? 'saved' : 'applied'
    }
    return { held, answer }
  }
  const all = (ids: string[]) => new Set(ids.map((id) => sessionTarget(id)))

  it('finishes a workout of which the middle copy failed, though the copies come in another order by then', async () => {
    const { held, answer } = copies({ failsOnce: ['b'] })
    const { posted, show, submit, closed } = open(RUN, answer)
    await submit()
    expect(posted).toHaveLength(2)
    expect(alerts()).toEqual(['That did not save. Try again.'])
    // The page reads the workout again after a write, and the copies still kept come first.
    show({ scope: 'session', localDate: '2026-08-15', sessionId: 'b', alsoSessionIds: ['c', 'a'] })
    await submit()
    expect(held).toEqual(all(['a', 'b', 'c']))
    expect(alerts()).toEqual([])
    expect(closed()).toBe(1)
  })

  it('finishes a workout of two copies whose order is turned round between two tries', async () => {
    const { held, answer } = copies({ failsOnce: ['b'] })
    const { show, submit, closed } = open({ scope: 'session', localDate: '2026-08-15', sessionId: 'a', alsoSessionIds: ['b'] }, answer)
    await submit()
    show({ scope: 'session', localDate: '2026-08-15', sessionId: 'b', alsoSessionIds: ['a'] })
    await submit()
    expect(held).toEqual(all(['a', 'b']))
    expect(closed()).toBe(1)
  })

  it.each([['first', 'a'], ['middle', 'b'], ['last', 'c']])('passes by a copy that was excluded before it was opened: the %s', async (_label, id) => {
    const { held, answer } = copies({ excluded: [id] })
    const { submit, closed } = open(RUN, answer)
    await submit()
    expect(held).toEqual(all(['a', 'b', 'c']))
    expect(closed()).toBe(1)
  })

  it('says it is saved, and not that it was refused, when the last copy was excluded already and another is not applied yet', async () => {
    const { submit, closed } = open(RUN, copies({ excluded: ['c'], late: ['a'] }).answer)
    await submit()
    expect(closed()).toBe(0)
    expect(alerts()).toEqual([])
    expect(container!.textContent).toContain(SAVED)
    expect(submitButton().disabled).toBe(true)
  })

  it.each([
    ['its one copy', { scope: 'session', localDate: '2026-08-15', sessionId: 'a' } as AnnotateTarget], ['every copy', RUN],
  ])('says so when %s was excluded elsewhere, since nothing of this was saved', async (_label, target) => {
    const { submit, closed } = open(target, copies({ excluded: ['a', 'b', 'c'] }).answer)
    await submit()
    expect(closed()).toBe(0)
    expect(alerts()).toEqual([expect.stringContaining('there is already a correction or exclusion here')])
    expect(submitButton().disabled).toBe(true)
  })

  it('goes on saying the exclusion is saved when a note after it is not', async () => {
    const { submit } = open(TARGET, ['saved'])
    await submit()
    const answered = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (
      init?.method === 'PUT' ? respond(500, { error: { kind: 'internal' } }) : answered(input, init))) as typeof fetch
    click(segment('Add a note'))
    type(fieldFor('Note'), 'strap was loose')
    click(submitButton())
    await settle()
    expect(alerts()).toEqual(['That did not save. Try again.'])
    expect(container!.textContent).toContain(SAVED)
  })

  it('stays open after a second try when an earlier copy is not applied yet', async () => {
    const { submit, closed } = open(RUN, copies({ late: ['a'], failsOnce: ['b'] }).answer)
    await submit()
    await submit()
    expect(closed()).toBe(0)
    expect(container!.textContent).toContain(SAVED)
    expect(submitButton().disabled).toBe(true)
  })
})

describe('text typed under another action than the one that is saved', () => {
  const DAY_OF_FOOD: AnnotateTarget = { scope: 'day_metric', localDate: '2026-08-15', metric: 'nutrition', replaces: null }
  const HEART_RATE: AnnotateTarget = { scope: 'sample', localDate: '2026-08-15', metric: 'heart_rate', sourceId: 'watch', utcMs: 1, n: 1 }
  const NOT_YET = 'That is saved. What you typed here is not saved yet.'

  /** `gate` holds every write until it is let go. */
  function open(target: AnnotateTarget, { applied = true, gate = Promise.resolve(), fails = () => false, lng = 'en' }: {
    applied?: boolean, gate?: Promise<void>, fails?: (path: string) => boolean, lng?: string
  } = {}) {
    const sent: [string, Record<string, unknown>][] = []
    let closed = 0
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return respond(200, { items: [] })
      const path = String(input).split('/p1/')[1]!
      await gate
      if (fails(path)) return respond(500, { error: { kind: 'internal', code: 'internal_error', message: 'x' } })
      sent.push([path.split('/')[0]!, JSON.parse(String(init!.body)) as Record<string, unknown>])
      return respond(200, { id: `w${sent.length}`, affected: { from: '2026-08-15', to: '2026-08-15' }, applied })
    }) as typeof fetch
    act(() => {
      root?.render(<I18nProvider lng={lng}>{withSession(<AnnotatePanel target={target} onClose={() => { closed += 1 }} />)}</I18nProvider>)
    })
    return { sent, closed: () => closed }
  }
  const pressed = () => container!.querySelector('.segment[aria-pressed="true"]')!
  const status = () => container!.querySelector('[role="status"]')!.textContent
  const save = async (held = 0) => {
    click(submitButton())
    await settle(held)
  }

  it.each([['en', 'Exclude', 'Add a note', 'Reason', 'Note', NOT_YET],
    ['nl', 'Uitsluiten', 'Notitie toevoegen', 'Reden', 'Notitie', 'Dat is opgeslagen. Wat je hier hebt getypt, is nog niet opgeslagen.'],
  ])('keeps the reason when a note is saved, shows it, and closes once it is saved too (%s)', async (lng, exclude, note, reasonLabel, noteLabel, message) => {
    const { sent, closed } = open(TARGET, { lng })
    await settle()
    type(fieldFor(reasonLabel), 'strap was loose')
    click(segment(note))
    expect(status()).toBe('')
    type(fieldFor(noteLabel), 'a long walk')
    await save()
    expect(sent.map(([kind]) => kind)).toEqual(['notes'])
    expect(closed()).toBe(0)
    expect(pressed().textContent).toBe(exclude)
    expect(document.activeElement).toBe(pressed())
    expect(fieldFor(reasonLabel).value).toBe('strap was loose')
    expect(status()).toBe(message)
    await save()
    expect(sent.map(([kind]) => kind)).toEqual(['notes', 'overrides'])
    expect(sent[1]![1]).toMatchObject({ action: 'exclude', reason: 'strap was loose' })
    expect(closed()).toBe(1)
  })

  it.each([['a day of steps', TARGET], ['a day of nutrition', DAY_OF_FOOD]])('keeps the note when an exclusion of %s is saved', async (_label, target) => {
    const { sent, closed } = open(target)
    await settle()
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    click(segment('Exclude'))
    type(fieldFor('Reason'), 'strap was loose')
    await save()
    expect(closed()).toBe(0)
    expect(pressed().textContent).toBe('Add a note')
    expect(fieldFor('Note').value).toBe('a long walk')
    expect(status()).toBe(NOT_YET)
    await save()
    expect(sent.map(([kind]) => kind)).toEqual(['overrides', 'notes'])
    expect(closed()).toBe(1)
  })

  it('says an exclusion is saved to whoever goes back to it, and offers no second one', async () => {
    open(TARGET)
    await settle()
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    click(segment('Exclude'))
    type(fieldFor('Reason'), 'strap was loose')
    await save()
    click(segment('Exclude'))
    expect(submitButton().disabled).toBe(true)
    expect(status()).toBe('The exclusion is saved.')
  })

  it('keeps the note when an exclusion is saved whose numbers have not caught up, and says both', async () => {
    const { closed } = open(TARGET, { applied: false })
    await settle()
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    click(segment('Exclude'))
    type(fieldFor('Reason'), 'strap was loose')
    await save()
    expect(closed()).toBe(0)
    expect(pressed().textContent).toBe('Add a note')
    expect(status()).toBe(NOT_YET)
    expect(container!.textContent).toContain('The exclusion is saved. The numbers behind it have not caught up yet.')
  })

  it('goes back to the correction when a value was typed with the reason', async () => {
    const { closed } = open(HEART_RATE)
    await settle()
    click(segment('Correct'))
    type(fieldFor('Reason'), 'strap was loose')
    type(fieldFor('Corrected value'), '62')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save()
    expect(closed()).toBe(0)
    expect(pressed().textContent).toBe('Correct')
    expect(fieldFor('Corrected value').value).toBe('62')
    await save()
    expect(closed()).toBe(1)
  })

  it('does not wait for a value that an exclusion leaves nothing to correct', async () => {
    const { closed } = open(HEART_RATE)
    await settle()
    click(segment('Correct'))
    type(fieldFor('Corrected value'), '62')
    click(segment('Exclude'))
    type(fieldFor('Reason'), 'strap was loose')
    await save()
    expect(closed()).toBe(1)
  })

  it('goes through every text left, and does not offer a saved event a second time', async () => {
    const { sent, closed } = open(TARGET)
    await settle()
    type(fieldFor('Reason'), 'strap was loose')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    click(segment('Add an event'))
    type(fieldFor('Kind'), 'travel')
    await save()
    expect(pressed().textContent).toBe('Exclude')
    click(segment('Add an event'))
    expect(fieldFor('Kind').value).toBe('')
    expect(submitButton().disabled).toBe(true)
    click(segment('Exclude'))
    await save()
    expect(pressed().textContent).toBe('Add a note')
    await save()
    expect(sent.map(([kind]) => kind)).toEqual(['events', 'overrides', 'notes'])
    expect(closed()).toBe(1)
  })

  it('keeps what is typed while a save is under way, and leaves the reader where they are', async () => {
    let release = () => {}
    const { closed } = open(TARGET, { gate: new Promise((resolve) => { release = resolve }) })
    await settle()
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    click(submitButton())
    await settle(1)
    click(segment('Exclude'))
    const field = fieldFor('Reason')
    field.focus()
    type(field, 'strap was loose')
    release()
    await settle()
    expect(closed()).toBe(0)
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('strap was loose')
  })

  it('reports an exclusion that fails after a note was saved in the meantime', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return respond(200, { items: [] })
      if (!String(input).endsWith('/overrides')) return respond(200, { id: 'n1' })
      await gate
      return respond(500, { error: { kind: 'internal', code: 'internal_error', message: 'x' } })
    }) as typeof fetch
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => {}} />))
    await settle()
    type(fieldFor('Reason'), 'strap was loose')
    click(submitButton())
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save(1)
    expect(pressed().textContent).toBe('Exclude')
    release()
    await settle()
    expect(container!.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.')
  })

  it('reads the page again only once it is closed, and calls the note one to edit by then', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
    client.setQueryData(queryKeys.session(), PERSON)
    const glance = queryKeys.resource('p1', 'glance')
    client.setQueryData(glance, {})
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => (
      respond(200, (init?.method ?? 'GET') === 'GET' ? { items: [] } : { id: 'n1' }))) as typeof fetch
    mount(<QueryClientProvider client={client}><AnnotatePanel target={TARGET} onClose={() => {}} /></QueryClientProvider>)
    await settle()
    type(fieldFor('Reason'), 'strap was loose')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save()
    expect(client.getQueryState(glance)?.isInvalidated).toBe(false)
    expect(segment('Edit note')).toBeDefined()
    act(() => { root!.render(null) })
    expect(client.getQueryState(glance)?.isInvalidated).toBe(true)
  })

  it('names what is saved, and not the value that was never sent', async () => {
    open(HEART_RATE)
    await settle()
    click(segment('Correct'))
    type(fieldFor('Corrected value'), '62')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    click(segment('Exclude'))
    type(fieldFor('Reason'), 'strap was loose')
    await save()
    click(segment('Correct'))
    expect(submitButton().disabled).toBe(true)
    expect(status()).toBe('The exclusion is saved.')
  })

  it('does not stay open for the start of an event nobody named', async () => {
    const { closed } = open(TARGET)
    await settle()
    click(segment('Add an event'))
    type(fieldFor('Started'), '2026-08-15T09:00')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save()
    expect(closed()).toBe(1)
  })

  it('leaves out an earlier failure when it comes back to the text of it', async () => {
    let failing = true
    open(TARGET, { fails: () => failing })
    await settle()
    type(fieldFor('Reason'), 'strap was loose')
    await save()
    expect(container!.querySelector('[role="alert"]')).not.toBeNull()
    failing = false
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save()
    expect(pressed().textContent).toBe('Exclude')
    expect(container!.querySelector('[role="alert"]')).toBeNull()
    expect(status()).toBe(NOT_YET)
  })

  it('still closes when nothing but spaces is left', async () => {
    const { closed } = open(TARGET)
    await settle()
    type(fieldFor('Reason'), '  ')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save()
    expect(closed()).toBe(1)
  })

  it('says nothing is saved when the save fails', async () => {
    const { closed } = open(TARGET, { fails: (path) => path.startsWith('notes') })
    await settle()
    type(fieldFor('Reason'), 'strap was loose')
    click(segment('Add a note'))
    type(fieldFor('Note'), 'a long walk')
    await save()
    expect(closed()).toBe(0)
    expect(pressed().textContent).toBe('Add a note')
    expect(status()).toBe('')
  })
})
