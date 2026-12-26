// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MAX_SIGN_IN_ATTEMPTS, SIGN_IN_LOCK_MS } from '@haelan/core'
import { submitSignIn } from '../src/auth/signInRequest.js'
import { SignIn } from '../src/auth/SignIn.js'
import { I18nProvider } from '../src/i18n/index.js'
import en from '../src/i18n/en.json'
import nl from '../src/i18n/nl.json'

afterEach(() => { vi.unstubAllGlobals() })

const respond = (status: number, body: unknown) => new Response(
  JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } },
)

describe('submitSignIn', () => {
  it('reports success when the server accepts the credentials', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, { personId: 'p1' })))
    await expect(submitSignIn({ username: 'robin', password: 'a good long password' }))
      .resolves.toEqual({ ok: true })
  })

  // Wrong credentials are an ordinary answer, so they must not throw past the form and blank the
  // screen. They also must not say which half was wrong.
  it('reports a rejection as a message key rather than throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(401, { error: { kind: 'auth', code: 'invalid_credentials' } })))
    await expect(submitSignIn({ username: 'robin', password: 'wrong' }))
      .resolves.toEqual({ ok: false, messageKey: 'signIn.failed' })
  })

  it('tells an unreachable instance apart from a rejection', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(submitSignIn({ username: 'robin', password: 'x' }))
      .resolves.toEqual({ ok: false, messageKey: 'signIn.unreachable' })
  })

  // haelan behind a reverse proxy: with the server off it is the proxy that answers, in HTML.
  // Calling that a wrong password sends somebody off to reset one that was right.
  // Traefik answers 404 when the container is gone.
  it.each([404, 502, 503, 504, 522])('takes a proxy answering %i for haelan not answering', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<h1>Bad gateway</h1>', { status })))
    await expect(submitSignIn({ username: 'robin', password: 'x' }))
      .resolves.toEqual({ ok: false, messageKey: 'signIn.unreachable' })
  })
})

// 500 is haelan itself, such as a database held by a rebuild; the others come from a proxy that
// refuses the request or finds there are too many. None of them has looked at the password.
describe('an answer that is neither a session nor a refusal', () => {
  it.each([400, 403, 429, 500])('does not call %i a wrong password', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(status, { statusCode: status, error: 'words', message: 'words' })))
    await expect(submitSignIn({ username: 'robin', password: 'x' }))
      .resolves.toEqual({ ok: false, messageKey: 'signIn.broken' })
  })
})

describe('the sign-in screen', () => {
  const markup = () => renderToStaticMarkup(
    <I18nProvider lng="en"><SignIn onSignedIn={() => {}} /></I18nProvider>,
  )

  it('labels both fields, so the form is usable with a screen reader', () => {
    const html = markup()
    expect(html).toContain('Username')
    expect(html).toContain('Password')
  })

  it('marks the password field as a password, so a browser does not offer to autofill it as text', () => {
    expect(markup()).toContain('type="password"')
  })

  it('renders no raw message key, which is what a missing catalogue entry looks like', () => {
    expect(markup()).not.toContain('signIn.')
  })

  // The wizard's AccountStep already carries this vocabulary; a sign-in screen with its own
  // unstyled inputs and a button missing the layout base class looked like a different app.
  it('uses the app\'s form vocabulary rather than unstyled inputs', () => {
    const html = markup()
    expect(html).toContain('class="input"')
    expect(html).toContain('class="label"')
    expect(html).toMatch(/class="button button-primary"/)
  })
})

