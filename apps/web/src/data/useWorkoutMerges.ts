import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { apiGet, apiSend } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { requirePersonId } from './useAnnotations.js'
import type { WorkoutSession } from './useSessions.js'
import { sessionPath } from './useWorkoutSession.js'

/** A workout this one can be merged with, as MergeCandidate in packages/core/src/store/workoutMerges.ts. */
export interface MergeCandidate extends Pick<
  WorkoutSession, 'id' | 'sourceId' | 'startMs' | 'startOffsetMinutes' | 'endMs' | 'endOffsetMinutes' | 'localDate'
> {
  sources: string[]
  exerciseType: string | null
  /** Its own title; absent from a server without it. */
  name?: string | null
}

/** The other workouts from the day before to the day after, nearest first. Read once the reader asks for them. */
export function useMergeCandidates(sessionId: string, enabled: boolean): UseQueryResult<MergeCandidate[]> {
  const personId = useSession().data?.personId
  return useQuery({
    queryKey: queryKeys.resource(personId ?? '', 'merge-candidates', { sessionId }),
    enabled: enabled && personId !== undefined,
    queryFn: async () => (await apiGet<{ items: MergeCandidate[] }>(`${sessionPath(personId!, sessionId)}/merge-candidates`)).items,
  })
}

/**
 * Merges two workouts, or undoes a merge. Everything read about the person is read again after either:
 * the lists, the counts, the records and the body age all count workouts.
 */
function useMergeWrite<Input>(send: (path: string, input: Input) => Promise<unknown>): UseMutationResult<unknown, unknown, Input> {
  const personId = useSession().data?.personId
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: Input) => send(`/api/v1/p/${encodeURIComponent(requirePersonId(personId))}/workout-merges`, input),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: queryKeys.person(requirePersonId(personId)) }) },
  })
}

export const useMergeWorkouts = () =>
  useMergeWrite((path, input: { sessionId: string, withSessionId: string }) => apiSend('POST', path, input))

export const useUndoMerge = () =>
  useMergeWrite((path, mergeId: string) => apiSend('DELETE', `${path}/${encodeURIComponent(mergeId)}`))
