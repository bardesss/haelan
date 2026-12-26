// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { Account } from '../src/pages/Account.js'
import { Profile } from '../src/pages/settings/Profile.js'
import { instanceUrlKey } from '../src/data/useInstanceUrl.js'
import { membersKey } from '../src/data/useMembers.js'
import { sourceNamesKey } from '../src/data/useSourceNames.js'
import { glanceKey } from '../src/data/useGlance.js'
import { glanceBody } from './glanceFixture.js'
import { flush } from './flush.js'
import { leaveUnanswered } from './leaveUnanswered.js'

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
})

const SESSION: Session = {
  personId: 'p1', displayName: 'Robin', username: 'robin', isAdmin: true,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480,
  sleepUseBaseline: true,
  quickLogEnabled: true,
  connected: true, credentialsUnreadable: false,
  baseUrl: 'http://localhost:4235',
}

function mountSection(overrides: Partial<Session> = {}, lng = 'en'): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  })
  client.setQueryData(queryKeys.session(), { ...SESSION, ...overrides })
  act(() => {
    root?.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng={lng}><Profile /></I18nProvider>
      </QueryClientProvider>,
    )
  })
  return client
}

/**
 * The whole Settings page as a given session, so the question "is this card gated on isAdmin"
 * is asked of the page that does the gating rather than of the card. Every sibling section's own
 * query is either seeded or left unanswered, so none of them reaches the network.
 */
function mountAccountAs(overrides: Partial<Session>): void {
  leaveUnanswered([
    '/api/v1/p/p1/data-types',
    '/api/status',
    '/api/profile/mcp-tokens',
    '/api/profile/mcp-calls',
    '/api/v1/p/p1/sources?activity=1',
    '/api/v1/p/p1/source-priority',
  ])
  const session: Session = { ...SESSION, ...overrides }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), session)
  client.setQueryData(sourceNamesKey(session.personId), { items: [] })
  client.setQueryData(queryKeys.resource(session.personId, 'overrides'), { items: [] })
  client.setQueryData(membersKey(), { items: [] })
  client.setQueryData(instanceUrlKey(), { baseUrl: 'http://localhost:4235', redirectUri: 'http://localhost:4235/oauth/callback' })
  act(() => {
    root?.render(
      <QueryClientProvider client={client}>
        <I18nProvider lng="en"><Account /></I18nProvider>
      </QueryClientProvider>,
    )
  })
}

// Native setter, not `input.value =`: the latter goes through React's own tracked setter and
// leaves onChange never firing, the same reason settings-members.test.tsx's own type() exists.
function type(input: HTMLInputElement, value: string): void {
  const nativeValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  nativeValueSetter.call(input, value)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}

function click(el: Element): void {
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/**
 * Every input on the first form, in the order the panel renders them: name, username, time zone,
 * birthday, sleep target. Named rather than indexed at each call site, because the sleep target
 * was added in the middle of this list and five tests carried a bare `fields()[4]` that silently
 * changed meaning when it landed.
 */
const FIELDS = {
  displayName: 0, username: 1, followPhoneZone: 2, timezone: 3, birthDate: 4, sleepTarget: 5, sleepUseBaseline: 6,
  quickLogEnabled: 7,
} as const

const fields = (): HTMLInputElement[] => [...container!.querySelectorAll('input')] as HTMLInputElement[]
const sexSelect = (): HTMLSelectElement => container!.querySelector('select') as HTMLSelectElement
const hints = (): (string | null)[] => [...container!.querySelectorAll('.field-hint')].map((n) => n.textContent)
const saveButton = (): HTMLButtonElement => container!.querySelector('form button[type="submit"]') as HTMLButtonElement
const passwordForm = (): Element => container!.querySelectorAll('form')[1]!
const passwordFields = (): HTMLInputElement[] =>
  [...passwordForm().querySelectorAll('input')] as HTMLInputElement[]

/**
 * Stands in for PUT /api/profile and PUT /api/profile/password. `answer` decides what each one
 * gives back, so a test can drive the refusal path without a second stub.
 */
function mockProfileApi(answer: (method: string, url: string, body: Record<string, unknown> | null) => Response): {
  restore: () => void
  requests: { method: string, url: string, body: Record<string, unknown> | null }[]
} {
  const requests: { method: string, url: string, body: Record<string, unknown> | null }[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    requests.push({ method, url, body })
    return answer(method, url, body)
  }) as typeof fetch
  return { restore: () => { globalThis.fetch = original }, requests }
}

