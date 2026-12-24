import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { ALL_SOURCES } from '../controls/source.js'
import type { NutritionDayData } from './periodTypes.js'

/**
 * What was eaten and drunk on one day, for the Nutrition page's open panel (GET
 * /nutrition/day/:date). `localDate` is null while no day is open, which asks for nothing. The
 * source is the page's own, resolved as usePeriodRead's is.
 */
export function useNutritionDay(localDate: string | null, source: string): UseQueryResult<NutritionDayData> {
  const session = useSession()
  const personId = session.data?.personId
  return useQuery({
    // The resource name is what useAnnotations invalidates after a write lands.
    queryKey: [...queryKeys.resource(personId ?? '', 'nutrition-day'), localDate, source],
    enabled: personId !== undefined && localDate !== null,
    queryFn: () => {
      const query = source === ALL_SOURCES ? '' : `?${new URLSearchParams({ source }).toString()}`
      return apiGet<NutritionDayData>(`/api/v1/p/${personId!}/nutrition/day/${encodeURIComponent(localDate!)}${query}`)
    },
  })
}
