// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { savePicks } from '../src/setup/picks.js'
import { googleView, inWizard } from '../src/setup/googleView.js'
import { DOMAIN, HERE, LAN, SCOPES, openSetup, server } from './setupPage.js'

beforeEach(() => { sessionStorage.clear() })

type Page = Awaited<ReturnType<typeof openSetup>>
const heads = (page: Page) => [...page.container.querySelectorAll<HTMLElement>('.setting-row-head')]
const opened = (page: Page) => heads(page).filter((head) => head.getAttribute('aria-expanded') === 'true').map((head) => head.querySelector('.setting-row-name')!.textContent)
const values = (page: Page) => heads(page).map((head) => head.querySelector('.setting-row-value')!.textContent)
const shown = (page: Page, what: string) => [...page.container.querySelectorAll<HTMLElement>(what)].filter((one) => one.closest('[hidden]') === null)
const fill = async (page: Page) => {
  const [id, secret] = shown(page, 'input') as HTMLInputElement[]
  await page.type(id!, 'made-up.apps.googleusercontent.com')
  await page.type(secret!, 'made-up-secret')
}
const finished = (over: Parameters<typeof server>[1] = {}) => server('done', { ...over, state: { googleClientConfigured: true, ...over.state } })

describe('which page of Google', () => {
  it.each([
    [{ configured: false, isAdmin: true, hereAccepted: true, storedAccepted: false }, 'console'],
    [{ configured: false, isAdmin: true, hereAccepted: false, storedAccepted: true }, 'address'],
    [{ configured: false, isAdmin: false, hereAccepted: true, storedAccepted: true }, 'notReady'],
    [{ configured: true, isAdmin: false, hereAccepted: false, storedAccepted: true }, 'signIn'],
    // Issue 735: a key is stored, and the address is one Google refuses.
    [{ configured: true, isAdmin: true, hereAccepted: false, storedAccepted: false }, 'address'],
    [{ configured: true, isAdmin: true, hereAccepted: true, storedAccepted: false }, 'signIn'],
    [{ configured: true, isAdmin: false, hereAccepted: true, storedAccepted: false }, 'notReady'],
  ])('%o', (given, view) => { expect(googleView(given)).toBe(view) })

  it('is the wizard until setup is done, and after that when the address says so', () => {
    expect(inWizard('consent', new URLSearchParams())).toBe(true)
    expect(inWizard('done', new URLSearchParams('from=setup'))).toBe(true)
    expect(inWizard('done', new URLSearchParams())).toBe(false)
  })

  it('never offers a sign-in that Google is certain to refuse', async () => {
    const page = await openSetup(finished({ stored: LAN }), '/setup/google', { origin: LAN })
    expect(page.title()).toBe('Google needs another address')
    expect(page.container.innerHTML).not.toContain('/oauth/start')
    expect(page.container.querySelector('code')?.textContent).toBe('http://localhost:4235/setup/google')
    expect(page.controls()).toEqual(['Copy', 'How it works', 'Back to Settings'])
    expect(page.step()).toBeNull()
  })

  it('tells a member that there is no key yet', async () => {
    const page = await openSetup(server('done', { isAdmin: false }), '/setup/google?from=setup')
    expect(page.text()).toContain('Not ready yet: whoever runs this server has to set up Google first.')
    await page.press(page.button('Back'))
    expect(page.where()).toBe('/setup/sources')
  })
})

