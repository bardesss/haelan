import { gainShareOf, storyOf } from '../api/recordHistory.ts'
import type { SessionRecordKind } from '../api/sessionRecords.ts'
import type { ExerciseCategory } from '../api/exerciseCategory.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { baselineWindow } from './baseline.ts'
import { bodyLineOf, changeOver } from './bodyLine.ts'
import type { BodyDirection, BodyLine } from './bodyLine.ts'
import { bodyReadingsOf } from './bodyReadings.ts'
import type { PersonQuery } from './personQuery.ts'

/**
 * What is worth noting about a day beyond what the dashboard's cards say: a vital far from its usual,
 * a new record, a weigh-in that is news. Empty on an ordinary day, which is most of them.
 *
 * The one place these items, their limits and their order are decided. The web and the phone only word
 * and draw them. Every item is judged as of its own day, so a past day answers as it stood then. The one
 * exception is a metric's tier (dayRowsOf), picked once over its whole history as on the Records page.
 *
 * Measured on the seeded demo archive (its last 280 days): something on 38 days, two items on 2 of them.
 * At the cards' own one spread a vital alone would show on 116.
 */

export type WorthNoting =
  | { kind: 'vital', metric: 'daily_spo2' | 'sleep_temperature', value: number, standing: 'above' | 'below' }
  /** `value` in the record's own whole unit (recordMarks.ts, sessionRecords.ts); `more` the other records of that day. */
  | { kind: 'record', of: 'day', metric: string, value: number, more: number }
  | { kind: 'record', of: 'session', category: ExerciseCategory, record: SessionRecordKind, value: number, more: number }
  /** Grams. `direction` is null while steady or not known, `gapDays` null for less than a week since the previous one. */
  | { kind: 'weight', value: number, direction: 'up' | 'down' | null, gapDays: number | null }

/** One day that has something worth noting. */
export interface WorthNotingDay { localDate: string, items: WorthNoting[] }

/** `spreads` is how many times a day's usual variation counts as far; the two minimums keep even readings from making news of nothing. */
export const WORTH_NOTING = {
  spreads: 2, minBelowSpo2: 1, minTemperature: 0.5, recordStoodDays: 30, gapDays: 7, directionDays: 30,
} as const

/** 34.1 - 33.6 is a hair off 0.5 in floating point. */
const EPSILON = 1e-9

/** The step a change in weight is printed in, in grams, as on the Weight page: less than that is steady. */
const WEIGHT_STEP = 100

const DAY_MS = 86_400_000

/** `hasWorkout` is whether the day holds a workout: without one no workout can have set a record, and none is read. */
export function readWorthNoting(q: PersonQuery, input: { day: string, hasWorkout: boolean }): WorthNoting[] {
  const { day } = input
  const oxygen = vitalOn(q, 'daily_spo2', day, WORTH_NOTING.minBelowSpo2)
  return [
    // High oxygen is no news.
    oxygen?.standing === 'below' ? oxygen : null,
    vitalOn(q, 'sleep_temperature', day, WORTH_NOTING.minTemperature),
    recordOn(q, input),
    weighInOn(q, day),
  ].filter((item) => item !== null)
}

type Vital = Extract<WorthNoting, { kind: 'vital' }>

function vitalOn(q: PersonQuery, metric: Vital['metric'], day: string, least: number): Vital | null {
  const usual = q.baseline({ metric, agg: 'last', on: day })
  if (usual === null || usual.thin) return null
  const points = q.series({ metric, agg: 'last', from: baselineWindow(day).from, to: day }).points
  const reading = points.at(-1)
  if (reading?.localDate !== day) return null
  // A day without the daily figure holds the phone's own mean (DailyPoint.filled), another kind of
  // figure: judged only by a usual that is mostly of its own kind.
  const usualPoints = points.slice(0, -1)
  if (usualPoints.filter((point) => point.filled === reading.filled).length * 2 <= usualPoints.length) return null
  const { value } = reading
  const gap = value - usual.center
  if (Math.abs(gap) < least - EPSILON || Math.abs(gap) <= WORTH_NOTING.spreads * usual.spread) return null
  return { kind: 'vital', metric, value, standing: gap > 0 ? 'above' : 'below' }
}

/** The day's largest record by its gain, in the Records page's order where two gained the same. */
function recordOn(q: PersonQuery, { day, hasWorkout }: { day: string, hasWorkout: boolean }): WorthNoting | null {
  const stoodSince = shiftLocalDate(day, -WORTH_NOTING.recordStoodDays)
  const set = q.recordMarks({ to: day, workouts: hasWorkout }).flatMap(({ name, lower, marks }) => {
    const story = storyOf(marks, { lower, today: day })
    const record = story?.history.at(-1)
    // A best younger than that was itself still new: without this, the first weeks of an archive are one record after another.
    if (!story?.clear || record?.localDate !== day || story.before === null || story.before.localDate > stoodSince) return []
    // Nothing yet is no best to beat, and its gain is endless: one floor would outrank a real record.
    if (story.before.value === 0) return []
    return [{ name, value: record.value, gain: gainShareOf(record, story.before) }]
  })
  const [first, ...others] = set
  if (first === undefined) return null
  const { name, value } = others.reduce((best, record) => (record.gain > best.gain ? record : best), first)
  const more = others.length
  return name.of === 'day'
    ? { kind: 'record', of: 'day', metric: name.metric, value, more }
    : { kind: 'record', of: 'session', category: name.category, record: name.kind, value, more }
}

/** The day's weigh-in where it turned the weight up or down, or was the first in a week or more. */
function weighInOn(q: PersonQuery, day: string): WorthNoting | null {
  const readings = bodyReadingsOf(q, { metric: 'weight', agg: 'last', to: day })
  const value = readings.get(day)
  const earlier = [...readings.keys()].filter((date) => date < day)
  const previous = earlier.at(-1)
  if (value === undefined || previous === undefined) return null

  const days = Math.round((Date.parse(day) - Date.parse(previous)) / DAY_MS)
  const gapDays = days >= WORTH_NOTING.gapDays ? days : null
  // Each point of the line rests on the readings up to it alone, so an earlier day's direction is read off the same one.
  const line = bodyLineOf(readings)
  const now = directionOn(line, day)
  const direction = now === 'up' || now === 'down' ? now : null
  if (gapDays === null && (direction === null || !turned(line, earlier, direction))) return null
  return { kind: 'weight', value, direction, gapDays }
}

/** Whether the last direction that could be told before this weigh-in was another one, steady included. */
function turned(line: BodyLine, earlier: readonly string[], direction: BodyDirection): boolean {
  for (const date of [...earlier].reverse()) {
    const was = directionOn(line, date)
    if (was !== null) return was !== direction
  }
  return false
}

function directionOn(line: BodyLine, day: string): BodyDirection | null {
  return changeOver(line, { from: shiftLocalDate(day, 1 - WORTH_NOTING.directionDays), to: day }, WEIGHT_STEP)?.direction ?? null
}
