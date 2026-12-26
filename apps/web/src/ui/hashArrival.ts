import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { subscribeToRoute } from '../router.js'

/** The element the address names after its #, or '' for none. A malformed escape (#%E0) names nothing. */
export function hashTarget(): string {
  if (typeof window === 'undefined') return ''
  try {
    return decodeURIComponent(window.location.hash.slice(1))
  } catch {
    return ''
  }
}

/** False while something on the page still has to grow, which would push the target away again. */
export const PageSettled = createContext(true)

/**
 * Brings the element `id` into view when the address asks for it: on arrival, and again for every
 * link pressed later, also the same one twice. The browser does neither, since the router moves
 * the address with pushState.
 *
 * It waits for `ready`: scrolling before the content above has its final height would leave the
 * reader somewhere else a moment later. The page can hold it longer with `PageSettled`. `onAsked` runs at once, before the wait.
 */
export function useHashArrival(id: string | undefined, ready: boolean, onAsked?: () => void): void {
  const [asked, setAsked] = useState(false)
  const settled = useContext(PageSettled)
  const latest = useRef(onAsked)
  latest.current = onAsked

  useEffect(() => {
    if (id === undefined) return
    const look = (): void => {
      if (hashTarget() !== id) return
      latest.current?.()
      setAsked(true)
    }
    look()
    window.addEventListener('hashchange', look)
    const stop = subscribeToRoute(look)
    return () => {
      window.removeEventListener('hashchange', look)
      stop()
    }
  }, [id])

  useEffect(() => {
    if (!asked || !ready || !settled || id === undefined) return
    setAsked(false)
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
  }, [asked, ready, settled, id])
}
