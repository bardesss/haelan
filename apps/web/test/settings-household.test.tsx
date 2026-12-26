// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import type { MemberRow } from '../src/data/useMembers.js'
import { DAY, HOUR, answers, held, member, openSettings } from './settingsPage.js'

const ALEX = member({ displayName: 'Alex', isAdmin: true })
const withPeople = (...items: MemberRow[]): ReturnType<typeof answers> => ({ ...answers(), 'GET /api/members': { items: [ALEX, ...items] } })
const sync = (over: Partial<NonNullable<MemberRow['sync']>>) => ({ oldestSuccessAtMs: null, neverSucceeded: 0, failing: 0, due: 37, ...over })

describe('Household', () => {
  it('has your own row first, which does not open, and says who is an admin', async () => {
    const page = await openSettings({
      server: { ...answers(), 'GET /api/members': { items: [member({ displayName: 'Robin' }), member({ displayName: 'Sam', isAdmin: true }), ALEX] } },
    })
    expect(page.names('household')).toEqual(['Alex', 'Robin', 'Sam'])
    expect(page.row('Alex').querySelector('.setting-row-badge')!.textContent).toBe('You, admin')
    expect(page.row('Sam').querySelector('.setting-row-badge')!.textContent).toBe('Admin')
    expect(page.row('Robin').querySelector('.setting-row-badge')).toBeNull()
    expect(page.row('Alex').querySelector('button')).toBeNull()
  })

  const now = Date.now()
  const lines: [string, Partial<MemberRow>, string, string, boolean][] = [
    ['synced', { sync: sync({ oldestSuccessAtMs: now - HOUR }) }, 'Synced 1 hour ago', '1 uur geleden gesynchroniseerd', false],
    ['synced yesterday', { sync: sync({ oldestSuccessAtMs: now - DAY }) }, 'Synced yesterday', 'Gisteren gesynchroniseerd', false],
    ['nothing yet', { sync: sync({ neverSucceeded: 37 }) }, 'Nothing from Google yet', 'Nog niets van Google', false],
    ['one never', { sync: sync({ neverSucceeded: 1 }) }, '1 of 37 kinds never synced', '1 van 37 soorten nooit gesynchroniseerd', false],
    ['some never', { sync: sync({ neverSucceeded: 3 }) }, '3 of 37 kinds never synced', '3 van 37 soorten nooit gesynchroniseerd', false],
    ['one failing', { sync: sync({ failing: 1, neverSucceeded: 1 }) }, '1 of 37 kinds of data failing', '1 van 37 soorten gegevens mislukt', true],
    ['some failing', { sync: sync({ failing: 6, oldestSuccessAtMs: now - 2 * DAY }) }, '6 of 37 kinds of data failing · synced 2 days ago', '6 van 37 soorten gegevens mislukken · eergisteren gesynchroniseerd', true],
    ['every kind off', { sync: sync({ due: 0 }), lastLoginAtMs: now - 3 * HOUR }, 'Signed in 3 hours ago', 'Aangemeld 3 uur geleden', false],
    ['every kind off, never signed in', { sync: sync({ due: 0 }) }, 'Never signed in', 'Nooit aangemeld', false],
    ['invited', { state: 'invited', inviteExpiresAtMs: Date.UTC(new Date().getUTCFullYear(), 6, 2, 12) }, 'Invited · link works until Jul 2', 'Uitgenodigd · link werkt tot 2 jul', false],
    ['invited, by a server that sends no date', { state: 'invited' }, 'Invited', 'Uitgenodigd', false],
    ['expired', { state: 'expired' }, 'Invite expired', 'Uitnodiging verlopen', false],
    ['suspended', { state: 'disabled' }, 'Suspended', 'Geschorst', false],
  ]
  for (const [what, over, en, nl, problem] of lines) {
    it(`says how a person stands: ${what}`, async () => {
      const server = withPeople(member({ displayName: 'Robin', ...over }))
      const english = await openSettings({ server })
      expect(english.value('Robin')).toBe(en)
      expect(english.tone('Robin')).toBe(problem ? 'problem' : null)
      expect((await openSettings({ server, lng: 'nl' })).value('Robin')).toBe(nl)
    })
  }

  const buttons: [MemberRow['state'], string[] | null][] = [
    ['active', ['Reset password', 'Suspend']], ['disabled', ['Restore', 'Reset password']], ['invited', ['Withdraw invite']], ['expired', null],
  ]
  for (const [state, expected] of buttons) {
    it(`offers what can be done for somebody ${state}`, async () => {
      const page = await openSettings({ server: withPeople(member({ displayName: 'Robin', state })) })
      // Never a password form by itself, and none at all for somebody without an account.
      expect(page.container.querySelector('input[type=password]')).toBeNull()
      if (expected === null) {
        expect(page.row('Robin').querySelector('button')).toBeNull()
        return
      }
      await page.open('Robin')
      expect(page.buttons('Robin')).toEqual(expected)
      expect([...page.body('Robin').querySelectorAll('button')].map((one) => one.getAttribute('aria-label')))
        .toEqual(expected.map((label) => `${label}: Robin`))
      expect(page.container.querySelector('input[type=password]')).toBeNull()
    })
  }

  it('suspends only after the second press, and can restore at once', async () => {
    const server = withPeople(member({ displayName: 'Robin', lastLoginAtMs: now - HOUR }))
    const become = (state: MemberRow['state']) => () => {
      server['GET /api/members'] = { items: [ALEX, member({ displayName: 'Robin', state })] }
      return { state }
    }
    Object.assign(server, { 'POST /api/members/a-robin/disable': become('disabled'), 'POST /api/members/a-robin/enable': become('active') })
    const page = await openSettings({ server })
    await page.open('Robin')
    expect(page.body('Robin').textContent).toContain('robin · signed in 1 hour ago')
    await page.press(page.button('Suspend'))
    expect(page.body('Robin').textContent).toContain('Suspend Robin? Robin is signed out everywhere and cannot sign in. Nothing is deleted, and you can undo it here.')
    expect(page.writes()).toEqual([])
    await page.press(page.button('Suspend Robin'))
    expect(page.writes().map(({ call }) => call)).toEqual(['POST /api/members/a-robin/disable'])
    expect(page.value('Robin')).toBe('Suspended')
    expect(document.activeElement).toBe(page.head('Robin'))
    await page.press(page.button('Restore'))
    expect(page.value('Robin')).toBe('Synced 1 hour ago')
  })

  it('says why when the admin right is gone', async () => {
    const server = withPeople(member({ displayName: 'Robin' }))
    server['POST /api/members/a-robin/disable'] = { refuse: 'admin only', status: 403 }
    const page = await openSettings({ server })
    await page.open('Robin')
    await page.press(page.button('Suspend'))
    await page.press(page.button('Suspend Robin'))
    expect(page.alert()).toBe('That did not work: admin only')
  })

  it('withdraws an invite after the second press, and moves the focus to Invite someone', async () => {
    const server = withPeople(member({ displayName: 'Noor', state: 'invited' }))
    server['DELETE /api/members/invites/i-noor'] = () => {
      server['GET /api/members'] = { items: [ALEX, member({ displayName: 'Noor', state: 'expired' })] }
      return undefined
    }
    const page = await openSettings({ server })
    await page.open('Noor')
    await page.press(page.button('Withdraw invite'))
    expect(page.body('Noor').textContent).toContain('Withdraw the invite for Noor? The link stops working. You can invite them again.')
    expect(page.writes()).toEqual([])
    await page.press(page.button('Withdraw invite'))
    expect(page.value('Noor')).toBe('Invite expired')
    expect(document.activeElement).toBe(page.button('Invite someone'))
  })

  it('sets a password, keeps a refused one, and forgets it when the row closes', async () => {
    const server = withPeople(member({ displayName: 'Robin' }))
    server['POST /api/members/a-robin/password'] = { refuse: 'too short' }
    const page = await openSettings({ server })
    await page.open('Robin')
    await page.press(page.button('Reset password'))
    const input = (): HTMLInputElement => page.container.querySelector<HTMLInputElement>('input[type=password]')!
    expect(document.activeElement).toBe(input())
    expect(page.body('Robin').textContent).toContain('At least 8 characters. They stay signed in, but their AI tokens stop working.')
    await page.type(input(), 'short')
    await page.press(page.button('Set password'))
    expect(page.alert()).toBe('too short')
    expect(input().value).toBe('short')

    server['POST /api/members/a-robin/password'] = undefined
    await page.type(input(), 'long enough')
    await page.press(page.button('Set password'))
    expect(page.writes().at(-1)).toEqual({ call: 'POST /api/members/a-robin/password', body: { password: 'long enough' } })
    expect(input().value).toBe('')
    expect(page.body('Robin').querySelector('[role=status]')!.textContent).toBe('Password set for Robin. Their existing sessions stay signed in.')

    await page.type(input(), 'another one')
    await page.open('Robin')
    expect(page.value('Robin')).toBe('Synced 1 hour ago')
    expect(input()).toBeNull()
  })

  it('invites: a name, then the link until you say you have it', async () => {
    const server = answers()
    server['POST /api/members'] = () => {
      server['GET /api/members'] = { items: [ALEX, member({ displayName: 'Noor', state: 'invited' })] }
      return { personId: 'p-noor', inviteId: 'i-noor', token: 'tok', expiresAtMs: now + 7 * DAY }
    }
    const page = await openSettings({ server })
    expect(page.container.textContent).toContain('Someone you invite gets their own account and only sees their own data.')
    await page.press(page.button('Invite someone'))
    const card = page.container.querySelector('#household')!
    expect(document.activeElement).toBe(card.querySelector('input'))
    await page.press(page.button('Cancel', card))
    expect(document.activeElement).toBe(page.button('Invite someone'))
    await page.press(page.button('Invite someone'))
    await page.type(card.querySelector('input')!, 'Noor')
    await page.press(page.button('Create invite'))
    expect(page.writes()).toEqual([{ call: 'POST /api/members', body: { displayName: 'Noor' } }])
    expect(card.querySelector('.copy-value')!.textContent).toBe(`${window.location.origin}/invite/tok`)
    expect(page.names('household')).toEqual(['Alex', 'Noor'])
    expect(card.textContent).not.toContain('Invite someone')
    await page.press(page.button('I have copied it'))
    expect(card.querySelector('.copy-value')).toBeNull()
    expect(document.activeElement).toBe(page.button('Invite someone'))
    expect(card.textContent).not.toContain('Someone you invite')
  })

  it('shows the link before the list is read again, and takes it away with the invite', async () => {
    const server = answers()
    const list = held()
    server['POST /api/members'] = () => {
      server['GET /api/members'] = list.answer
      return { personId: 'p-noor', inviteId: 'i-noor', token: 'tok', expiresAtMs: now + 7 * DAY }
    }
    const page = await openSettings({ server, settle: false })
    await page.press(page.button('Invite someone'))
    const card = page.container.querySelector('#household')!
    await page.type(card.querySelector('input')!, 'Noor')
    await page.press(page.button('Create invite'))
    expect(card.querySelector('.copy-value')).not.toBeNull()

    list.give({ items: [ALEX, member({ displayName: 'Noor', state: 'invited' })] })
    await page.beat()
    server['DELETE /api/members/invites/i-noor'] = () => {
      server['GET /api/members'] = { items: [ALEX, member({ displayName: 'Noor', state: 'expired' })] }
      return undefined
    }
    await page.open('Noor')
    await page.press(page.button('Withdraw invite'))
    await page.press(page.button('Withdraw invite'))
    expect(card.querySelector('.copy-value')).toBeNull()
    expect(document.activeElement).toBe(page.button('Invite someone'))
  })

  it('keeps a refusal for a row that was closed before the answer', async () => {
    const answer = held()
    const page = await openSettings({
      server: { ...withPeople(member({ displayName: 'Robin' })), 'POST /api/members/a-robin/disable': answer.answer }, settle: false,
    })
    await page.open('Robin')
    await page.press(page.button('Suspend'))
    await page.press(page.button('Suspend Robin'))
    await page.open('Robin')
    answer.give({ refuse: 'admin only', status: 403 })
    await page.beat()
    await page.open('Robin')
    expect(page.alert()).toBe('That did not work: admin only')
    await page.open('Robin')
    await page.open('Robin')
    expect(page.alert()).toBeUndefined()
  })

  it('leaves the focus in a field the reader went to meanwhile', async () => {
    const answer = held()
    const page = await openSettings({
      server: { ...withPeople(member({ displayName: 'Robin', state: 'disabled' })), 'POST /api/members/a-robin/enable': answer.answer }, settle: false,
    })
    await page.open('Robin')
    await page.press(page.button('Restore'))
    await page.open('Address')
    const field = page.body('Address').querySelector('input')!
    field.focus()
    answer.give({ state: 'active' })
    await page.beat()
    expect(document.activeElement).toBe(field)
  })

  it('says of an opened person that they never signed in', async () => {
    const page = await openSettings({ server: withPeople(member({ displayName: 'Robin' })) })
    await page.open('Robin')
    expect(page.body('Robin').textContent).toContain('robin · never signed in')
  })

  it('says so when the list did not load, with Try again, and the other card works', async () => {
    const server = answers()
    server['GET /api/members'] = { refuse: 'broken', status: 500 }
    const page = await openSettings({ server })
    expect(page.container.querySelector('#household')!.textContent).toContain('This did not load.')
    expect(page.value('Address')).toBe('https://haelan.example.com')
    server['GET /api/members'] = { items: [ALEX] }
    await page.press(page.button('Try again'))
    expect(page.names('household')).toEqual(['Alex'])
  })
})
