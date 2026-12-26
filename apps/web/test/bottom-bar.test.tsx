// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { I18nProvider } from '../src/i18n/index.js'
import { BottomBar } from '../src/components/BottomBar.js'
import { RAIL_PATHS } from '../src/components/Sidebar.js'

type Props = Partial<Parameters<typeof BottomBar>[0]>
const NOTHING_HIDDEN: ReadonlySet<string> = new Set()
const FINE = { loaded: true, state: 'alle bronnen zijn bijgewerkt', problems: 0, problemsText: null }
const WRONG = { loaded: true, state: '1 probleem', problems: 1, problemsText: '1 probleem' }

let container: HTMLDivElement
let root: Root
const more = createRef<HTMLButtonElement>()
const realShowModal = HTMLDialogElement.prototype.showModal
const realClose = HTMLDialogElement.prototype.close

beforeEach(() => {
  // happy-dom has no dialog implementation; these move the open attribute the way a browser does.
  // What a browser adds (focus containment, inertness, the scroll lock) is layout:check's.
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  window.history.replaceState(null, '', '/health')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  HTMLDialogElement.prototype.showModal = realShowModal
  HTMLDialogElement.prototype.close = realClose
  window.history.replaceState(null, '', '/')
})

function render(props: Props = {}): void {
  act(() => {
    root.render(
      <I18nProvider lng="nl">
        <BottomBar active="/sleep" person="Wilma" onSignOut={() => {}} hiddenPages={NOTHING_HIDDEN} moreRef={more} {...props} />
      </I18nProvider>,
    )
  })
}
const bar = () => container.querySelector<HTMLElement>('nav.bottom-bar')!
const dialog = () => container.querySelector<HTMLDialogElement>('dialog.more-dialog')!
const isOpen = () => dialog().hasAttribute('open')
const texts = (els: Iterable<Element>) => [...els].map((el) => el.textContent)
const press = (el: Element) => act(() => { (el as HTMLElement).click() })
const openMore = () => press(more.current!)
const inSheet = (selector: string) => dialog().querySelector<HTMLElement>(selector)!

describe('the bar', () => {
  it.each([[true, NOTHING_HIDDEN], [false, new Set(['/nutrition'])]])(
    'holds the same five, whether Nutrition is listed (%s) or not', (listed, hiddenPages) => {
      render({ hiddenPages })
      expect(texts(bar().querySelectorAll('.bottom-tab'))).toEqual(['Dashboard', 'Slaap', 'Herstel', 'Activiteit', 'Meer'])
      openMore()
      expect(dialog().querySelector('a[href="/nutrition"]') !== null).toBe(listed)
    })

  it.each([
    ['/', 'Dashboard'], ['/sleep', 'Slaap'], ['/activity', 'Activiteit'],
    ['/health', 'Meer'], ['/records', 'Meer'], ['/settings', 'Meer'],
  ])('on %s marks %s and nothing else', (active, name) => {
    render({ active })
    expect(texts(bar().querySelectorAll('[aria-current]'))).toEqual([name])
  })

  it('marks nothing for an address that does not exist', () => {
    render({ active: '' })
    expect(bar().querySelectorAll('[aria-current]')).toHaveLength(0)
  })

  it('takes no focus when it is mounted', () => {
    render()
    expect(document.activeElement).toBe(document.body)
  })

  it('draws an icon in every tab', () => {
    render()
    for (const tab of bar().querySelectorAll('.bottom-tab')) expect(tab.querySelector('svg'), tab.textContent!).not.toBeNull()
  })
})

