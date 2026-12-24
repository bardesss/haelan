import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { notifyManager, useIsFetching, useQueryClient } from '@tanstack/react-query'
import type { Query } from '@tanstack/react-query'
import { dayMetricTarget } from '@haelan/core/target-key'
import { queryKeys } from '../../api/queryKeys.js'
import { useSession } from '../../auth/session.js'
import { isOverrideChanged, useWriteOverride } from '../../data/useAnnotations.js'
import type { WriteOverrideInput } from '../../data/useAnnotations.js'
import { useTranslation } from '../../i18n/index.js'
import { usePutBack } from '../period/usePutBack.js'
import type { PutBackState } from '../period/usePutBack.js'

/** `changed` is a refusal: something else was stored on the day or entry since it was read, and is kept. */
export type DayState = PutBackState | 'changed'

/** One food or one drink, by the scope and the key an override names it with. */
export type EntryTarget = Pick<WriteOverrideInput, 'targetKey'> & { scope: 'session' | 'sample' }

export interface DayCorrections {
  /** How the last correction of a day, or of an entry by its target key, went; `overrideId` is what now stands on it, or null. */
  stateOf: (key: string, overrideId: string | null) => DayState
  /** While the period, the open day or the overrides are read again: their ids may be old, so nothing is sent. */
  refreshing: boolean
  /** The overrides could not be read again, so the list of them may be old. */
  overridesFailed: boolean
  /** Marks a partly logged day as complete. */
  complete: (localDate: string) => void
  /** Excludes one food or one drink. `name` is what Settings lists it by. */
  exclude: (target: EntryTarget, name: string) => void
  /** Takes away what stands on a day or an entry: a confirmation, or an exclusion. */
  remove: (key: string, overrideId: string, onApplied?: () => void) => void
  /** For a panel opened anew: a failure belongs to the attempt before it. */
  forgetFailures: () => void
}

/** `applied` is saved and worked out, and waits only for the read that shows it. */
type Correction = DayState | 'applied'

/** Each `applied` as waiting; the same object when there is none, so nothing is drawn again. */
function settled(was: Readonly<Record<string, Correction>>): Readonly<Record<string, Correction>> {
  if (!Object.values(was).includes('applied')) return was
  return Object.fromEntries(Object.entries(was).map(([key, state]) => [key, state === 'applied' ? 'waiting' : state]))
}

/**
 * Marking a day complete, undoing that, excluding one food or drink, and putting an excluded day or
 * entry back. Held by the page for usePutBack's reason. An override gets a new id every time, so the
 * next correction waits for the read that has it.
 */
export function useDayCorrections(): DayCorrections {
  const { t } = useTranslation()
  const personId = useSession().data?.personId
  const queryClient = useQueryClient()
  const { mutateAsync } = useWriteOverride()
  const { stateOf: removalOf, putBack, forgetFailures: forgetRemovals } = usePutBack()
  // By the day it marks complete, or the target key of the entry it excludes.
  const [writes, setWrites] = useState<Readonly<Record<string, Correction>>>({})
  // By override id, which never comes back: one that is still in the read is old.
  const [removed, setRemoved] = useState<Readonly<Record<string, Correction>>>({})
  const sending = useRef(new Set<string>())
  const reads = {
    predicate: ({ queryKey, state }: Query) => queryKey[0] === 'person' && queryKey[1] === personId
      && (queryKey[2] === 'nutrition-period' || queryKey[2] === 'overrides'
        // Not its first read: nothing of the day is shown yet, and the day itself can be put right.
        || (queryKey[2] === 'nutrition-day' && state.data !== undefined)),
  }
  const refreshing = useIsFetching(reads) > 0
  const overridesFailed = useSyncExternalStore(
    useCallback((changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [queryClient]),
    () => queryClient.getQueryState(queryKeys.resource(personId ?? '', 'overrides'))?.status === 'error',
  )
  // A read that failed or does not show the correction yet leaves it saved, not to be offered again.
  useEffect(() => {
    if (refreshing) return
    setWrites(settled)
    setRemoved(settled)
  }, [refreshing])
  const setWrite = (key: string, state: Correction) => setWrites((was) => ({ ...was, [key]: state }))

  const write = (key: string, input: WriteOverrideInput) => {
    // Asked of the client, which knows of a new read before this is drawn again.
    if (sending.current.has(key) || queryClient.isFetching(reads) > 0) return
    sending.current.add(key)
    setWrite(key, 'saving')
    // Offered only where nothing stands.
    mutateAsync({ ...input, replaces: null }).then(({ applied }) => setWrite(key, applied ? 'applied' : 'waiting'),
      (error: unknown) => setWrite(key, isOverrideChanged(error) ? 'changed' : 'failed'))
      .finally(() => sending.current.delete(key))
  }
  const complete = (localDate: string) => write(localDate, {
    scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric: 'nutrition' }), action: 'confirm',
    reason: t('nutrition.period.panel.completeReason'),
  })
  const exclude = (target: EntryTarget, name: string) =>
    write(target.targetKey, { ...target, action: 'exclude', reason: t('nutrition.period.panel.excludeReason', { name }) })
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
  const stateOf = (key: string, overrideId: string | null): DayState => {
    const written = writes[key]
    // A refusal is said beside what the day turned out to hold.
    const refused = written === 'changed' ? written : null
    const state = (overrideId === null ? written : removalOf(overrideId) ?? removed[overrideId] ?? refused) ?? null
    if (state !== 'applied') return state
    return refreshing ? 'saving' : 'waiting'
  }
  return { stateOf, refreshing, overridesFailed, complete, exclude, remove, forgetFailures }
}