describe('signing in', () => {
  const REFUSED = 'That username and password do not match. After 10 wrong tries, wait 15 minutes.'
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => { root.unmount() })
    container.remove()
  })

  const show = (props: { onSignedIn?: () => void, expired?: boolean } = {}) => act(() => {
    root.render(<I18nProvider lng="en"><SignIn onSignedIn={() => {}} {...props} /></I18nProvider>)
  })
  const field = (autocomplete: string) =>
    container.querySelector<HTMLInputElement>(`input[autocomplete="${autocomplete}"]`)!
  const type = (input: HTMLInputElement, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const attempt = async () => {
    type(field('username'), 'robin')
    type(field('current-password'), 'not the password')
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await vi.waitFor(() => { expect(vi.mocked(fetch)).toHaveBeenCalled() })
      await new Promise((done) => { setTimeout(done, 0) })
    })
  }
  const refuse = (status: number, code: string) =>
    vi.stubGlobal('fetch', vi.fn(async () => respond(status, { error: { kind: 'unauthorized', code, message: code } })))
  const alert = () => container.querySelector('[role="alert"]')?.textContent

  // The same words for both, or the page tells a stranger which usernames exist.
  it.each([[401, 'invalid_credentials'], [423, 'locked']])('answers %i with one and the same text', async (status, code) => {
    refuse(status, code)
    show()
    await attempt()
    expect(alert()).toBe(REFUSED)
  })

  it.each([[401, 'invalid_credentials'], [423, 'locked']])('keeps the username after a %i, and empties and focuses the password', async (status, code) => {
    refuse(status, code)
    show()
    await attempt()
    expect(field('username').value).toBe('robin')
    expect(field('current-password').value).toBe('')
    expect(document.activeElement).toBe(field('current-password'))
  })

  it('says what to check when haelan does not answer, and keeps what was typed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    show()
    await attempt()
    expect(alert()).toBe('haelan did not answer. Check that the server is on, then try again.')
    expect(field('username').value).toBe('robin')
    expect(field('current-password').value).toBe('not the password')
  })

  it('says so when the server itself went wrong, and keeps what was typed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(500, { statusCode: 500, error: 'Internal Server Error' })))
    show()
    await attempt()
    expect(alert()).toBe('Something went wrong on the server. Try again in a moment.')
    expect(field('current-password').value).toBe('not the password')
  })

  it('names an ended session without raising an alarm, until there is a refusal to show', async () => {
    refuse(401, 'invalid_credentials')
    show({ expired: true })
    expect(container.textContent).toContain('Your session ended. Sign in again to go on where you were.')
    expect(alert()).toBeUndefined()
    await attempt()
    expect(alert()).toBe(REFUSED)
    expect(container.textContent).not.toContain('Your session ended')
  })

  // A button that is really disabled drops the focus it had, and nothing gives it back.
  it('keeps the button focusable while it waits, and sends one request', async () => {
    let answer = (_: Response) => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((done) => { answer = done })))
    show()
    const button = container.querySelector('button')!
    act(() => { button.click() })
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    act(() => { button.click() })
    expect(vi.mocked(fetch)).toHaveBeenCalledOnce()
    await act(async () => { answer(respond(502, {})); await new Promise((done) => { setTimeout(done, 0) }) })
    expect(button.getAttribute('aria-disabled')).toBe('false')
  })

  it('hands over once the server accepts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, { personId: 'p1' })))
    const onSignedIn = vi.fn()
    show({ onSignedIn })
    await attempt()
    expect(onSignedIn).toHaveBeenCalledOnce()
    expect(alert()).toBeUndefined()
  })

  // The heading is read from the README itself: a renamed one leaves a link that opens the top of
  // the page and says nothing about it.
  it('sends whoever runs the server to the README on a forgotten password', () => {
    show()
    const link = container.querySelector<HTMLAnchorElement>('a[href]')!
    expect(link.textContent).toBe('Is that you?')
    expect(link.parentElement!.textContent)
      .toBe('Forgot your password? Whoever runs this server can set a new one. Is that you?')
    const [page, slug] = link.getAttribute('href')!.split('#')
    expect(page).toBe('https://github.com/bardesss/haelan')
    const readme = [process.cwd(), resolve(process.cwd(), '../..')]
      .map((dir) => join(dir, 'README.md')).find((path) => existsSync(path) && existsSync(join(path, '../pnpm-workspace.yaml')))!
    const slugs = [...readFileSync(readme, 'utf8').matchAll(/^#+ (.+)$/gm)]
      .map(([, heading]) => heading!.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'))
    expect(slugs).toContain(slug)
    expect(slug).toContain('password')
  })

  it.each([['English', en], ['Dutch', nl]])('gives the real number of tries and minutes in %s', (_name, texts) => {
    expect(texts.signIn.failed.match(/\d+/g)).toEqual([String(MAX_SIGN_IN_ATTEMPTS), String(SIGN_IN_LOCK_MS / 60_000)])
  })
})
