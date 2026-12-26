import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { overridesPath } from './useAnnotations.js'
import type { StoredOverride } from './useAnnotations.js'

interface OverridesResponse { items: StoredOverride[] }

/**
 * Every override this person has ever written, across all three scopes. GET /overrides carries no
 * range at all (overridesPath's own comment on useAnnotations.ts says why: this list wants every
 * correction regardless, not a window of them), so this reads it directly with the same query key
 * useAnnotations' own `overrides` query uses, rather than going through useAnnotations itself,
 * which would bundle the identical request with a notes and an events read scoped to a range this
 * page has no chart to draw and no use for. Sharing the key (queryKeys.resource(personId,
 * 'overrides')) is what matters: useWriteOverride and useRemoveOverride both invalidate on exactly
 * that key regardless of which hook first populated it, the same device useSyncStatus.ts's own
 * dedicated single-resource query uses.
 */
export function useOverridesList(): UseQueryResult<OverridesResponse> {
  const session = useSession()
  const personId = session.data?.personId
  return useQuery({
    queryKey: queryKeys.resource(personId ?? '', 'overrides'),
    enabled: personId !== undefined,
    queryFn: () => apiGet<OverridesResponse>(overridesPath(personId!)),
  })
}
