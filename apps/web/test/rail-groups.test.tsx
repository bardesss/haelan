// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '../src/i18n/index.js'
import { RAIL_PATHS, Sidebar, railGroupsFor } from '../src/components/Sidebar.js'

const NOTHING_HIDDEN: ReadonlySet<string> = new Set()

function rail(active: string, lng: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(
    <I18nProvider lng={lng}>
      <Sidebar person="Wilma" active={active} onSignOut={() => {}} hiddenPages={NOTHING_HIDDEN} />
    </I18nProvider>,
  )
  return host
}
const headings = (host: HTMLElement) => [...host.querySelectorAll('.rail-group')].map((el) => el.textContent)

describe('the groups in the menu', () => {
  it('lists the pages in one order, Settings last', () => {
    expect(RAIL_PATHS).toEqual([
      '/', '/sleep', '/recovery', '/activity',
      '/health', '/body-age', '/weight', '/nutrition',
      '/logbook', '/records',
      '/settings',
    ])
  })

  it('gives the first group no heading', () => {
    expect(railGroupsFor(NOTHING_HIDDEN).map((g) => g.labelKey))
      .toEqual([null, 'sidebar.groups.body', 'sidebar.groups.lookingBack'])
  })

  it('leaves Nutrition out and keeps its group', () => {
    expect(railGroupsFor(new Set(['/nutrition']))[1]!.items.map((item) => item.path))
      .toEqual(['/health', '/body-age', '/weight'])
  })

  it('drops a group whose every page is hidden, rather than a heading over nothing', () => {
    expect(railGroupsFor(new Set(['/logbook', '/records'])).map((g) => g.labelKey))
      .toEqual([null, 'sidebar.groups.body'])
  })

  it.each([
    ['nl', ['Lichaam', 'Terugkijken']],
    ['en', ['Body', 'Looking back']],
  ])('names them in %s', (lng, names) => {
    expect(headings(rail('/', lng))).toEqual(names)
  })

  it('puts Settings in the foot, once, and marks it there', () => {
    const host = rail('/settings', 'en')
    expect(host.querySelectorAll('a[href="/settings"]')).toHaveLength(1)
    expect(host.querySelector('.rail-foot a[href="/settings"]')?.getAttribute('aria-current')).toBe('page')
    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  })
})