const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })

describe('the profile section', () => {
  it('shows the session\'s own name, username, time zone, birthday, sex, sleep target and baseline switch', () => {
    mountSection()
    // The switch is a checkbox, so its "value" is the constant 'on' rather than anything the
    // session holds; the stored position is asserted on `checked` in the switch's own cases
    // below, not here.
    expect(fields().map((f) => f.value)).toEqual(['Robin', 'robin', 'on', 'Europe/Amsterdam', '', '480', 'on', 'on', '', ''])
    expect(sexSelect().value).toBe('')
  })

  // Written after a catalogue key landed under the wrong section and this panel rendered
  // 'settings.profile.timezone' as its own label. Every assertion above passed while it did,
  // because they all read input values and none of them read a word of copy.
  it('renders every label as copy rather than as its own key', () => {
    mountSection()
    expect(container!.innerHTML).not.toMatch(/\bsettings\.[a-zA-Z][a-zA-Z.]*\b/)
    expect([...container!.querySelectorAll('.field .label')].map((n) => n.textContent))
      .toEqual(['Name', 'Username', "Follow my phone's time zone", 'Time zone', 'Birthday', 'Sex', 'Sleep target', 'Follow my baseline', 'Quick logging', 'Current password', 'New password'])
  })

  // The sentence that justifies asking for either field in the first place - not decoration, the
  // deliverable this task exists for.
  it.each([
    ['en', 'Used for your body age and cardio load. You can clear them at any time.'],
    ['nl', 'Gebruikt voor je lichaamsleeftijd en cardiobelasting. Je kunt ze altijd wissen.'],
  ] as const)('says in %s what the two fields are for', (lng, sentence) => {
    mountSection({}, lng)
    expect(hints()).toContain(sentence)
  })

  it.each([
    ['en', 'Shown on your own pages. Whoever runs this server sees it too.'],
    ['nl', "Staat op je eigen pagina's. Wie deze server beheert ziet hem ook."],
  ] as const)('says in %s who sees the name', (lng, sentence) => {
    mountSection({}, lng)
    expect(hints()).toContain(sentence)
  })

  it('tells the browser the first birthday it takes', () => {
    mountSection()
    expect(fields()[FIELDS.birthDate]!.min).toBe('1900-01-01')
  })

  // Unlike the timezone control directly above them: neither field costs a rebuild, so no
  // warning is owed regardless of what either control holds.
  it('carries no rebuild warning for either the birthday or the sex control', () => {
    mountSection()
    type(fields()[FIELDS.birthDate]!, '1985-03-04')
    act(() => {
      sexSelect().value = 'male'
      sexSelect().dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(container!.querySelector('.profile-warning')).toBeNull()
  })

  it('saves a birthday and a sex with the rest of the profile', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: '1985-03-04', sex: 'male', rebuildPending: false,
    }))
    const client = mountSection()

    type(fields()[FIELDS.birthDate]!, '1985-03-04')
    act(() => {
      sexSelect().value = 'male'
      sexSelect().dispatchEvent(new Event('change', { bubbles: true }))
    })
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile',
      body: { birthDate: '1985-03-04', sex: 'male' },
    })
  })

  it('clears a stored birthday and sex back to null', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, rebuildPending: false,
    }))
    const client = mountSection({ birthDate: '1985-03-04', sex: 'male' })

    expect(fields()[FIELDS.birthDate]!.value).toBe('1985-03-04')
    expect(sexSelect().value).toBe('male')

    type(fields()[FIELDS.birthDate]!, '')
    act(() => {
      sexSelect().value = ''
      sexSelect().dispatchEvent(new Event('change', { bubbles: true }))
    })
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile',
      body: { birthDate: null, sex: null },
    })
  })

  it('offers nothing to save until something is actually different', () => {
    mountSection()
    expect(saveButton().disabled).toBe(true)
    type(fields()[FIELDS.displayName]!, 'Bart')
    expect(saveButton().disabled).toBe(false)
  })

  it('warns about the rebuild only once the time zone differs', () => {
    mountSection()
    expect(container!.querySelector('.profile-warning')).toBeNull()

    // A name change is free and must not drag the warning on screen with it.
    type(fields()[FIELDS.displayName]!, 'Bart')
    expect(container!.querySelector('.profile-warning')).toBeNull()

    type(fields()[FIELDS.timezone]!, 'Pacific/Auckland')
    expect(container!.querySelector('.profile-warning')?.textContent)
      .toContain('re-derived from the archive')

    // Typed back to what it already was: no rebuild is owed, so no warning.
    type(fields()[FIELDS.timezone]!, 'Europe/Amsterdam')
    expect(container!.querySelector('.profile-warning')).toBeNull()
  })

  it('sends all three fields and reports the rebuild the server actually marked', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Pacific/Auckland', rebuildPending: true,
    }))
    const client = mountSection()

    type(fields()[FIELDS.timezone]!, 'Pacific/Auckland')
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile',
      body: { displayName: 'Robin', username: 'robin', timezone: 'Pacific/Auckland' },
    })
    // The server's own answer, not the panel's guess: a form that submits all three every time
    // cannot tell from its own side whether the stored zone moved.
    expect(container!.querySelector('.profile-result')?.textContent).toContain('next time haelan starts')
  })

  it('says nothing about a rebuild when the server says none is pending', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Bart', username: 'robin', timezone: 'Europe/Amsterdam', rebuildPending: false,
    }))
    const client = mountSection()

    type(fields()[FIELDS.displayName]!, 'Bart')
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    const result = container!.querySelector('.profile-result')?.textContent ?? ''
    expect(result).toBe('Saved.')
    expect(result).not.toContain('haelan starts')
  })

  it('shows the instance\'s own sentence when a username is refused', async () => {
    const api = mockProfileApi(() => json(400, {
      error: { kind: 'config', code: 'config', message: 'username bob is already taken' },
    }))
    const client = mountSection()

    type(fields()[FIELDS.username]!, 'bob')
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    // The message names what is taken, which is the only part that tells the reader what to type
    // instead; a caption of this panel's own invention would throw it away.
    expect(container!.querySelector('.field-error')?.textContent).toContain('username bob is already taken')
  })
})

