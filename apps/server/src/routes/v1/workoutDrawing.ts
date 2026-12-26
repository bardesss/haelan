import type { PersonQuery, WorkoutPage } from '@haelan/core'
import { countsAsWorkout } from '@haelan/core/exercise-category'
import { workoutDetail } from '@haelan/core/workout-summary'

const MINUTE_MS = 60_000
// The window read refuses a longer span (personQuery's own cap); such a session has no line.
const LONGEST_MS = 48 * 60 * MINUTE_MS
// A phone is some four hundred points wide: more than these cannot be told apart on it.
const MOST_ROUTE_POINTS = 300
const MOST_MINUTES = 240

export interface WorkoutDrawing {
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
  /** Latitude and longitude, oldest first; empty without a route. */
  route: [number, number][]
  /** Whole bpm, each the mean of `everySeconds` and at the mean time of its readings. Two points twice that apart or more have a gap between them. */
  heartRate: { everySeconds: number, points: { elapsedSeconds: number, value: number }[] } | null
  /** Whole minutes; null for a zone the session has none of recorded, and altogether for one that is no workout. */
  zones: { light: number | null, moderate: number | null, vigorous: number | null, peak: number | null } | null
}

/**
 * What the phone app draws on an activity's page and the website reads elsewhere (`/sessions/:id`,
 * `/intraday/window`): when it ran, its route, its heart rate and its time per zone. Sent with the
 * page so the app has one answer to store for when there is no connection, and small enough for
 * that. Here and not in core's page, which the MCP tools read: a route's coordinates are for the
 * household alone.
 */
export function workoutDrawing(q: PersonQuery, page: WorkoutPage, nowMs: number): WorkoutDrawing {
  const session = q.sessionById({ sessionId: page.sessionId, fill: true, nowMs })!
  const { startMs, endMs, startOffsetMinutes, endOffsetMinutes } = session
  const zones = countsAsWorkout(page.exerciseType) ? workoutDetail(session.attrs).zones : null
  const minutes = (seconds: number | null) => (seconds === null ? null : Math.round(seconds / 60))
  return {
    startMs, endMs, startOffsetMinutes, endOffsetMinutes,
    route: thinned(q.workoutRoute({ sessionId: page.sessionId }) ?? [], MOST_ROUTE_POINTS)
      .map((p) => [Number(p.latitude.toFixed(5)), Number(p.longitude.toFixed(5))]),
    heartRate: heartRateOf(q, session.sourceId, startMs, endMs),
    zones: zones === null ? null : {
      light: minutes(zones.lightSeconds), moderate: minutes(zones.moderateSeconds),
      vigorous: minutes(zones.vigorousSeconds), peak: minutes(zones.peakSeconds),
    },
  }
}

/** At most `most` of `all`, evenly spread, the first and the last always among them. */
export function thinned<T>(all: readonly T[], most: number): T[] {
  if (all.length <= most) return [...all]
  return Array.from({ length: most }, (_, i) => all[Math.round((i * (all.length - 1)) / (most - 1))]!)
}

// A device that logs once every few minutes has no gap between each two of its readings. Two devices
// can log in the same minute, which says nothing about how often either does.
function usualMinutesApart(readings: readonly { utcMs: number }[]): number {
  const apart = readings.slice(1).map((r, i) => r.utcMs - readings[i]!.utcMs).filter((ms) => ms > 0).sort((a, b) => a - b)
  return Math.ceil((apart[Math.floor((apart.length - 1) / 2)] ?? 0) / MINUTE_MS)
}

// From the session's own source, else from any: the rule highestHeartRate and useSourceTrace follow.
function heartRateOf(q: PersonQuery, sourceId: string, startMs: number, endMs: number): WorkoutDrawing['heartRate'] {
  if (endMs - startMs > LONGEST_MS) return null
  const read = (source?: string) => q.intradayWindow({ metric: 'heart_rate', startMs, endMs, points: 'all', sourceId: source })
    .points.flatMap((p) => (p.excluded || p.mean === null ? [] : [{ utcMs: p.utcMs, bpm: p.mean }]))
  const own = read(sourceId)
  const readings = own.length > 0 ? own : read()
  if (readings.length === 0) return null
  const everyMs = Math.max(1, Math.ceil((endMs - startMs) / MINUTE_MS / MOST_MINUTES), usualMinutesApart(readings)) * MINUTE_MS
  const steps = new Map<number, typeof readings>()
  for (const reading of readings) {
    const step = Math.floor(reading.utcMs / everyMs)
    steps.set(step, [...(steps.get(step) ?? []), reading])
  }
  const mean = (all: number[]) => all.reduce((sum, v) => sum + v, 0) / all.length
  return {
    everySeconds: everyMs / 1000,
    points: [...steps].sort(([a], [b]) => a - b).map(([, all]) => ({
      elapsedSeconds: Math.round(mean(all.map((r) => r.utcMs - startMs)) / 1000),
      value: Math.round(mean(all.map((r) => r.bpm))),
    })),
  }
}