describe('the steps at Google', () => {
  it('opens one at a time, and goes on to the next', async () => {
    const page = await openSetup(server('google-client'), '/setup/google')
    expect(opened(page)).toEqual(['Create a project'])
    expect(page.link('Open this page at Google').href).toBe('https://console.cloud.google.com/projectcreate')
    await page.press(page.button('Done, next step'))
    expect(opened(page)).toEqual(['Turn on the Google Health API'])
    expect(document.activeElement).toBe(heads(page)[1])
    expect(values(page)).toEqual(['Done', '', '', '', '', ''])
    await page.press(heads(page)[4]!)
    expect(opened(page)).toEqual(['Publish the app'])
    await page.press(heads(page)[4]!)
    expect(opened(page)).toEqual([])
  })

  it('knows after a reload which were done', async () => {
    const page = await openSetup(server('google-client'), '/setup/google')
    await page.press(page.button('Done, next step'))
    await page.press(page.button('Done, next step'))
    const again = await openSetup(server('google-client'), '/setup/google')
    expect(opened(again)).toEqual(['Describe the app'])
    expect(values(again)).toEqual(['Done', 'Done', '', '', '', ''])
  })

  it('counts and copies the permissions the server asks for', async () => {
    const page = await openSetup(server('google-client'), '/setup/google')
    await page.press(heads(page)[3]!)
    expect(opened(page)).toEqual(['Allow 8 kinds of access'])
    expect(shown(page, '[data-copy-for]')[0]!.dataset.copyFor).toBe(SCOPES.join('\n'))
  })

  it('stores the key with the address in use, whatever was stored before', async () => {
    const page = await openSetup(server('google-client', { stored: DOMAIN }), '/setup/google')
    await page.press(heads(page)[5]!)
    expect(shown(page, 'code').map((code) => code.textContent)).toEqual([`${HERE}/oauth/callback`])
    await fill(page)
    await page.press(page.button('Save'))
    expect(page.writes()).toEqual([{ call: 'POST /api/setup/google-client', body: {
      clientId: 'made-up.apps.googleusercontent.com', clientSecret: 'made-up-secret', baseUrl: HERE,
    } }])
    expect(page.title()).toBe('Sign in with Google')
    expect(document.activeElement?.textContent).toBe('Sign in with Google')
  })

  it('keeps what was typed when the server refuses it', async () => {
    const page = await openSetup(server('google-client', { instead: { 'POST /api/setup/google-client': { refuse: 'that is not a client ID' } } }), '/setup/google')
    await page.press(heads(page)[5]!)
    await page.press(page.button('Save'))
    expect(page.writes()).toEqual([])
    await fill(page)
    await page.press(page.button('Save'))
    expect(page.alert()).toBe('that is not a client ID')
    expect((shown(page, 'input') as HTMLInputElement[]).map((input) => input.value)).toEqual(['made-up.apps.googleusercontent.com', 'made-up-secret'])
  })

  it('says so when the list of permissions does not load', async () => {
    const at = server('google-client', { instead: { 'GET /api/setup/scopes': { refuse: 'down', status: 500, kind: 'internal' } } })
    const page = await openSetup(at, '/setup/google')
    expect(page.alert()).toContain('haelan did not answer.')
    at.instead = {}
    await page.press(page.button('Try again'))
    expect(heads(page)).toHaveLength(6)
  })
})

describe('signing in with Google', () => {
  it.each([
    ['the wizard', server('consent'), '/setup/google', '/oauth/start?from=setup', 'Do this later'],
    ['the wizard on a finished server', finished(), '/setup/google?from=setup', '/oauth/start?from=setup', 'Do this later'],
    ['Settings', finished(), '/setup/google', '/oauth/start', 'Back to Settings'],
  ])('from %s', async (_from, at, path, href, other) => {
    const page = await openSetup(at, path)
    expect(page.link('Go to Google').getAttribute('href')).toBe(href)
    expect(page.controls()).toContain(other)
  })

  it('goes back to the row in Settings', async () => {
    const page = await openSetup(finished(), '/setup/google')
    expect(page.link('Back to Settings').getAttribute('href')).toBe('/settings#google')
  })

  it.each([[true, '/setup/phone'], [false, '/setup/done']])('left for later, with the phone picked: %s', async (usesPhone, next) => {
    const page = await openSetup(server('consent', { usesPhone }), '/setup/google')
    await page.press(page.button('Do this later'))
    expect(page.writes()).toEqual([{ call: 'POST /api/setup/finish', body: {} }])
    expect(page.where()).toBe(next)
  })

  it('left for later on a finished server only goes on', async () => {
    const page = await openSetup(finished({ usesPhone: true }), '/setup/google?from=setup')
    await page.press(page.button('Do this later'))
    expect(page.writes()).toEqual([])
    expect(page.where()).toBe('/setup/phone')
  })

  it('left for later after another tab finished setup', async () => {
    const at = server('consent')
    const page = await openSetup(at, '/setup/google')
    at.state = { ...at.state, step: 'done' }
    await page.press(page.button('Do this later'))
    expect(page.where()).toBe('/setup/done')
  })

  it('gives a member no button that only an admin may press', async () => {
    const page = await openSetup(server('consent', { isAdmin: false }), '/setup/google')
    expect(page.controls()).toEqual(['Go to Google'])
  })
})

describe('signing in with Google from another address than the stored one', () => {
  it('leads to the stored one', async () => {
    const page = await openSetup(server('consent', { stored: DOMAIN, isAdmin: false }), '/setup/google')
    expect(page.text()).toContain(`Google will send you back to ${DOMAIN}`)
    expect(page.container.innerHTML).not.toContain('/oauth/start')
    expect(page.link(DOMAIN).getAttribute('href')).toBe(`${DOMAIN}/setup/google?from=setup`)
    expect(page.controls()).not.toContain('Use this address instead')
  })

  it.each([
    ['during setup', server('consent', { stored: DOMAIN }), '/setup/google', 'POST /api/setup/address', '/oauth/start?from=setup'],
    ['on a finished server', finished({ stored: DOMAIN }), '/setup/google', 'PUT /api/settings/instance-url', '/oauth/start'],
  ])('an admin can take the one in use instead, %s', async (_when, at, path, call, href) => {
    const page = await openSetup(at, path)
    await page.press(page.button('Use this address instead'))
    expect(page.writes()).toEqual([{ call, body: { baseUrl: HERE } }])
    expect(page.text()).toContain('First add its redirect address at Google:')
    expect(page.container.querySelector('code')?.textContent).toBe(`${HERE}/oauth/callback`)
    expect(page.link('Go to Google').getAttribute('href')).toBe(href)
  })

  it('does not lead to a stored one that Google refuses', async () => {
    const page = await openSetup(finished({ stored: LAN }), '/setup/google')
    expect(page.text()).toContain(`Google does not accept ${LAN}, the address this server has now.`)
    expect(page.controls()).toEqual(['Use this address instead', 'Back to Settings'])
  })
})

