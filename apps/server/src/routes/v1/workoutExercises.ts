import type { PersonQuery, StrengthSet } from '@haelan/core'

/** The app's card is one of several on a screen; every set is on the website. */
const MOST_EXERCISES = 6

export interface WorkoutExercises {
  /** The name of the app that logged them, which is mostly not the source of the workout. */
  source: string
  /** All of them, also those `first` leaves out. */
  total: number
  /** The first ones, in the order they were done. */
  first: {
    name: string
    /** Without the warm-ups, so 0 when there was nothing else. */
    sets: number
    /** Null when no set can be one. What is absent was not logged. */
    best: { kg?: number, reps?: number, seconds?: number } | null
  }[]
}

/**
 * What the phone app says of the sets of a workout, null without any. The count and the best set are
 * core's (query/strength.ts), as the MCP tools and the website have them. Sent with the page for the
 * reason `drawing` is: one answer to store for when there is no connection.
 */
export function workoutExercises(q: PersonQuery, sessionId: string, nameOf: (sourceId: string) => string): WorkoutExercises | null {
  const logged = q.workoutSets({ sessionId })
  if (logged === null) return null
  return {
    source: nameOf(logged.sourceId),
    total: logged.exercises.length,
    first: logged.exercises.slice(0, MOST_EXERCISES).map(({ name, totals, best }) => ({
      name, sets: totals.sets, best: best === null ? null : figuresOf(best),
    })),
  }
}

/** To the two decimals that core's totals have. */
const rounded = (value: number) => Number(value.toFixed(2))

function figuresOf({ kg, reps, seconds }: StrengthSet) {
  return {
    ...(kg !== undefined && { kg: rounded(kg) }),
    ...(reps !== undefined && { reps }),
    ...(seconds !== undefined && { seconds: rounded(seconds) }),
  }
}
