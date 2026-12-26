import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, vi } from 'vitest'
import { createBoundQueryClient } from '../src/api/queryClient.js'
import { QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import type { SetupState } from '../src/setup/api.js'
import { App } from '../src/Shell.js'
import { atRest } from './flush.js'
import type { Refusal, Sent } from './settingsPage.js'

export const HERE = 'http://localhost:4235'
export const LAN = 'http://192.168.1.20:4235'
export const DOMAIN = 'https://haelan.example.com'
export const SCOPES = Array.from({ length: 8 }, (_, i) => `https://www.googleapis.com/auth/googlehealth.kind${i + 1}.readonly`)

/** A server in one state of its setup. A test changes the fields and the next answer follows. */
export interface Server {
  state: SetupState
  /** False answers 401 to everything that needs a session. */
  signedIn: boolean
  isAdmin: boolean
  usesPhone: boolean
  /** The stored address. */
  stored: string | null
  lastError: { code: string, message: string }
  connections: unknown[]
  sync: unknown
  /** By "POST /api/setup/finish": instead of what this server would do. */
  instead: Record<string, unknown>
}

const state = (step: string, over: Partial<SetupState> = {}): SetupState => ({
  step, companionMode: false, googleClientConfigured: step === 'consent', googleClientReplaceable: step !== 'done', ...over,
})

export function server(step: string, over: Partial<Omit<Server, 'state'>> & { state?: Partial<SetupState> } = {}): Server {
  const { state: more, ...rest } = over
  return {
    signedIn: true, isAdmin: true, usesPhone: false,
    stored: step === 'account' || step === 'sources' ? null : HERE,
    lastError: { code: 'none', message: '' }, connections: [],
    sync: { personId: 'p-alex', running: false, reason: null, startedAtMs: null, lastFinishedAtMs: 1, userHorizonDays: 730, backfill: [] },
    instead: {}, ...rest, state: state(step, more),
  }
}

// candidateFor's rule in short, for the few addresses these tests use.
const registrable = (origin: string): boolean => /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin) || (origin.startsWith('https://') && !/^https:\/\/\d/.test(origin))

function answer(at: Server, method: string, url: string, body: Record<string, unknown>): unknown {
  const [path = '', query = ''] = url.split('?')
  const call = `${method} ${path}`
  if (call in at.instead) {
    const given = at.instead[call]
    return typeof given === 'function' ? (given as (body: unknown) => unknown)(body) : given
  }
  if (call === 'GET /api/setup/state') return at.state
  if (call === 'POST /api/auth/login') { at.signedIn = true; return {} }
  if (call === 'POST /api/setup/account') { at.state = state('sources'); at.signedIn = true; return { personId: 'p-alex', step: 'sources' } }
  if (call === 'GET /api/invite/made-up') return { displayName: 'Robin', timezone: 'Europe/Amsterdam' }
  if (call === 'POST /api/invite/made-up') { at.signedIn = true; return { personId: 'p-alex', username: body.username } }
  if (!at.signedIn) return { refuse: 'sign in required', status: 401, kind: 'unauthorized' }
  const shut = at.state.step === 'done' ? { refuse: 'setup is already finished', status: 409, kind: 'setup_incomplete', code: 'setup_complete' } : null
  switch (call) {
    case 'GET /api/setup/address': {
      const origin = new URLSearchParams(query).get('origin') ?? ''
      return { stored: at.stored, origin, redirectUri: `${origin}/oauth/callback`, registrable: registrable(origin), isAdmin: at.isAdmin }
    }
    case 'GET /api/setup/scopes': return { scopes: SCOPES }
    case 'GET /api/setup/last-error': return at.lastError
    case 'POST /api/setup/sources':
      if (shut !== null) return shut
      at.stored = String(body.baseUrl)
      at.usesPhone = body.phone === true
      at.state = body.google === true ? state(at.state.googleClientConfigured ? 'consent' : 'google-client') : state('done', { companionMode: true, googleClientReplaceable: true })
      return { step: at.state.step }
    case 'POST /api/setup/finish':
      if (shut !== null) return shut
      at.state = { ...at.state, step: 'done', companionMode: true }
      return { step: 'done' }
    case 'POST /api/setup/google-client':
      at.stored = String(body.baseUrl)
      at.state = { ...at.state, step: at.state.step === 'done' ? 'done' : 'consent', googleClientConfigured: true }
      return { step: at.state.step }
    case 'POST /api/setup/address':
      if (shut !== null) return shut
      at.stored = String(body.baseUrl)
      return { stored: at.stored, redirectUri: `${at.stored}/oauth/callback` }
    default:
  }
  // The rest of the API is shut until setup is finished.
  if (at.state.step !== 'done') return { refuse: 'setup is not finished', status: 409, kind: 'setup_incomplete', code: 'setup_incomplete' }
  switch (call) {
    case 'GET /api/auth/me': return {
      personId: 'p-alex', displayName: 'Alex', username: 'alex', isAdmin: at.isAdmin, timezone: 'Europe/Amsterdam', birthDate: null, sex: null,
      sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: false, usesPhone: at.usesPhone,
      connected: false, credentialsUnreadable: false, baseUrl: at.stored,
    }
    case 'PUT /api/profile':
      at.usesPhone = body.usesPhone === true
      return { ...body, rebuildPending: false }
    case 'PUT /api/settings/instance-url':
      at.stored = String(body.baseUrl)
      return { baseUrl: at.stored, redirectUri: `${at.stored}/oauth/callback` }
    case 'GET /api/status': return { connections: at.connections, sync: null, problems: 0, hiddenDevices: 0 }
    case 'GET /api/sync/status': return at.sync
    case 'GET /api/settings/backfill-horizon': return { days: 730, choices: [365, 730, 1825] }
    case 'GET /api/v1/p/p-alex/data-types': return { items: Array.from({ length: 37 }, (_, i) => ({ id: `kind-${i}`, tier: 'daily', excluded: false })) }
    default: throw new Error(`no answer for ${method} ${url}`)
  }
}

