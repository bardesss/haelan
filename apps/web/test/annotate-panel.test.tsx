// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { dayMetricTarget, sampleTarget, sessionTarget } from '@haelan/core/target-key'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { AnnotatePanel } from '../src/components/AnnotatePanel.js'
import type { AnnotateTarget } from '../src/components/AnnotatePanel.js'

let container: HTMLDivElement | null = null
let root: Root | null = null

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
  globalThis.fetch = realFetch
  act(() => { root?.unmount() })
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
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  })
  client.setQueryData(queryKeys.session(), PERSON)
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
}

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

describe('the overlay', () => {
  it('closes on a click outside the panel, not on a click inside it', () => {
    let closed = false
    mount(withSession(<AnnotatePanel target={TARGET} onClose={() => { closed = true }} />))
    click(container!.querySelector('.annotate-panel') as HTMLElement)
    expect(closed).toBe(false)
    click(container!.querySelector('.annotate-overlay') as HTMLElement)
    expect(closed).toBe(true)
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
    await settle()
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
  const NUTRITION: AnnotateTarget = { scope: 'day_metric', localDate: '2026-08-15', metric: 'nutrition' }
  const LIST = queryKeys.resource('p1', 'overrides')
  const row = (id: string, targetKey = dayMetricTarget(NUTRITION)) =>
    ({ id, scope: 'day_metric', targetKey, action: 'confirm', correctedValue: null, reason: 'r' })

  function open(target: AnnotateTarget, items: unknown[] | null, { lng = 'en', status = 409 } = {}) {
    const posted: Record<string, unknown>[] = []
    let closed = 0
    globalThis.fetch = (async (_input, init) => {
      if (init?.method !== 'POST') return respond(200, { items: [] })
      posted.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return status === 409 ? respond(409, { error: { kind: 'conflict', code: 'override_changed', message: 'changed' } })
        : respond(status, { id: 'new', affected: null, applied: true })
    }) as typeof fetch
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
    client.setQueryData(queryKeys.session(), PERSON)
    if (items !== null) client.setQueryData(LIST, { items })
    act(() => {
      root?.render(<I18nProvider lng={lng}><QueryClientProvider client={client}>
        <AnnotatePanel target={target} onClose={() => { closed += 1 }} />
      </QueryClientProvider></I18nProvider>)
    })
    const submit = async () => { type(fields()[0]!, 'a feast'); click(submitButton()); await settle() }
    return { client, posted, submit, closed: () => closed }
  }

  it.each([
    ['the confirmation the reader saw, however its key is spelled', NUTRITION, [row('c1', '{ "metric": "nutrition", "localDate": "2026-08-15" }')], 'c1'],
    ['nothing on another day', NUTRITION, [row('c1', dayMetricTarget({ localDate: '2026-08-14', metric: 'nutrition' }))], null],
    ['nothing where the overrides are not known', NUTRITION, null, null],
    ['nothing on another metric, which never gives way to a second one', TARGET, [row('s1', dayMetricTarget({ localDate: '2026-08-15', metric: 'steps' }))], null],
  ])('names %s', async (_label, target, items, replaces) => {
    const { posted, submit, closed } = open(target, items, { status: 200 })
    await submit()
    expect(posted).toMatchObject([{ action: 'exclude', replaces }])
    expect(closed()).toBe(1)
  })

  it('keeps to what the reader saw when the list is read again under the open dialog', async () => {
    const { client, posted, submit } = open(NUTRITION, [])
    act(() => { client.setQueryData(LIST, { items: [row('theirs')] }) })
    await submit()
    expect(posted).toMatchObject([{ replaces: null }])
  })

  it.each([
    ['en', 'That did not save: it was already changed, here or on another device.'],
    ['nl', 'Dat is niet opgeslagen: het was al gewijzigd, hier of op een ander apparaat.'],
  ])('says so on a 409, stays open and reads the overrides again (%s)', async (lng, message) => {
    const { client, posted, submit, closed } = open(NUTRITION, [], { lng })
    await submit()
    expect([...container!.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toEqual([message])
    expect(closed()).toBe(0)
    expect(posted).toHaveLength(1)
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true)
  })
})
