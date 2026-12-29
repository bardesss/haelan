import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import type { PageFigure } from './useNightPage.js'
import type { DayLog } from './useNightPage.js'
import type { GlanceRecovery, GlanceStanding } from './useGlance.js'
import type { WorkoutSession } from './useSessions.js'
import type { SessionRecordKind } from './useAllTime.js'

// Mirrors the wire shape of packages/core/src/query/workoutPage.ts's WorkoutPage, after
// apps/server/src/routes/v1/detail.ts rounds it and adds `log`, field for field rather than
// imported: @haelan/core's root export pulls in better-sqlite3 and drizzle, which have no business
// in a browser bundle - the same reason useNightPage.ts carries its own copy of NightPage rather
// than importing core's.

/** packages/core/src/query/workoutPage.ts's own WorkoutFigureKey union. */
export type WorkoutFigureKey = 'pace' | 'speed' | 'swimPace' | 'distance' | 'movingTime' | 'elapsed' | 'averageHeartRate'
  | 'highestHeartRate' | 'cardioLoad' | 'banister' | 'calories' | 'steps' | 'activeZoneMinutes'
  | 'elevationGain' | 'hardZoneMinutes' | 'cadence' | 'strideLength' | 'groundContact'
  | 'verticalOscillation' | 'verticalRatio' | 'vo2max' | 'swimLengths'

/** One session on a figure's strip, judged against the figure's own usual (one band behind the
 *  whole strip, unlike a night figure's GlanceStripDay, which carries its day's own) so its dot
 *  takes its verdict's tone - workoutPage.ts's own WorkoutStripPoint. */
export interface WorkoutStripPoint {
  sessionId: string, localDate: string, value: number | null, standing: GlanceStanding | null, judged: 'better' | 'worse' | null
  /** Its page cannot be opened, so its dot opens nothing. Only the demo's capture sets it
   *  (demo/capture/slice.ts); no server sends it. */
  noPage?: true
}

/** The night before or after a workout. `noPage` as on a strip's point: drawn, and not linked to. */
export interface WorkoutNight { localDate: string, asleep: PageFigure, deep: PageFigure, noPage?: true }

/** A workout figure: a PageFigure whose strip is WorkoutStripPoint rather than GlanceStripDay,
 *  plus the key it is filed under (workoutPage.ts's own WorkoutFigure). */
export interface WorkoutFigure extends Omit<PageFigure, 'strip'> { key: WorkoutFigureKey, strip: WorkoutStripPoint[] }

/** `better` of `of`: how many of the compared workouts this one beat on this measure
 *  (workoutComparison.ts's own ComparisonFacet). */
export interface ComparisonFacet { better: number, of: number }

export type ComparisonReason = 'no-type' | 'too-few'

/** One workout against recent ones of the same type (workoutComparison.ts's own WorkoutComparison). */
export interface WorkoutComparison {
  exerciseType: string | null
  of: number
  reason: ComparisonReason | null
  heartRate: ComparisonFacet | null
  distance: ComparisonFacet | null
  cardioLoad: ComparisonFacet | null
}

/** One value a minute on the workout's own clock, each placed by its own `elapsedSeconds` (a
 *  minute with no value is simply not there), in `unit` (workoutThrough.ts's MinuteSeries). */
export interface MinuteSeries { unit: string, points: { elapsedSeconds: number, value: number }[] }

/** Pace, with its fastest minute: the lowest smoothed seconds per km and when it came (workoutThrough.ts's PaceSeries). */
export interface PaceSeries extends MinuteSeries { fastest: { secondsPerKm: number, elapsedSeconds: number } | null }

/** A ride's speed in metres per second, with its fastest minute: the highest smoothed speed and when it came (workoutThrough.ts's SpeedSeries). */
export interface SpeedSeries extends MinuteSeries { fastest: { metersPerSecond: number, elapsedSeconds: number } | null }

/** The figures the previous workout's values cover (workoutPage.ts's PreviousKey). */
export type PreviousKey = 'pace' | 'speed' | 'swimPace' | 'distance' | 'movingTime' | 'elapsed' | 'averageHeartRate' | 'cardioLoad'

export interface RecordRef { value: number, sessionId: string, localDate: string }

/** One fastest effort beside the Records best of its kind and the best before this workout
 *  (workoutPage.ts's efforts entry): whole seconds, and whole metres along the route to where the
 *  stretch began. */
/** One fastest effort; `source` is where its time came from: the GPS route, or for a kilometre the watch's own split when that was quicker (workoutPage.ts's EffortSource). */
export interface WorkoutEffort { seconds: number, fromMeters: number, source: 'gps' | 'split', best: RecordRef | null, previousBest: RecordRef | null, isBest: boolean }

