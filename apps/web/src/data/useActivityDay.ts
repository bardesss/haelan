import { useQuery } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { useToday } from '../controls/useToday.js'
import type { PageFigure } from './useNightPage.js'

/**
 * Mirrors packages/core/src/query/activityDay.ts, as the route rounds it: what the glance leaves out
 * of a day's activity. A day still running carries no verdict. `stepsDays` is left out: only the app
 * reads it.
 */
export interface ActivityDay {
  localDate: string
  today: string
  distance: PageFigure
  activeEnergy: PageFigure
  /** Null when the day has none of the three. */
  zoneMinutes: { fatBurn: number, cardio: number, peak: number } | null
}

/**
 * The person's own today is in the key beside the day, because the same date reads differently once
 * it is over: its figures are judged only then.
 */
export function activityDayKey(personId: string, localDate: string, today: string): readonly unknown[] {
  // The resource name is what useAnnotations invalidates after a correction lands.
  return [...queryKeys.resource(personId, 'activity-day'), localDate, today]
}

/** Distance, active energy and zone minutes of one day (GET /activity/day/:localDate). */
export function useActivityDay(localDate: string): { day: ActivityDay | undefined, isPending: boolean } {
  const session = useSession()
  const personId = session.data?.personId
  const today = useToday(session.data?.effectiveTimezone)
  const { data, isPending } = useQuery({
    queryKey: activityDayKey(personId ?? '', localDate, today),
    enabled: personId !== undefined,
    queryFn: () => apiGet<ActivityDay>(`/api/v1/p/${personId!}/activity/day/${encodeURIComponent(localDate)}`),
  })
  return { day: data, isPending }
}
