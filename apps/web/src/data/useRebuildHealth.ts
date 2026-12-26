import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import type { ApiError } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'

/** One person in GET /api/settings/rebuild (routes/maintenance.ts), which lists everybody, also
 *  somebody whose history was never rebuilt. */
export interface RebuildPersonState {
  personId: string
  displayName: string
  quarantined: boolean
  awaitingRebuild: boolean
  droppedPages: number
  producedNothing: boolean
  lastErrorAtMs: number | null
  lastError: string | null
  lastSuccessAtMs: number | null
  consecutiveFailures: number
  drops: { dataType: string, reason: string, pages: number }[]
}

export interface RebuildHealthStatus {
  people: RebuildPersonState[]
  /** Whether a rebuild runs right now: one for the whole household. */
  rebuildInFlight: boolean
}

/** How everybody's history stands. For an admin only: the server refuses it to anyone else. */
export function useRebuildHealth(): UseQueryResult<RebuildHealthStatus, ApiError> {
  const session = useSession()
  return useQuery<RebuildHealthStatus, ApiError>({
    queryKey: queryKeys.rebuildHealth(),
    enabled: session.data !== undefined,
    queryFn: () => apiGet<RebuildHealthStatus>('/api/settings/rebuild'),
  })
}