describe('changing your own password', () => {
  it('sends the current one alongside the new one', async () => {
    const api = mockProfileApi(() => new Response(null, { status: 204 }))
    const client = mountSection()

    type(passwordFields()[0]!, 'a good long password')
    type(passwordFields()[1]!, 'an even better password')
    click(passwordForm().querySelector('button[type="submit"]')!)
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile/password',
      body: { currentPassword: 'a good long password', newPassword: 'an even better password' },
    })
    expect(container!.querySelector('.profile-result')?.textContent).toContain('still signed in')
    // Cleared on success, so neither password is left sitting in a field on a shared screen.
    expect([passwordFields()[0]!.value, passwordFields()[1]!.value]).toEqual(['', ''])
  })

  it('names the wrong current password rather than echoing a bare refusal', async () => {
    const api = mockProfileApi(() => json(403, {
      error: { kind: 'forbidden', code: 'wrong_password', message: 'that is not your current password' },
    }))
    const client = mountSection()

    type(passwordFields()[0]!, 'not my password')
    type(passwordFields()[1]!, 'an even better password')
    click(passwordForm().querySelector('button[type="submit"]')!)
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(container!.querySelector('.field-error')?.textContent).toBe('That is not your current password.')
    // Still in the field, because the next thing the reader does is correct it.
    expect(passwordFields()[0]!.value).toBe('not my password')
  })

  it('hides both password fields from the screen', () => {
    mountSection()
    expect([passwordFields()[0]!.type, passwordFields()[1]!.type]).toEqual(['password', 'password'])
  })

  /**
   * Written from a report: the two forms were read as one panel with a stray second button, the
   * password was typed alongside the name, one button was pressed, and half of what was typed was
   * never sent. A heading alone did not say where the first form ended, so the second carries the
   * rule this app already separates rows and panels with - and this holds the class on, because
   * the whole failure is silent: every other assertion in this suite passed while the boundary
   * was missing, since no stylesheet applies in this environment.
   */
  it('separates the password form from the one above it', () => {
    mountSection()
    expect(passwordForm().className).toContain('profile-password')
  })
})

