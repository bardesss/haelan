import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult } from '@tanstack/react-query'
import { apiGet, apiSend } from '../api/client.js'
import type { ApiError } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { requirePersonId } from './useAnnotations.js'
import { statusKey } from './useStatusPanel.js'

// Mirrors the shape GET /api/v1/p/:personId/data-types sends (apps/server/src/routes/v1/dataTypes.ts):
// every catalogue type the sync engine can fetch at all, not only the ones it fetches through a
// `list` call -- `floors` and `total-calories` are in here too, fetched by rollup. `excluded` is
// the store's own vocabulary (ExcludedDataTypeStore keeps exclusions, not inclusions), carried
// through unchanged so the one place that flips it to "is this being synced" stays DataTypePicker.
export interface DataTypeChoice {
  id: string
  tier: 'daily' | 'intraday'
  excluded: boolean
  // Only on food and drinks (INTAKE_DATA_TYPES below): whether any is stored at all, switched off
  // or not, and whether the phone app sent some of it.
  hasData?: boolean
  fromPhone?: boolean
}

interface DataTypesResponse { items: DataTypeChoice[] }

/** The two types the Nutrition page is made of, and the only two that say whether they have data. */
export const INTAKE_DATA_TYPES: readonly string[] = ['nutrition-log', 'hydration-log']

/**
 * Whether this person ever logged any food or drink: null when that is not known.
 *
 * Takes DataTypes.answer, so a request that is still open or has failed reads as null and not as
 * "never". `false` is a claim about both types, so it needs an answer about both.
 */
export function everLoggedIntake(answer: readonly DataTypeChoice[] | undefined): boolean | null {
  const stored = INTAKE_DATA_TYPES.map((id) => answer?.find((item) => item.id === id)?.hasData)
  if (stored.includes(true)) return true
  return stored.every((hasData) => hasData === false) ? false : null
}

/** Shared by the query and the mutation's invalidation below, so both agree on what changed. */
export function dataTypesKey(personId: string): readonly unknown[] {
  return queryKeys.resource(personId, 'data-types')
}

export interface DataTypes {
  items: DataTypeChoice[]
  // The same list, or undefined when there is none to go by: the request is still open, or it failed
  // without ever having been answered. `items` turns both into an empty list. A later request that
  // fails leaves the last answer standing, so this can be here while isError is true.
  answer: readonly DataTypeChoice[] | undefined
  isPending: boolean
  isError: boolean
  // Read only by ErrorState's own not_found branch (see its comment) - DataTypes.tsx has to reach
  // through this narrowed shape to hand ErrorState the underlying query's error, the same reason
  // useSourceNames.ts's SourceNames carries one too.
  error: unknown
}

export function useDataTypes(): DataTypes {
  const session = useSession()
  const personId = session.data?.personId
  const query = useQuery({
    queryKey: dataTypesKey(personId ?? ''),
    // Same race useSourceNames and useSeries guard: asking before the session resolves would cache
    // an answer under a key naming no person.
    enabled: personId !== undefined,
    queryFn: () => apiGet<DataTypesResponse>(`/api/v1/p/${personId!}/data-types`),
  })

  return {
    items: query.data?.items ?? [],
    answer: query.data?.items,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
  }
}

/**
 * Asks for the data types again when the reader opens another page and the answer has gone stale,
 * for the menu, which the shell draws once and never mounts again.
 *
 * A finished sync already refreshes this with everything else of the person (useStatusPanel.ts's
 * refreshPersonData). An upload from the phone is no sync and announces nothing: a page's own reads
 * pick it up by mounting, and without this the menu would keep its old answer until a reload.
 *
 * `page` is the matched route rather than the address, so stepping through periods asks nothing.
 */
export function useRefreshDataTypesOnPageChange(page: string): void {
  const session = useSession()
  const personId = session.data?.personId
  const queryClient = useQueryClient()
  const previous = useRef(page)
  useEffect(() => {
    if (previous.current === page) return
    previous.current = page
    if (personId === undefined) return
    // cancelRefetch off, so a card on the new page that has just asked the same is not asked over.
    void queryClient.refetchQueries(
      { queryKey: dataTypesKey(personId), exact: true, type: 'active', stale: true },
      { cancelRefetch: false },
    )
  }, [page, personId, queryClient])
}

export function useSetDataTypes(): UseMutationResult<{ excluded: string[] }, ApiError, { excluded: string[] }> {
  const session = useSession()
  const personId = session.data?.personId
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input) => {
      const id = requirePersonId(personId)
      return apiSend<{ excluded: string[] }>('PUT', `/api/v1/p/${id}/data-types`, input)
    },
    onSuccess: ({ excluded }) => {
      if (personId === undefined) return
      // Written at once: the next press sends the whole list again, made from what is in here, and
      // from the old answer it would turn this change back.
      const off = new Set(excluded)
      queryClient.setQueryData<{ items: DataTypeChoice[] }>(dataTypesKey(personId), (known) => known && {
        ...known, items: known.items.map((item) => ({ ...item, excluded: off.has(item.id) })),
      })
      void queryClient.invalidateQueries({ queryKey: dataTypesKey(personId) })
      // A type turned off leaves the status panel's failures and missing permissions too.
      void queryClient.invalidateQueries({ queryKey: statusKey(personId) })
    },
  })
}
