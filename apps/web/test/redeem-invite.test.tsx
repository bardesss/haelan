// @vitest-environment happy-dom
import { act } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { savePicks } from '../src/setup/picks.js'
import { HERE, LAN, openSetup, server } from './setupPage.js'

beforeEach(() => { sessionStorage.clear() })

const GET = 'GET /api/invite/made-up'
const POST = 'POST /api/invite/made-up'
const GONE = { refuse: 'this invite is no longer valid', status: 404, kind: 'not_found', code: 'no_such_invite' }
const ME = 'GET /api/auth/me'
const MAYBE = 'Your account may have been made already. Try signing in with the username and password you just chose. If that does not work, ask whoever runs this server for a new link.'
const OFF = 'haelan did not answer. Check that the server is on, then try again.'
type Page = Awaited<ReturnType<typeof openSetup>>
/** A finished server, and somebody without an account who opens the link. */
const invited = (over: Parameters<typeof server>[1] = {}) =>
  server('done', { signedIn: false, isAdmin: false, ...over, state: { googleClientConfigured: true, ...over.state } })
const opened = (at = invited(), options: Parameters<typeof openSetup>[2] = {}) => openSetup(at, '/invite/made-up', options)
const fields = (page: Page) => [...page.container.querySelectorAll('input')]
const join = async (page: Page, password = 'a good long password') => {
  await page.type(fields(page)[0]!, 'robin')
  await page.type(fields(page)[1]!, password)
  await page.press(page.button('Continue'))
}
/** Back in the browser, to the invite. */
const back = (page: Page) => {
  window.history.replaceState(null, '', '/invite/made-up')
  act(() => { window.dispatchEvent(new PopStateEvent('popstate')) })
  return page
}
const tick = async (page: Page, at: number) => { await page.press(page.container.querySelectorAll<HTMLElement>('input[type=checkbox]')[at]!) }

describe('an invite', () => {
  it('asks for a username and a password, and nothing else', async () => {
    const page = await opened()
    expect(page.title()).toBe('Welcome, Robin')
    expect(page.step()).toBe('Step 1')
    expect(page.text()).toContain('Make your own account. You only see your own data.')
    expect(fields(page).map((input) => input.type)).toEqual(['text', 'password'])
    expect((await opened(invited(), { lng: 'nl' })).title()).toBe('Welkom, Robin')
  })

  it('makes the account, and goes on to the choice', async () => {
    const page = await opened()
    await join(page)
    expect(page.writes()).toEqual([{ call: POST, body: { username: 'robin', password: 'a good long password' } }])
    expect(page.where()).toBe('/setup/sources')
    expect(page.title()).toBe('Where does your data come from?')
    expect(page.step()).toBe('Step 2')
    expect(document.activeElement?.textContent).toBe('Where does your data come from?')
  })

  it('leaves no way back to the used link', async () => {
    const page = await opened()
    const pushed = vi.spyOn(window.history, 'pushState')
    onTestFinished(() => { pushed.mockRestore() })
    await join(page)
    expect(page.where()).toBe('/setup/sources')
    expect(pushed).not.toHaveBeenCalled()
  })

  it('does not hand on what somebody else picked in this tab', async () => {
    savePicks({ google: true, phone: true })
    const page = await opened()
    await join(page)
    expect(fields(page).map((input) => input.checked)).toEqual([false, false])
  })

  it('makes one account for two presses', async () => {
    const page = await opened()
    await page.type(fields(page)[0]!, 'robin')
    await page.type(fields(page)[1]!, 'a good long password')
    const button = page.button('Continue')
    act(() => { button.click(); button.click() })
    await page.rest()
    expect(page.writes()).toHaveLength(1)
  })

  it('needs a username', async () => {
    const page = await opened()
    expect(page.button('Continue').disabled).toBe(true)
    await page.type(fields(page)[0]!, '  ')
    expect(page.button('Continue').disabled).toBe(true)
  })

  it('sends no password that is too short', async () => {
    const page = await opened()
    await join(page, '7 chars')
    expect(page.writes()).toEqual([])
    expect(page.alert()).toBe('At least 8 characters')
    expect(document.activeElement).toBe(fields(page)[1])
    await page.type(fields(page)[1]!, '8 chars!')
    expect(page.alert()).toBeNull()
  })

  it('says that the username is taken, and keeps what was typed', async () => {
    const at = invited({ instead: { [POST]: { refuse: 'username robin is already taken', code: 'username_taken' } } })
    const page = await opened(at)
    await join(page)
    expect(page.alert()).toBe('That username is taken. Pick another one.')
    expect(fields(page).map((input) => input.value)).toEqual(['robin', 'a good long password'])
    delete at.instead[POST]
    await page.press(page.button('Continue'))
    expect(page.where()).toBe('/setup/sources')
  })

  it('does not call another refusal a taken username', async () => {
    const at = invited({ instead: { [POST]: { refuse: 'password must be at least 8 characters', code: 'password_too_short' } } })
    const page = await opened(at)
    await join(page)
    expect(page.alert()).toBe('The password needs at least 8 characters.')
    at.instead[POST] = { refuse: 'a rule of a newer server' }
    await page.press(page.button('Continue'))
    expect(page.alert()).toBe('a rule of a newer server')
  })

  it('says one thing at a time', async () => {
    const page = await opened(invited({ instead: { [POST]: { refuse: 'username robin is already taken', code: 'username_taken' } } }))
    await join(page)
    await join(page, '7 chars')
    expect([...page.container.querySelectorAll('[role=alert]')].map((one) => one.textContent)).toEqual(['At least 8 characters'])
  })

  it('says that the server is off, and not that the name is taken', async () => {
    const page = await opened(invited({ instead: { [POST]: { refuse: 'bad gateway', status: 502, kind: 'transient' } } }))
    await join(page)
    expect(page.alert()).toBe(OFF)
  })
})