// This card used to sit on the Settings page under an admin gate it was deliberately outside of,
// and the two cases below were how that was held. The gate is now the page itself: the account
// page carries only what acts on the reader's own account, so an admin and a member see the same
// six sections and neither sees an instance-wide one. Both cases are kept, asserting the new
// arrangement rather than being deleted with the gate they were written for.
describe('where the card is mounted', () => {
  it('renders for a member who is not an admin', () => {
    mountAccountAs({ isAdmin: false })
    expect(container!.textContent).toContain('Your account')
    // Not on this page at all now, for either of them - not merely gated out of a member's copy.
    expect(container!.textContent).not.toContain('Members')
    expect(container!.textContent).not.toContain('Instance address')
  })

  it('renders for an admin too, alongside exactly the same sections', () => {
    mountAccountAs({ isAdmin: true })
    expect(container!.textContent).toContain('Your account')
    expect(container!.textContent).not.toContain('Members')
    expect(container!.textContent).not.toContain('Instance address')
  })
})

/**

 * The sleep target, the first stored preference in this app beyond the profile fields. The unit is
 * minutes because that is what the column stores and what every other sleep figure in the app
 * reads; the hint reads the value back as a duration, which is where the reader's own thinking is.
 */
describe('the sleep target control', () => {
  it('shows the stored value in minutes and reads it back as a duration', () => {
    mountSection()
    expect(fields()[FIELDS.sleepTarget]!.value).toBe('480')
    expect(container!.textContent).toContain('Reads as 8h 00m.')
  })

  it('reads a value that is not eight hours back as the duration it actually is', () => {
    mountSection({ sleepTargetMinutes: 450 })
    expect(fields()[FIELDS.sleepTarget]!.value).toBe('450')
    expect(container!.textContent).toContain('Reads as 7h 30m.')
    expect(container!.textContent).not.toContain('Reads as 8h 00m.')
  })

  it('reads the target back with a Dutch hour, "u"', () => {
    mountSection({}, 'nl')
    const hint = [...container!.querySelectorAll('.field-hint')].map((h) => h.textContent ?? '')
      .find((text) => text.includes('Dat is'))
    expect(hint?.endsWith(' Dat is 8u 00m.')).toBe(true)
  })

  it('carries the store\'s own bounds, so the form cannot offer a value the store refuses', () => {
    mountSection()
    const input = fields()[FIELDS.sleepTarget]!
    expect(input.min).toBe('60')
    expect(input.max).toBe('1080')
    // Step 1, not 15: with min 60 a step of 15 refuses anything but 60 + 15n (so 470 gets a
    // native bubble) while the store would have accepted it.
    expect(input.step).toBe('1')
  })

  it('saves an edited target with the rest of the profile', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, sleepTargetMinutes: 450, sleepUseBaseline: true, rebuildPending: false,
    }))
    const client = mountSection()

    type(fields()[FIELDS.sleepTarget]!, '450')
    expect(saveButton().disabled).toBe(false)
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile',
      body: { sleepTargetMinutes: 450 },
    })
  })

  // The panel's own `changed` rule, which the save button is gated on: a field typed back to what
  // it already was costs nothing and must not light the button up.
  it('leaves the save button disabled when the target is unchanged', () => {
    mountSection()
    expect(saveButton().disabled).toBe(true)
    type(fields()[FIELDS.sleepTarget]!, '480')
    expect(saveButton().disabled).toBe(true)
    type(fields()[FIELDS.sleepTarget]!, '465')
    expect(saveButton().disabled).toBe(false)
    type(fields()[FIELDS.sleepTarget]!, '480')
    expect(saveButton().disabled).toBe(true)
  })

  // A cleared number input is not a target of zero minutes. Number('') is 0, which the store
  // refuses, so a panel that sent it would answer a field the reader is midway through retyping
  // with a validation error.
  it('sends nothing for a target the reader has cleared', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Bart', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true, rebuildPending: false,
    }))
    const client = mountSection()

    type(fields()[FIELDS.sleepTarget]!, '450')
    type(fields()[FIELDS.sleepTarget]!, '')
    // Back to a field with nothing in it, which is not a change from what is stored.
    expect(saveButton().disabled).toBe(true)
    expect(container!.textContent).toContain('Enter a whole number of minutes.')

    type(fields()[FIELDS.displayName]!, 'Bart')
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]!.body).not.toHaveProperty('sleepTargetMinutes')
  })

  // Why there is no "the server refuses an out of range target" case here, which is worth writing
  // down rather than leaving as a gap: there is no value the form will submit that the store
  // refuses. The input carries the store's own bounds (asserted above), so a value outside them
  // fails the browser's own constraint validation and `click(saveButton())` submits nothing at all,
  // which is how the first draft of this case failed. The route's refusal is still real and still
  // tested, at the layer that can reach it (apps/server/test/profile-routes.test.ts, which puts
  // eight minutes and 1081 straight on the wire), and this control's job is to make that reachable
  // by nothing but a crafted request.
  it('cannot be made to submit a value the store would refuse', () => {
    mountSection()
    const input = fields()[FIELDS.sleepTarget]!
    type(input, '1095')
    // Above the input's own max, so the form is not submittable in the first place: the browser's
    // answer rather than the instance's.
    expect(input.checkValidity()).toBe(false)
  })

  // Nothing derived reads this column, so unlike the time zone above it no rebuild is owed and no
  // warning is shown.
  it('owes no rebuild warning, unlike the time zone', () => {
    mountSection()
    type(fields()[FIELDS.sleepTarget]!, '450')
    expect(container!.querySelector('.profile-warning')).toBeNull()
  })
})

