import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { onTestFinished } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import type { MemberRow } from '../src/data/useMembers.js'
import type { MaintenanceStatus } from '../src/data/useMaintenance.js'
import type { RebuildPersonState } from '../src/data/useRebuildHealth.js'
import { Settings } from '../src/pages/Settings.js'
import { atRest } from './flush.js'

export const ADMIN: Session = {
  personId: 'p-alex', displayName: 'Alex', username: 'alex', isAdmin: true, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'https://haelan.example.com',
}

export const HOUR = 3_600_000
export const DAY = 24 * HOUR

export function member(over: Partial<MemberRow> & { displayName: string }): MemberRow {
  const id = over.displayName.toLowerCase()
  const state = over.state ?? 'active'
  const account = state === 'active' || state === 'disabled'
  return {
    personId: `p-${id}`, timezone: 'Europe/Amsterdam', accountId: account ? `a-${id}` : null, username: account ? id : null,
    isAdmin: false, state, inviteId: state === 'invited' ? `i-${id}` : null, inviteExpiresAtMs: null, lastLoginAtMs: null,
    sync: account ? { oldestSuccessAtMs: Date.now() - HOUR, neverSucceeded: 0, failing: 0, due: 37 } : null,
    ...over,
  }
}

export function maintenance(over: Partial<MaintenanceStatus> = {}): MaintenanceStatus {
  return {
    bloat: { fileBytes: 131_000_000, liveBytes: 129_000_000, freeBytes: 2_000_000, freeFraction: 0.015 },
    backups: [{ name: 'haelan-1.sqlite', takenAtMs: Date.now(), bytes: 128_000_000 }],
    keep: 7, intervalHours: 24, vacuumBlocked: false, ...over,
  }
}

export function rebuilt(displayName: string, over: Partial<RebuildPersonState> = {}): RebuildPersonState {
  return {
    personId: `p-${displayName}`, displayName, quarantined: false, awaitingRebuild: false, droppedPages: 0, producedNothing: false,
    lastErrorAtMs: null, lastError: null, lastSuccessAtMs: 1, consecutiveFailures: 0, drops: [], ...over,
  }
}

/** What the rows of the card Your data read, for one person. */
export function yourData(personId: string): Record<string, Answer> {
  return {
    [`GET /api/v1/p/${personId}/data-types`]: { items: [{ id: 'steps', tier: 'daily', excluded: false }] },
    [`GET /api/v1/p/${personId}/sources`]: { items: [], groups: [] },
    [`GET /api/v1/p/${personId}/source-priority`]: { configured: false, order: [] },
    [`GET /api/v1/p/${personId}/overrides`]: { items: [] },
    'GET /api/profile/mcp-tokens': { tokens: [] },
    'GET /api/profile/connector-tokens': { tokens: [] },
    'GET /api/status': { connections: [], sync: null, problems: 0, hiddenDevices: 0 },
  }
}

/** `code: null` is an answer of something in front of the server, which gives none. */
export interface Refusal { refuse: string, status?: number, kind?: string, code?: string | null }
type Answer = unknown | ((body: Record<string, unknown> | undefined) => unknown)

/** What the server answers, by "GET /api/members". A function can change another answer. */
export function answers(): Record<string, Answer> {
  return {
    'GET /api/members': { items: [member({ displayName: 'Alex', isAdmin: true })] },
    'GET /api/settings/instance-url': { baseUrl: 'https://haelan.example.com', redirectUri: 'https://haelan.example.com/oauth/callback' },
    'GET /api/setup/state': { step: 'done', companionMode: false, googleClientConfigured: true },
    'GET /api/settings/backfill-horizon': { days: 730, choices: [365, 730, 1825] },
    'GET /api/settings/maintenance': maintenance(),
    'GET /api/settings/update': { enabled: false, latest: null, checkedAtMs: null, reachable: true },
    'GET /api/settings/route-basemap': { enabled: false },
    'GET /api/settings/rebuild': { people: [rebuilt('Alex')], rebuildInFlight: false },
    ...yourData('p-alex'),
  }
}

