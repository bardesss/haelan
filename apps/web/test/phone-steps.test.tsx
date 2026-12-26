// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { PhoneSteps } from '../src/components/PhoneSteps.js'

const ROOT = resolve(import.meta.dirname, '../../..')

function show({ address = 'https://haelan.example.com', lng = 'en' }: { address?: string | null, lng?: string } = {}) {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  act(() => { root.render(<I18nProvider lng={lng}><PhoneSteps address={address} username="robin" /></I18nProvider>) })
  onTestFinished(() => { act(() => { root.unmount() }); container.remove() })
  return {
    container,
    steps: () => [...container.querySelectorAll('ol > li')].map((one) => one.textContent),
    link: (text: string) => [...container.querySelectorAll('a')].find((one) => one.textContent === text)!,
  }
}

describe('the phone steps', () => {
  it('give the app itself, both ways in a new tab', () => {
    const page = show()
    const readme = readFileSync(resolve(ROOT, 'README.md'), 'utf8')
    const obtainium = page.link('Get it with Obtainium')
    expect(readme).toContain(`<a href="${obtainium.getAttribute('href')}">`)
    const file = page.link('Download the app file')
    expect(file.getAttribute('href')).toBe('https://github.com/bardesss/haelan/releases?q=Android&expanded=true')
    for (const link of [obtainium, file]) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noreferrer noopener')
    }
  })

  it('show a code that is there, with a description', () => {
    const picture = show().container.querySelector('img')!
    expect(picture.getAttribute('src')).toBe('/app-qr.svg')
    expect(picture.alt).toBe('QR code to the Android app')
    expect(readFileSync(resolve(ROOT, 'apps/web/public/app-qr.svg'), 'utf8')).toContain('<svg')
  })

  it('give the address in a copy field that wraps, and the username', () => {
    const { container, steps } = show()
    expect(steps()).toHaveLength(4)
    expect(steps()[1]).toBe('Open it and allow what it asks for.')
    expect(container.querySelector('.copy-field[data-wrap] .copy-value')!.textContent).toBe('https://haelan.example.com')
    // The step itself says what the field is, so the words stand there once.
    expect(steps()[2]).toBe('Enter this address:https://haelan.example.comCopy')
    expect(steps()[3]).toBe('Sign in as robin, with the password you use here.')
  })

  it('say what to look for when no address is known', () => {
    const { container, steps } = show({ address: null })
    expect(container.querySelector('.copy-field')).toBeNull()
    expect(steps()[2]).toBe('Enter the address of this server. Not localhost: on your phone that means the phone itself. It looks like http://192.168.1.10:4235.')
  })

  it('are there in Dutch', () => {
    const page = show({ lng: 'nl' })
    expect(page.link('Ophalen met Obtainium')).toBeDefined()
    expect(page.link('App-bestand downloaden')).toBeDefined()
    expect(page.steps()[2]).toContain('Vul dit adres in:')
    expect(page.steps()[3]).toBe('Log in als robin, met het wachtwoord dat je hier gebruikt.')
  })
})
