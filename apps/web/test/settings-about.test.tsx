import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Icon } from '../src/components/icons.js'
import { Sidebar } from '../src/components/Sidebar.js'
import { I18nProvider } from '../src/i18n/index.js'
import { isNewer } from '../src/data/useUpdateCheck.js'

describe('the rail, once the project links have left it', () => {
  it('links nowhere outside this app any more', () => {
    const html = renderToStaticMarkup(
      <I18nProvider lng="en">
        <Sidebar person="Wilma" active="/" onSignOut={() => {}} />
      </I18nProvider>,
    )
    expect(html).not.toContain('github.com')
  })
})

describe('comparing two versions', () => {
  it('reads the numbers rather than the text, so 1.9.0 is behind 1.10.0', () => {
    expect(isNewer('1.10.0', '1.9.0')).toBe(true)
    expect(isNewer('1.9.0', '1.10.0')).toBe(false)
  })

  it('compares each part in turn', () => {
    expect(isNewer('2.0.0', '1.99.99')).toBe(true)
    expect(isNewer('1.33.1', '1.33.0')).toBe(true)
    expect(isNewer('1.33.0', '1.33.0')).toBe(false)
  })

  // "I cannot tell" and "you are behind" are different claims, and only one of them belongs on a
  // card. A tag with a suffix, an empty answer, or a build constant that never got replaced all
  // answer the first.
  it('answers no to anything it cannot read as three numbers', () => {
    expect(isNewer('1.34.0-rc.1', '1.33.0')).toBe(false)
    expect(isNewer('nightly', '1.33.0')).toBe(false)
    expect(isNewer(null, '1.33.0')).toBe(false)
    expect(isNewer('1.34.0', '__APP_VERSION__')).toBe(false)
  })
})

// An svg with a viewBox and no size grows to its container on a surface whose stylesheet forgot it.
describe('an icon cannot render unbounded', () => {
  it('carries its own width and height', () => {
    const html = renderToStaticMarkup(<Icon name="settings" />)
    expect(html).toContain('width="17"')
    expect(html).toContain('height="17"')
  })
})
