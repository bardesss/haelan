import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { notifyManager, useIsFetching, useQueryClient } from '@tanstack/react-query'
import type { Query } from '@tanstack/react-query'
import { dayMetricTarget } from '@haelan/core/target-key'
import { queryKeys } from '../../api/queryKeys.js'
import { useSession } from '../../auth/session.js'
import { isOverrideChanged, useWriteOverride } from '../../data/useAnnotations.js'
import { useTranslation } from '../../i18n/index.js'
import { usePutBack } from '../period/usePutBack.js'
import type { PutBackState } from '../period/usePutBack.js'

/** `changed` is a refusal: something else was stored on the day since it was read, and is kept. */
export type DayState = PutBackState | 'changed'

export interface DayCorrections {
  /** How the last correction of a day went; `overrideId` is what now stands on it, or null. */
  stateOf: (localDate: string, overrideId: string | null) => DayState
  /** While the period or the overrides are read again: their ids may be old, so nothing is sent. */
  refreshing: boolean
  /** The overrides could not be read again, so the list of them may be old. */
  overridesFailed: boolean
  /** Marks a partly logged day as complete. */
  complete: (localDate: string) => void
  /** Takes away what stands on a day: its confirmation, or an exclusion. */
  remove: (localDate: string, overrideId: string, onApplied?: () => void) => void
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
 * Marking a day complete, undoing that, and putting an excluded day back. Held by the page for
 * usePutBack's reason. A day's override gets a new id every time, so the next correction waits for
 * the read that has it.
 */
export function useDayCorrections(): DayCorrections {
  const { t } = useTranslation()
  const personId = useSession().data?.personId
  const queryClient = useQueryClient()
  const { mutateAsync } = useWriteOverride()
  const { stateOf: removalOf, putBack, forgetFailures: forgetRemovals } = usePutBack()
  const [completions, setCompletions] = useState<Readonly<Record<string, Correction>>>({})
  // By override id, which never comes back: one that is still in the read is old.
  const [removed, setRemoved] = useState<Readonly<Record<string, Correction>>>({})
  const sending = useRef(new Set<string>())
  const reads = {
    predicate: ({ queryKey }: Query) => queryKey[0] === 'person' && queryKey[1] === personId
      && (queryKey[2] === 'nutrition-period' || queryKey[2] === 'overrides'),
  }
  const refreshing = useIsFetching(reads) > 0
  const overridesFailed = useSyncExternalStore(
    useCallback((changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [queryClient]),
    () => queryClient.getQueryState(queryKeys.resource(personId ?? '', 'overrides'))?.status === 'error',
  )
  // A read that failed or does not show the correction yet leaves it saved, not to be offered again.
  useEffect(() => {
    if (refreshing) return
    setCompletions(settled)
    setRemoved(settled)
  }, [refreshing])
  const setCompletion = (localDate: string, state: Correction) => setCompletions((was) => ({ ...was, [localDate]: state }))

  const complete = (localDate: string) => {
    // Asked of the client, which knows of a new read before this is drawn again.
    if (sending.current.has(localDate) || queryClient.isFetching(reads) > 0) return
    sending.current.add(localDate)
    setCompletion(localDate, 'saving')
    mutateAsync({
      scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric: 'nutrition' }), action: 'confirm',
      reason: t('nutrition.period.panel.completeReason'),
      // Offered only on a day on which nothing stands.
      replaces: null,
    }).then(({ applied }) => setCompletion(localDate, applied ? 'applied' : 'waiting'),
      (error: unknown) => setCompletion(localDate, isOverrideChanged(error) ? 'changed' : 'failed'))
      .finally(() => sending.current.delete(localDate))
  }
  const remove = (localDate: string, overrideId: string, onApplied: () => void = () => {}) => {
    if (queryClient.isFetching(reads) > 0) return
    // What was said of marking it complete is over, or it would be said again once this is undone.
    setCompletion(localDate, null)
    putBack(overrideId, () => {
      setRemoved((was) => ({ ...was, [overrideId]: 'applied' }))
      onApplied()
    })
  }
  const forgetFailures = useCallback(() => {
    forgetRemovals()
    setCompletions((was) => Object.fromEntries(Object.entries(was).filter(([, state]) => state !== 'failed' && state !== 'changed')))
  }, [forgetRemovals])
  const stateOf = (localDate: string, overrideId: string | null): DayState => {
    const completion = completions[localDate]
    // A refusal is said beside what the day turned out to hold.
    const refused = completion === 'changed' ? completion : null
    const state = (overrideId === null ? completion : removalOf(overrideId) ?? removed[overrideId] ?? refused) ?? null
    if (state !== 'applied') return state
    return refreshing ? 'saving' : 'waiting'
  }
  return { stateOf, refreshing, overridesFailed, complete, remove, forgetFailures }
}
