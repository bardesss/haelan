import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { eventsPath, withoutHarvest } from './useAnnotations.js'
import type { StoredEvent } from './useAnnotations.js'

/** The key useAnnotations gives the same day's events, so the two share one answer. */
export function dayEventsKey(personId: string, localDate: string): readonly unknown[] {
  return queryKeys.resource(personId, 'events', { from: localDate, to: localDate })
}

/** One day's events themselves, with the ids, times, values and notes the day log leaves out. */
export function useDayEvents(localDate: string): UseQueryResult<{ items: StoredEvent[] }> {
  const personId = useSession().data?.personId
  return useQuery({
    queryKey: dayEventsKey(personId ?? '', localDate),
    enabled: personId !== undefined,
    queryFn: () => apiGet<{ items: StoredEvent[] }>(eventsPath(personId!, { from: localDate, to: localDate })),
    select: withoutHarvest,
  })
}
