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
  const isOther = (s: T) => !countsAsWorkout(s.exerciseType) || named.some((other) => isCopyOf(s, other, overlapRatio))
  const workouts: T[] = []
  const others: T[] = []
  for (const s of sessions) (isOther(s) ? others : workouts).push(s)
  return { workouts, others }
}

/** Whether an unnamed session is the phone's copy of this one, which is not a workout. */
function isCopyOf(s: TypedSession, other: TypedSession, overlapRatio: number): boolean {
  if (!namesNoActivity(s.exerciseType)) return false
  const shared = Math.min(s.endMs, other.endMs) - Math.max(s.startMs, other.startMs)
  return shared > overlapRatio * Math.max(s.endMs - s.startMs, other.endMs - other.startMs)
}

/**
 * The unnamed copies of sessions that are not a workout and that are all out, each with the one it is
 * out with. By itself such a copy reads as a workout, so a sauna the person threw out would come back
 * as an hour of training. A copy of one that was kept as well stays with that one.
 *
 * With these out too, splitting only what was kept puts every session where splitting all of them does,
 * which is what lets the day's figures leave out the excluded sessions before they split.
 */
export function copiesOfExcluded<T extends TypedSession>(
  sessions: readonly T[], isOut: (session: T) => boolean, overlapRatio: number,
): { copy: T, of: T }[] {
  const named = sessions.filter((s) => !countsAsWorkout(s.exerciseType))
  if (!named.some(isOut)) return []
  return sessions.flatMap((copy) => {
    if (isOut(copy)) return []
    const originals = named.filter((other) => isCopyOf(copy, other, overlapRatio))
    return originals.length > 0 && originals.every(isOut) ? [{ copy, of: originals[0]! }] : []
  })
}