describe('after Google said no', () => {
  it.each([
    ['access_denied', 'You did not give permission at Google, so nothing was connected.'],
    ['bad_state', 'That link to Google expired or was already used. Connect Google again.'],
    ['wrong_person', 'Google sent back a consent that someone else in this household started. Sign in as yourself and connect Google again.'],
  ])('%s has its own words', async (code, words) => {
    const page = await openSetup(server('consent'), `/setup/google?error=${code}`)
    expect(page.alert()).toBe(words)
    expect(page.link('Try again').getAttribute('href')).toBe('/oauth/start?from=setup')
    expect(page.sent.map(({ call }) => call)).not.toContain('GET /api/setup/last-error')
  })

  it('no_session names the address in use', async () => {
    expect((await openSetup(finished(), '/setup/google?error=no_session')).alert()).toContain(`Open haelan at ${HERE}, sign in there`)
  })

  it('reads any other reason from the server, on a finished one too', async () => {
    const lastError = { code: 'redirect_uri_mismatch', message: 'Add this address at Google.' }
    const page = await openSetup(finished({ lastError }), '/setup/google?error=redirect_uri_mismatch&from=setup')
    expect(page.alert()).toBe('Add this address at Google.')
    expect(page.link('Try again').getAttribute('href')).toBe('/oauth/start?from=setup')
    expect((await openSetup(finished({ lastError }), '/setup/google?error=redirect_uri_mismatch')).link('Try again').getAttribute('href')).toBe('/oauth/start')
  })

  it('leaves the reason behind once there is another key', async () => {
    const page = await openSetup(server('consent'), '/setup/google?error=bad_state')
    await page.press(page.button('Use another key'))
    expect(page.title()).toBe('Connect Google')
    expect(opened(page)).toEqual(['Make the key'])
    await fill(page)
    await page.press(page.button('Save'))
    expect(page.title()).toBe('Sign in with Google')
    expect(page.alert()).toBeNull()
    expect(page.where()).toBe('/setup/google')
  })
})

describe('a wizard whose server says done halfway', () => {
  // A backup put back without its instance.key: the old sign-ins and the date setup ended are still there.
  it('stays the wizard after the key is stored', async () => {
    const at = server('google-client')
    at.instead['POST /api/setup/google-client'] = () => { at.state = { ...at.state, step: 'done', googleClientConfigured: true }; return { step: 'done' } }
    savePicks({ google: true, phone: true })
    const page = await openSetup(at, '/setup/google')
    for (let i = 0; i < 5; i += 1) await page.press(page.button('Done, next step'))
    await fill(page)
    await page.press(page.button('Save'))
    expect(page.title()).toBe('Sign in with Google')
    expect(page.step()).toBe('Step 3 of 4')
    expect(page.link('Go to Google').getAttribute('href')).toBe('/oauth/start?from=setup')
    expect(page.controls()).not.toContain('Back to Settings')
  })
})

describe('another key', () => {
  it.each([
    ['an admin while it can be replaced', { state: { googleClientReplaceable: true } }, HERE, true],
    ['no admin once somebody is connected', {}, HERE, false],
    ['no member', { state: { googleClientReplaceable: true }, isAdmin: false }, HERE, false],
    ['nobody at an address Google refuses', { state: { googleClientReplaceable: true }, stored: DOMAIN }, LAN, false],
  ])('is for %s', async (_who, over, origin, offered) => {
    const page = await openSetup(finished({ ...over, state: { googleClientReplaceable: false, ...(over as { state?: object }).state } }), '/setup/google', { origin })
    expect(page.title()).toBe('Sign in with Google')
    expect(page.controls().includes('Use another key')).toBe(offered)
  })

  it('goes back to signing in', async () => {
    savePicks({ google: true, phone: false })
    const page = await openSetup(server('consent'), '/setup/google')
    await page.press(page.button('Use another key'))
    await page.press(page.button('Back'))
    expect(page.title()).toBe('Sign in with Google')
  })
})
