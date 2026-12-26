// @vitest-environment happy-dom
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onThisComputer } from '../src/setup/OtherAddress.js'
import { HERE, LAN, openSetup, server } from './setupPage.js'

beforeEach(() => { sessionStorage.clear() })

type Page = Awaited<ReturnType<typeof openSetup>>
const boxes = (page: Page) => [...page.container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
const ticks = (page: Page) => boxes(page).map((box) => box.checked)
const TOGETHER = 'Together they bring in the most.'

describe('the choice', () => {
  it('starts with nothing ticked, and goes on once something is', async () => {
    const page = await openSetup(server('sources'), '/setup/sources')
    expect(page.step()).toBe('Step 2')
    expect(ticks(page)).toEqual([false, false])
    expect(page.button('Continue').disabled).toBe(true)
    await page.press(boxes(page)[0]!)
    expect(page.button('Continue').disabled).toBe(false)
    expect(page.text()).not.toContain(TOGETHER)
    await page.press(boxes(page)[1]!)
    expect(page.text()).toContain(TOGETHER)
  })

  it('is ticked beforehand by the address', async () => {
    expect(ticks(await openSetup(server('sources'), '/setup/sources?google&phone'))).toEqual([true, true])
    expect(ticks(await openSetup(server('sources'), '/setup/sources?google'))).toEqual([true, false])
  })

  it('goes to the phone with only the app', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?phone', { origin: LAN })
    await page.press(page.button('Continue'))
    expect(page.writes()).toEqual([{ call: 'POST /api/setup/sources', body: { google: false, phone: true, baseUrl: LAN } }])
    expect(page.where()).toBe('/setup/phone')
    expect(page.title()).toBe('Connect your phone')
    expect(page.step()).toBe('Step 3 of 3')
    expect(document.activeElement?.textContent).toBe('Connect your phone')
  })

  it('goes to Google first with both, and Back shows them ticked', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google&phone')
    await page.press(page.button('Continue'))
    expect(page.writes()).toEqual([{ call: 'POST /api/setup/sources', body: { google: true, phone: true, baseUrl: HERE } }])
    expect(page.where()).toBe('/setup/google')
    expect(page.step()).toBe('Step 3 of 4')
    await page.press(page.button('Back'))
    expect(page.title()).toBe('Where does your data come from?')
    expect(ticks(page)).toEqual([true, true])
  })

  it('leaves no older choice in the address for the browser\'s Back', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google')
    const replaced = vi.spyOn(window.history, 'replaceState')
    await page.press(boxes(page)[1]!)
    await page.press(page.button('Continue'))
    expect(replaced.mock.calls.map(([, , url]) => url)).toEqual(['/setup/sources'])
    replaced.mockRestore()
  })

  it('sends the choice once for two presses', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google')
    const button = page.button('Continue')
    act(() => { button.click(); button.click() })
    await page.rest()
    expect(page.writes()).toHaveLength(1)
  })

  it('says why the server refused', async () => {
    const page = await openSetup(server('sources', { instead: { 'POST /api/setup/sources': { refuse: 'that is not a usable address' } } }), '/setup/sources?phone')
    await page.press(page.button('Continue'))
    expect(page.alert()).toBe('that is not a usable address')
    expect(page.where()).toBe('/setup/sources?phone')
  })

  it('asks to sign in when the session ended meanwhile', async () => {
    const at = server('sources')
    const page = await openSetup(at, '/setup/sources?phone')
    at.signedIn = false
    await page.press(page.button('Continue'))
    expect(page.title()).toBe('Sign in')
    expect(document.activeElement?.textContent).toBe('Sign in')
    expect(page.text()).toContain('Your session ended')
  })
})

describe('Google from an address it refuses', () => {
  it('stores nothing, and names the ways that work', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google&phone', { origin: LAN })
    await page.press(page.button('Continue'))
    expect(page.writes()).toEqual([])
    expect(page.title()).toBe('Google needs another address')
    expect(page.step()).toBe('Step 3 of 4')
    expect(document.activeElement?.textContent).toBe('Google needs another address')
    expect(page.text()).toContain(`You opened haelan at ${LAN}.`)
    expect(page.container.querySelector('code')?.textContent).toBe('http://localhost:4235/setup/sources?google&phone')
  })

  it('goes on with only the app', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google', { origin: LAN })
    await page.press(page.button('Continue'))
    await page.press(page.button('Go on with only the app'))
    expect(page.writes()).toEqual([{ call: 'POST /api/setup/sources', body: { google: false, phone: true, baseUrl: LAN } }])
    expect(page.where()).toBe('/setup/phone')
    expect(page.step()).toBe('Step 3 of 3')
  })

  it('goes back to the choice as it was', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google', { origin: LAN })
    await page.press(page.button('Continue'))
    await page.press(page.button('Back'))
    expect(page.title()).toBe('Where does your data come from?')
    expect(ticks(page)).toEqual([true, false])
  })

  it('takes over the port, and falls back on the one of haelan behind a proxy', () => {
    expect(onThisComputer('http://192.168.1.20:8080', '/a')).toBe('http://localhost:8080/a')
    expect(onThisComputer('http://192.168.1.20', '/a')).toBe('http://localhost/a')
    expect(onThisComputer('https://10.0.0.5', '/a')).toBe('http://localhost:4235/a')
    expect(onThisComputer('https://nas.local:8443', '/a')).toBe('http://localhost:4235/a')
  })
})

describe('on a finished server', () => {
  const finished = (over = {}) => server('done', { state: { googleClientConfigured: true }, isAdmin: false, ...over })

  it.each([
    ['?google', false, '/setup/google?from=setup'],
    ['?phone', true, '/setup/phone'],
    ['?google&phone', true, '/setup/google?from=setup'],
  ])('%s is kept with the person', async (query, usesPhone, next) => {
    const page = await openSetup(finished(), `/setup/sources${query}`)
    await page.press(page.button('Continue'))
    expect(page.writes()).toEqual([{ call: 'PUT /api/profile', body: { usesPhone } }])
    expect(page.where()).toBe(next)
  })

  it('a member cannot pick Google before the household has a key, and reads why', async () => {
    const page = await openSetup(finished({ state: { googleClientConfigured: false } }), '/setup/sources?google&phone')
    const [google] = boxes(page)
    expect(google!.disabled).toBe(true)
    expect(ticks(page)).toEqual([false, true])
    expect(document.getElementById(google!.getAttribute('aria-describedby')!)!.textContent)
      .toContain('Not ready yet: whoever runs this server has to set up Google first.')
  })

  it('an admin can', async () => {
    const page = await openSetup(finished({ isAdmin: true, state: { googleClientConfigured: false } }), '/setup/sources?google')
    expect(boxes(page)[0]!.disabled).toBe(false)
  })

  it('saves with the person when setup was finished in another tab', async () => {
    const at = server('sources')
    const page = await openSetup(at, '/setup/sources?phone')
    at.state = { ...at.state, step: 'done' }
    await page.press(page.button('Continue'))
    expect(page.writes().map(({ call }) => call)).toEqual(['POST /api/setup/sources', 'PUT /api/profile'])
    expect(page.where()).toBe('/setup/phone')
  })
})
