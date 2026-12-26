// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act } from 'react'
import { navigate } from '../src/router.js'
import type { StatusConnection, StatusPanel } from '../src/data/useStatusPanel.js'
import { HOUR, answers, held, openSettings } from './settingsPage.js'

const ECG = 'https://www.googleapis.com/auth/googlehealth.ecg.readonly'
const IRN = 'https://www.googleapis.com/auth/googlehealth.irn.readonly'
const TWO = { dataTypes: ['electrocardiogram', 'irregular-rhythm-notification'], scopes: [ECG, IRN] }
const ONE = { dataTypes: ['electrocardiogram'], scopes: [ECG] }

const google = (over: Partial<StatusConnection> = {}): StatusConnection =>
  ({ kind: 'google', lastDeliveryAtMs: Date.now() - 12 * 60_000, problem: null, devices: [], failures: [], missingPermission: null, ...over })
const phone = (over: Partial<StatusConnection> = {}): StatusConnection =>
  ({ kind: 'phone', lastDeliveryAtMs: Date.now() - HOUR, problem: null, devices: [], ...over })
const status = (...connections: StatusConnection[]): StatusPanel => ({ connections, sync: null, problems: 0, hiddenDevices: 0 })
const server = (...connections: StatusConnection[]) => ({ ...answers(), 'GET /api/status': status(...connections) })
const HERE = { baseUrl: window.location.origin }
type Page = Awaited<ReturnType<typeof openSettings>>
const consent = (page: Page) => page.body('Google').querySelector('a[href="/oauth/start"]')

describe('the row Google', () => {
  const FAILS = google({ problem: 'sync_failed', failures: [{ dataType: 'steps', lastError: null, lastErrorAtMs: null }] })
  const values: [string, StatusConnection[], string, string, string | null][] = [
    ['connected', [google()], 'Connected · synced 12 minutes ago', 'Verbonden · 12 minuten geleden gesynchroniseerd', null],
    ['connected, first sync not over', [google({ lastDeliveryAtMs: null })], 'Connected', 'Verbonden', null],
    ['nothing at all', [], 'Not connected', 'Niet verbonden', null],
    ['only a phone', [phone()], 'Not connected', 'Niet verbonden', null],
    ['withdrawn', [google({ problem: 'revoked' })], 'Access withdrawn', 'Toegang ingetrokken', 'problem'],
    ['unreadable', [google({ problem: 'credentials_unreadable' })], 'Cannot read the saved sign-in', 'Kan de bewaarde aanmelding niet lezen', 'problem'],
    ['one missing', [google({ problem: 'missing_permission', missingPermission: ONE })], 'Permission missing for 1 kind', 'Toestemming ontbreekt voor 1 soort', 'problem'],
    ['two missing', [google({ problem: 'missing_permission', missingPermission: TWO })], 'Permission missing for 2 kinds', 'Toestemming ontbreekt voor 2 soorten', 'problem'],
    ['failing', [FAILS], 'Sync fails', 'Synchroniseren mislukt', 'problem'],
    ['failing and missing', [{ ...FAILS, missingPermission: TWO }], 'Permission missing for 2 kinds', 'Toestemming ontbreekt voor 2 soorten', 'problem'],
  ]
  it.each(values)('says how it stands: %s', async (_name, connections, english, dutch, tone) => {
    const page = await openSettings({ server: server(...connections) })
    expect(page.value('Google')).toBe(english)
    expect(page.tone('Google')).toBe(tone)
    expect(page.isOpen('Google')).toBe(false)
    expect((await openSettings({ server: server(...connections), lng: 'nl' })).value('Google')).toBe(dutch)
  })

  it.each([
    ['nothing', undefined, 'haelan cannot read your health data from Google until you connect.'],
    ['only a phone', phone(), 'haelan cannot read your health data from Google until you connect.'],
    ['a withdrawn access', google({ problem: 'revoked' }), 'haelan cannot read your health data from Google until you connect.'],
    ['a sign-in that cannot be read', google({ problem: 'credentials_unreadable' }), 'Once Google has been set up again, connect again.'],
  ])('offers to connect with %s', async (_name, connection, text) => {
    const page = await openSettings({ session: HERE, server: server(...(connection === undefined ? [] : [connection])) })
    await page.open('Google')
    expect(page.body('Google').textContent).toContain(text)
    expect(consent(page)!.textContent).toBe('Connect')
    expect(page.container.querySelector('.connect-warning')).toBeNull()
  })

  it('warns when Google cannot send this browser back', async () => {
    const page = await openSettings({ session: { baseUrl: 'http://elsewhere:4235' }, server: server() })
    await page.open('Google')
    expect(page.container.querySelector('.connect-warning')!.textContent).toContain('http://elsewhere:4235')
    const some = await openSettings({ session: { baseUrl: 'http://elsewhere:4235' }, server: server(google({ problem: 'missing_permission', missingPermission: ONE })) })
    await some.open('Google')
    expect(some.container.querySelector('.connect-warning')!.textContent).toContain('http://elsewhere:4235')
  })

  it('has one sentence and no button while all is well', async () => {
    const page = await openSettings({ server: server(google()) })
    await page.open('Google')
    expect(page.body('Google').textContent).toBe('Google is connected. Status in the menu says how syncing goes.')
    expect(page.body('Google').querySelector('a, button')).toBeNull()
  })

  it('points to the status panel when syncing fails, and to consent when a permission is missing too', async () => {
    const fails = await openSettings({ server: server(FAILS) })
    await fails.open('Google')
    expect(fails.body('Google').textContent).toContain('Status in the menu')
    expect(consent(fails)).toBeNull()
    const both = await openSettings({ server: server({ ...FAILS, missingPermission: TWO }) })
    await both.open('Google')
    expect(consent(both)!.textContent).toBe('Give permission')
  })

  // The status panel tells them to connect again under Settings, so the button has to be here.
  it('offers to connect again when it is the sign-in that Google refuses', async () => {
    const failures = [{ dataType: 'steps', lastError: '[auth] token refresh failed 401', lastErrorAtMs: null }]
    const page = await openSettings({ session: HERE, server: server(google({ problem: 'sync_failed', failures })) })
    expect(page.value('Google')).toBe('Sync fails')
    await page.open('Google')
    expect(page.body('Google').textContent).toContain('Status in the menu')
    expect(consent(page)!.textContent).toBe('Connect')
  })

  it('says the read failed, with Try again inside, and the other rows still work', async () => {
    const page = await openSettings({ server: { ...answers(), 'GET /api/status': { refuse: 'no', status: 500 } } })
    for (const row of ['Google', 'Android phone']) expect(page.value(row)).toBe('Could not load')
    expect(page.value('Sources')).toBe('None yet')
    await page.open('Google')
    expect(page.buttons('Google')).toEqual(['Try again'])
  })
})

