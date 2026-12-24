import { countsAsWorkout, namesNoActivity } from '../api/exerciseCategory.ts'

/** What telling a workout from the rest needs of a session. */
export interface TypedSession {
  startMs: number
  endMs: number
  exerciseType: string | null
}

/**
 * A day's exercise sessions in two: the workouts, and the ones that are not a workout
 * (countsAsWorkout). The count and the merged list both split through here before they group, so
 * they agree about which is which, and a workout never merges with something that is not one: a walk
 * during a train journey stays a walk, and the train's distance never fills in the walk's.
 *
 * The one case the type alone cannot settle is the phone's copy. Health Connect has no sauna, so the
 * companion app files the same hour as WORKOUT (ExerciseTypes.kt). An unnamed session therefore
 * goes with the sauna when the two are one recording: they share more than `overlapRatio` of the
 * longer of them. The longer, not the shorter as groupSessions asks, because a copy covers the same
 * time while an unnamed workout inside a three hour journey is a workout of its own.
 */
export function splitWorkouts<T extends TypedSession>(
  sessions: readonly T[], overlapRatio: number,
): { workouts: T[], others: T[] } {
  const named = sessions.filter((s) => !countsAsWorkout(s.exerciseType))
  if (named.length === 0) return { workouts: [...sessions], others: [] }
  const isCopy = (s: T) => namesNoActivity(s.exerciseType) && named.some((other) => {
    const shared = Math.min(s.endMs, other.endMs) - Math.max(s.startMs, other.startMs)
    return shared > overlapRatio * Math.max(s.endMs - s.startMs, other.endMs - other.startMs)
  })
  const workouts: T[] = []
  const others: T[] = []
  for (const s of sessions) (!countsAsWorkout(s.exerciseType) || isCopy(s) ? others : workouts).push(s)
  return { workouts, others }
}
