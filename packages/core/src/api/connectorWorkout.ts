import { ConfigError } from '../errors.ts'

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

/** The `platform` of every connected app's data source. */
export const CONNECTOR_PLATFORM = 'CONNECTOR'

/** What the external id of every connected app's source starts with. */
export const CONNECTOR_SOURCE_PREFIX = `${CONNECTOR_PLATFORM}:`

/** Whether a source with this external id is a connected app. */
export const isConnectorSource = (externalId: string): boolean => externalId.startsWith(CONNECTOR_SOURCE_PREFIX)

/**
 * A source name as it is stored and shown. An accented letter can be written as one character or as a
 * letter with a mark after it, which look the same, so both become the first.
 */
export const connectorSourceName = (sourceName: string): string => sourceName.normalize('NFC').trim()

/**
 * What tells one connected app from another: its name, whatever the capitals, outer spaces and Unicode
 * form. Normalised again at the end, since some small letters exist as one character where the capital
 * does not.
 */
export const connectorSourceKey = (sourceName: string): string =>
  connectorSourceName(sourceName).toLowerCase().normalize('NFC')

/** The `dataSource` SourceRegistry (store/sources.ts) resolves to this app's source. */
export function connectorDataSource(sourceName: string): Record<string, unknown> {
  return { platform: CONNECTOR_PLATFORM, application: { packageName: sourceName } }
}

/**
 * The id a workout is stored under, `connector:<source>:<workout id>`.
 *
 * A deletion matches on person and record id alone, so no two senders may ever share one. The first
 * part keeps it apart from what the mappers name themselves (`exercise:<start>`), and the source keeps
 * apart two apps. A source name with a colon is refused, since `a` with `b:c` and `a:b` with `c` would
 * be the same id.
 */
export function connectorExternalId(sourceName: string, workoutId: string): string {
  const source = connectorSourceKey(sourceName)
  if (source === '' || source.includes(':')) {
    throw new ConfigError('the source name of a connected app must not be empty or contain a colon')
  }
  return `connector:${source}:${workoutId}`
}

/** One workout in the envelope every archived body has, so a rebuild reads it like any other. */
export function connectorBody(sourceName: string, workout: ConnectorWorkout): string {
  return JSON.stringify({
    dataSource: connectorDataSource(sourceName),
    dataPoints: [{ name: connectorExternalId(sourceName, workout.id), connectorWorkout: workout }],
  })
}
