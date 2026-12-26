import { useLayoutEffect, useRef } from 'react'
import { lastMoveWasOurs } from '../router.js'

/**
 * Opens another page at its top. navigate() is pushState, which leaves the window where the last
 * page was scrolled to, so a page whose data is already here opened halfway down.
 *
 * `pattern` is the matched route, not the address: the next night and another period are the same
 * page, and keep the place. Back and Forward are the browser's, which puts them back where they
 * were, and an address with a # says itself what to show.
 */
export function useStartAtTop(pattern: string): void {
  const previous = useRef(pattern)
  useLayoutEffect(() => {
    if (previous.current === pattern) return
    previous.current = pattern
    if (lastMoveWasOurs() && window.location.hash === '') window.scrollTo(0, 0)
  }, [pattern])
}
