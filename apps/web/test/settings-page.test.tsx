// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { navigate } from '../src/router.js'
import { placeOfOldTab } from '../src/pages/Settings.js'
import { APP_VERSION, updateState } from '../src/pages/settings/project.js'
import { answers, held, member, openSettings, yourData } from './settingsPage.js'

const MEMBER = { personId: 'p-robin', displayName: 'Robin', username: 'robin', isAdmin: false }
const out = { 'GET /api/settings/update': { enabled: true, latest: '99.0.0', checkedAtMs: 1, reachable: true } }

afterEach(() => { vi.restoreAllMocks() })
const arrivals = (): string[] => {
  const seen: string[] = []
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { seen.push(this.id) })
  return seen
}

describe('the settings page', () => {
  it('shows an admin every card, and says so under the title', async () => {
    const page = await openSettings()
    expect(page.container.querySelector('.dash-date')!.textContent).toBe('Alex · admin')
    expect(page.cards()).toEqual(['You', 'Your data', 'Household', 'This server'])
    expect(page.names('server')).toEqual(['Address', 'Backups', 'Storage', 'Updates', 'Map under routes', 'History'])
    expect((await openSettings({ lng: 'nl' })).cards()).toEqual(['Jij', 'Je gegevens', 'Huishouden', 'Deze server'])
  })

  it('leads to Account until those settings are here too', async () => {
    const page = await openSettings()
    expect(page.value('Account')).toBe('Alex · alex')
    expect(page.head('Account').getAttribute('href')).toBe('/account')
  })

  it('shows a member no admin card, and asks no admin route', async () => {
    const own = yourData(MEMBER.personId)
    const page = await openSettings({ session: MEMBER, server: { ...answers(), ...own } })
    expect(page.container.querySelector('.dash-date')!.textContent).toBe('Robin')
    expect(page.cards()).toEqual(['You', 'Your data'])
    expect(page.sent.map(({ call }) => call).sort()).toEqual(['GET /api/settings/update', ...Object.keys(own)].sort())
  })

  it('puts Your data under You for an admin, and beside it for a member', async () => {
    const columns = (page: Awaited<ReturnType<typeof openSettings>>) =>
      [...page.container.querySelectorAll('.settings-columns > div')].map((column) => [...column.querySelectorAll('.card > .label')].map((one) => one.textContent))
    expect(columns(await openSettings())).toEqual([['You', 'Your data'], ['Household', 'This server']])
    expect(columns(await openSettings({ session: MEMBER, server: { ...answers(), ...yourData(MEMBER.personId) } }))).toEqual([['You'], ['Your data']])
  })

  it('has every card and row name while the reads are still open, with the values empty', async () => {
    const server = answers()
    for (const call of Object.keys(server)) server[call] = held().answer
    const page = await openSettings({ server, settle: false })
    expect(page.cards()).toEqual(['You', 'Your data', 'Household', 'This server'])
    expect(page.names('server')).toHaveLength(6)
    expect(page.value('Backups')).toBe('\u00a0')
  })
})

describe('the last line', () => {
  const words = (page: Awaited<ReturnType<typeof openSettings>>) => [...page.container.querySelector('#about')!.children].map((one) => one.textContent)

  it('names the version of the release and links to the project', async () => {
    const root = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../package.json'), 'utf8')) as { version: string }
    expect(APP_VERSION).toBe(root.version)
    const page = await openSettings()
    expect(words(page)).toEqual([`Version ${APP_VERSION}`, 'Documentation', 'Changelog', 'Report a problem'])
    for (const link of page.container.querySelectorAll('#about a')) {
      expect(link.getAttribute('href')).toMatch(/^https:\/\/github\.com\/bardesss\/haelan/)
      expect(link.getAttribute('rel')).toBe('noreferrer')
    }
  })

  it('tells a member about an update, and an admin only on the row', async () => {
    const server = { ...answers(), ...out }
    expect(words(await openSettings({ server, session: MEMBER }))[1]).toBe('99.0.0 is out')
    expect(words(await openSettings({ server }))).toHaveLength(4)
  })

  it('does not call an older or equal release an update', () => {
    const asked = { enabled: true, reachable: true }
    expect(updateState({ ...asked, latest: '1.9.0' }, '1.10.0')).toBe('current')
    expect(updateState({ ...asked, latest: '1.10.0' }, '1.10.0')).toBe('current')
    expect(updateState({ ...asked, latest: '1.10.1' }, '1.10.0')).toBe('available')
  })
})

describe('an address from when the page had tabs', () => {
  const cases: [string, string, string][] = [
    ['/settings?tab=members', '/settings#household', '/settings'],
    ['/settings?tab=instance', '/settings#server', '/settings'],
    ['/settings?tab=info', '/settings#about', '/settings#about'],
    ['/settings?tab=nonsense', '/settings', '/settings'],
    ['/settings?tab=members&x=1', '/settings?x=1#household', '/settings?x=1'],
    ['/settings?tab=members#backups', '/settings#backups', '/settings#backups'],
  ]
  for (const [old, admin, memberPlace] of cases) {
    it(`${old} is replaced`, async () => {
      arrivals()
      const length = window.history.length
      for (const [session, place] of [[{}, admin], [MEMBER, memberPlace]] as const) {
        await openSettings({ at: old, session })
        expect(window.location.pathname + window.location.search + window.location.hash).toBe(place)
      }
      expect(window.history.length).toBe(length)
    })
  }

  it('leaves an address without a tab alone', () => {
    expect(placeOfOldTab('/settings?x=1', '#backups', true)).toBeNull()
  })

  it('goes to its card, once the card above it has its people', async () => {
    const seen = arrivals()
    const list = held()
    const page = await openSettings({ at: '/settings?tab=instance', server: { ...answers(), 'GET /api/members': list.answer }, settle: false })
    expect(seen).toEqual([])
    list.give({ items: [member({ displayName: 'Alex', isAdmin: true })] })
    await page.beat()
    expect(seen).toEqual(['server'])
  })
})

describe('arriving at a row', () => {
  it('opens it and brings it into view, on a cold load and while already there', async () => {
    const seen = arrivals()
    const server = answers()
    server['GET /api/members'] = { items: [member({ displayName: 'Alex', isAdmin: true }), member({ displayName: 'Robin' })] }
    const page = await openSettings({ server, at: '/settings#backups' })
    expect(page.isOpen('Backups')).toBe(true)
    expect(seen).toEqual(['backups'])
    act(() => { navigate('/settings#address') })
    expect(page.isOpen('Address')).toBe(true)
    expect(seen).toEqual(['backups', 'address'])
  })
})
