import { useCallback, useRef, useState } from 'react'
import { ApiError } from '../../api/apiError.js'
import { useRemoveOverride } from '../../data/useAnnotations.js'

export type PutBackState = 'saving' | 'failed' | 'waiting' | null

/**
 * Taking overrides away (an excluded weigh-in or day put back, a day no longer marked complete), and
 * how each went. Held by the page rather than the panel: an override taken away but not applied yet
 * is still in the read, and a panel opened again on it must not offer to remove it a second time.
 */
export function usePutBack(): {
  stateOf: (overrideId: string) => PutBackState
  putBack: (overrideId: string, onApplied: () => void) => void
  /** For a panel opened anew: a failure belongs to the attempt before it. */
  forgetFailures: () => void
} {
  const { mutateAsync } = useRemoveOverride()
  const [states, setStates] = useState<Readonly<Record<string, PutBackState>>>({})
  // A ref, since two presses can come before the state is drawn.
  const sending = useRef(new Set<string>())
  const putBack = useCallback((overrideId: string, onApplied: () => void) => {
    if (sending.current.has(overrideId)) return
    sending.current.add(overrideId)
    const set = (state: PutBackState) => setStates((was) => ({ ...was, [overrideId]: state }))
    set('saving')
    mutateAsync({ overrideId }).then(({ applied }) => {
      set(applied ? null : 'waiting')
      if (applied) onApplied()
      // Gone already (404): put back before this page was opened, and the read has not caught up.
    }, (error: unknown) => set(error instanceof ApiError && error.status === 404 ? 'waiting' : 'failed'))
      .finally(() => sending.current.delete(overrideId))
  }, [mutateAsync])
  const forgetFailures = useCallback(() => setStates((was) => (
    Object.fromEntries(Object.entries(was).filter(([, state]) => state !== 'failed')))), [])
  return { stateOf: (overrideId) => states[overrideId] ?? null, putBack, forgetFailures }
}
