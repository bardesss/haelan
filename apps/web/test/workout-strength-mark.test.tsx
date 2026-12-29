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
let written: number
let refused: string[]
const original = globalThis.fetch

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  stored = []
  status = 200
  written = 0
  refused = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
    if (!url.includes('/overrides')) return json({ items: [] })
    if (init?.method === undefined || init.method === 'GET') return json({ items: stored })
    if (status !== 200) return json({ error: { kind: 'internal', message: 'no' } }, status)
    if (init.method === 'DELETE' && refused.some((id) => url.endsWith(id))) return json({ error: { kind: 'internal', message: 'no' } }, 500)
    if (init.method === 'DELETE') stored = stored.filter((row) => row.id !== url.split('/overrides/')[1])
    else {
      const { replaces = null, ...row } = JSON.parse(String(init.body)) as Omit<StoredOverride, 'id' | 'correctedValue'> & { replaces?: string | null }
      const held = stored.find((one) => one.scope === row.scope && one.targetKey === row.targetKey)
      if ((held?.id ?? null) !== replaces) return json({ error: { kind: 'conflict', message: 'no' } }, 409)
      written += 1
      stored = [...stored.filter((one) => one !== held), { id: `w${written}`, correctedValue: null, ...row }]
    }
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

const mark = (id: string, session: string, action: 'confirm' | 'exclude'): StoredOverride => ({
  id, scope: 'session_strength', targetKey: sessionTarget(session), action, correctedValue: null, reason: 'r',
})

describe('marking a workout as strength training', () => {
  it('stores the mark, says so, refreshes the body age, and takes it back', async () => {
    await mount('WORKOUT')
    expect(button()?.textContent).toBe('Count as strength training')
    expect(line()).not.toContain('counts as strength training')
    await press()
    expect(stored).toMatchObject([{ scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm' }])
    expect(button()?.textContent).toBe('Do not count as strength training')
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
    ['CIRCUIT_TRAINING', true], [null, true], ['WEIGHTLIFTING', true], ['RUNNING', false], ['SAUNA', false],
  ])('for %s, offers it: %s', async (type, isOffered) => {
    await mount(type)
    expect(button() !== null).toBe(isOffered)
  })

  it.each([
    ['its sets', 'WORKOUT', { hasWorkSets: true, strengthBySets: true }, 'counts as strength training because of its sets'],
    ['its type', 'WEIGHTLIFTING', { hasWorkSets: true, strengthBySets: false }, null],
  ])('takes a workout that counts by %s out, and back in', async (_, type, over, before) => {
    await mount(type, [], over)
    if (before === null) expect(line()).not.toContain('strength training')
    else expect(line()).toContain(before)
    expect(button()?.textContent).toBe('Do not count as strength training')
    await press()
    expect(stored).toMatchObject([{ scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'exclude', reason: 'Marked as not strength training' }])
    expect(line()).toContain('does not count as strength training')
    expect(line()).not.toContain('because of its sets')
    expect(button()?.textContent).toBe('Count as strength training')
    await press()
    expect(stored).toEqual([])
    expect(button()?.textContent).toBe('Do not count as strength training')
  })

  it.each(['WALKING', 'RUNNING', 'BIKING', 'SWIMMING_POOL', 'ROWING'])('offers the mark on %s with work sets, and takes it back', async (type) => {
    await mount(type, ['copy'], { hasWorkSets: true, strengthBySets: false })
    expect(line()).not.toContain('counts as strength training')
    expect(button()?.textContent).toBe('Count as strength training')
    await press()
    expect(stored).toMatchObject([{ scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm' }])
    expect(line()).toContain('counts as strength training')
    expect(button()?.textContent).toBe('Do not count as strength training')
    await press()
    expect(stored).toEqual([])
    expect(button()?.textContent).toBe('Count as strength training')
  })

  it('offers nothing on a sauna with work sets', async () => {
    await mount('SAUNA', [], { hasWorkSets: true, strengthBySets: false })
    expect(line()).not.toContain('counts as strength training')
    expect(button()).toBeNull()
  })

  // Taking the mark away left such a workout counting by its type, or by sets that came later.
  it.each([['WEIGHTLIFTING', {}], ['WORKOUT', { hasWorkSets: true, strengthBySets: true }]])('takes a marked %s out that would count without its mark', async (type, over) => {
    stored = [{ id: 'o9', scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm', correctedValue: null, reason: 'r' }]
    await mount(type, [], over)
    expect(line()?.match(/counts as strength training/g)).toHaveLength(1)
    expect(line()).not.toContain('because of its sets')
    await press()
    expect(stored).toMatchObject([{ targetKey: sessionTarget('w1'), action: 'exclude' }])
    expect(button()?.textContent).toBe('Count as strength training')
  })

  it('goes by the answer on the best ranked copy, and leaves one answer behind', async () => {
    stored = [mark('o8', 'copy', 'confirm'), mark('o9', 'w1', 'exclude')]
    await mount('RUNNING', ['copy'], { hasWorkSets: true })
    expect(line()).toContain('does not count as strength training')
    await press()
    expect(stored).toMatchObject([{ targetKey: sessionTarget('w1'), action: 'confirm' }])
    expect(line()).toContain(' counts as strength training')
  })

  it('says and offers nothing about strength on an excluded workout, which counts nowhere', async () => {
    stored = [{ id: 'o9', scope: 'session_strength', targetKey: sessionTarget('w1'), action: 'confirm', correctedValue: null, reason: 'r' }]
    await mount('WORKOUT', [], { excluded: true })
    expect(line()).not.toContain('strength training')
    expect(button()).toBeNull()
  })

  it('stores the answer on the best ranked copy, and takes that of the other away', async () => {
    stored = [mark('o8', 'copy', 'confirm')]
    await mount('WEIGHTLIFTING', ['copy'])
    await press()
    expect(stored).toMatchObject([{ targetKey: sessionTarget('w1'), action: 'exclude' }])
  })

  it('takes every answer away where the workout counts by itself', async () => {
    stored = [mark('o8', 'copy', 'confirm'), mark('o9', 'w1', 'exclude')]
    await mount('WEIGHTLIFTING', ['copy'])
    await press()
    expect(stored).toEqual([])
    expect(button()?.textContent).toBe('Do not count as strength training')
  })

  // Whichever request fails, the workout counts as it did, the page says so, and a second press finishes it.
  it.each([
    ['WORKOUT', 'o8', []], ['WORKOUT', 'o9', []], ['WEIGHTLIFTING', 'o8', [{ targetKey: sessionTarget('w1'), action: 'exclude' }]],
  ])('changes nothing on a %s when %s cannot be removed, until it can', async (type, id, after) => {
    stored = [mark('o9', 'w1', 'confirm'), mark('o8', 'copy', 'confirm')]
    refused = [id]
    await mount(type, ['copy'])
    await press()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.')
    expect(button()?.textContent).toBe('Do not count as strength training')
    expect(line()).toContain(' counts as strength training')
    refused = []
    await press()
    expect(stored).toMatchObject(after)
    expect(stored).toHaveLength(after.length)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('says when the mark did not save', async () => {
    status = 500
    await mount('WORKOUT')
    await press()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.')
    expect(button()?.textContent).toBe('Count as strength training')
  })
})
