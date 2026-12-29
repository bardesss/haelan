// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { sessionTarget } from '@haelan/core/target-key'
import { workoutDetail } from '@haelan/core/workout-summary'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import type { StoredOverride } from '../src/data/useAnnotations.js'
import type { WorkoutSessionDetail } from '../src/data/useSessions.js'
import { bodyAgeKey } from '../src/data/useBodyAge.js'
import { WorkoutAbout } from '../src/pages/activity/workout/WorkoutAbout.js'
import { flush } from './flush.js'

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam',
  currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true,
  quickLogEnabled: true, connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

let container: HTMLDivElement
let root: Root
let client: QueryClient
let stored: StoredOverride[]
let status: number
const original = globalThis.fetch

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  stored = []
  status = 200
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
    if (!url.includes('/overrides')) return json({ items: [] })
    if (init?.method === undefined || init.method === 'GET') return json({ items: stored })
    if (status !== 200) return json({ error: { kind: 'internal', message: 'no' } }, status)
    if (init.method === 'DELETE') stored = stored.filter((row) => row.id !== url.split('/overrides/')[1])
    else stored = [...stored, { id: `o${stored.length + 1}`, correctedValue: null, ...JSON.parse(String(init.body)) as Omit<StoredOverride, 'id' | 'correctedValue'> }]
    return json({ id: 'o1', affected: null, applied: true })
  }) as typeof fetch
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  globalThis.fetch = original
})

async function mount(exerciseType: string | null, alternateIds: string[] = [], over: Partial<WorkoutSessionDetail> = {}): Promise<void> {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  client.setQueryData(bodyAgeKey('p1'), { current: null })
  const session: WorkoutSessionDetail = {
    id: 'w1', sourceId: 'watch', sources: ['watch'], alternateIds, startMs: 0, endMs: 1, startOffsetMinutes: 0, endOffsetMinutes: 0,
    localDate: '2026-12-01', attrs: { exerciseType }, excluded: false, excludeReason: null, cardioLoad: null, autoSplits: [], laps: [], route: [], ...over,
  }
  act(() => {
    root.render(
      <I18nProvider lng="en"><QueryClientProvider client={client}>
        <WorkoutAbout session={session} detail={workoutDetail(session.attrs)} exerciseType={exerciseType} onAnnotate={() => {}} />
      </QueryClientProvider></I18nProvider>,
    )
  })
  await settle()
}

const settle = () => flush(client, () => container.innerHTML)
const button = () => container.querySelector<HTMLButtonElement>('.workout-actions .button + .button')
const line = () => container.querySelector('.detail-about-line')?.textContent
const press = async () => { act(() => { button()!.click() }); await settle() }

describe('marking a workout as strength training', () => {
  it('stores the mark, says so, refreshes the body age, and takes it back', async () => {
    await mount('WORKOUT')
    expect(button()?.textContent).toBe('Count as strength training')
    expect(line()).not.toContain('counts as strength training')
    await press()
    expect(stored).toMatchObject([{ scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm' }])
    expect(button()?.textContent).toBe('Stop counting as strength training')
    expect(line()).toContain('counts as strength training')
    expect(client.getQueryState(bodyAgeKey('p1'))?.isInvalidated).toBe(true)
    await press()
    expect(stored).toEqual([])
    expect(button()?.textContent).toBe('Count as strength training')
  })

  it('reads and removes a mark stored on another copy of the workout', async () => {
    stored = [{ id: 'o9', scope: 'session_strength', targetKey: sessionTarget('copy'), action: 'confirm', correctedValue: null, reason: 'r' }]
    await mount('WORKOUT', ['copy'])
    await press()
    expect(stored).toEqual([])
  })

  it.each([
    ['CIRCUIT_TRAINING', true], [null, true], ['WEIGHTLIFTING', false], ['RUNNING', false], ['SAUNA', false],
  ])('for %s, offers it: %s', async (type, isOffered) => {
    await mount(type)
    expect(button() !== null).toBe(isOffered)
  })

  it('says that a workout counts by its sets, and offers nothing that would not change it', async () => {
    await mount('WORKOUT', [], { strengthBySets: true })
    expect(line()).toContain('counts as strength training because of its sets')
    expect(button()).toBeNull()
  })

  it.each(['WALKING', 'RUNNING', 'BIKING', 'SWIMMING_POOL', 'ROWING'])('offers the mark on %s with work sets, and takes it back', async (type) => {
    await mount(type, ['copy'], { hasWorkSets: true, strengthBySets: false })
    expect(line()).not.toContain('counts as strength training')
    expect(button()?.textContent).toBe('Count as strength training')
    await press()
    expect(stored).toMatchObject([{ scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm' }])
    expect(line()).toContain('counts as strength training')
    expect(button()?.textContent).toBe('Stop counting as strength training')
    await press()
    expect(stored).toEqual([])
    expect(button()?.textContent).toBe('Count as strength training')
  })

  it.each(['WEIGHTLIFTING', 'SAUNA'])('offers nothing on %s with work sets', async (type) => {
    await mount(type, [], { hasWorkSets: true, strengthBySets: false })
    expect(line()).not.toContain('counts as strength training')
    expect(button()).toBeNull()
  })

  it('offers no way to stop counting where the sets would count it still', async () => {
    stored = [{ id: 'o9', scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm', correctedValue: null, reason: 'r' }]
    await mount('WORKOUT', [], { strengthBySets: true })
    expect(line()?.match(/counts as strength training/g)).toHaveLength(1)
    expect(line()).not.toContain('because of its sets')
    expect(button()).toBeNull()
  })

  it('says when the mark did not save', async () => {
    status = 500
    await mount('WORKOUT')
    await press()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.')
    expect(button()?.textContent).toBe('Count as strength training')
  })
})
