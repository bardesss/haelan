import { useQuery } from '@tanstack/react-query'
import { apiGet } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import type { DefaultName } from './useSourceNames.js'
import type { ExerciseCategory } from '@haelan/core/exercise-category'

// Mirrors AllTime in packages/core/src/query/allTime.ts, which the route sends whole - the same
// choice useSourceNames.ts and useMaintenance.ts make, and for the same reason: apps/web imports
// only @haelan/core's browser-safe subpaths, never its root export, because the root pulls
// better-sqlite3 and drizzle into the browser bundle.

export interface AllTimeSpan { from: string, to: string, days: number }

/** A value on its day, in whole printed units: whole seconds, metres, kcal, steps. */
export interface RecordMark { localDate: string, value: number }
export interface WorkoutMark extends RecordMark { sessionId: string }

/** How a record grew. The server decides all of it; the page only words and draws it. */
export interface RecordStory<M extends RecordMark> {
  /** Every value better than all before it, oldest first. Never empty: the last one is the record. */
  history: M[]
  /** One to three, best first; the first is the record. */
  top: M[]
  /** What the record is compared with: the best that stood a month before it. Null for a first value. */
  before: M | null
  /** Whether the gain on `before` is large enough to be news. */
  clear: boolean
  isNew: boolean
}

/** What happened beside a record that stands: the best of this year where the record is older, and the closest later value short of it. */
export interface RecordExtras<M extends RecordMark> { yearBest: M | null, almost: M | null }

/** A record's days, weeks or months as bars, `size` of them in each, the record in the bar at index `record`. Never empty. */
export interface RecordBars { size: number, values: number[], record: number }

export interface MetricRecord extends RecordStory<RecordMark>, RecordExtras<RecordMark> {
  metric: string
  tier: 'merged' | 'provider'
  localDate: string
  value: number
  /** This metric's own first day, which is not the page's. */
  from: string
  days: number
  /** The device behind the record day, or null when no single one can be named. */
  sourceName: string | null
  /** Set when `sourceName` is a default name, for sourceLabel to say it locally. */
  sourceDefaultName: DefaultName | null
  bars: RecordBars
}

/** sessionRecords.ts's SessionRecordKind: `fastest-${key}` over EFFORT_DISTANCES_BY_CATEGORY's keys. */
export type SessionRecordKind = 'longest' | 'furthest' | 'most-climb' | `fastest-${string}`

export interface SessionRecordStory extends RecordStory<WorkoutMark>, RecordExtras<WorkoutMark> {
  /** The category the record is held in (exerciseCategory.ts): a ride never holds a run's record. */
  category: ExerciseCategory
  kind: SessionRecordKind
  sessionId: string
  localDate: string
  exerciseType: string | null
  /** Milliseconds for `longest`, whole metres for `furthest` and `most-climb`, whole seconds for every `fastest-*`. */
  value: number
}

/** A week or month added up; `days` counts those with a value. */
export interface PeriodSum { from: string, to: string, value: number, days: number }

/** The best week or month of a metric. It never leads the page, so it carries no gain. */
export interface PeriodTotal extends PeriodSum {
  metric: 'steps' | 'distance'
  range: 'week' | 'month'
  tier: 'merged' | 'provider'
  /** Over the days with a value. */
  perDay: number
  /** Not over yet, so it can still grow. */
  running: boolean
  history: PeriodSum[]
  top: PeriodSum[]
  bars: RecordBars
  /** The metric's first day. */
  since: string
  /** How many weeks or months have data. */
  periods: number
}

/** The record the page leads with. It always names an entry of `records` or `sessionRecords`. */
export type NewestRecord =
  | { of: 'day', metric: string }
  | { of: 'session', category: ExerciseCategory, kind: SessionRecordKind }

export interface Milestone {
  kind: 'count' | 'first' | 'run'
  localDate: string
  metric?: string
  count?: number
  days?: number
}

export interface Eddington {
  /** Can be 0, before the first day of a thousand steps. */
  e: number
  /** The step history's own window, not the span's. */
  from: string
  days: number
  /** The days still needed for `e + 1`. */
  nextNeeds: number
  /** The busiest days' steps, highest first: twice `e` of them, at most 40. */
  busiest: number[]
}

export interface AllTime {
  span: AllTimeSpan
  records: MetricRecord[]
  /** Only the session records the sessions actually support; may be empty. */
  sessionRecords: SessionRecordStory[]
  /** Null while no record has clearly beaten another. */
  newest: NewestRecord | null
  /** Null without steps. */
  eddington: Eddington | null
  /** Oldest first. */
  milestones: Milestone[]
  /** Weeks before months; empty under seven days of data. */
  totals: PeriodTotal[]
}

export function allTimeKey(personId: string): readonly unknown[] {
  return queryKeys.resource(personId, 'all-time')
}

/**
 * Everything the all-time page shows, in one request.
 *
 * No range argument, unlike every other read in this app: these are the figures the range on
 * screen cannot answer, which is the whole reason the page exists.
 */
export function useAllTime(): {
  all: AllTime | undefined
  isPending: boolean
  isError: boolean
  error: unknown
  refetch: () => void
} {
  const session = useSession()
  const personId = session.data?.personId
  const query = useQuery({
    queryKey: allTimeKey(personId ?? ''),
    // The same race useSeries and useSourceNames guard: asking before the session resolves would
    // cache an answer under a key naming no person.
    enabled: personId !== undefined,
    queryFn: () => apiGet<AllTime>(`/api/v1/p/${personId!}/all-time`),
  })

  return {
    all: query.data,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    refetch: () => { void query.refetch() },
  }
}
