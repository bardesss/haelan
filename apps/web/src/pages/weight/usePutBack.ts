import { useCallback, useState } from 'react'
import { ApiError } from '../../api/apiError.js'
import { useRemoveOverride } from '../../data/useAnnotations.js'

export type PutBackState = 'saving' | 'failed' | 'waiting' | null

/**
 * Putting excluded weigh-ins back, and how each went. Held by the page rather than the panel: an
 * exclusion taken away but not applied yet is still in the read, and a panel opened again on it must
 * not offer to remove it a second time.
 */
export function usePutBack(): {
  stateOf: (overrideId: string) => PutBackState
  putBack: (overrideId: string, onApplied: () => void) => void
  /** For a panel opened anew: a failure belongs to the attempt before it. */
  forgetFailures: () => void
} {
  const { mutateAsync } = useRemoveOverride()
  const [states, setStates] = useState<Readonly<Record<string, PutBackState>>>({})
  const putBack = useCallback((overrideId: string, onApplied: () => void) => {
    const set = (state: PutBackState) => setStates((was) => ({ ...was, [overrideId]: state }))
    set('saving')
    mutateAsync({ overrideId }).then(({ applied }) => {
      set(applied ? null : 'waiting')
      if (applied) onApplied()
      // Gone already (404): put back before this page was opened, and the read has not caught up.
    }, (error: unknown) => set(error instanceof ApiError && error.status === 404 ? 'waiting' : 'failed'))
  }, [mutateAsync])
  const forgetFailures = useCallback(() => setStates((was) => (
    Object.fromEntries(Object.entries(was).filter(([, state]) => state !== 'failed')))), [])
  return { stateOf: (overrideId) => states[overrideId] ?? null, putBack, forgetFailures }
}
