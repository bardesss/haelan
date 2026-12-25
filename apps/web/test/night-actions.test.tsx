// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { sessionTarget } from '@haelan/core/target-key'
import { expectFocusRoundTrip, pressEscape } from './noteDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import type { Night } from '../src/data/useNights.js'
import { NightSessions } from '../src/pages/sleep/NightSessions.js'
import { pumpUntil } from './flush.js'
import { leaveUnanswered } from './leaveUnanswered.js'

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false,
  baseUrl: 'http://localhost:4235',
}

// sessionIds and excludedSessions disjoint, the shape readSleepNights actually sends
// (packages/core/src/query/sleepNights.ts assembles the kept night from one set of rows and
// separately collects the ones a correction dropped into the other): the two lists can never
// share an id, so a fixture that put 's2' in both, the way this file used to, is one no server can
// send. Two kept sessions rather than one is deliberate too - it is what gives the panel-scope
// test below two real clickable rows to tell apart, so a regression to a hardcoded
// `sessionIds[0]` has something to fail against.
const NIGHT: Night = {
  localDate: '2026-08-03', sourceId: 'watch', sessionIds: ['s1', 's2'],
  startMs: Date.UTC(2026, 7, 2, 21, 15), endMs: Date.UTC(2026, 7, 3, 5, 2),
  startOffsetMinutes: 120, endOffsetMinutes: 120, naps: [], segments: [], excludedSessions: ['s3'],
  sessionSpans: [
    { id: 's1', startMs: Date.UTC(2026, 7, 2, 21, 15), endMs: Date.UTC(2026, 7, 3, 1, 0), startOffsetMinutes: 120, endOffsetMinutes: 120 },
    { id: 's2', startMs: Date.UTC(2026, 7, 3, 1, 10), endMs: Date.UTC(2026, 7, 3, 5, 2), startOffsetMinutes: 120, endOffsetMinutes: 120 },
    { id: 's3', startMs: Date.UTC(2026, 7, 3, 5, 10), endMs: Date.UTC(2026, 7, 3, 5, 40), startOffsetMinutes: 120, endOffsetMinutes: 120 },
  ],
}

// The native setter, not the tracked React one: assigning .value directly goes through React's
// own tracked setter and leaves onChange never firing, pass or fail, no matter what the handler
// does (annotate-panel.test.tsx's own copy of this helper explains the mechanism at more length).
function type(input: HTMLInputElement, value: string): void {
  const nativeValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  nativeValueSetter.call(input, value)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}

function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function mount(night: Night, lng = 'en'): QueryClient {
  // The source names: a row falls back to the source's own id until they arrive.
  leaveUnanswered(['/api/v1/p/p1/sources'])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  render(night, client, lng)
  return client
}

function render(night: Night, client: QueryClient, lng = 'en'): void {
  act(() => {
    root?.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng={lng}><NightSessions night={night} /></I18nProvider>
      </QueryClientProvider>,
    )
  })
}

