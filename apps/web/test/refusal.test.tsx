// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import en from '../src/i18n/en.json' with { type: 'json' }
import nl from '../src/i18n/nl.json' with { type: 'json' }
import { OWN_WORDS } from '../src/refusal.js'
import { answers, openSettings } from './settingsPage.js'
import { openSetup, server } from './setupPage.js'

const textAt = (catalogue: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], catalogue)

describe('a refusal this app has words for', () => {
  it('has them in both languages', () => {
    for (const [code, path] of Object.entries(OWN_WORDS)) {
      expect(typeof textAt(en, path), code).toBe('string')
      expect(typeof textAt(nl, path), code).toBe('string')
    }
  })

  it('is Dutch on a Dutch setup page', async () => {
    const page = await openSetup(server('account', {
      signedIn: false,
      instead: { 'POST /api/setup/account': { refuse: 'password must be at least 8 characters', code: 'password_too_short' } },
    }), '/setup/account', { lng: 'nl' })
    await page.press(page.button('Doorgaan'))
    expect(page.alert()).toBe('Het wachtwoord moet minimaal 8 tekens hebben.')
  })

  it('is Dutch when Google was the one to refuse', async () => {
    const lastError = { code: 'exchange_failed', message: 'The Google Health API is not enabled on this project.', reason: 'google_api_off' }
    const page = await openSetup(server('done', { lastError }), '/setup/google?error=exchange_failed', { lng: 'nl' })
    expect(page.alert()).toBe('De Google Health API staat nog uit in het Google-project van deze server. Zet hem daar aan en probeer het opnieuw.')
  })

  it.each([
    ['a session that ended', { refuse: 'sign in required', status: 401, kind: 'unauthorized', code: 'no_session' }, 'Je sessie is beëindigd. Log opnieuw in om verder te gaan waar je was.'],
    ['a busy database', { refuse: 'the instance is busy', status: 503, kind: 'transient', code: 'database_busy' }, 'De server is even bezig. Probeer het zo opnieuw.'],
    ['a proxy with nothing behind it', { refuse: 'request failed with 502', status: 502, kind: 'transient' }, 'haelan gaf geen antwoord. Kijk of de server aan staat en probeer het opnieuw.'],
    ['a proxy that changes the address', { refuse: 'the origin header does not match this instance', status: 403, kind: 'forbidden', code: 'bad_origin' }, 'De server ziet een ander adres dan je browser. Controleer of je proxy de Host-header doorgeeft.'],
  ])('is Dutch on Settings for %s', async (_what, refuse, shown) => {
    const page = await openSettings({ lng: 'nl', server: { ...answers(), 'PUT /api/profile': refuse } })
    await page.open('Naam en inloggen')
    const form = page.body('Naam en inloggen')
    await page.type(form.querySelectorAll('input')[1]!, 'robin')
    await page.press(page.button('Opslaan', form))
    expect(page.alert()).toBe(shown)
  })

  it.each([
    ['username_taken', 'Die gebruikersnaam is al bezet. Kies een andere.'],
    ['a_code_from_a_newer_server', 'Dat is niet gelukt: the words of the server'],
    [undefined, 'Dat is niet gelukt: the words of the server'],
  ])('stands in a form on Settings by itself, and the words of the server inside a sentence: %s', async (code, shown) => {
    const refuse = { refuse: 'the words of the server', ...(code === undefined ? {} : { code }) }
    const page = await openSettings({ lng: 'nl', server: { ...answers(), 'PUT /api/profile': refuse } })
    await page.open('Naam en inloggen')
    const form = page.body('Naam en inloggen')
    await page.type(form.querySelectorAll('input')[1]!, 'robin')
    await page.press(page.button('Opslaan', form))
    expect(page.alert()).toBe(shown)
  })

  it('says that nothing answered, in the language of the page', async () => {
    const page = await openSettings({ lng: 'nl', server: { ...answers(), 'PUT /api/profile': () => { throw new TypeError('Failed to fetch') } } })
    await page.open('Naam en inloggen')
    const form = page.body('Naam en inloggen')
    await page.type(form.querySelectorAll('input')[1]!, 'robin')
    await page.press(page.button('Opslaan', form))
    expect(page.alert()).toBe('haelan gaf geen antwoord. Kijk of de server aan staat en probeer het opnieuw.')
  })
})
