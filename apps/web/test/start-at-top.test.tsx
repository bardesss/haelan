// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { matchRoute, navigate, useRoute } from '../src/router.js'
import { ROUTES } from '../src/routes.js'
import { useStartAtTop } from '../src/ui/startAtTop.js'

function Page() {
  const route = useRoute()
  useStartAtTop(ROUTES.find((r) => matchRoute(r.path, route))?.path ?? 'not-found')
  return null
}

let container: HTMLDivElement
let root: Root
const scrollTo = vi.fn()

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  scrollTo.mockClear()
  vi.stubGlobal('scrollTo', scrollTo)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

function mount(at: string): void {
  window.history.replaceState(null, '', at)
  act(() => { root.render(<Page />) })
}
const go = (to: string) => act(() => { navigate(to) })
// What Back and Forward do: the address is already the other one when popstate says so.
function back(to: string): void {
  window.history.replaceState(null, '', to)
  act(() => { window.dispatchEvent(new PopStateEvent('popstate')) })
}

describe('where a page opens', () => {
  it('starts another page at the top', () => {
    mount('/sleep')
    go('/activity')
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0)
  })

  it('leaves the first page to the browser', () => {
    mount('/sleep')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it.each([
    ['from night to night', '/sleep/night/2026-09-05', '/sleep/night/2026-09-06'],
    ['when only the period changes', '/sleep', '/sleep?range=week'],
  ])('keeps the place %s', (_name, from, to) => {
    mount(from)
    go(to)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('leaves an address with a # to the page', () => {
    mount('/sleep')
    go('/settings#google')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('leaves Back to the browser, and starts at the top again after it', () => {
    mount('/sleep')
    go('/activity')
    scrollTo.mockClear()
    back('/sleep')
    expect(scrollTo).not.toHaveBeenCalled()
    go('/recovery')
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0)
  })
})
