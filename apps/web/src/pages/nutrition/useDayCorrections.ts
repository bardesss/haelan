import { useCallback, useSyncExternalStore } from 'react'
import { notifyManager, useQueryClient } from '@tanstack/react-query'
import type { Query } from '@tanstack/react-query'
import { dayMetricTarget } from '@haelan/core/target-key'
import { queryKeys } from '../../api/queryKeys.js'
import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { useCorrections } from '../period/useCorrections.js'
import type { Corrections } from '../period/useCorrections.js'

export interface DayCorrections extends Omit<Corrections, 'write'> {
  /** The overrides could not be read again, so the list of them may be old. */
  overridesFailed: boolean
  /** Marks a partly logged day as complete. */
  complete: (localDate: string) => void
}

const isShown = (resource: unknown, { state }: Query) => resource === 'nutrition-period' || resource === 'overrides'
  // Not its first read: nothing of the day is shown yet, and the day itself can be put right.
  || (resource === 'nutrition-day' && state.data !== undefined)

/** Marking a day complete, undoing that, excluding one food or drink, and putting an excluded day or entry back. */
export function useDayCorrections(): DayCorrections {
  const { t } = useTranslation()
  const personId = useSession().data?.personId
  const queryClient = useQueryClient()
  const { write, ...corrections } = useCorrections(isShown)
  const overridesFailed = useSyncExternalStore(
    useCallback((changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [queryClient]),
    () => queryClient.getQueryState(queryKeys.resource(personId ?? '', 'overrides'))?.status === 'error',
  )
  const complete = (localDate: string) => write(localDate, {
    scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric: 'nutrition' }), action: 'confirm',
    reason: t('nutrition.period.panel.completeReason'),
  })
  return { ...corrections, overridesFailed, complete }
}