describe('an invite that cannot be used', () => {
  it('says so, and leads to the sign-in page', async () => {
    const page = await opened(invited({ instead: { [GET]: GONE } }))
    expect(page.title()).toBe('This link no longer works')
    expect(page.step()).toBeNull()
    expect(page.text()).toContain('It was used already, withdrawn, or too old. Ask whoever runs this server for a new one.')
    await page.press(page.link('I already have an account'))
    expect(page.title()).toBe('Sign in')
    expect(page.where()).toBe('/')
    expect(document.activeElement?.textContent).toBe('Sign in')
  })

  it('says the same when it stopped working while somebody was typing', async () => {
    const page = await opened(invited({ instead: { [POST]: GONE } }))
    await join(page)
    expect(page.title()).toBe('This link no longer works')
    expect(document.activeElement?.textContent).toBe('This link no longer works')
  })

  it.each([
    ['at first', { [GET]: GONE }],
    ['while somebody was typing', { [POST]: GONE }],
  ])('still says so on Back, when it had stopped working %s', async (_when, instead) => {
    const at = invited({ instead })
    const page = await opened(at)
    if (POST in instead) await join(page)
    await page.press(page.link('I already have an account'))
    let answer!: (given: unknown) => void
    at.instead[GET] = () => new Promise((done) => { answer = done })
    back(page)
    expect(page.title()).toBe('This link no longer works')
    answer?.(GONE)
    await page.rest()
    expect(page.title()).toBe('This link no longer works')
  })

  describe('while it is not known yet whether somebody is signed in', () => {
    const waiting = async (instead: Record<string, unknown>) => {
      let give!: (given: unknown) => void
      const at = invited({ instead: { ...instead, [ME]: () => new Promise((done) => { give = done }) } })
      const page = await opened(at, { settle: false })
      const beat = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((done) => { setTimeout(done, 0) }) })
      await beat()
      return { page, at, beat, answer: async (given: unknown) => { delete at.instead[ME]; give(given); await beat() } }
    }

    it('does not say that a link no longer works', async () => {
      const { page, answer } = await waiting({ [GET]: GONE })
      expect(page.text()).toBe('')
      await answer({ refuse: 'sign in required', status: 401, kind: 'unauthorized', code: 'no_session' })
      expect(page.title()).toBe('This link no longer works')
    })

    it('takes somebody signed in to the dashboard, without a word about the link', async () => {
      const { page, at, answer } = await waiting({ [GET]: GONE })
      expect(page.text()).toBe('')
      at.signedIn = true
      await answer({ personId: 'p-alex', displayName: 'Alex', username: 'alex', isAdmin: false, timezone: 'Europe/Amsterdam' })
      expect(page.where()).toBe('/')
      expect(page.text()).not.toContain('This link no longer works')
    })

    it('stays there while the session is read once more', async () => {
      const { page, at, beat, answer } = await waiting({ [GET]: GONE })
      await answer({ refuse: 'sign in required', status: 401, kind: 'unauthorized', code: 'no_session' })
      at.instead[ME] = () => new Promise(() => {})
      void page.client.refetchQueries({ queryKey: ['session'] })
      await beat()
      expect(page.title()).toBe('This link no longer works')
    })

    it('says so when the session cannot be read', async () => {
      const { page, answer } = await waiting({ [GET]: GONE })
      await answer({ refuse: 'broken', status: 500, kind: 'internal', code: 'internal_error' })
      expect(page.title()).toBe('This link no longer works')
    })

    it('shows a good invite at once', async () => {
      const { page } = await waiting({})
      expect(page.title()).toBe('Welcome, Robin')
    })
  })

  it.each([
    ['nothing answered', () => { throw new TypeError('no network') }],
    ['a proxy answered', { refuse: 'bad gateway', status: 502, code: null }],
    ['the server broke off', { refuse: 'something went wrong', status: 500, kind: 'internal', code: 'internal_error' }],
  ])('says that the account may be there, when at the first press %s', async (_how, lost) => {
    const at = invited({ instead: { [POST]: lost } })
    const page = await opened(at)
    await join(page)
    expect(page.alert()).not.toBeNull()
    at.instead[POST] = GONE
    at.instead[GET] = GONE
    await page.press(page.button('Continue'))
    expect(page.title()).toBe('This link no longer works')
    expect(page.text()).toContain(MAYBE)
    expect(page.text()).not.toContain('It was used already')
    await page.press(page.link('Sign in'))
    expect(page.where()).toBe('/')
    expect(page.title()).toBe('Sign in')
    back(page)
    await page.client.refetchQueries({ queryKey: ['invite'] })
    await page.rest()
    expect(page.text()).toContain(MAYBE)
  })

  it('still says so after a busy server in between', async () => {
    const at = invited({ instead: { [POST]: () => { throw new TypeError('no network') } } })
    const page = await opened(at)
    await join(page)
    at.instead[POST] = { refuse: 'the instance is busy', status: 503, kind: 'transient', code: 'database_busy' }
    await page.press(page.button('Continue'))
    at.instead[POST] = GONE
    await page.press(page.button('Continue'))
    expect(page.text()).toContain(MAYBE)
  })

  it('says so too when the link is read again before a second press', async () => {
    const at = invited({ instead: { [POST]: () => { throw new TypeError('no network') } } })
    const page = await opened(at)
    await join(page)
    at.instead[GET] = GONE
    await page.client.refetchQueries({ queryKey: ['invite'] })
    await page.rest()
    expect(page.text()).toContain(MAYBE)
  })

  it('does not say so when the server answered in between that the link was still good', async () => {
    const at = invited({ instead: { [POST]: () => { throw new TypeError('no network') } } })
    const page = await opened(at)
    await join(page)
    at.instead[POST] = { refuse: 'username robin is already taken', code: 'username_taken' }
    await page.press(page.button('Continue'))
    at.instead[POST] = GONE
    await page.press(page.button('Continue'))
    expect(page.text()).toContain('It was used already')
    expect(page.text()).not.toContain(MAYBE)
  })

  it.each([GET, POST])('says that the server is not set up yet, when %s is refused for that', async (call) => {
    const at = invited({ instead: { [call]: { refuse: 'setup is at the google-client step', status: 409, kind: 'setup_incomplete', code: 'setup_incomplete' } } })
    const page = await opened(at)
    if (call === POST) await join(page)
    expect(page.title()).toBe('This server is not ready yet')
    expect(page.text()).toContain('Whoever runs it has to finish setting it up first. Your link has not been used.')
    delete at.instead[call]
    await page.press(page.button('Try again'))
    expect(page.title()).toBe('Welcome, Robin')
  })

  it.each([
    ['off', () => { throw new TypeError('no network') }],
    ['broken', () => ({ refuse: 'internal', status: 500, kind: 'internal' })],
    ['behind a proxy that does not find it', () => ({ refuse: 'no upstream', status: 404, kind: 'not_found' })],
  ])('is not what it says of a server that is %s', async (_how, answer) => {
    const at = invited({ instead: { [GET]: answer } })
    const page = await opened(at)
    expect(page.text()).toContain(OFF)
    expect(page.text()).not.toContain('no longer works')
    delete at.instead[GET]
    await page.press(page.button('Try again'))
    expect(page.title()).toBe('Welcome, Robin')
  })
})

describe('what comes after an invite', () => {
  it('leads to the phone, and keeps that choice with the person', async () => {
    const at = invited({ stored: LAN })
    const page = await opened(at, { origin: LAN })
    await join(page)
    await tick(page, 1)
    await page.press(page.button('Continue'))
    expect(at.usesPhone).toBe(true)
    expect(page.title()).toBe('Connect your phone')
    await page.press(page.link('Do this later'))
    expect(page.where()).toBe('/setup/done')
  })

  it('leads to Google with the key of the household', async () => {
    const page = await opened()
    await join(page)
    await tick(page, 0)
    await page.press(page.button('Continue'))
    expect(page.title()).toBe('Sign in with Google')
    expect(page.link('Go to Google').getAttribute('href')).toBe('/oauth/start?from=setup')
  })

  it('has Google switched off while the household has no key', async () => {
    const page = await opened(invited({ state: { googleClientConfigured: false } }), { origin: HERE })
    await join(page)
    expect(page.container.querySelector<HTMLInputElement>('input[type=checkbox]')!.disabled).toBe(true)
    expect(page.text()).toContain('Not ready yet: whoever runs this server has to set up Google first.')
    expect(page.text()).not.toContain('you make a Google project')
  })
})
