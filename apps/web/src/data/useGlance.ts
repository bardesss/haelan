import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { IntradayPoint } from './useIntraday.js'
import type { ExerciseCategory } from '@haelan/core/exercise-category'
import type { WorkoutSession } from './useSessions.js'
import type { SessionRecordKind } from './useAllTime.js'
import { apiGet, ApiError } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import { useToday } from '../controls/useToday.js'

// Mirrors the glance payload in packages/core/src/query/glance.ts, which the route sends whole - the same
// choice useAllTime.ts makes, and for the same reason: apps/web imports only @haelan/core's browser-safe
// subpaths, never its root export, because the root pulls better-sqlite3 and drizzle into the browser bundle.

// Mirrored and not read. The glance cards used to put a warning mark beside a column whose figures
// came from a quiet source; that warning moved to the status panel (StatusPanel.tsx), which says it
// once for the whole app. The fields stay in the payload, and so in this mirror of it, because the
// payload is the server's answer for every client of /glance, not only for this page.
export interface GlanceStaleSource {
  sourceId: string
  name: string
  lastReportedDate: string
  medianGapDays: number | null
}

export interface GlanceBaseline {
  center: number
  low: number
  high: number
  thin: boolean
}

export type GlanceStanding = 'within' | 'above' | 'below'

export interface GlanceStripDay {
  localDate: string
  value: number | null
  /** That day's own usual, which `standing` judges it against; null where the day has none. */
  band: GlanceBaseline | null
  standing: GlanceStanding | null
  /** `standing` read through the metric's direction, by the server: the tone the day's dot takes (verdictTone). */
  judged: GlanceJudged
}

export type GlanceJudged = 'better' | 'worse' | null

export interface GlanceFigure {
  metric: string
  value: number | null
  unit: string
  baseline: GlanceBaseline | null
  asOfDate: string | null
  asOfMs: number | null
  partial: boolean
  staleSources: GlanceStaleSource[]
  strip: GlanceStripDay[]
  standing: GlanceStanding | null
  /** Whether the figure's standing is better or worse, by its metric's direction; null within, unjudged or neutral. */
  judged: GlanceJudged
}

export interface GlanceNightSegment {
  stage: string
  startMs: number
  endMs: number
}

export interface GlanceSleep {
  localDate: string
  sourceId: string
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
  /** The instant the clocks changed during the night (Night's own field, useNights.ts). */
  offsetChangeAtMs?: number | null
  segments: GlanceNightSegment[]
  asleep: GlanceFigure
  efficiency: GlanceFigure
  bedtime: GlanceFigure
  waketime: GlanceFigure
}

export type GlanceRecoveryBand = 'low' | 'below' | 'usual' | 'above' | 'high'

export interface GlanceRecovery {
  index: GlanceFigure
  band: GlanceRecoveryBand | null
  missing: string[] | null
  restingHeartRate: GlanceFigure
  hrv: GlanceFigure
  respiratoryRate: GlanceFigure | null
}

export interface GlanceStepsPace {
  center: number
  low: number
  high: number
  thin: boolean
  /** Today's own count, cut at the same minute as the band: what `standing` actually compares. */
  value: number
  atMs: number
  standing: 'ahead' | 'on' | 'behind' | null
}

export interface GlanceDay {
  steps: GlanceFigure
  stepsPace: GlanceStepsPace | null
  activeMinutes: GlanceFigure
  /** `offsetMinutes`: the offset the day's readings were recorded under (core's GlanceHeartRate), null with none. */
  heartRate: { points: IntradayPoint[], asOfMs: number | null, offsetMinutes?: number | null, staleSources: GlanceStaleSource[] }
  /** Today's workouts, oldest first, merged across sources: the Activity list's own row shape. */
  workouts: WorkoutSession[]
}

export interface GlanceWeekFigure {
  perDay: number
  days: number
  total: number
}

export interface GlanceWeek {
  steps: GlanceWeekFigure | null
  activeMinutes: GlanceWeekFigure | null
  asleep: GlanceWeekFigure | null
}

/** The nearest days with data before and after this glance's own day, up to and including today. Mirrors GlanceNav in packages/core/src/query/glance.ts. */
export interface GlanceNav {
  previous: string | null
  next: string | null
}

/**
 * The day's own quick log (M9c): its presets, the mood set for it (null unanswered), how many
 * times each preset was tapped, and its note (null when nobody wrote one). Mirrors what
 * readDayLog answers (apps/server/src/routes/v1/quickLog.ts's GET /quick-log/day/:localDate),
 * which useQuickLog.ts's useDayLog reads directly for a day other than this glance's own.
 */
export interface GlanceLog {
  presets: string[]
  mood: number | null
  counts: Record<string, number>
  note: string | null
  /** The person's today as the server computes it, whichever day the log is for (core's DayLog). */
  today: string
}

/** What is unusual about the day: core's WorthNoting (packages/core/src/query/worthNoting.ts), which decides what is in it and in what order. */
export type WorthNoting =
  | { kind: 'vital', metric: 'daily_spo2' | 'sleep_temperature', value: number, standing: 'above' | 'below' }
  /** `value` in the record's own whole unit, as the Records page gets it; `more` the other records of that day. */
  | { kind: 'record', of: 'day', metric: string, value: number, more: number }
  | { kind: 'record', of: 'session', category: ExerciseCategory, record: SessionRecordKind, value: number, more: number }
  /** Grams. `direction` is null while steady or not known, `gapDays` null for less than a week since the previous one. */
  | { kind: 'weight', value: number, direction: 'up' | 'down' | null, gapDays: number | null }