export interface WorkoutPageData {
  sessionId: string
  sourceId: string
  localDate: string
  exerciseType: string | null
  /** Whether the watch's own summary of this workout is still to come: a phone-only workout with
   *  no Google copy yet, filled from its samples or not (workoutPage.ts's `pending`). Absent from a
   *  page cached before it was sent. */
  pending?: boolean
  /** The figures taken from the phone's samples rather than the watch's summary, each one the page
   *  sends; a filled pace or speed runs over elapsed time (workoutPage.ts's `filled`). Absent from
   *  a page cached before it was sent. */
  filled?: WorkoutFigureKey[]
  /** Whether the heart rate zones were estimated from the person's age and resting heart rate
   *  rather than the provider's ceilings (workoutPage.ts's `zoneFormula`). Absent from a page
   *  cached before it was sent. */
  zoneFormula?: boolean
  hero: WorkoutFigureKey
  nav: { previous: string | null, next: string | null }
  figures: Partial<Record<WorkoutFigureKey, WorkoutFigure>>
  comparison: WorkoutComparison
  /** How many of the compared workouts this one beat on the rate its hero shows (a pace, a ride's
   *  speed, a swim's pace per 100 m), read as the hero reads it; null for a time hero, a comparison
   *  with a reason, or too few earlier readings (workoutPage.ts's rankOf). */
  rank: ComparisonFacet | null
  /** `noPage` as on a strip's point: compared with, and not linked to. */
  previous: { sessionId: string, localDate: string, values: Partial<Record<PreviousKey, number>>, noPage?: true } | null
  /** The category's Records bests (workoutPage.ts's best): one per kind the category keeps, null
   *  where none is held; `longest`, `furthest` and `most-climb` always present. Milliseconds for
   *  `longest`, whole metres for `furthest` and `most-climb`, whole seconds for each `fastest-*`. */
  best: Partial<Record<SessionRecordKind, RecordRef | null>> & Record<'longest' | 'furthest' | 'most-climb', RecordRef | null>
  day: { steps: PageFigure, activeMinutes: PageFigure, otherWorkouts: WorkoutSession[] }
  after: { night: WorkoutNight | null, restingHeartRate: PageFigure | null }
  /** How far heart rate fell one and two minutes after the end, in whole bpm, each judged against
   *  the latest ten workouts of the type, and the minute means each fall is between (`readings`,
   *  whole bpm, null for a minute with no reading); null when neither minute had a reading, and
   *  for any category but a run, a ride, a swim and cardio. */
  heartRateRecovery: {
    oneMinute: PageFigure, twoMinutes: PageFigure
    readings: { endBpm: number, oneMinuteBpm: number | null, twoMinutesBpm: number | null }
    /** Earlier workouts of the type the usual is built from (up to ten). */
    history: number
  } | null
  /** The night ending on the workout's own date and that morning's recovery; null for each with no value. */
  before: { night: WorkoutNight | null, recovery: GlanceRecovery | null, restingHeartRate: PageFigure | null }
  /** Pace (whole seconds per km, from the route), or for a ride its speed in its place (metres per
   *  second at two decimals), and cadence (whole steps per minute, from the workout's own device's
   *  steps, a run's or a walk's alone) a minute at a time; null for each the workout cannot give. */
  through: { pace: PaceSeries | null, speed: SpeedSeries | null, cadence: MinuteSeries | null }
  /** How much faster the second half of the automatic splits went than the first, negative when
   *  slower: whole seconds per km, or for a ride metres per second at two decimals; null below two
   *  usable splits (workoutPage.ts's splitTrendOf). */
  splitTrend: { secondHalfFasterBySecondsPerKm: number } | { secondHalfFasterByMetersPerSecond: number } | null
  /** Where each heart rate zone above light begins, in whole bpm, from the provider's ceilings for
   *  the day (cardioLoad.ts's ZoneBounds); light has no floor to send. */
  zoneBounds: { moderateMin: number, vigorousMin: number, peakMin: number, max: number } | null
  /** This workout's time against the earlier times on the same route (workoutPage.ts's
   *  sameRouteOf): `time` is judged like any figure, lower being better, under the key it was
   *  compared on ('movingTime', or 'elapsed' when this workout recorded no moving time); `rate`
   *  the same against the earlier rates on the route, read as the category reads one (a ride's
   *  speed, a swim's pace per 100 m, pace per km for the rest), null without one of its own; `times` is
   *  how many times the route was done, this workout counted in, `since` the date of the oldest earlier one, `previous` the
   *  latest, its time in whole seconds. Null without a route or with no earlier workout on it. */
  sameRoute: {
    times: number, since: string, time: WorkoutFigure, rate: WorkoutFigure | null
    previous: { sessionId: string, localDate: string, seconds: number } | null
  } | null
  /** The fastest stretch over each of the category's effort distances inside the route (a run's
   *  1 km to marathon, a ride's 20 to 100 km), keyed by distance, in whole seconds, each beside the
   *  category's Records best (`isBest` when that best is this workout); null for a distance the
   *  route is shorter than, and null altogether without a route, for a category with no distances,
   *  or for a type that holds no speed record. Keyed by fastestEfforts.ts's
   *  EFFORT_DISTANCES_BY_CATEGORY keys ('1k', '20k'). */
  efforts: Record<string, WorkoutEffort | null> | null
  /** The quick log for the day this workout was done on (routes/v1/detail.ts: the workout's own localDate). */
  log: DayLog
}

/**
 * `queryKeys.resource(personId, 'workout')` as the prefix, `sessionId` appended, mirroring
 * `nightPageKey`'s own comment on why this is exported: so the key shape can be asserted without
 * mounting a component.
 */
export function workoutPageKey(personId: string, sessionId: string): readonly unknown[] {
  return [...queryKeys.resource(personId, 'workout'), sessionId]
}

/**
 * One workout's page: every figure on it judged against earlier sessions of the same type, beside
 * the day it was done on, the night after it, and the day's quick log, all from one request (GET
 * /p/:personId/workout/:sessionId).
 *
 * `sessionId` is `undefined` before the route parameter it comes from has resolved, the same half
 * of the enabled guard `useNightPage` already carries: without it an unresolved id would fire
 * `/workout/undefined` the moment the person alone was ready.
 */
export function useWorkoutPage(sessionId: string | undefined): UseQueryResult<WorkoutPageData> {
  const session = useSession()
  const personId = session.data?.personId
  return useQuery({
    queryKey: workoutPageKey(personId ?? '', sessionId ?? ''),
    enabled: personId !== undefined && sessionId !== undefined,
    queryFn: () => apiGet<WorkoutPageData>(`/api/v1/p/${personId!}/workout/${encodeURIComponent(sessionId!)}`),
  })
}