describe('without a Google key on the server', () => {
  const REASON = 'Whoever runs this server has to set up Google first.'
  const without = (...connections: StatusConnection[]) => ({ ...server(...connections), 'GET /api/setup/state': { step: 'done', companionMode: true, googleClientConfigured: false, googleClientReplaceable: true } })
  const states: [string, StatusConnection[]][] = [['nothing connected', [phone()]], ['a sign-in that cannot be read', [google({ problem: 'credentials_unreadable' })]]]

  it.each(states)('leads an admin to setting it up: %s', async (_name, connections) => {
    const page = await openSettings({ session: { baseUrl: 'http://192.168.1.20:4235' }, server: without(...connections) })
    await page.open('Google')
    const [link] = page.body('Google').querySelectorAll('a')
    expect(link!.textContent).toBe('Set up Google')
    expect(link!.getAttribute('href')).toBe('/setup/google')
    expect(consent(page)).toBeNull()
    // The page behind the button deals with the address.
    expect(page.container.querySelector('.connect-warning')).toBeNull()
  })

  it.each(states)('tells a member who has to do it: %s', async (_name, connections) => {
    const page = await openSettings({ session: { isAdmin: false }, server: without(...connections) })
    await page.open('Google')
    expect(page.body('Google').textContent).toContain(REASON)
    expect(page.body('Google').querySelector('a, button')).toBeNull()
  })

  it('offers nothing before it knows', async () => {
    const read = held()
    const page = await openSettings({ session: HERE, server: { ...without(), 'GET /api/setup/state': read.answer }, settle: false })
    await page.open('Google')
    expect(page.body('Google').querySelector('a, button')).toBeNull()
    expect(page.body('Google').textContent).not.toContain(REASON)
    read.give({ step: 'done', companionMode: false, googleClientConfigured: true, googleClientReplaceable: true })
    await page.beat()
    expect(consent(page)!.textContent).toBe('Connect')
  })

  it('can ask again when that could not be read', async () => {
    const asked: Record<string, unknown> = { ...without(), 'GET /api/setup/state': { refuse: 'no', status: 500, kind: 'internal' } }
    const page = await openSettings({ session: HERE, server: asked, settle: false })
    await page.open('Google')
    expect(consent(page)).toBeNull()
    expect(page.buttons('Google')).toEqual(['Try again'])
    // Still there while it asks, so that the focus has somewhere to be.
    const read = held()
    asked['GET /api/setup/state'] = read.answer
    await page.press(page.button('Try again', page.body('Google')))
    expect(page.buttons('Google')).toEqual(['Try again'])
    read.give({ step: 'done', companionMode: false, googleClientConfigured: true, googleClientReplaceable: true })
    await page.beat()
    expect(consent(page)!.textContent).toBe('Connect')
  })
})

