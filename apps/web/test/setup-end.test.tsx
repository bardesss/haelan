// @vitest-environment happy-dom
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { focusManager } from '@tanstack/react-query'
import { comingIn, overallProgress, reached } from '../src/setup/backfillProgress.js'
import { savePicks } from '../src/setup/picks.js'
import { DOMAIN, HERE, LAN, openSetup, server } from './setupPage.js'

beforeEach(() => { sessionStorage.clear() })

const DAY = 86_400_000
const google = (over = {}) => ({ kind: 'google', problem: null, missingPermission: null, failures: [], lastDeliveryAtMs: Date.now() - DAY, devices: [], ...over })
const phone = (over = {}) => ({ kind: 'phone', problem: null, missingPermission: null, failures: [], lastDeliveryAtMs: Date.now() - 60_000, devices: [], ...over })
const sync = (complete: boolean) => ({
  personId: 'p-alex', running: !complete, reason: null, startedAtMs: null, lastFinishedAtMs: 1, userHorizonDays: 730,
  backfill: [
    { dataType: 'steps', complete, cursorMs: Date.now() - 44 * DAY, horizonDays: 100 },
    { dataType: 'sleep', complete, cursorMs: null, horizonDays: 100 },
  ],
})
const finished = (over: Parameters<typeof server>[1] = {}) => server('done', { ...over, state: { googleClientConfigured: true, ...over.state } })
type Page = Awaited<ReturnType<typeof openSetup>>
const rows = (page: Page) => Object.fromEntries([...page.container.querySelectorAll<HTMLElement>('.setting-row')].map((row) => [
  row.querySelector('.setting-row-name')!.textContent,
  { says: row.querySelector('.setting-row-value')!.textContent, tone: row.querySelector('.setting-row-value')!.getAttribute('data-tone'), to: row.querySelector('a')?.getAttribute('href') ?? null },
]))

describe('the phone', () => {
  it.each([[LAN, HERE, LAN], [HERE, DOMAIN, DOMAIN], [DOMAIN, LAN, DOMAIN]])('gives the address that works on it (stored %s, open at %s)', async (stored, origin, address) => {
    const page = await openSetup(finished({ stored }), '/setup/phone', { origin })
    expect(page.container.querySelector('code')?.textContent).toBe(address)
  })

  it('says what to look for when only localhost is known', async () => {
    const page = await openSetup(finished(), '/setup/phone')
    expect(page.container.querySelector('code')).toBeNull()
    expect(page.text()).toContain('Not localhost: on your phone that means the phone itself.')
  })

  it('mentions Google only when it is connected', async () => {
    const line = 'Google is connected, and your history is already coming in.'
    expect((await openSetup(finished(), '/setup/phone')).text()).not.toContain(line)
    expect((await openSetup(finished({ connections: [google()] }), '/setup/phone')).text()).toContain(line)
  })

  it('waits for the first readings, not while nobody looks, and then stops asking', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      savePicks({ google: true, phone: true })
      const at = finished({ connections: [google()] })
      const page = await openSetup(at, '/setup/phone')
      const asked = () => page.sent.filter(({ call }) => call === 'GET /api/status').length
      const later = async () => { act(() => { vi.advanceTimersByTime(5000) }); await page.rest() }
      expect(page.step()).toBe('Step 4 of 4')
      expect(page.container.querySelector('[role=status]')?.textContent).toBe('Waiting for your phone…')
      expect(page.link('Do this later').getAttribute('href')).toBe('/setup/done')
      const first = asked()
      await later()
      expect(asked()).toBe(first + 1)
      focusManager.setFocused(false)
      act(() => { vi.advanceTimersByTime(20_000) })
      expect(asked()).toBe(first + 1)
      focusManager.setFocused(undefined)
      at.connections = [google(), phone()]
      await later()
      expect(page.container.querySelector('[role=status]')?.textContent).toBe('The first data from your phone is in.')
      expect(page.link('Continue').getAttribute('href')).toBe('/setup/done')
      const last = asked()
      act(() => { vi.advanceTimersByTime(20_000) })
      expect(asked()).toBe(last)
    } finally {
      focusManager.setFocused(undefined)
      vi.useRealTimers()
    }
  })

  it('knows a phone that was there already', async () => {
    const page = await openSetup(finished({ connections: [phone()] }), '/setup/phone')
    expect(page.text()).toContain('The first data from your phone is in.')
  })

  it('gives the steps also when the status cannot be read', async () => {
    const page = await openSetup(finished({ instead: { 'GET /api/status': { refuse: 'down', status: 500, kind: 'internal' } } }), '/setup/phone')
    expect(page.text()).toContain('Get the app')
  })
})

