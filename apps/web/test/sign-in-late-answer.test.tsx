// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { Shell } from '../src/Shell.js'
import { createBoundQueryClient } from '../src/api/queryClient.js'
import { I18nProvider } from '../src/i18n/index.js'

const respond = (status: number, body: unknown) => new Response(
  JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } },
)
const refused = () => respond(401, { error: { kind: 'auth' } })
const SESSION = {
  personId: 'p1', displayName: 'Wilma', username: 'wilma', isAdmin: false, timezone: 'Europe/Amsterdam',
  birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: false,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  window.history.replaceState(null, '', '/records')
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const until = (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check() })
const type = (autocomplete: string, value: string) => act(() => {
  const input = container.querySelector<HTMLInputElement>(`input[autocomplete="${autocomplete}"]`)!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

// The session ends while a page is loading: one read is refused and brings up the sign-in page,
// another is still under way. Its refusal belongs to the old session, and must not reach the page
// that opens after signing in (#802).
it('leaves no error on a page from a read sent before signing in', async () => {
  let cookie: 'good' | 'ended' = 'good'
  let dataTypesRefused = false
  let sendRefusal = () => {}
  const late = new Promise<Response>((resolve) => { sendRefusal = () => resolve(refused()) })
  const reads: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = String(input)
    if (path === '/api/auth/login') { cookie = 'good'; return respond(200, { personId: 'p1' }) }
    if (path === '/api/auth/me') return cookie === 'good' ? respond(200, SESSION) : refused()
    if (path.includes('/all-time')) {
      reads.push(path)
      // The first is the late one. Those after it stay open, so the page can only be loading.
      return reads.length === 1 ? late : new Promise<Response>(() => {})
    }
    if (path.includes('/data-types') && !dataTypesRefused) { dataTypesRefused = true; cookie = 'ended'; return refused() }
    return new Promise<Response>(() => {})
  }))

  act(() => {
    root.render(
      <QueryClientProvider client={createBoundQueryClient()}>
        <I18nProvider lng="en"><Shell /></I18nProvider>
      </QueryClientProvider>,
    )
  })
  await until(() => { expect(container.querySelector('input[type="password"]')).not.toBeNull() })
  expect(reads).toHaveLength(1)

  type('username', 'wilma')
  type('current-password', 'a good long password')
  await act(async () => {
    container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await until(() => { expect(container.querySelector('main.main')).not.toBeNull() })

  await act(async () => {
    sendRefusal()
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  expect(container.querySelector('main.main')?.textContent).not.toMatch(/try again/i)
  expect(reads, 'the page asks for itself after signing in').toHaveLength(2)
})