export interface Sent { call: string, body: Record<string, unknown> | undefined }

/** An answer that comes when the test says so. */
export function held() {
  let give!: (answer: unknown) => void
  const answer = new Promise<unknown>((done) => { give = done })
  return { answer: () => answer, give }
}

/** The whole page as `session` sees it, on a server that gives `server`. */
export async function openSettings({ session = {}, server = answers(), lng = 'en', at = '/settings', settle = true }: {
  session?: Partial<Session>, server?: Record<string, Answer>, lng?: string, at?: string
  /** False for a page some of whose answers are still under way (`held`). */
  settle?: boolean
} = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
  client.setQueryData(queryKeys.session(), { ...ADMIN, ...session })
  const sent: Sent[] = []
  const before = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${String(input)}`
    const body = init?.body === undefined || init.body === null ? undefined : JSON.parse(String(init.body)) as Record<string, unknown>
    sent.push({ call, body })
    if (!(call in server)) throw new Error(`no answer for ${call}`)
    const given = server[call]
    const answer = typeof given === 'function' ? await (given as (body: unknown) => unknown)(body) : given
    const refusal = answer as Refusal | undefined
    return refusal?.refuse !== undefined
      ? new Response(JSON.stringify({ error: { kind: refusal.kind ?? 'config', code: refusal.code ?? 'config', message: refusal.refuse } }), { status: refusal.status ?? 400 })
      : new Response(answer === undefined ? null : JSON.stringify(answer), { status: answer === undefined ? 204 : 200 })
  }) as typeof fetch
  window.history.replaceState(null, '', at)
  onTestFinished(() => {
    act(() => { root.unmount() })
    container.remove()
    globalThis.fetch = before
    window.history.replaceState(null, '', '/')
  })
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}><Settings /></I18nProvider></QueryClientProvider>)
  })
  const beat = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((done) => { setTimeout(done, 0) }) })
  const rest = () => (settle ? atRest(client) : beat())
  await rest()

  const rows = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('.setting-row')]
  const row = (name: string): HTMLElement => {
    const found = rows().find((one) => one.querySelector('.setting-row-name > span')?.textContent === name)
    if (found === undefined) throw new Error(`no row ${name}`)
    return found
  }
  const head = (name: string): HTMLElement => row(name).querySelector<HTMLElement>('.setting-row-head')!
  const button = (text: string, inside: ParentNode = container): HTMLButtonElement => {
    const found = [...inside.querySelectorAll('button')].find((one) => one.textContent === text)
    if (found === undefined) throw new Error(`no button ${text}`)
    return found
  }
  const press = async (element: HTMLElement): Promise<void> => {
    act(() => { element.click() })
    await rest()
  }
  return {
    container, client, sent, beat, row, head, button, press,
    writes: () => sent.filter(({ call }) => !call.startsWith('GET ')),
    cards: () => [...container.querySelectorAll('.card > .label')].map((one) => one.textContent),
    names: (card: string) => [...container.querySelectorAll(`#${card} .setting-row-name > span:first-child`)].map((one) => one.textContent),
    value: (name: string) => row(name).querySelector('.setting-row-value')!.textContent,
    tone: (name: string) => row(name).querySelector('.setting-row-value')!.getAttribute('data-tone'),
    isOpen: (name: string) => head(name).getAttribute('aria-expanded') === 'true',
    body: (name: string) => row(name).querySelector<HTMLElement>('.setting-row-body')!,
    buttons: (name: string) => [...row(name).querySelectorAll('.setting-row-body button')].map((one) => one.textContent),
    alert: () => container.querySelector('[role=alert]')?.textContent,
    open: (name: string) => press(head(name)),
    type: async (input: HTMLInputElement, text: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
      await rest()
    },
  }
}