describe('a status that keeps failing', () => {
  const down = { refuse: 'down', status: 500, kind: 'internal' }
  it.each([['/setup/phone', 'Do this later'], ['/setup/done', 'Try again']])('does not take %s away at every new attempt', async (path, stays) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const page = await openSetup(finished({ instead: { 'GET /api/status': down } }), path)
      expect(page.controls()).toContain(stays)
      vi.mocked(fetch).mockImplementation(() => new Promise(() => {}))
      act(() => { vi.advanceTimersByTime(5000) })
      await act(async () => { await new Promise((done) => { setTimeout(done, 0) }) })
      expect(page.controls()).toContain(stays)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says how Google stands when the progress cannot be read', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const page = await openSetup(finished({ connections: [google()], instead: { 'GET /api/sync/status': down } }), '/setup/done')
      const said = rows(page).Google!.says
      expect(said).toContain('Connected')
      vi.mocked(fetch).mockImplementation(() => new Promise(() => {}))
      act(() => { vi.advanceTimersByTime(5000) })
      await act(async () => { await new Promise((done) => { setTimeout(done, 0) }) })
      expect(rows(page).Google!.says).toBe(said)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the end', () => {
  it('counts what is coming in, with one bar', async () => {
    const page = await openSetup(finished({ connections: [google(), phone()], sync: sync(false) }), '/setup/done')
    expect(page.title()).toBe('You are all set')
    expect(rows(page).Google).toMatchObject({ says: 'Your history is coming in · 22%', to: null })
    const bars = page.container.querySelectorAll('[role=progressbar]')
    expect(bars).toHaveLength(1)
    expect(bars[0]!.getAttribute('aria-valuenow')).toBe('22')
    expect(page.text()).toContain('Your history keeps coming in, newest days first.')
    expect(rows(page)['Android phone']!.says).toBe('Last sent 1 minute ago')
    expect(rows(page)['What to sync']).toMatchObject({ says: 'All 37 kinds', to: '/settings/sync' })
    expect(rows(page)['How far back']!.says).toBe('2 years')
    expect(page.link('Go to the dashboard').getAttribute('href')).toBe('/')
  })

  it('takes the live progress over', async () => {
    const page = await openSetup(finished({ connections: [google()], sync: sync(false) }), '/setup/done')
    const [stream] = page.streams()
    act(() => { stream!.onmessage!({ data: JSON.stringify(sync(true)) } as MessageEvent) })
    await vi.waitFor(() => { expect(page.container.querySelector('[role=progressbar]')).toBeNull() })
    expect(rows(page).Google!.says).toContain('Connected · synced')
    // A single event carries no totals, so the server is asked.
    const before = page.sent.length
    act(() => { stream!.onmessage!({ data: '{"type":"job_finished"}' } as MessageEvent) })
    await page.rest()
    expect(page.sent.slice(before).map(({ call }) => call)).toContain('GET /api/sync/status')
  })

  it('sends somebody to Settings for what is missing or wrong', async () => {
    const none = rows(await openSetup(finished({ connections: [phone()] }), '/setup/done'))
    expect(none.Google).toEqual({ says: 'Not connected yet', tone: null, to: '/settings#google' })
    expect(Object.keys(none)).toEqual(['Google', 'Android phone'])
    const missing = rows(await openSetup(finished({ connections: [google({ missingPermission: { dataTypes: ['ecg'], scopes: ['x'] } })], sync: sync(false) }), '/setup/done'))
    expect(missing.Google).toEqual({ says: 'Permission missing for 1 kind', tone: 'problem', to: '/settings#google' })
    expect(missing['Android phone']).toEqual({ says: 'Not connected yet', tone: null, to: '/settings#phone' })
    expect(rows(await openSetup(finished({ connections: [google({ problem: 'sync_failed' })] }), '/setup/done')).Google)
      .toEqual({ says: 'Sync fails', tone: 'problem', to: '/settings#google' })
  })

  it('says what Settings says about a phone that went quiet', async () => {
    const quiet = rows(await openSetup(finished({ connections: [phone({ problem: 'phone_quiet', lastDeliveryAtMs: Date.now() - 9 * DAY })] }), '/setup/done'))
    expect(quiet['Android phone']).toEqual({ says: 'Last sent 9 days ago', tone: 'problem', to: '/settings#phone' })
  })

  it('says that connecting can wait when nothing is connected', async () => {
    const page = await openSetup(finished(), '/setup/done')
    expect(page.title()).toBe('You can connect later')
    expect(page.text()).toContain('Everything is in Settings.')
    expect(page.streams()).toEqual([])
  })

  it('leaves how far back to an admin', async () => {
    const page = await openSetup(finished({ isAdmin: false, connections: [google()], sync: sync(true) }), '/setup/done')
    expect(Object.keys(rows(page))).toEqual(['Google', 'Android phone', 'What to sync'])
  })
})

describe('the percentage', () => {
  it('is 100 only when every kind is in', () => {
    expect(overallProgress([])).toBe(0)
    expect(overallProgress(Array.from({ length: 3 }, () => ({ complete: true, fraction: 1 })))).toBe(100)
    expect(overallProgress(Array.from({ length: 35 }, (_, i) => ({ complete: i > 0, fraction: i > 0 ? 1 : 0.999 })))).toBe(99)
  })

  it('counts a kind by how far back it came', () => {
    const now = 1000 * DAY
    const kind = { dataType: 'steps', complete: false, horizonDays: 100 }
    expect(reached({ ...kind, cursorMs: now - 25 * DAY }, now)).toBe(0.25)
    expect(reached({ ...kind, cursorMs: null }, now)).toBe(0)
    expect(reached({ ...kind, cursorMs: now - 400 * DAY }, now)).toBe(1)
    expect(reached({ ...kind, cursorMs: now + DAY }, now)).toBe(0)
    expect(reached({ ...kind, complete: true, cursorMs: null }, now)).toBe(1)
  })

  it('has nothing coming in without kinds, or with all of them in', () => {
    expect(comingIn(undefined, 0)).toBeNull()
    expect(comingIn({ ...sync(true), backfill: [] }, 0)).toBeNull()
    expect(comingIn(sync(true), Date.now())).toBeNull()
  })
})