export interface Glance {
  today: string
  sleep: GlanceSleep | null
  recovery: GlanceRecovery
  day: GlanceDay
  week: GlanceWeek
  /** True when `today` names a day already over, rather than the day still running (M9c). */
  finished: boolean
  /** Where the day-navigation arrows on a finished day's page go. */
  nav: GlanceNav
  /** Present only when this person turned quick logging on (routes/v1/glance.ts's own comment on
   *  why it rides on the glance rather than a request of its own); absent otherwise. */
  log?: GlanceLog
  /** Empty on an ordinary day; an older server sends none. */
  worthNoting?: WorthNoting[]
}

/**
 * `day` is folded into the key rather than left off it, so a day someone opened, browsed away
 * from and came back to reads from cache instead of refetching - the same reason `useSeries` and
 * every other ranged read here keys on its own arguments. `'today'` in place of `null` keeps the
 * key one shape TanStack can hash consistently, and the today key also carries the person's local
 * date (`today`), so the key changes at their midnight and the open page asks for the new day;
 * `queryKeys.resource(personId, 'glance')` stays the prefix so PR 371's `invalidateResource(..., 'glance')` (useAnnotations.ts), which matches on
 * `queryKey[2]` alone, still reaches every day's cached entry after a write.
 */
export function glanceKey(personId: string, day: string | null = null, today: string | null = null): readonly unknown[] {
  if (day !== null) return [...queryKeys.resource(personId, 'glance'), day]
  return today === null
    ? [...queryKeys.resource(personId, 'glance'), 'today']
    : [...queryKeys.resource(personId, 'glance'), 'today', today]
}

/** The `{ nearest }` a 404 answers with, when `day` names a gap in the archive. Read off the raw
 *  error body `apiSend` (client.ts) attaches to a thrown ApiError, since the server sends this
 *  shape bare rather than wrapped in the usual `{ error: {...} }` envelope. */
function nearestOf(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 404) return null
  const body = error.body as { nearest?: string | null } | undefined
  return typeof body?.nearest === 'string' ? body.nearest : null
}

/**
 * The glance: last night, today's recovery and today so far, as one read - or, given `day`, that
 * finished day's own answer instead (M9c day navigation).
 *
 * `day: null` means today, computed on the server in the request handler's timezone; a caller
 * asking for a specific day gets whatever the server built for that day. A day the archive has no
 * data for comes back as a 404 naming the `nearest` day that does, which this hook surfaces
 * separately from `error` so a caller can redirect there without having to unpack an ApiError.
 */
export function useGlance(day: string | null = null): {
  glance: Glance | undefined
  nearest: string | null
  isPending: boolean
  /** True while `glance` is still the previous day's answer, held on screen as this day loads, or
   *  as the page redirects from a day with no data to its `nearest`. */
  isPlaceholderData: boolean
  isError: boolean
  error: unknown
  refetch: () => unknown
} {
  const session = useSession()
  const personId = session.data?.personId
  const today = useToday(session.data?.effectiveTimezone)
  const query = useQuery({
    queryKey: glanceKey(personId ?? '', day, day === null ? today : null),
    // The same race useSeries and useSourceNames guard: asking before the session resolves would
    // cache an answer under a key naming no person.
    enabled: personId !== undefined,
    queryFn: () => apiGet<Glance>(day === null
      ? `/api/v1/p/${personId!}/glance`
      : `/api/v1/p/${personId!}/glance?day=${encodeURIComponent(day)}`),
    // Stepping to a day not yet in the cache changes the key, which would drop the page back to
    // its loading state and unmount the arrows under the pointer. The previous day's answer stays
    // on screen instead, flagged by isPlaceholderData so the page can say it is on its way - but
    // only the same person's: glanceKey is ['person', personId, 'glance', day], and a household
    // member switch must never show one person's day under another's name.
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === personId ? previous : undefined,
  })

  // The glance last on screen, and whose it was. placeholderData covers a day still loading, but
  // TanStack drops it the moment that day's query errors, and a gap day's 404 is an error: without
  // this the page fell to its loading state for the render between the 404 and the redirect to
  // `nearest`. Once the redirect lands, the nearest day's own placeholder is this same glance again
  // (TanStack hands placeholderData the last query that had data, which the gap never did), so
  // holding it here for the 404 alone is what closes the gap. On a cold load there is nothing to
  // hold and the page shows its loading state, as it does for today.
  const shown = useRef<{ personId: string, glance: Glance } | null>(null)
  if (query.data !== undefined && personId !== undefined) shown.current = { personId, glance: query.data }
  const nearest = nearestOf(query.error)
  const last = shown.current
  const held = nearest !== null && query.data === undefined && last !== null && last.personId === personId
    ? last.glance
    : undefined

  return {
    glance: query.data ?? held,
    nearest,
    isPending: query.isPending,
    isPlaceholderData: query.isPlaceholderData || held !== undefined,
    isError: query.isError,
    error: query.error,
    refetch: () => { void query.refetch() },
  }
}
