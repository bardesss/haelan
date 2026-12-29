// @vitest-environment happy-dom
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { answers, held, openSettings } from './settingsPage.js'
import { SLEEP_TARGET_MINUTES_RANGE } from '@haelan/core/metrics'
import type { Session } from '../src/auth/session.js'

/** PUT /api/profile as the server does it: stores what was sent and answers all of it. */
function profileServer(over: Partial<Session> = {}) {
  const stored: Record<string, unknown> = {
    displayName: 'Alex', username: 'alex', timezone: 'Europe/Amsterdam', birthDate: null, sex: null,
    sleepTargetMinutes: 480, sleepUseBaseline: true, quickLogEnabled: true, followPhoneZone: true, ...over,
  }
  const me = () => ({
    personId: 'p-alex', isAdmin: true, effectiveTimezone: stored.timezone, currentTimezone: null,
    connected: true, credentialsUnreadable: false, baseUrl: 'https://haelan.example.com', ...over, ...stored,
  })
  return {
    ...answers(),
    'GET /api/auth/me': me,
    'PUT /api/profile': (body: Record<string, unknown> | undefined) => {
      const rebuildPending = body?.timezone !== undefined && body.timezone !== stored.timezone
      Object.assign(stored, body)
      if (typeof body?.username === 'string') stored.username = body.username.toLowerCase()
      return { ...stored, rebuildPending }
    },
  }
}