describe('the night\'s sessions', () => {
  // The bug this whole file was rewritten for: night.excludedSessions and night.sessionIds are
  // disjoint by construction (readSleepNights never puts the same id in both), so a card that only
  // ever iterated night.sessionIds could not render an excluded session at all - the id was simply
  // never in the list it looped over. A count of `.night-session` across BOTH lists is what an
  // implementation regressing to "iterate night.sessionIds only" fails, since it would render 2
  // rather than 3.
  it('renders a row for every session the night carries, kept or excluded alike', () => {
    mount(NIGHT)
    expect(container?.querySelectorAll('.night-session')).toHaveLength(3)
  })

  // The page's header prints the night's bed and wake as derive/sleep.ts rounds them; a row that cut
  // the seconds off instead named the same 23:15:30 a minute earlier.
  it('rounds a recording\'s clock times to the minute, as the header above it does', () => {
    const at = (h: number, m: number, s: number, day = 2) => Date.UTC(2026, 7, day, h, m, s)
    mount({ ...NIGHT, sessionIds: ['s1'], excludedSessions: [], sessionSpans: [
      { id: 's1', startMs: at(21, 15, 30), endMs: at(5, 1, 30, 3), startOffsetMinutes: 120, endOffsetMinutes: 120 },
    ] })
    expect(container?.querySelector('.night-session-label')?.textContent).toBe('watch · 23:16–07:02')
  })

  it('says which recording each button acts on, to a reader who cannot see the row', () => {
    mount(NIGHT)
    const described = [...(container?.querySelectorAll('.night-session button') ?? [])]
      .map((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent)
    expect(described).toEqual(['watch · 23:15–03:00', 'watch · 03:10–07:02'])
  })

  // A row names its recording the way the workout page names a workout, by who recorded it and
  // its own clock times, never by the sync id no reader recognises; the button reads as the
  // workout's does.
  it('labels each recording by its source and its own clock times, in the wall clock it was recorded in', () => {
    mount(NIGHT)
    const labels = [...(container?.querySelectorAll('.night-session-label') ?? [])].map((el) => el.textContent)
    expect(labels).toEqual(['watch · 23:15–03:00', 'watch · 03:10–07:02', 'watch · 07:10–07:40'])
    expect(container?.textContent).not.toContain('s1')
    expect(container?.querySelector('.night-session button')?.textContent).toBe('Exclude or add a note')
  })

  it('offers one control per session the night was assembled from', () => {
    mount(NIGHT)
    // Only the kept sessions (night.sessionIds) carry a control; the excluded one carries a status
    // word instead (the next test covers that), so this counts controls specifically rather than
    // rows, which the test above already does.
    expect(container?.querySelectorAll('.night-session button')).toHaveLength(2)
  })

  it.each([['en', 'This recording, Aug 3, 2026'], ['nl', 'Deze opname, 3 aug 2026']])(
    'names a recording in the panel, never a workout (%s)', (lng, title) => {
      mount(NIGHT, lng)
      leaveUnanswered(['/api/v1/p/p1/sources', '/api/v1/p/p1/notes?from=2026-08-03&to=2026-08-03', '/api/v1/p/p1/quick-log/presets'])
      act(() => { container?.querySelector<HTMLButtonElement>('.night-session button')?.click() })
      expect(container?.querySelector('dialog h2')?.textContent).toBe(title)
      expect(container?.querySelector('dialog')?.textContent).not.toMatch(/workout|training/i)
    })

  it('marks the session that is already excluded, rather than offering to exclude it again', () => {
    mount(NIGHT)
    const rows = [...(container?.querySelectorAll('.night-session') ?? [])]
    const excluded = rows.filter((row) => row.textContent?.includes('Excluded'))
    expect(excluded).toHaveLength(1)
    // The stronger half of the claim: the excluded row itself carries no button, so there is no
    // way to click "exclude" on a session that is already excluded. An implementation that shows
    // the "Excluded" label ALONGSIDE the exclude button (rather than instead of it) would still
    // pass the count assertion above; this is the one that catches it.
    expect(excluded[0]?.querySelector('button')).toBeNull()
  })

  it('gives the focus back to the button of the recording it was opened for', () => {
    mount(NIGHT)
    leaveUnanswered(['/api/v1/p/p1/sources', '/api/v1/p/p1/notes?from=2026-08-03&to=2026-08-03', '/api/v1/p/p1/quick-log/presets'])
    const button = () => container!.querySelectorAll<HTMLButtonElement>('.night-session button')[1]
    expectFocusRoundTrip(() => act(() => { button()!.click() }), button)
  })

  it('gives the focus to the word that replaces the button of a recording that is excluded', () => {
    const client = mount(NIGHT)
    leaveUnanswered(['/api/v1/p/p1/sources', '/api/v1/p/p1/notes?from=2026-08-03&to=2026-08-03', '/api/v1/p/p1/quick-log/presets'])
    const after = { ...NIGHT, sessionIds: ['s1'], excludedSessions: ['s2', 's3'] }
    act(() => { container!.querySelectorAll<HTMLButtonElement>('.night-session button')[1]!.click() })
    pressEscape()
    render(after, client)
    expect(document.activeElement?.textContent).toBe('Excluded')
    expect(document.activeElement?.getAttribute('aria-describedby')).toMatch(/s2$/)
    // Only then: a later read leaves the reader alone.
    act(() => { (document.activeElement as HTMLElement).blur() })
    render({ ...after }, client)
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves the focus where the reader took it meanwhile', () => {
    const client = mount(NIGHT)
    leaveUnanswered(['/api/v1/p/p1/sources', '/api/v1/p/p1/notes?from=2026-08-03&to=2026-08-03', '/api/v1/p/p1/quick-log/presets'])
    const buttons = container!.querySelectorAll<HTMLButtonElement>('.night-session button')
    act(() => { buttons[1]!.click() })
    pressEscape()
    act(() => { buttons[0]!.focus() })
    render({ ...NIGHT, sessionIds: ['s1'], excludedSessions: ['s2', 's3'] }, client)
    expect(document.activeElement).toBe(buttons[0])
  })

  it('opens the annotate panel at session scope for the session whose own control was clicked, not always the first row', async () => {
    let posted: Record<string, unknown> | null = null
    const original = globalThis.fetch
    globalThis.fetch = (async (_input, init) => {
      posted = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      return respond(200, { id: 'o1', affected: null, applied: true })
    }) as typeof fetch

    try {
      mount(NIGHT)
      const buttons = [...(container?.querySelectorAll('.night-session button') ?? [])] as HTMLButtonElement[]
      expect(buttons).toHaveLength(2)
      // The SECOND control, not the first: a component that opened `sessionIds[0]`'s panel
      // regardless of which button was actually clicked would still show a dialog offering Exclude
      // and not Correct, so the two assertions below alone cannot catch that regression. Only the
      // POST body's own targetKey, asserted further down, names which session this write actually
      // targeted.
      act(() => { buttons[1]?.click() })
      const dialog = container?.querySelector('dialog')
      expect(dialog).not.toBeNull()
      // Exclude and note only: correct is sample scope, and an event belongs to a day.
      expect(dialog?.textContent).toContain('Exclude')
      expect(dialog?.textContent).not.toContain('Correct')

      const reason = container?.querySelector('.annotate-panel input.input') as HTMLInputElement
      type(reason, 'strap fell off')
      const submit = container?.querySelector('button[type="submit"]') as HTMLButtonElement
      act(() => { submit.click() })
      await pumpUntil(() => posted !== null, 'the exclusion to be sent')

      // Built with sessionTarget itself, not a hand written literal, and named 's2' - the id of the
      // SECOND button clicked above, not night.sessionIds[0] ('s1').
      expect(posted!['targetKey']).toBe(sessionTarget('s2'))
    } finally { globalThis.fetch = original }
  })
})