/**
 * The switch beside the target: on means the card measures against the person's own usual once
 * that is worth standing on, off means the stored target always. A checkbox rather than a second
 * number input, and always holding a boolean, so there is no cleared-mid-edit state to omit the
 * way the target's draft does.
 */
describe('the baseline switch', () => {
  it('shows the stored switch position', () => {
    mountSection()
    expect(fields()[FIELDS.sleepUseBaseline]!.checked).toBe(true)
  })

  it('shows an opted-out switch as off', () => {
    mountSection({ sleepUseBaseline: false })
    expect(fields()[FIELDS.sleepUseBaseline]!.checked).toBe(false)
  })

  it('saves a flipped switch with the rest of the profile', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: false, rebuildPending: false,
    }))
    const client = mountSection()

    click(fields()[FIELDS.sleepUseBaseline]!)
    expect(saveButton().disabled).toBe(false)
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile',
      body: { sleepUseBaseline: false },
    })
  })

  it('leaves the save button disabled when the switch is flipped back', () => {
    mountSection()
    click(fields()[FIELDS.sleepUseBaseline]!)
    expect(saveButton().disabled).toBe(false)
    click(fields()[FIELDS.sleepUseBaseline]!)
    expect(saveButton().disabled).toBe(true)
  })
})

/**
 * The switch that decides whether the dashboard offers a Log button at all (M9c). Off by default,
 * the same convention the baseline switch above documents its own tests against; saving it
 * invalidates the glance, since that is where the Log button itself is read from
 * (useSaveProfile's own comment on why).
 */
describe('the quick logging switch', () => {
  it('shows an opted-out switch as off', () => {
    mountSection({ quickLogEnabled: false })
    expect(fields()[FIELDS.quickLogEnabled]!.checked).toBe(false)
  })

  it('saves a checked switch with the rest of the profile', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true,
      quickLogEnabled: true, rebuildPending: false,
    }))
    const client = mountSection({ quickLogEnabled: false })

    click(fields()[FIELDS.quickLogEnabled]!)
    expect(saveButton().disabled).toBe(false)
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profile',
      body: { quickLogEnabled: true },
    })
  })

  it('invalidates the glance once saved, so the Log button appears without a reload', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true,
      quickLogEnabled: true, rebuildPending: false,
    }))
    const client = mountSection({ quickLogEnabled: false })
    client.setQueryData(glanceKey('p1'), glanceBody())
    const query = client.getQueryCache().find({ queryKey: glanceKey('p1') })!
    expect(query.state.isInvalidated).toBe(false)

    click(fields()[FIELDS.quickLogEnabled]!)
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(query.state.isInvalidated).toBe(true)
  })
})

/**
 * Whether today follows the phone's zone. On by default, cheap (no rebuild, so no warning), and the
 * one line under it names the zone being followed only while that changes anything: a phone zone
 * is set, it differs from home, and the switch is on.
 */