describe('a missing permission', () => {
  const missing = google({ problem: 'missing_permission', missingPermission: TWO })

  it('names the kinds and says what Google will ask', async () => {
    const page = await openSettings({ session: { ...HERE, isAdmin: false }, server: server(missing) })
    await page.open('Google')
    expect([...page.body('Google').querySelectorAll('.permission-types li')].map((li) => li.textContent)).toEqual(['ECG', 'Irregular rhythm notification'])
    expect(page.body('Google').querySelectorAll('.permission-steps li')).toHaveLength(3)
    expect(page.body('Google').querySelector('[data-copy-for]')).toBeNull()
    expect(page.body('Google').textContent).toContain('ask whoever set up haelan')
  })

  it('gives an admin the console steps with every scope to copy', async () => {
    const page = await openSettings({ session: HERE, server: server(missing) })
    await page.open('Google')
    expect(page.body('Google').querySelector('a[href="https://console.cloud.google.com/auth/scopes"]')).not.toBeNull()
    expect(page.body('Google').querySelector('[data-copy-for]')!.getAttribute('data-copy-for')).toBe(`${ECG}\n${IRN}`)
  })

  it('turns those kinds off without turning another one on, and puts the focus back on the row', async () => {
    let now = status(missing)
    const TYPES = 'api/v1/p/p-alex/data-types'
    const page = await openSettings({
      session: HERE,
      server: {
        ...answers(),
        'GET /api/status': () => now,
        [`GET /${TYPES}`]: { items: [{ id: 'steps', tier: 'daily', excluded: true }, { id: 'electrocardiogram', tier: 'daily', excluded: false }, { id: 'irregular-rhythm-notification', tier: 'daily', excluded: false }] },
        [`PUT /${TYPES}`]: () => { now = status(google()); return { excluded: [] } },
      },
    })
    await page.open('Google')
    const skip = page.button("Don't sync these")
    skip.focus()
    await page.press(skip)
    expect(page.writes()).toEqual([{ call: `PUT /${TYPES}`, body: { excluded: ['steps', 'electrocardiogram', 'irregular-rhythm-notification'] } }])
    expect(page.value('Google')).toBe('Connected · synced 12 minutes ago')
    expect(document.activeElement).toBe(page.head('Google'))
  })
})

it('says out loud that those kinds could not be turned off', async () => {
  const page = await openSettings({
    session: HERE,
    server: { ...server(google({ problem: 'missing_permission', missingPermission: ONE })), 'PUT /api/v1/p/p-alex/data-types': { refuse: 'no' } },
  })
  await page.open('Google')
  await page.press(page.button("Don't sync these"))
  expect(page.body('Google').querySelector('[role=alert]')).not.toBeNull()
})

