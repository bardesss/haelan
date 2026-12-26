// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPicks, savePicks, stepLabel } from '../src/setup/picks.js'
import { HERE, LAN, openSetup, server } from './setupPage.js'

beforeEach(() => { sessionStorage.clear() })

describe('the step number', () => {
  it('counts what was picked', () => {
    expect(stepLabel('account', null)).toEqual({ n: 1, of: null })
    expect(stepLabel('sources', null)).toEqual({ n: 2, of: null })
    expect(stepLabel('sources', { google: true, phone: true })).toEqual({ n: 2, of: null })
    expect(stepLabel('google', { google: true, phone: true })).toEqual({ n: 3, of: 4 })
    expect(stepLabel('google', { google: true, phone: false })).toEqual({ n: 3, of: 3 })
    expect(stepLabel('phone', { google: true, phone: true })).toEqual({ n: 4, of: 4 })
    expect(stepLabel('phone', { google: false, phone: true })).toEqual({ n: 3, of: 3 })
    expect(stepLabel('google', null)).toEqual({ n: 3, of: null })
    expect(stepLabel('phone', null)).toEqual({ n: 3, of: null })
  })

  // Reached all the same: the address of the page, or a choice made again in another tab.
  it('never says a step past the last one', () => {
    expect(stepLabel('phone', { google: true, phone: false })).toEqual({ n: 4, of: 4 })
    expect(stepLabel('google', { google: false, phone: true })).toEqual({ n: 3, of: 4 })
  })

  it('remembers the picks, and takes nonsense for nothing', () => {
    expect(readPicks()).toBeNull()
    savePicks({ google: true, phone: false })
    expect(readPicks()).toEqual({ google: true, phone: false })
    for (const kept of ['nonsense', 'null', '{"google":1}']) {
      sessionStorage.setItem('haelan.setup.picks', kept)
      expect(readPicks(), kept).toBeNull()
    }
  })

  it('does without a storage that throws', () => {
    vi.stubGlobal('sessionStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } })
    try {
      expect(() => { savePicks({ google: true, phone: true }) }).not.toThrow()
      // Until a reload, that is.
      expect(readPicks()).toEqual({ google: true, phone: true })
    } finally {
      vi.unstubAllGlobals()
      savePicks({ google: true, phone: true })
    }
  })
})

describe('which screen opens', () => {
  it.each([
    ['account', '/setup/account', 'Create your account'],
    ['sources', '/setup/sources', 'Where does your data come from?'],
    ['google-client', '/setup/google', 'Connect Google'],
    ['consent', '/setup/google', 'Sign in with Google'],
  ])('at %s it is the one that is due, whatever was asked for', async (step, path, title) => {
    for (const asked of ['/setup', '/setup/phone', '/setup/done', '/setup/instance-url', '/setup/backfill', '/setup/account']) {
      const page = await openSetup(server(step), asked)
      expect(page.where(), asked).toBe(path)
      expect(page.title(), asked).toBe(title)
    }
  })

  // Somebody halfway through the wizard before this one had stored an address, which is google-client.
  it.each(['google-client', 'consent'])('at %s the choice can be made again', async (step) => {
    const page = await openSetup(server(step), '/setup/sources')
    expect(page.where()).toBe('/setup/sources')
    expect(page.title()).toBe('Where does your data come from?')
  })

  it('keeps the picks in the address of the page it is on', async () => {
    const page = await openSetup(server('sources'), '/setup/sources?google&phone')
    expect(page.where()).toBe('/setup/sources?google&phone')
  })

  it('on a finished server the pages for a person stay', async () => {
    for (const path of ['/setup/sources', '/setup/google', '/setup/phone', '/setup/done']) {
      expect((await openSetup(server('done'), path)).where(), path).toBe(path)
    }
  })

  it.each(['/setup', '/setup/account', '/setup/backfill', '/setup/instance-url'])('on a finished server %s goes to the end', async (path) => {
    expect((await openSetup(server('done'), path)).where()).toBe('/setup/done')
  })
})

describe('without a session', () => {
  it('asks to sign in, and then opens the step that is due', async () => {
    const page = await openSetup(server('google-client', { signedIn: false }), '/setup/account')
    expect(page.title()).toBe('Sign in')
    await page.press(page.button('Sign in'))
    expect(page.where()).toBe('/setup/google')
    expect(page.title()).toBe('Connect Google')
    expect(document.activeElement?.textContent).toBe('Connect Google')
  })

  it('asks to sign in on a finished server too', async () => {
    const page = await openSetup(server('done', { signedIn: false }), '/setup/phone')
    expect(page.title()).toBe('Sign in')
    await page.press(page.button('Sign in'))
    expect(page.where()).toBe('/setup/phone')
    expect(page.title()).toBe('Connect your phone')
  })

  it('never asks before there is an account', async () => {
    const page = await openSetup(server('account', { signedIn: false }), '/setup')
    expect(page.title()).toBe('Create your account')
    expect(page.sent.map(({ call }) => call)).toEqual(['GET /api/setup/state'])
  })
})

describe('the first account', () => {
  it('is made in the time zone of the browser, and leads to the choice', async () => {
    const page = await openSetup(server('account', { signedIn: false }), '/setup/account')
    expect(page.step()).toBe('Step 1')
    const [name, username, password] = [...page.container.querySelectorAll('input')]
    await page.type(name!, 'Alex')
    await page.type(username!, 'alex')
    await page.type(password!, 'a good long password')
    await page.press(page.button('Continue'))
    expect(page.writes()).toEqual([{ call: 'POST /api/setup/account', body: {
      displayName: 'Alex', username: 'alex', password: 'a good long password', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    } }])
    expect(page.where()).toBe('/setup/sources')
    expect(page.title()).toBe('Where does your data come from?')
    expect(document.activeElement?.textContent).toBe('Where does your data come from?')
  })

  it('says what the server refused, and can be sent again', async () => {
    const page = await openSetup(server('account', { signedIn: false, instead: { 'POST /api/setup/account': { refuse: 'password must be at least 8 characters' } } }), '/setup/account')
    await page.press(page.button('Continue'))
    expect(page.alert()).toBe('password must be at least 8 characters')
    await page.press(page.button('Continue'))
    expect(page.writes()).toHaveLength(2)
  })
})

describe('a server that went on in another tab', () => {
  it('leaves the first page once there is an account', async () => {
    const at = server('account')
    at.instead['POST /api/setup/account'] = () => { at.state = { ...at.state, step: 'sources' }; return { refuse: 'an account already exists', status: 409, kind: 'setup_incomplete' } }
    const page = await openSetup(at, '/setup/account')
    for (const input of page.container.querySelectorAll<HTMLInputElement>('input:not([list])')) await page.type(input, 'a made-up value')
    await page.press(page.button('Continue'))
    expect(page.title()).toBe('Where does your data come from?')
  })
})

describe('a browser that keeps nothing', () => {
  it('walks the whole wizard, with both picks', async () => {
    const no = () => { throw new Error('storage is off') }
    const get = vi.spyOn(sessionStorage, 'getItem').mockImplementation(no)
    const set = vi.spyOn(sessionStorage, 'setItem').mockImplementation(no)
    try {
      const page = await openSetup(server('sources'), '/setup/sources?google&phone', { origin: LAN })
      await page.press(page.button('Continue'))
      expect(page.container.querySelector('code')?.textContent).toBe('http://localhost:4235/setup/sources?google&phone')
      await page.press(page.button('Back'))
      expect([...page.container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map((box) => box.checked)).toEqual([true, true])
    } finally {
      get.mockRestore()
      set.mockRestore()
      savePicks({ google: false, phone: false })
    }
  })
})

describe('a server that does not answer', () => {
  it('says so, and tries again', async () => {
    const at = server('sources', { instead: { 'GET /api/setup/state': { refuse: 'down', status: 502, kind: 'transient' } } })
    const page = await openSetup(at, '/setup/sources')
    expect(page.text()).toContain('haelan did not answer. Check that the server is on, then try again.')
    at.instead = {}
    await page.press(page.button('Try again'))
    expect(page.title()).toBe('Where does your data come from?')
  })
})

describe('one frame around every screen', () => {
  it('keeps the brand and says the step with the title', async () => {
    savePicks({ google: true, phone: true })
    const page = await openSetup(server('google-client'), '/setup/google')
    expect(page.container.querySelector('.setup-brand')?.textContent).toBe('Hælan')
    expect(page.step()).toBe('Step 3 of 4')
    expect((await openSetup(server('done'), '/setup/done')).step()).toBeNull()
  })

  it('is in Dutch too', async () => {
    savePicks({ google: true, phone: true })
    const page = await openSetup(server('consent'), '/setup/google', { lng: 'nl', origin: HERE })
    expect(page.step()).toBe('Stap 3 van 4')
    expect(page.title()).toBe('Log in bij Google')
  })
})
