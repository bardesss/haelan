import { shiftLocalDate } from '../derive/localDay.ts'
import { daysIn, type DateSpan } from './periodBounds.ts'

/**
 * The smoothed line through body readings, and whether its change over a period is more than the
 * person's own swings explain. It smooths by the days between readings, not per reading, so it
 * trails a change equally for someone who weighs daily and someone who weighs weekly.
 */
export const BODY_LINE = { smoothingDays: 10, gapDays: 30, swingDays: 90, minSurprises: 8, factor: 1.65 } as const

/** The unit a change is printed in: 0.1 kg and 0.1 point. */
export const BODY_STEP = { grams: 100, percent: 0.1 } as const

export interface LinePoint { localDate: string, reading: number, line: number, restart: boolean }

interface BodyPoint extends LinePoint {
  /** The sum of the squared weights the readings have in this line. */
  squares: number
  /** How far the reading fell from the line before it, scaled for that line's own noise. */
  surprise: number | null
}

export interface BodyLine { points: BodyPoint[] }

export type BodyDirection = 'up' | 'down' | 'steady'
export type BodyReason = 'few-readings' | 'few-surprises' | null

export interface BodyChange {
  /** The line at the span's last reading. */
  value: number
  lastDate: string
  change: number | null
  /** Set when the change does not start at the span's start. */
  since: string | null
  direction: BodyDirection | null
  reason: BodyReason
}

const daysBetween = (from: string, to: string): number => daysIn({ from, to }) - 1

export function bodyLineOf(values: ReadonlyMap<string, number>): BodyLine {
  const points: BodyPoint[] = []
  const readings = [...values].sort(([a], [b]) => (a < b ? -1 : 1))
  for (const [localDate, reading] of readings) {
    const previous = points.at(-1)
    const days = previous ? daysBetween(previous.localDate, localDate) : Infinity
    if (!previous || days > BODY_LINE.gapDays) {
      points.push({ localDate, reading, line: reading, restart: true, squares: 1, surprise: null })
      continue
    }
    const share = 1 - Math.exp(-days / BODY_LINE.smoothingDays)
    points.push({
      localDate,
      reading,
      line: previous.line + share * (reading - previous.line),
      restart: false,
      squares: previous.squares * (1 - share) ** 2 + share ** 2,
      surprise: (reading - previous.line) / Math.sqrt(1 + previous.squares),
    })
  }
  return { points }
}

/** The index of the last point on or before `date`, -1 without one. */
function indexAt(line: BodyLine, date: string): number {
  let i = line.points.length - 1
  while (i >= 0 && line.points[i]!.localDate > date) i -= 1
  return i
}

/** The last point on or before `date`, if the line still reaches that day. */
function pointAt(line: BodyLine, date: string): BodyPoint | null {
  const point = line.points[indexAt(line, date)]
  return point && daysBetween(point.localDate, date) <= BODY_LINE.gapDays ? point : null
}

/**
 * The line on the day itself, as a chart draws it: straight between the readings on either side.
 * Without a later reading that continues it, it stays where it was for as long as the line reaches.
 */
export function lineAt(line: BodyLine, date: string): number | null {
  const i = indexAt(line, date)
  const before = line.points[i]
  if (before === undefined) return null
  const after = line.points[i + 1]
  // A continuing point is joined however far off it is: leaving one out can widen the step past the reach.
  if (after === undefined || after.restart) return pointAt(line, date)?.line ?? null
  const share = daysBetween(before.localDate, date) / daysBetween(before.localDate, after.localDate)
  return before.line + share * (after.line - before.line)
}

/** The largest change the swings alone would produce between these two points; `joined` when one unbroken stretch holds both. */
function limitOf(start: BodyPoint, end: BodyPoint, surprises: number[], joined: boolean): number {
  const swing = Math.sqrt(surprises.reduce((sum, s) => sum + s * s, 0) / surprises.length)
  // The sum of (end weight - start weight) squared. On one unbroken stretch every weight in the start is
  // `kept` times as large in the end, and the end's other weights are new. After a restart all of them are.
  const kept = joined ? Math.exp(-daysBetween(start.localDate, end.localDate) / BODY_LINE.smoothingDays) : 0
  const squares = end.squares + start.squares * (1 - 2 * kept)
  return BODY_LINE.factor * swing * Math.sqrt(Math.max(0, squares))
}

/** The change from one point of the line to a later one, and whether it is more than the swings up to then explain. */
function changeFrom(line: BodyLine, start: BodyPoint, end: BodyPoint, step: number): Pick<BodyChange, 'change' | 'direction' | 'reason'> {
  const change = end.line - start.line
  const windowFrom = shiftLocalDate(end.localDate, -BODY_LINE.swingDays)
  const surprises = line.points
    .filter(p => p.localDate > windowFrom && p.localDate <= end.localDate)
    .flatMap(p => (p.surprise === null ? [] : [p.surprise]))
  if (surprises.length < BODY_LINE.minSurprises) return { change, direction: null, reason: 'few-surprises' }

  const joined = !line.points.some(p => p.restart && p.localDate > start.localDate && p.localDate <= end.localDate)
  const steady = Math.abs(change) <= limitOf(start, end, surprises, joined) || Math.round(change / step) === 0
  return { change, direction: steady ? 'steady' : change < 0 ? 'down' : 'up', reason: null }
}

/** `step` is the unit the change is printed in: one that prints as zero is steady. Null without a reading in `span`. */
export function changeOver(line: BodyLine, span: DateSpan, step: number): BodyChange | null {
  const inside = line.points.filter(p => p.localDate >= span.from && p.localDate <= span.to)
  const end = inside.at(-1)
  if (!end) return null

  // A restart inside the span means nothing joins the two sides of the gap, so the change starts after it.
  const restart = inside.filter(p => p.restart).at(-1)
  const before = pointAt(line, shiftLocalDate(span.from, -1))
  // No restart inside means the first reading there continues an earlier one, so the line reaches `before`.
  const start = restart ?? before!
  const covered = restart ? inside.slice(inside.indexOf(restart)) : inside

  const result: BodyChange = {
    value: end.line,
    lastDate: end.localDate,
    change: null,
    since: restart?.localDate ?? null,
    direction: null,
    reason: 'few-readings',
  }
  return covered.length < 2 ? result : { ...result, ...changeFrom(line, start, end, step) }
}

/**
 * The change from the last reading up to `startDate` to the last one up to `endDate`, for two periods
 * that do not adjoin. A restart in between does not shorten it, so `since` is never set. Null when
 * nothing was read up to the start, or nothing after it. Whether the later period has readings enough
 * is the caller's to ask: these two dates do not say where it begins.
 */
export function changeBetween(line: BodyLine, startDate: string, endDate: string, step: number): BodyChange | null {
  const start = line.points[indexAt(line, startDate)]
  const end = line.points[indexAt(line, endDate)]
  if (!start || !end || end.localDate <= start.localDate) return null
  return { value: end.line, lastDate: end.localDate, since: null, ...changeFrom(line, start, end, step) }
}