describe('the follow-my-phone switch', () => {
  it('shows the stored position, on by default and off when opted out', () => {
    mountSection()
    expect(fields()[FIELDS.followPhoneZone]!.checked).toBe(true)
    act(() => { root?.unmount() })
    root = createRoot(container!)
    mountSection({ followPhoneZone: false })
    expect(fields()[FIELDS.followPhoneZone]!.checked).toBe(false)
  })

  it('names the phone zone it follows, while it differs from home and the switch is on', () => {
    mountSection({ currentTimezone: 'Asia/Tokyo', effectiveTimezone: 'Asia/Tokyo' })
    expect(container!.textContent).toContain('Now following Asia/Tokyo from your phone.')
    // Unchecking it takes the line away before saving: the switch is what the line describes.
    click(fields()[FIELDS.followPhoneZone]!)
    expect(container!.textContent).not.toContain('Now following')
  })

  it('says nothing when no phone has sent a zone, or when the phone is at home', () => {
    mountSection()
    expect(container!.textContent).not.toContain('Now following')
    act(() => { root?.unmount() })
    root = createRoot(container!)
    mountSection({ currentTimezone: 'Europe/Amsterdam' })
    expect(container!.textContent).not.toContain('Now following')
  })

  it('says it in Dutch too', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(queryKeys.session(), { ...SESSION, currentTimezone: 'Asia/Tokyo', effectiveTimezone: 'Asia/Tokyo' })
    act(() => {
      root?.render(
        <QueryClientProvider client={client}>
          <I18nProvider lng="nl"><Profile /></I18nProvider>
        </QueryClientProvider>,
      )
    })
    expect(container!.textContent).toContain('Volg de tijdzone van mijn telefoon')
    expect(container!.textContent).toContain('Volgt nu Asia/Tokyo van je telefoon.')
  })

  it('saves a flipped switch with no rebuild warning', async () => {
    const api = mockProfileApi(() => json(200, {
      displayName: 'Robin', username: 'robin', timezone: 'Europe/Amsterdam',
      birthDate: null, sex: null, sleepTargetMinutes: 480, sleepUseBaseline: true,
      quickLogEnabled: true, followPhoneZone: false, rebuildPending: false,
    }))
    const client = mountSection()

    click(fields()[FIELDS.followPhoneZone]!)
    expect(container!.querySelector('.profile-warning')).toBeNull()
    expect(saveButton().disabled).toBe(false)
    click(saveButton())
    await flush(client, () => container!.innerHTML)
    api.restore()

    expect(api.requests[0]).toMatchObject({ method: 'PUT', url: '/api/profile', body: { followPhoneZone: false } })
  })
})

/**
 * The phone pairing instructions, which are the only place in the app that says the companion app
 * exists. Everything the wizard says about it is seen once, by whoever set the instance up; a
 * member who joined later, or an admin who took the Google path and now wants a phone as well, has
 * never met that screen and has nowhere else to look.
 *
 * There is no pairing token to assert on because there is no pairing token: the phone signs in
 * with the same username and password as the browser. So what these guard is that the two facts a
 * reader cannot guess are present and correct, the address and the Android-only constraint.
 */
describe('pairing a phone', () => {
  it('shows the address to type into the app, exactly as the session gives it', () => {
    mountSection()
    const address = container!.querySelector('.profile-phone .copy-value')
    // The whole value, not a substring of it. A truncated or trailing-slashed address is the kind
    // of thing somebody types in once, gets a connection error from, and blames the app for.
    expect(address?.textContent).toBe('http://localhost:4235')
  })

  it('follows the address the session reports rather than a hardcoded one', () => {
    mountSection({ baseUrl: 'https://haelan.example.net' })
    expect(container!.querySelector('.profile-phone .copy-value')?.textContent)
      .toBe('https://haelan.example.net')
  })

  it('says it is Android only, before the steps rather than after them', () => {
    mountSection()
    const section = container!.querySelector('.profile-phone')!
    expect(section.textContent).toContain('Android')
    // Somebody on an iPhone should learn this from the first sentence, not by working through
    // four steps first. Asserting the order is what stops a later edit moving it into a footnote.
    expect(section.textContent!.indexOf('Android'))
      .toBeLessThan(section.textContent!.indexOf('Health Connect'))
  })

  it('links out to the install instructions', () => {
    mountSection()
    const link = container!.querySelector('.profile-phone a')
    expect(link?.getAttribute('href')).toBe('https://github.com/bardesss/haelan#the-android-companion-app')
  })

  // Deliberately unconditional. Somebody already sending from a phone sees instructions they do
  // not need, which costs them one scroll; somebody adding a second phone, or replacing a lost
  // one, finds them where they left them. Hiding on lastIngestAtMs would trade the first cost for
  // the second, and the second is the one that happens on a bad day.
  it('is there for a member who has connected nothing at all', () => {
    mountSection({ connected: false, isAdmin: false })
    expect(container!.querySelector('.profile-phone')).not.toBe(null)
  })

  it('is there for an admin already syncing through Google', () => {
    mountSection({ connected: true, isAdmin: true })
    expect(container!.querySelector('.profile-phone')).not.toBe(null)

  })
})