type Page = Awaited<ReturnType<typeof openSettings>>
const field = (page: Page, row: string, label: string): HTMLInputElement => {
  const found = [...page.body(row).querySelectorAll('label')].find((one) => one.querySelector('.label')?.textContent === label)
  if (found === undefined) throw new Error(`no field ${label}`)
  return found.querySelector('input, select')!
}
const save = (page: Page, row: string, label = 'Save') => page.press(page.button(label, page.body(row)))
const pick = async (page: Page, select: HTMLElement, value: string) => {
  act(() => {
    (select as HTMLSelectElement).value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.beat()
}
const PROFILE = 'Name and sign-in'

describe('the card You', () => {
  it.each([
    ['en', [PROFILE, 'Password', 'Birthday and sex', 'Time zone', 'Sleep target', 'Log button']],
    ['nl', ['Naam en inloggen', 'Wachtwoord', 'Geboortedatum en geslacht', 'Tijdzone', 'Slaapdoel', 'Knop Loggen']],
  ])('has its rows in order, in %s, for an admin and a member', async (lng, rows) => {
    for (const isAdmin of [true, false]) {
      const page = await openSettings({ lng, session: { isAdmin } })
      expect(page.names('you')).toEqual(rows)
    }
  })

  const values: [string, string, Partial<Session>, string, string][] = [
    [PROFILE, 'Naam en inloggen', {}, 'Alex · alex', 'Alex · alex'],
    ['Password', 'Wachtwoord', {}, 'Change it', 'Wijzigen'],
    ['Birthday and sex', 'Geboortedatum en geslacht', {}, 'Not set · needed for body age', 'Niet ingevuld · nodig voor lichaamsleeftijd'],
    ['Birthday and sex', 'Geboortedatum en geslacht', { birthDate: '1984-04-12', sex: 'male' }, 'Apr 12, 1984 · male', '12 apr 1984 · man'],
    ['Birthday and sex', 'Geboortedatum en geslacht', { birthDate: '1984-04-12' }, 'Apr 12, 1984', '12 apr 1984'],
    ['Birthday and sex', 'Geboortedatum en geslacht', { sex: 'female' }, 'Female', 'Vrouw'],
    ['Time zone', 'Tijdzone', { followPhoneZone: false }, 'Europe/Amsterdam', 'Europe/Amsterdam'],
    ['Time zone', 'Tijdzone', {}, 'Europe/Amsterdam · follows your phone', 'Europe/Amsterdam · volgt je telefoon'],
    ['Time zone', 'Tijdzone', { currentTimezone: 'Europe/Amsterdam' }, 'Europe/Amsterdam · follows your phone', 'Europe/Amsterdam · volgt je telefoon'],
    ['Time zone', 'Tijdzone', { currentTimezone: 'Asia/Tokyo' }, 'Now Asia/Tokyo, from your phone', 'Nu Asia/Tokyo, van je telefoon'],
    ['Time zone', 'Tijdzone', { currentTimezone: 'Asia/Tokyo', followPhoneZone: false }, 'Europe/Amsterdam', 'Europe/Amsterdam'],
    ['Sleep target', 'Slaapdoel', {}, 'Your own average, or 8h 00m', 'Je eigen gemiddelde, of 8u 00m'],
    ['Sleep target', 'Slaapdoel', { sleepUseBaseline: false, sleepTargetMinutes: 450 }, '7h 30m', '7u 30m'],
    ['Log button', 'Knop Loggen', {}, 'On the dashboard', 'Op het dashboard'],
    ['Log button', 'Knop Loggen', { quickLogEnabled: false }, 'Off', 'Uit'],
  ]
  it.each(values)('says how %s stands (%s, %o)', async (en, nl, session, english, dutch) => {
    expect((await openSettings({ session })).value(en)).toBe(english)
    expect((await openSettings({ session, lng: 'nl' })).value(nl)).toBe(dutch)
  })
})

describe('Name and sign-in', () => {
  it('sends only the field that changed, and the row and the page title follow', async () => {
    const page = await openSettings({ server: profileServer() })
    await page.open(PROFILE)
    await page.type(field(page, PROFILE, 'Name'), 'Alexandra')
    await save(page, PROFILE)
    expect(page.writes()).toEqual([{ call: 'PUT /api/profile', body: { displayName: 'Alexandra' } }])
    expect(page.value(PROFILE)).toBe('Alexandra · alex')
    expect(page.isOpen(PROFILE)).toBe(true)
    expect(page.body(PROFILE).querySelector('[role=status]')!.textContent).toBe('Saved.')
  })

  it('shows what was saved when the username is refused after the name went in, and keeps what was typed', async () => {
    const server = profileServer()
    const page = await openSettings({
      server: {
        ...server,
        'PUT /api/profile': (body: Record<string, unknown>) => {
          server['PUT /api/profile']({ displayName: body.displayName })
          return { refuse: 'username robin is taken' }
        },
      },
    })
    await page.open(PROFILE)
    await page.type(field(page, PROFILE, 'Name'), 'Alexandra')
    await page.type(field(page, PROFILE, 'Username'), 'robin')
    await save(page, PROFILE)
    expect(page.alert()).toContain('username robin is taken')
    expect(page.value(PROFILE)).toBe('Alexandra · alex')
    expect(field(page, PROFILE, 'Username').value).toBe('robin')
    await save(page, PROFILE)
    expect(page.writes().at(-1)!.body).toEqual({ username: 'robin' })
  })

  it('says Not saved once closed, and Cancel throws it away', async () => {
    const page = await openSettings()
    await page.open(PROFILE)
    await page.type(field(page, PROFILE, 'Name'), 'Alexandra')
    await page.open(PROFILE)
    expect(page.value(PROFILE)).toBe('Not saved')
    await page.open(PROFILE)
    expect(field(page, PROFILE, 'Name').value).toBe('Alexandra')
    await page.press(page.button('Cancel', page.body(PROFILE)))
    expect(page.value(PROFILE)).toBe('Alex · alex')
    await page.open(PROFILE)
    expect(field(page, PROFILE, 'Name').value).toBe('Alex')
    expect(page.writes()).toEqual([])
  })

  it('keeps what was typed while the save was under way', async () => {
    const put = held()
    const page = await openSettings({ server: { ...answers(), 'PUT /api/profile': put.answer }, settle: false })
    await page.open(PROFILE)
    await page.type(field(page, PROFILE, 'Name'), 'Alexandra')
    await save(page, PROFILE)
    await page.type(field(page, PROFILE, 'Name'), 'Alexandra B')
    put.give({ displayName: 'Alexandra' })
    await page.beat()
    expect(field(page, PROFILE, 'Name').value).toBe('Alexandra B')
  })
})

describe('Password', () => {
  const fill = async (page: Page) => {
    await page.open('Password')
    await page.type(field(page, 'Password', 'Current password'), 'the old one')
    await page.type(field(page, 'Password', 'New password'), 'the new one 2')
  }

  it('sends both, empties the fields, and reads the tokens again, since they stopped working', async () => {
    const page = await openSettings({ server: { ...answers(), 'PUT /api/profile/password': undefined } })
    await fill(page)
    expect(page.body('Password').textContent).toContain('Your AI and app tokens stop working when you change it.')
    const reads = () => ['mcp-tokens', 'connector-tokens'].map((list) =>
      page.sent.filter(({ call }) => call === `GET /api/profile/${list}`).length)
    const before = reads()
    await save(page, 'Password', 'Change password')
    expect(page.writes()).toEqual([{ call: 'PUT /api/profile/password', body: { currentPassword: 'the old one', newPassword: 'the new one 2' } }])
    expect(field(page, 'Password', 'New password').value).toBe('')
    expect(page.body('Password').textContent).toContain('Password changed. You are still signed in.')
    expect(reads()).toEqual(before.map((count) => count + 1))
  })

  it('is gone after closing the row, which does not say Not saved', async () => {
    const page = await openSettings()
    await fill(page)
    await page.open('Password')
    expect(page.value('Password')).toBe('Change it')
    expect(page.container.querySelector('input[type=password]')).toBeNull()
    await page.open('Password')
    expect(field(page, 'Password', 'Current password').value).toBe('')
  })

  it('says so when the current one is wrong, and stays signed in', async () => {
    const page = await openSettings({ server: { ...answers(), 'PUT /api/profile/password': { refuse: 'no', status: 403, kind: 'forbidden' } } })
    await fill(page)
    await save(page, 'Password', 'Change password')
    expect(page.alert()).toBe('That is not your current password.')
  })
})

describe('Birthday and sex', () => {
  const ROW = 'Birthday and sex'
  it('sends only what changed, and both can be cleared', async () => {
    const page = await openSettings({ session: { birthDate: '1984-04-12', sex: 'male' }, server: profileServer({ birthDate: '1984-04-12', sex: 'male' }) })
    await page.open(ROW)
    expect(page.body(ROW).textContent).toContain('Used for your body age and cardio load. You can clear them at any time.')
    expect(field(page, ROW, 'Birthday').min).toBe('1900-01-01')
    await pick(page, field(page, ROW, 'Sex'), '')
    await save(page, ROW)
    expect(page.writes().at(-1)!.body).toEqual({ sex: null })
    expect(page.value(ROW)).toBe('Apr 12, 1984')
    await page.type(field(page, ROW, 'Birthday'), '')
    await save(page, ROW)
    expect(page.writes().at(-1)!.body).toEqual({ birthDate: null })
    expect(page.value(ROW)).toBe('Not set · needed for body age')
  })
})

describe('Time zone', () => {
  const ROW = 'Time zone'
  const LONG = 'Your history is re-derived from the archive the next time haelan starts'

  it('warns only while the zone differs from the saved one', async () => {
    const page = await openSettings()
    await page.open(ROW)
    expect(page.alert()).toBeUndefined()
    await page.type(field(page, ROW, 'Time zone'), 'Asia/Tokyo')
    expect(page.alert()).toContain('Changing this moves every one of your day boundaries.')
    await page.type(field(page, ROW, 'Time zone'), 'Europe/Amsterdam')
    expect(page.alert()).toBeUndefined()
  })

  it('says after a new zone that a restart is needed, until the page is left', async () => {
    const page = await openSettings({ server: profileServer() })
    await page.open(ROW)
    await page.type(field(page, ROW, 'Time zone'), 'Asia/Tokyo')
    await save(page, ROW)
    expect(page.writes().at(-1)!.body).toEqual({ timezone: 'Asia/Tokyo' })
    expect(page.value(ROW)).toBe('Asia/Tokyo · after a restart')
    expect(page.body(ROW).textContent).toContain(LONG)
    // Another save in the same row does not take it away.
    await page.press(page.body(ROW).querySelector<HTMLElement>('input[type=checkbox]')!)
    await save(page, ROW)
    expect(page.writes().at(-1)!.body).toEqual({ followPhoneZone: false })
    expect(page.value(ROW)).toBe('Asia/Tokyo · after a restart')
    expect(page.body(ROW).textContent).toContain(LONG)
    await page.press(page.button('Cancel', page.body(ROW)))
    expect(page.value(ROW)).toBe('Asia/Tokyo · after a restart')
  })

  it('still says it when Cancel was pressed before the answer came', async () => {
    const answer = held()
    const usual = profileServer()
    const put = usual['PUT /api/profile'] as (body: unknown) => unknown
    const page = await openSettings({ server: { ...usual, 'PUT /api/profile': async (body: unknown) => { await answer.answer(); return put(body) } }, settle: false })
    await page.open(ROW)
    await page.type(field(page, ROW, 'Time zone'), 'Asia/Tokyo')
    await page.press(page.button('Save', page.body(ROW)))
    await page.press(page.button('Cancel', page.body(ROW)))
    answer.give(undefined)
    await page.beat()
    expect(page.value(ROW)).toBe('Asia/Tokyo · after a restart')
  })

  it('does not speak of a restart when only the switch changed', async () => {
    const page = await openSettings({ server: profileServer() })
    await page.open(ROW)
    await page.press(page.body(ROW).querySelector<HTMLElement>('input[type=checkbox]')!)
    await save(page, ROW)
    expect(page.value(ROW)).toBe('Europe/Amsterdam')
    expect(page.body(ROW).textContent).not.toContain(LONG)
    expect(page.body(ROW).textContent).toContain('Saved.')
  })
})

describe('Sleep target', () => {
  const ROW = 'Sleep target'
  it('leaves the field empty when it was emptied during the save of the switch', async () => {
    const answer = held()
    const page = await openSettings({ server: { ...profileServer(), 'PUT /api/profile': answer.answer }, settle: false })
    await page.open(ROW)
    await page.press(page.body(ROW).querySelector<HTMLElement>('input[type=checkbox]')!)
    await page.press(page.button('Save', page.body(ROW)))
    await page.type(field(page, ROW, 'Sleep target'), '')
    answer.give({ sleepUseBaseline: false, rebuildPending: false })
    await page.beat()
    expect(field(page, ROW, 'Sleep target').value).toBe('')
  })

  it('sends the minutes alone, and the switch alone', async () => {
    const page = await openSettings({ server: profileServer() })
    await page.open(ROW)
    await page.type(field(page, ROW, 'Sleep target'), '450')
    expect(page.body(ROW).textContent).toContain('Reads as 7h 30m.')
    await save(page, ROW)
    expect(page.writes().at(-1)!.body).toEqual({ sleepTargetMinutes: 450 })
    expect(page.value(ROW)).toBe('Your own average, or 7h 30m')
    await page.press(page.body(ROW).querySelector<HTMLElement>('input[type=checkbox]')!)
    await save(page, ROW)
    expect(page.writes().at(-1)!.body).toEqual({ sleepUseBaseline: false })
    expect(page.value(ROW)).toBe('7h 30m')
  })

  it('sends nothing while the field is empty, and knows what the server takes', async () => {
    const page = await openSettings()
    await page.open(ROW)
    const { min, max, step } = field(page, ROW, 'Sleep target')
    expect([min, max, step]).toEqual([String(SLEEP_TARGET_MINUTES_RANGE.min), String(SLEEP_TARGET_MINUTES_RANGE.max), '1'])
    await page.type(field(page, ROW, 'Sleep target'), '')
    expect(page.body(ROW).textContent).toContain('Enter a whole number of minutes.')
    await save(page, ROW)
    expect(page.writes()).toEqual([])
  })
})

describe('Log button', () => {
  const box = (page: Page) => page.row('Log button').querySelector<HTMLInputElement>('input[type=checkbox]')!
  it('saves at once', async () => {
    const page = await openSettings({ server: profileServer() })
    await page.press(box(page))
    expect(page.writes()).toEqual([{ call: 'PUT /api/profile', body: { quickLogEnabled: false } }])
    expect(page.value('Log button')).toBe('Off')
    expect(box(page).checked).toBe(false)
  })

  it('has Body age read again after a birthday, and not after another setting', async () => {
    const page = await openSettings({ server: profileServer() })
    const bodyAge = ['person', 'p-alex', 'body-age']
    page.client.setQueryData(bodyAge, {})
    await page.press(box(page))
    expect(page.client.getQueryState(bodyAge)!.isInvalidated).toBe(false)
    await page.open('Birthday and sex')
    await page.type(field(page, 'Birthday and sex', 'Birthday'), '1984-04-12')
    await save(page, 'Birthday and sex')
    expect(page.client.getQueryState(bodyAge)!.isInvalidated).toBe(true)
  })

  it('has the dashboard ask again whether to show the button', async () => {
    const page = await openSettings({ server: profileServer() })
    const glance = ['person', 'p-alex', 'glance']
    page.client.setQueryData(glance, {})
    await page.press(box(page))
    expect(page.client.getQueryState(glance)!.isInvalidated).toBe(true)
  })

  it('goes back and gives the reason when it was refused', async () => {
    const page = await openSettings({ server: { ...answers(), 'PUT /api/profile': { refuse: 'the disk is full' } } })
    await page.press(box(page))
    expect(box(page).checked).toBe(true)
    expect(page.value('Log button')).toBe('On the dashboard')
    expect(page.alert()).toContain('the disk is full')
  })
})
