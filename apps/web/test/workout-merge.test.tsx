// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { workoutDetail } from '@haelan/core/workout-summary'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { bodyAgeKey } from '../src/data/useBodyAge.js'
import type { WorkoutSessionDetail } from '../src/data/useSessions.js'
import type { MergeCandidate } from '../src/data/useWorkoutMerges.js'
import { applyOverlay, createOverlay } from '../src/demo/overlay.js'
import { WorkoutAbout } from '../src/pages/activity/workout/WorkoutAbout.js'
import { flush } from './flush.js'

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam',
  currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true,
  quickLogEnabled: true, connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}
const SESSION: WorkoutSessionDetail = {
  id: 'w1', sourceId: 'watch', sources: ['watch'], alternateIds: [], startMs: 0, endMs: 1, startOffsetMinutes: 0, endOffsetMinutes: 0,
  localDate: '2026-12-01', attrs: { exerciseType: 'RUNNING' }, excluded: false, excludeReason: null, cardioLoad: null, mergeId: null,
  autoSplits: [], laps: [], route: [],
}
const NEAR: MergeCandidate = {
  id: 'w2', sourceId: 'app', sources: ['app'], startMs: Date.parse('2026-12-01T17:30:00Z'), endMs: Date.parse('2026-12-01T18:15:00Z'),
  startOffsetMinutes: 60, endOffsetMinutes: 60, localDate: '2026-12-01', exerciseType: 'WEIGHTLIFTING', name: null,
}

let container: HTMLDivElement
let root: Root
let client: QueryClient
let writes: { method: string, url: string, body: unknown }[]
let candidates: MergeCandidate[] | null
let status: number
const original = globalThis.fetch

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  writes = []
  candidates = [NEAR, { ...NEAR, id: 'w3', exerciseType: 'WALKING' }]
  status = 200
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
    if (url.endsWith('/merge-candidates')) return candidates === null ? json({ error: { kind: 'internal' } }, 500) : json({ items: candidates })
    if (!url.includes('/workout-merges')) return json({ items: [] })
    writes.push({ method: init!.method!, url, body: init!.body === undefined ? null : JSON.parse(String(init!.body)) })
    return status === 200 ? json({ id: 'm1', affected: null, applied: true }) : json({ error: { kind: 'internal' } }, status)
  }) as typeof fetch
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  globalThis.fetch = original
})

const settle = () => flush(client, () => container.innerHTML)
async function mount(over: Partial<WorkoutSessionDetail> = {}, lng: 'en' | 'nl' = 'en'): Promise<void> {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  client.setQueryData(bodyAgeKey('p1'), { current: null })
  const session = { ...SESSION, ...over }
  const { exerciseType } = session.attrs as { exerciseType: string }
  act(() => {
    root.render(
      <I18nProvider lng={lng}><QueryClientProvider client={client}>
        <WorkoutAbout session={session} detail={workoutDetail(session.attrs)} exerciseType={exerciseType} onAnnotate={() => {}} />
      </QueryClientProvider></I18nProvider>,
    )
  })
  await settle()
}
const button = (text: string) => [...container.querySelectorAll('button')].find((one) => one.textContent!.startsWith(text))
const press = async (text: string) => { act(() => { button(text)!.click() }); await settle() }
const choices = () => [...container.querySelectorAll('.workout-merge-list button')].map((one) => one.textContent)
const line = () => container.querySelector('.detail-about-line')!.textContent
const MERGE = 'Merge with another workout'

describe('merging a workout with another', () => {
  it('names a workout without a type by its own title', async () => {
    candidates = [{ ...NEAR, exerciseType: null, name: 'Kettlebell' }, { ...NEAR, id: 'w3', exerciseType: null }]
    await mount()
    await press(MERGE)
    expect(choices()[0]).toMatch(/^Kettlebell/)
    expect(choices()[1]).toMatch(/^Workout/)
  })

  it('offers the workouts near it in the order given, and merges with the one chosen', async () => {
    await mount()
    expect(button('Undo merge')).toBeUndefined()
    expect(line()).toBe('Recorded by watch · exclude, merge or add a note')
    await press(MERGE)
    expect(choices()).toHaveLength(2)
    expect(choices()[0]).toMatch(/^Weightlifting.*18:30 to 19:15/)
    let wasDisabled: boolean | null = null
    button(MERGE)!.addEventListener('focus', (event) => { wasDisabled = (event.currentTarget as HTMLButtonElement).disabled })
    await press('Weightlifting')
    expect(writes).toEqual([{ method: 'POST', url: '/api/v1/p/p1/workout-merges', body: { sessionId: 'w1', withSessionId: 'w2' } }])
    expect(client.getQueryState(bodyAgeKey('p1'))?.isInvalidated).toBe(true)
    expect(choices()).toEqual([])
    expect(document.activeElement).toBe(button(MERGE))
    // A browser gives a disabled button no focus, which happy-dom does.
    expect(wasDisabled).toBe(false)
  })

  it('says a workout was merged by hand and undoes it', async () => {
    await mount({ mergeId: 'm1' })
    expect(line()).toContain('merged by hand')
    await press('Undo merge')
    expect(writes).toEqual([{ method: 'DELETE', url: '/api/v1/p/p1/workout-merges/m1', body: null }])
    expect(client.getQueryState(bodyAgeKey('p1'))?.isInvalidated).toBe(true)
  })

  it('says when there is nothing to merge with, and when that did not load', async () => {
    candidates = []
    await mount()
    await press(MERGE)
    expect(container.textContent).toContain('There is no workout to merge with from the day before to the day after.')
    act(() => { root.unmount() })
    root = createRoot(container)
    candidates = null
    await mount()
    await press(MERGE)
    expect(container.textContent).toContain('The other workouts did not load. Try again.')
  })

  it('says when a merge or an undo did not save, and keeps the choice open', async () => {
    status = 500
    await mount({ mergeId: 'm1' })
    await press(MERGE)
    await press('Weightlifting')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.')
    expect(choices()).toHaveLength(2)
    await press('Undo merge')
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1)
  })

  it.each([
    ['an excluded workout', { excluded: true }], ['a sauna', { attrs: { exerciseType: 'SAUNA' } }],
  ])('offers no merge on %s, but does undo one', async (_, over) => {
    await mount({ ...over, mergeId: 'm1' })
    expect(button(MERGE)).toBeUndefined()
    expect(button('Undo merge')).toBeDefined()
  })

  it('offers neither where the answer says nothing about merges', async () => {
    await mount({ mergeId: undefined })
    expect(button(MERGE)).toBeUndefined()
    expect(button('Undo merge')).toBeUndefined()
  })

  it('is Dutch in Dutch', async () => {
    await mount({ mergeId: 'm1' }, 'nl')
    expect(line()).toContain('met de hand samengevoegd')
    expect(button('Samenvoegen ongedaan maken')).toBeDefined()
    await press('Samenvoegen met een andere training')
    expect(container.textContent).toContain('Kies de training die dezelfde is.')
    expect(choices()[0]).toContain('18:30 tot 19:15')
  })

  it('is not offered in the demo, whose recordings nothing can merge', () => {
    const composed = applyOverlay('/api/v1/p/p1/sessions/w1', { ...SESSION, mergeId: null }, createOverlay())
    expect(composed).not.toHaveProperty('mergeId')
    expect(composed).toMatchObject({ id: 'w1', localDate: '2026-12-01' })
  })
})
