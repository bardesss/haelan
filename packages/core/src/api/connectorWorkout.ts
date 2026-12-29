/**
 * A workout as a connected app sends it, and the body it is archived as.
 *
 * Kg and seconds only. A field that is absent is not known, which is never the same as zero.
 */
export interface ConnectorSet {
  /** The set's number in its exercise. Left and right are two rows sharing one number. */
  set: number
  /** The weight as the person logged it for this set. */
  kg?: number
  reps?: number
  seconds?: number
  side?: 'left' | 'right'
  /** Absent for a work set. */
  kind?: 'warmup' | 'drop'
  rpe?: number
  rir?: number
}

export interface ConnectorExercise {
  name: string
  externalId?: string
  muscles?: string[]
  note?: string
  sets: ConnectorSet[]
}

export interface ConnectorWorkout {
  id: string
  /** ISO 8601 with an offset, as is `endedAt`. */
  startedAt: string
  endedAt: string
  /** One of EXERCISE_TYPES (enums.ts). */
  type?: string
  title?: string
  exercises?: ConnectorExercise[]
}

/** The catalogue entry these workouts are archived under. */
export const CONNECTOR_DATA_TYPE = 'connector-workout'

const PLATFORM = 'CONNECTOR'

/** What the external id of every connected app's source starts with. */
export const CONNECTOR_SOURCE_PREFIX = `${PLATFORM}:`

/** What tells one connected app from another: its name, whatever the capitals and outer spaces. */
export const connectorSourceKey = (sourceName: string): string => sourceName.trim().toLowerCase()

/** The `dataSource` SourceRegistry (store/sources.ts) resolves to this app's source. */
export function connectorDataSource(sourceName: string): Record<string, unknown> {
  return { platform: PLATFORM, application: { packageName: sourceName } }
}

/** The source is part of the id because a deletion matches on person and id alone. */
export function connectorExternalId(sourceName: string, workoutId: string): string {
  return `${connectorSourceKey(sourceName)}:${workoutId}`
}

/** One workout in the envelope every archived body has, so a rebuild reads it like any other. */
export function connectorBody(sourceName: string, workout: ConnectorWorkout): string {
  return JSON.stringify({
    dataSource: connectorDataSource(sourceName),
    dataPoints: [{ name: connectorExternalId(sourceName, workout.id), connectorWorkout: workout }],
  })
}