describe('more', () => {
  it('reaches every page there is', () => {
    render()
    openMore()
    const hrefs = [...dialog().querySelectorAll('a')].map((a) => a.getAttribute('href'))
    for (const path of RAIL_PATHS) expect(hrefs, path).toContain(path)
  })

  it('is empty while shut, so there is one navigation on the page', () => {
    render()
    expect(dialog().childElementCount).toBe(0)
    expect(container.querySelectorAll('nav')).toHaveLength(1)
    openMore()
    expect(dialog().querySelectorAll('nav')).toHaveLength(1)
  })

  it('names its groups, and draws an icon with every page', () => {
    render()
    openMore()
    expect(texts(dialog().querySelectorAll('h2'))).toEqual(['Lichaam', 'Terugkijken'])
    for (const page of dialog().querySelectorAll('.more-tile, .more-row a')) expect(page.querySelector('svg'), page.textContent!).not.toBeNull()
  })

  it.each([
    ['Meer', () => press(inSheet('[data-testid="more-close"]'))],
    ['the backdrop', () => act(() => { dialog().dispatchEvent(new MouseEvent('click', { bubbles: true })) })],
    // What Escape and an Android back gesture do: the dialog closes itself and only says so.
    ['the browser', () => act(() => { dialog().close() })],
  ])('closes by %s and gives focus back to Meer', (_name, close) => {
    render()
    openMore()
    expect(isOpen()).toBe(true)
    close()
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(more.current)
  })

  it('stays open on a press inside it that leads nowhere', () => {
    render()
    openMore()
    press(inSheet('h2'))
    expect(isOpen()).toBe(true)
  })

  it('goes to a page and closes', () => {
    render()
    openMore()
    press(inSheet('a[href="/records"]'))
    expect(window.location.pathname).toBe('/records')
    expect(isOpen()).toBe(false)
  })

  // The one the drawer it replaced was a trap for: no route changes, so nothing else would close it.
  it('closes on the page already open, and marks that page', () => {
    render({ active: '/health' })
    openMore()
    const current = inSheet('.more-sheet [aria-current="page"]')
    expect(current.getAttribute('href')).toBe('/health')
    press(current)
    expect(isOpen()).toBe(false)
  })
})

describe('the status in more', () => {
  it('says how it stands on its row, with nothing on Meer when all is well', () => {
    render({ status: FINE })
    expect(more.current!.querySelector('.status-dot')).toBeNull()
    expect(more.current!.getAttribute('aria-label')).toBeNull()
    openMore()
    expect(inSheet('[data-testid="more-status"]').textContent).toBe('Statusalle bronnen zijn bijgewerkt')
  })

  it('puts a dot on Meer when there is a problem, and says so', () => {
    render({ status: WRONG })
    expect(more.current!.querySelector('.status-dot')).not.toBeNull()
    expect(more.current!.getAttribute('aria-label')).toBe('Meer, 1 probleem')
  })

  it('claims nothing before the status is known', () => {
    render({ status: { loaded: false, state: '', problems: 0, problemsText: null } })
    expect(more.current!.querySelector('.status-dot')).toBeNull()
    openMore()
    expect(inSheet('[data-testid="more-status"]').textContent).toBe('Status')
  })

  // The dot still says there is a problem; the word beside it is the sync's.
  it('does not colour "syncing" as a problem', () => {
    render({ status: { loaded: true, state: 'bezig met synchroniseren', problems: 1, problemsText: '1 probleem' } })
    openMore()
    expect(inSheet('.more-state').textContent).toBe('bezig met synchroniseren')
    expect(inSheet('.more-state').hasAttribute('data-problem')).toBe(false)
    expect(more.current!.querySelector('.status-dot')).not.toBeNull()
  })

  it('closes, and asks for the status once', () => {
    const onOpenStatus = vi.fn()
    render({ status: FINE, onOpenStatus })
    openMore()
    press(inSheet('[data-testid="more-status"]'))
    expect(onOpenStatus).toHaveBeenCalledTimes(1)
    expect(isOpen()).toBe(false)
  })
})

describe('signing out from more', () => {
  it('signs out', () => {
    const onSignOut = vi.fn()
    render({ onSignOut })
    openMore()
    expect(inSheet('[data-testid="more-person"]').textContent).toContain('Wilma')
    press(inSheet('[data-testid="more-sign-out"]'))
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })

  it('stays open and says why when that fails', () => {
    render()
    openMore()
    press(inSheet('[data-testid="more-sign-out"]'))
    render({ signOutError: 'Uitloggen is niet gelukt.' })
    expect(isOpen()).toBe(true)
    expect(inSheet('[role="alert"]').textContent).toBe('Uitloggen is niet gelukt.')
  })
})
