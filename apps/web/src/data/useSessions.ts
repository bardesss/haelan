import type { CardioLoad } from '@haelan/core/cardio-load'
import type { FilledSplit } from '@haelan/core/split-heart-rate'
import type { SessionRate } from '@haelan/core/exercise-category'

// `attrs` is the provider's payload, kept whole and unparsed. The one decoder allowed to look
// inside it is packages/core/src/api/workoutSummary.ts, reached here through the
// @haelan/core/workout-summary subpath; nothing in this app reads a field out of it by hand.
export interface WorkoutSession {
  id: string
  sourceId: string
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
  localDate: string
  attrs: unknown
  /** Whether the person excluded this session. The route serialises the reader's row unchanged
   *  (packages/core/src/query/sessions.ts), so this and excludeReason reach the client for free. */
  excluded: boolean
  excludeReason: string | null
  /**
   * Every source that recorded this workout, its own `sourceId` first, and the ids of the other
   * copies merged into it (packages/core/src/query/mergedWorkouts.ts). The server always sends
   * both. Optional here all the same, and read with a fallback wherever they are read: a demo
   * built from a capture older than the merge, or a response cached across the upgrade, carries
   * neither, and "one source, no other copies" is exactly what such a response meant.
   */
  sources?: string[]
  alternateIds?: string[]
  /** The session's rate as its category reads it, worded by key and unit and rounded (core's
   *  sessionRateOf, the workout page's own rules); null for none. Optional for the same reason as
   *  `sources`, a capture or cache older than it. */
  rate?: SessionRate | null
}

/** One recorded GPS fix. Mirrors `RoutePoint` in packages/core/src/query/workoutDerived.ts field
 *  for field rather than importing it: that module pulls in drizzle and better-sqlite3, which have
 *  no business in a browser bundle, so this app defines its own wire-shape type for the response
 *  the same way it already does for WorkoutSession itself, just below. */
export interface RoutePoint {
  atMs: number
  latitude: number
  longitude: number
  altitudeMetres: number | null
  horizontalAccuracyMetres: number | null
  verticalAccuracyMetres: number | null
}

/** One set as the app sent it, core's StrengthSet (query/strength.ts), redefined for the reason above. A field
 *  that is absent was not logged. Left and right are two of these with one number. */
export interface StrengthSet {
  set: number
  side?: 'left' | 'right'
  /** Absent for a work set. */
  kind?: 'warmup' | 'drop'
  kg?: number
  reps?: number
  seconds?: number
  rpe?: number
  rir?: number
}
/** Without the warm-ups. Null where no set has the figure. */
export interface StrengthTotals { sets: number, reps: number | null, kg: number | null, seconds: number | null }
export interface StrengthExercise {
  exerciseId: string
  name: string
  muscles: string[]
  note: string | null
  sets: StrengthSet[]
  totals: StrengthTotals
  best: StrengthSet | null
}
export interface WorkoutSets {
  /** The connected app they are from, which is mostly not the source of the workout. */
  sourceId: string
  exercises: StrengthExercise[]
  totals: StrengthTotals
}

/** The by-id route (GET /p/:personId/sessions/:sessionId) carries these beside every other
 *  session field; the list route deliberately does not, which is why this extends WorkoutSession
 *  rather than being folded into it. `autoSplits` and `laps` are already filled from the
 *  session's own trace where the provider left a heart rate null - see splitHeartRate.ts - so
 *  this app never reads `detail.autoSplits` / `detail.laps` for rendering, only these. */
export interface WorkoutSessionDetail extends WorkoutSession {
  cardioLoad: CardioLoad | null
  /** What a connected app logged for it, or null. Absent from an older capture or cached response. */
  sets?: WorkoutSets | null
  /** Whether a connected app logged a set for it that is not a warm-up. Absent from an older capture
   *  or cached response, which means no, as below. */
  hasWorkSets?: boolean
  /** Whether those sets alone make it strength training for the body age: not for a strength type,
   *  which counts by itself, nor for an endurance one, which counts by a mark only. */
  strengthBySets?: boolean
  /** The merge by hand that undoing takes away, or null for none. Absent where nothing can be merged:
   *  an older cached response, and the demo. */
  mergeId?: string | null
  autoSplits: FilledSplit[]
  laps: FilledSplit[]
  route: RoutePoint[]
}
