import type { MapSessionsInput, SessionRow } from './mapSessions.ts'
import { parseInstant, valueAt } from './parse.ts'
import type { Instant } from './parse.ts'
import { localDateAt, sessionAttrsOf, stableId } from './sessionParts.ts'

/** One row of `session_sets`. Null is not known, never zero. */
export interface SetRow {
  sessionId: string
  /** The set's place in the whole workout. */
  ordinal: number
  /** The exercise's place in the workout, which keeps apart one exercise done twice. */
  exerciseOrdinal: number
  exerciseName: string
  exerciseExternalId: string | null
  /** A JSON list of words. */
  muscles: string | null
  exerciseNote: string | null
  setNumber: number
  side: 'left' | 'right' | null
  /** Null for a work set. */
  kind: 'warmup' | 'drop' | null
  kg: number | null
  reps: number | null
  seconds: number | null
  rpe: number | null
  rir: number | null
}

const textOf = (node: unknown): string | null => (typeof node === 'string' ? node : null)
const numberOf = (node: unknown): number | null => (typeof node === 'number' && Number.isFinite(node) ? node : null)
const listOf = (node: unknown): unknown[] => (Array.isArray(node) ? node : [])

/** Null without an offset: Date.parse would read such a time in the zone of the server. */
function instantOf(node: unknown): Instant | null {
  const offset = typeof node === 'string' ? /(?:Z|[+-]\d{2}:\d{2})$/.exec(node)?.[0] : undefined
  return offset === undefined ? null : parseInstant({ physicalTime: node, utcOffset: offset })
}

function setsOf(sessionId: string, workout: unknown): SetRow[] {
  const rows: SetRow[] = []
  listOf(valueAt(workout, 'exercises')).forEach((exercise, exerciseOrdinal) => {
    const exerciseName = textOf(valueAt(exercise, 'name'))
    if (exerciseName === null) return
    const muscles = valueAt(exercise, 'muscles')
    for (const set of listOf(valueAt(exercise, 'sets'))) {
      const setNumber = numberOf(valueAt(set, 'set'))
      if (setNumber === null) continue
      const side = valueAt(set, 'side')
      const kind = valueAt(set, 'kind')
      rows.push({
        sessionId,
        ordinal: rows.length,
        exerciseOrdinal,
        exerciseName,
        exerciseExternalId: textOf(valueAt(exercise, 'externalId')),
        muscles: Array.isArray(muscles) ? JSON.stringify(muscles) : null,
        exerciseNote: textOf(valueAt(exercise, 'note')),
        setNumber,
        side: side === 'left' || side === 'right' ? side : null,
        kind: kind === 'warmup' || kind === 'drop' ? kind : null,
        kg: numberOf(valueAt(set, 'kg')),
        reps: numberOf(valueAt(set, 'reps')),
        seconds: numberOf(valueAt(set, 'seconds')),
        rpe: numberOf(valueAt(set, 'rpe')),
        rir: numberOf(valueAt(set, 'rir')),
      })
    }
  })
  return rows
}

/** The mapper for the bodies connectorBody (connectorWorkout.ts) writes. Reached through mapSessions. */
export function mapConnectorWorkouts(input: MapSessionsInput): { sessions: SessionRow[], sets: SetRow[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(input.body)
  } catch {
    return { sessions: [], sets: [] }
  }

  // Keyed by session, so a body naming one workout twice gives the last copy with its own sets only.
  const mapped = new Map<string, { session: SessionRow, sets: SetRow[] }>()
  for (const point of listOf(valueAt(parsed, 'dataPoints'))) {
    const externalId = textOf(valueAt(point, 'name'))
    const workout = valueAt(point, input.dataType.payloadKey)
    const start = instantOf(valueAt(workout, 'startedAt'))
    const end = instantOf(valueAt(workout, 'endedAt'))
    if (!externalId || !start || !end) continue

    // After the skip above: resolving can register a source, and a skipped workout has no row.
    const sourceId = input.resolveSource(valueAt(parsed, 'dataSource'))
    const id = stableId(input.personId, sourceId, input.dataType.id, externalId)
    mapped.set(id, {
      session: {
        id,
        personId: input.personId,
        sourceId,
        kind: 'exercise',
        externalId,
        startMs: start.utcMs,
        startOffsetMinutes: start.tzOffsetMinutes,
        endMs: end.utcMs,
        endOffsetMinutes: end.tzOffsetMinutes,
        localDate: localDateAt(end),
        attrs: JSON.stringify(sessionAttrsOf({
          exerciseType: valueAt(workout, 'type'), displayName: valueAt(workout, 'title'),
        })),
        rawPayloadId: input.rawPayloadId,
      },
      sets: setsOf(id, workout),
    })
  }
  return {
    sessions: [...mapped.values()].map((one) => one.session),
    sets: [...mapped.values()].flatMap((one) => one.sets),
  }
}
