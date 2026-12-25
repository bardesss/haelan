import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryState, UseQueryResult } from '@tanstack/react-query'
import type { LogbookOverview } from '@haelan/core/logbook'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { useToday } from '../controls/useToday.js'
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

// How often, and how many times, to ask again while the server still names an earlier day than this
// device does. A clock a minute behind gives in within that; one further behind has the last word.
const SERVER_DAY_MS = 5_000
const SERVER_DAY_TRIES = 12

/** Whether an answer names a day before `clientToday` and is worth asking for again. */
function isBehind(state: QueryState<LogbookOverview> | undefined, clientToday: string): boolean {
  return state?.data !== undefined && state.data.today < clientToday
    && state.dataUpdateCount + state.errorUpdateCount <= SERVER_DAY_TRIES
}

export interface Logbook {
  overview: UseQueryResult<LogbookOverview>
  /** The day the page goes by: the server's, or this device's while the server has named none. */
  today: string
  /** False while the two disagree and the server is being asked again: no day is then called Today. */
  named: boolean
}

/** The whole logbook in short, and which day is today on it. */
export function useLogbookOverview(): Logbook {
  const session = useSession().data
  const personId = session?.personId
  const clientToday = useToday(session?.effectiveTimezone)
  const queryClient = useQueryClient()
  // The device's day is in the key, as in the glance's, so an open page asks anew at midnight.
  const queryKey = [...queryKeys.resource(personId ?? '', 'logbook-overview'), clientToday]
  const overview = useQuery({
    queryKey,
    enabled: personId !== undefined,
    queryFn: () => apiGet<LogbookOverview>(`/api/v1/p/${personId!}/logbook/overview`),
    // The old day's answer stays while the new one's is on its way, but only the same person's.
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === personId ? previous : undefined,
    refetchInterval: (query) => isBehind(query.state, clientToday) ? SERVER_DAY_MS : false,
    // The last of the tries can bring the same answer, which has to be heard of all the same.
    notifyOnChangeProps: 'all',
  })
  return {
    overview,
    today: overview.data?.today ?? clientToday,
    named: !overview.isPlaceholderData && !isBehind(queryClient.getQueryState<LogbookOverview>(queryKey), clientToday),
  }
}
