// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import { initI18n } from '../src/i18n/index.js'

// index.html says `en` before any script runs, so that is where each test starts.
beforeEach(() => {
  document.documentElement.lang = 'en'
})

describe('the page language follows the one the app shows', () => {
  it('is nl for a Dutch app', () => {
    initI18n('nl')
    expect(document.documentElement.lang).toBe('nl')
  })

  it('is en for an English app', () => {
    document.documentElement.lang = 'nl'
    initI18n('en')
    expect(document.documentElement.lang).toBe('en')
  })

  it('is en for a browser language the app has no catalogue for, since English is what shows', () => {
    document.documentElement.lang = 'de'
    initI18n('de')
    expect(document.documentElement.lang).toBe('en')
  })

  it('follows a later language change', async () => {
    const instance = initI18n('en')
    await instance.changeLanguage('nl')
    expect(document.documentElement.lang).toBe('nl')
    await instance.changeLanguage('en')
    expect(document.documentElement.lang).toBe('en')
  })
})