describe('arriving at a row', () => {
  let into: string[]
  beforeEach(() => {
    into = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { into.push(this.id) })
  })
  afterEach(() => { vi.restoreAllMocks() })
  const BACK = '/settings?google=connected#google'

  it.each([
    ['everything granted', google(), 'Google is connected, with permission for everything you sync.'],
    ['a permission still missing', google({ problem: 'missing_permission', missingPermission: ONE }), 'Google is connected, but some permissions were not given.'],
    ['an older sync that failed', google({ problem: 'sync_failed' }), 'Google is connected, with permission for everything you sync.'],
  ])('back from Google with %s: the row is open, in view and says so', async (_name, connection, text) => {
    for (const isAdmin of [true, false]) {
      into = []
      const page = await openSettings({ at: BACK, session: { ...HERE, isAdmin }, server: server(connection) })
      expect(page.isOpen('Google')).toBe(true)
      expect(into).toEqual(['google'])
      expect(page.body('Google').querySelector('[role=status]')!.textContent).toBe(text)
    }
  })

  // The failure stays in the status until that kind has synced again.
  it('does not ask somebody who just connected again to do it once more', async () => {
    const failures = [{ dataType: 'steps', lastError: '[auth] token refresh failed 401', lastErrorAtMs: null }]
    const page = await openSettings({ at: BACK, session: HERE, server: server(google({ problem: 'sync_failed', failures })) })
    expect(page.body('Google').textContent).toBe('Google is connected, with permission for everything you sync.')
    expect(consent(page)).toBeNull()
  })

  it('does not say it is connected when it is not', async () => {
    const page = await openSettings({ at: BACK, session: HERE, server: server(google({ problem: 'revoked' })) })
    expect(page.isOpen('Google')).toBe(true)
    expect(page.body('Google').textContent).not.toContain('Google is connected')
    expect(consent(page)).not.toBeNull()
  })

  it('waits for the status before it scrolls, on a first visit', async () => {
    const read = held()
    const page = await openSettings({ at: BACK, server: { ...answers(), 'GET /api/status': read.answer }, settle: false })
    expect(page.isOpen('Google')).toBe(true)
    expect(into).toEqual([])
    read.give(status(google()))
    await page.beat()
    expect(into).toEqual(['google'])
  })

  it.each([['#google', 'Google'], ['#birthday', 'Birthday and sex'], ['#phone', 'Android phone'], ['#timezone', 'Time zone'], ['#sleep', 'Sleep target'], ['#profile', 'Name and sign-in'], ['#password', 'Password']])(
    'opens %s on arrival, and again for a link pressed while already here', async (hash, row) => {
      const page = await openSettings({ at: `/settings${hash}` })
      expect(page.isOpen(row)).toBe(true)
      await page.open(row)
      expect(page.isOpen(row)).toBe(false)
      act(() => { navigate(`/settings${hash}`) })
      await page.beat()
      expect(page.isOpen(row)).toBe(true)
      expect(into).toEqual([hash.slice(1), hash.slice(1)])
    })
})

describe('the row Android phone', () => {
  it.each([
    ['in use', [phone()], 'Last sent 1 hour ago', 'Stuurde 1 uur geleden', null],
    ['quiet', [phone({ problem: 'phone_quiet', lastDeliveryAtMs: Date.now() - 50 * HOUR })], 'Last sent 2 days ago', 'Stuurde eergisteren', 'problem'],
    ['not used', [google()], 'Not used', 'Niet in gebruik', null],
  ])('says how it stands: %s', async (_name, connections, english, dutch, tone) => {
    const page = await openSettings({ server: server(...connections) })
    expect(page.value('Android phone')).toBe(english)
    expect(page.tone('Android phone')).toBe(tone)
    expect((await openSettings({ server: server(...connections), lng: 'nl' })).value('Android-telefoon')).toBe(dutch)
  })

  it('has the four steps with this address, for everyone and with a phone in use', async () => {
    for (const isAdmin of [true, false]) {
      const page = await openSettings({ session: { isAdmin }, server: server(phone()) })
      await page.open('Android phone')
      expect(page.body('Android phone').querySelectorAll('ol > li')).toHaveLength(4)
      expect(page.body('Android phone').querySelector('code')!.textContent).toBe('https://haelan.example.com')
      expect(page.body('Android phone').querySelector('a')!.textContent).toBe('Get it with Obtainium')
      expect(page.body('Android phone').textContent).toContain('Sign in as alex, with the password you use here.')
    }
  })

  it('gives the address haelan is open at when localhost is stored', async () => {
    const page = await openSettings({ session: { baseUrl: 'http://localhost:4235' }, server: server() })
    const bar = vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, origin: 'http://192.168.1.20:4235' })
    onTestFinished(() => { bar.mockRestore() })
    await page.open('Android phone')
    expect(page.body('Android phone').querySelector('code')!.textContent).toBe('http://192.168.1.20:4235')
  })

  it('never sends a phone to localhost', async () => {
    const page = await openSettings({ session: { baseUrl: 'http://localhost:4235' }, server: server() })
    await page.open('Android phone')
    // This page is itself open at localhost, so there is no address to give.
    expect(page.body('Android phone').querySelector('code')).toBeNull()
    expect(page.body('Android phone').textContent).toContain('Enter the address of this server. Not localhost')
  })
})
