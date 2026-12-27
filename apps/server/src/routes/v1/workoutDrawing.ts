import type { PersonQuery, WorkoutPage } from '@haelan/core'
import { countsAsWorkout } from '@haelan/core/exercise-category'
import { workoutDetail } from '@haelan/core/workout-summary'

const MINUTE_MS = 60_000
// The window read refuses a longer span (personQuery's own cap); such a session has no line.
const LONGEST_MS = 48 * 60 * MINUTE_MS
// A phone is some four hundred points wide: more than these cannot be told apart on it.
const MOST_ROUTE_POINTS = 300
const MOST_MINUTES = 240

interface Reading { sourceId: string, utcMs: number, bpm: number }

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

// How often the device with the most readings logs: two devices that take turns say nothing about how
// often either does. Readings are kept by the whole minute, so one that logs every minute and a half has
// steps of one and two in turn: when over a quarter of the steps are a minute longer than the middle one,
// that is its step. Anything longer than that is a hole.
function usualMinutesApart(readings: readonly Reading[]): number {
  const bySource = new Map<string, number[]>()
  for (const { sourceId, utcMs } of readings) bySource.set(sourceId, [...(bySource.get(sourceId) ?? []), utcMs])
  const most = [...bySource.values()].reduce((a, b) => (b.length > a.length ? b : a))
  const apart = most.slice(1).map((ms, i) => ms - most[i]!).sort((a, b) => a - b)
  const at = (share: number) => apart[Math.floor((apart.length - 1) * share)] ?? 0
  return Math.ceil((at(0.75) - at(0.5) > MINUTE_MS ? at(0.5) : at(0.75)) / MINUTE_MS)
}

// From the session's own source, else from any: the rule highestHeartRate and useSourceTrace follow.
function heartRateOf(q: PersonQuery, sourceId: string, startMs: number, endMs: number): WorkoutDrawing['heartRate'] {
  if (endMs - startMs > LONGEST_MS) return null
  const read = (source?: string): Reading[] => q.intradayWindow({ metric: 'heart_rate', startMs, endMs, points: 'all', sourceId: source })
    .points.flatMap((p) => (p.excluded || p.mean === null ? [] : [{ sourceId: p.sourceId, utcMs: p.utcMs, bpm: p.mean }]))
  const own = read(sourceId)
  const readings = own.length > 0 ? own : read()
  if (readings.length === 0) return null
  const everyMs = Math.max(1, Math.ceil((endMs - startMs) / MINUTE_MS / MOST_MINUTES), usualMinutesApart(readings)) * MINUTE_MS
  const steps = new Map<number, Reading[]>()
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
