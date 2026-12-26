import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { apiGet, apiSend } from '../api/client.js'
import type { ApiError } from '../api/client.js'
import { useSession } from '../auth/session.js'

/** What GET /api/settings/backfill-horizon answers: how far back daily history goes, for everyone. */
export interface BackfillHorizon {
  days: number
  /** The only values the server takes. */
  choices: number[]
}

/** One entry for the whole server: this is not about one person. */
export function backfillHorizonKey(): readonly unknown[] {
  return ['backfill-horizon']
}

export function useBackfillHorizon(): UseQueryResult<BackfillHorizon, ApiError> {
  const session = useSession()
  return useQuery({
    queryKey: backfillHorizonKey(),
    enabled: session.data !== undefined,
    queryFn: () => apiGet<BackfillHorizon>('/api/settings/backfill-horizon'),
  })
}

/** Admin only: the route refuses anyone else. */
export function useSaveBackfillHorizon(): UseMutationResult<{ backfillHorizonDays: number }, ApiError, { days: number }> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input) => apiSend<{ backfillHorizonDays: number }>('PUT', '/api/settings/backfill-horizon', input),
    // Put in the cache at once, so the old value never comes back for a moment. A read that was
    // already under way may still hold it, so that one is dropped first.
    onSuccess: async ({ backfillHorizonDays }) => {
      await queryClient.cancelQueries({ queryKey: backfillHorizonKey() })
      queryClient.setQueryData<BackfillHorizon>(backfillHorizonKey(), (now) => now && { ...now, days: backfillHorizonDays })
    },
  })
}
