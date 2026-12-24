import { useCallback, useEffect, useRef, useState } from 'react'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import type { Query } from '@tanstack/react-query'
import { useSession } from '../../auth/session.js'
import { isOverrideChanged, useWriteOverride } from '../../data/useAnnotations.js'
import type { WriteOverrideInput } from '../../data/useAnnotations.js'
import { usePutBack } from './usePutBack.js'
import type { PutBackState } from './usePutBack.js'

/** `changed` is a refusal: something else was stored there since it was read, and is kept. */
export type CorrectionState = PutBackState | 'changed'

/** One entry of a panel, by the scope and the key an override names it with. */
export type EntryTarget = Pick<WriteOverrideInput, 'scope' | 'targetKey'>

export interface Corrections {
  /** How the last correction under this key went; `overrideId` is what now stands on it, or null. */
  stateOf: (key: string, overrideId: string | null) => CorrectionState
  /** While what the page shows is read again: its ids may be old, so nothing is sent. */
  refreshing: boolean
  /** Stores an override where nothing stands. */
  write: (key: string, input: Omit<WriteOverrideInput, 'replaces'>) => void
  /** Excludes one entry, under its target key. Settings lists it by `reason`. */
  exclude: (target: EntryTarget, reason: string) => void
  /** Takes away what stands on a day or an entry: a confirmation, or an exclusion. */
  remove: (key: string, overrideId: string, onApplied?: () => void) => void
  /** For a panel opened anew: a failure belongs to the attempt before it. */
  forgetFailures: () => void
}

/** `applied` is saved and worked out, and waits only for the read that shows it. */
type Correction = CorrectionState | 'applied'

/** Each `applied` as waiting; the same object when there is none, so nothing is drawn again. */
function settled(was: Readonly<Record<string, Correction>>): Readonly<Record<string, Correction>> {
  if (!Object.values(was).includes('applied')) return was
  return Object.fromEntries(Object.entries(was).map(([key, state]) => [key, state === 'applied' ? 'waiting' : state]))
}

/**
 * Corrections made from a panel, without a dialog, and how each went. Held by the page for
 * usePutBack's reason. An override gets a new id every time, so the next correction waits for the
 * read that has it. `isShown` picks the reads that carry those ids; keep it outside the component.
 */
export function useCorrections(isShown: (resource: unknown, query: Query) => boolean): Corrections {
  const personId = useSession().data?.personId
  const queryClient = useQueryClient()
  const { mutateAsync } = useWriteOverride()
  const { stateOf: removalOf, putBack, forgetFailures: forgetRemovals } = usePutBack()
  // By the caller's key: an entry's target key, or the day marked complete.
  const [writes, setWrites] = useState<Readonly<Record<string, Correction>>>({})
  // By override id, which never comes back: one that is still in the read is old.
  const [removed, setRemoved] = useState<Readonly<Record<string, Correction>>>({})
  const sending = useRef(new Set<string>())
  const reads = {
    predicate: (query: Query) => query.queryKey[0] === 'person' && query.queryKey[1] === personId && isShown(query.queryKey[2], query),
  }
  const refreshing = useIsFetching(reads) > 0
  // A read that failed or does not show the correction yet leaves it saved, not to be offered again.
  useEffect(() => {
    if (refreshing) return
    setWrites(settled)
    setRemoved(settled)
  }, [refreshing])
  const setWrite = (key: string, state: Correction) => setWrites((was) => ({ ...was, [key]: state }))

  const write = (key: string, input: Omit<WriteOverrideInput, 'replaces'>) => {
    // Asked of the client, which knows of a new read before this is drawn again.
    if (sending.current.has(key) || queryClient.isFetching(reads) > 0) return
    sending.current.add(key)
    setWrite(key, 'saving')
    // Offered only where nothing stands.
    mutateAsync({ ...input, replaces: null }).then(({ applied }) => setWrite(key, applied ? 'applied' : 'waiting'),
      (error: unknown) => setWrite(key, isOverrideChanged(error) ? 'changed' : 'failed'))
      .finally(() => sending.current.delete(key))
  }
  const exclude = (target: EntryTarget, reason: string) => write(target.targetKey, { ...target, action: 'exclude', reason })
  const remove = (key: string, overrideId: string, onApplied: () => void = () => {}) => {
    if (queryClient.isFetching(reads) > 0) return
    // What was said of writing it is over, or it would be said again once this is undone.
    setWrite(key, null)
    putBack(overrideId, () => {
      setRemoved((was) => ({ ...was, [overrideId]: 'applied' }))
      onApplied()
    })
  }
  const forgetFailures = useCallback(() => {
    forgetRemovals()
    setWrites((was) => Object.fromEntries(Object.entries(was).filter(([, state]) => state !== 'failed' && state !== 'changed')))
  }, [forgetRemovals])
  const stateOf = (key: string, overrideId: string | null): CorrectionState => {
    const written = writes[key]
    // A refusal is said beside what the day turned out to hold.
    const refused = written === 'changed' ? written : null
    const state = (overrideId === null ? written : removalOf(overrideId) ?? removed[overrideId] ?? refused) ?? null
    if (state !== 'applied') return state
    return refreshing ? 'saving' : 'waiting'
  }
  return { stateOf, refreshing, write, exclude, remove, forgetFailures }
}