/** Set to false for a stream that is there and says nothing. */
class Quiet {
  static open: Quiet[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  constructor() { Quiet.open.push(this) }
  close(): void { Quiet.open = Quiet.open.filter((one) => one !== this) }
}

/** The setup pages in the browser at `at`, on `origin`, talking to `to`. */
export async function openSetup(to: Server, at: string, { origin = HERE, lng = 'en', settle = true }: { origin?: string, lng?: string, settle?: boolean } = {}) {
  const dom = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
  dom.setURL(`${origin}${at}`)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const client = createBoundQueryClient()
  client.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } })
  const sent: Sent[] = []
  Quiet.open = []
  vi.stubGlobal('EventSource', Quiet)
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body == null ? undefined : JSON.parse(String(init.body)) as Record<string, unknown>
    sent.push({ call: `${method} ${String(input)}`, body })
    const given = await answer(to, method, String(input), body ?? {})
    const refusal = given as Refusal
    return refusal.refuse !== undefined
      ? new Response(JSON.stringify({ error: { kind: refusal.kind ?? 'config', code: refusal.code === undefined ? 'config' : refusal.code, message: refusal.refuse } }), { status: refusal.status ?? 400 })
      : new Response(JSON.stringify(given), { status: 200 })
  }))
  onTestFinished(() => {
    act(() => { root.unmount() })
    container.remove()
    vi.unstubAllGlobals()
    dom.setURL('http://localhost:3000/')
  })
  act(() => {
    root.render(<QueryClientProvider client={client}><I18nProvider lng={lng}><App /></I18nProvider></QueryClientProvider>)
  })
  const rest = () => atRest(client)
  if (settle) await rest()

  const named = <E extends HTMLElement>(what: string, name: string): E => {
    const found = [...container.querySelectorAll<E>(what)].find((one) => one.closest('[hidden]') === null && one.textContent === name)
    if (found === undefined) throw new Error(`no ${what} ${name} in: ${container.textContent}`)
    return found
  }
  const press = async (element: HTMLElement): Promise<void> => {
    act(() => { element.click() })
    await rest()
  }
  return {
    container, client, sent, rest, press,
    title: () => container.querySelector('h1')?.textContent ?? null,
    step: () => container.querySelector('.entry-step')?.textContent ?? null,
    text: () => container.textContent ?? '',
    where: () => window.location.pathname + window.location.search + window.location.hash,
    button: (name: string) => named<HTMLButtonElement>('button', name),
    link: (name: string) => named<HTMLAnchorElement>('a', name),
    /** What can be pressed, hidden rows left out. */
    controls: () => [...container.querySelectorAll<HTMLElement>('button, a')].filter((one) => one.closest('[hidden]') === null).map((one) => one.textContent),
    alert: () => container.querySelector('[role=alert]')?.textContent ?? null,
    writes: () => sent.filter(({ call }) => !call.startsWith('GET ')),
    streams: () => Quiet.open,
    type: async (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
      await rest()
    },
  }
}
