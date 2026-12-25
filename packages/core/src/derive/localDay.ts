// The only place a day boundary is computed. Every row already carries the offset in force at
// its own instant, so nothing here consults a timezone database: guessing an offset from a date
// is exactly the mistake that puts a night on the wrong side of a daylight saving change.

const pad = (n: number): string => String(n).padStart(2, '0')

export function localDateOf(utcMs: number, tzOffsetMinutes: number): string {
  const shifted = new Date(utcMs + tzOffsetMinutes * 60_000)
  // Four digits always: dates are compared as text, and a mistyped year can be 202.
  const year = String(shifted.getUTCFullYear()).padStart(4, '0')
  return `${year}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

export function localHourOf(utcMs: number, tzOffsetMinutes: number): number {
  return new Date(utcMs + tzOffsetMinutes * 60_000).getUTCHours()
}

/** The minute of the local day, 0-1439, under the row's own offset; the same arithmetic as localHourOf. */
export function localMinuteOf(utcMs: number, tzOffsetMinutes: number): number {
  const shifted = new Date(utcMs + tzOffsetMinutes * 60_000)
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
}

const HOUR_MS = 3_600_000

/**
 * Widens a UTC scan enough to catch every instant that could fall on `localDate`, under any
 * offset the provider can report, UTC-12 to UTC+14. The exact per-row filter narrows this back
 * down by each row's own stored offset; widening first and filtering after reads the same rows
 * an unbounded scan would, only fewer of them. `deriveDayInto` and `readIntraday` both need
 * exactly this arithmetic, so it lives once here rather than twice: two copies are two chances
 * for the widened window to quietly stop agreeing with the filter that narrows it.
 */
export function widenedUtcWindow(localDate: string): { start: number, end: number } {
  const utcMidnight = Date.parse(`${localDate}T00:00:00Z`)
  return { start: utcMidnight - 14 * HOUR_MS, end: utcMidnight + 38 * HOUR_MS }
}

/**
 * The absolute hour an instant falls in, once shifted by an offset: not the local hour within a
 * day (`localHourOf`, 0-23), which resets at every midnight, but an index that keeps climbing
 * across a boundary. That is what lets a span crossing midnight, or two spans on different
 * calendar days, count as distinct hours instead of colliding on the same 0-23 label. mergeSleepDay
 * and deriveExerciseDay count how many of these hours a source's sessions occupy, so it lives once
 * here rather than twice.
 */
export function absoluteHourOf(utcMs: number, offsetMinutes: number): number {
  return Math.floor((utcMs + offsetMinutes * 60_000) / HOUR_MS)
}

/**
 * The UTC instant at which a reading's local hour began. Unlike `localHourOf` it tells the two
 * 02:00 hours of a fall-back night apart, because their offsets differ and so do their start
 * instants. `absoluteHourOf` cannot: both of those hours shift to the same index, so it would
 * file them in one bucket.
 */
export function localHourStartUtcMs(utcMs: number, offsetMinutes: number): number {
  return absoluteHourOf(utcMs, offsetMinutes) * HOUR_MS - offsetMinutes * 60_000
}

const DAY_MS = 86_400_000

/**
 * Steps a calendar date by whole days. An ISO local date carries no zone, so stepping it as a
 * UTC midnight is exact: no offset applies and a daylight saving change never moves a calendar
 * date. Two callers had grown their own copy of this, which is one copy too many for the module
 * that exists to be the only place a day boundary is computed.
 */
export function shiftLocalDate(localDate: string, days: number): string {
  return new Date(Date.parse(`${localDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export const MIN_LOCAL_DATE = '0000-01-01'
export const MAX_LOCAL_DATE = '9999-12-31'

/**
 * shiftLocalDate held to the dates the calendar can write. Stepping 9999-12-31 forward formats as
 * a six digit year that sorts before every real date, so a widened window silently matched
 * nothing. Compared on the epoch millisecond because the overflowed string is what sorts wrongly.
 */
export function shiftLocalDateClamped(localDate: string, days: number): string {
  const ms = Date.parse(`${localDate}T00:00:00Z`) + days * DAY_MS
  if (ms > Date.parse(`${MAX_LOCAL_DATE}T00:00:00Z`)) return MAX_LOCAL_DATE
  if (ms < Date.parse(`${MIN_LOCAL_DATE}T00:00:00Z`)) return MIN_LOCAL_DATE
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * Ten years, inclusive of both ends. Generous on purpose: the widest view a real dashboard offers
 * is "all time", and a self hosted instance holding a decade of imported wearable history is
 * already at the far end of what anyone actually has. The point of the number is only that it is
 * finite. Without it, one authenticated GET with from=1000-01-01&to=9999-12-31 made /trend
 * materialise 3.28 million day entries against an empty database, holding the event loop for
 * roughly twelve seconds and ~290MB of heap, with no body and no data required.
 */
export const MAX_RANGE_DAYS = 3660

/**
 * How many days `from`..`to` covers, both ends included. NaN when either is not a date, so a
 * caller can tell "too wide" from "not a range" without a second parse.
 */
export function rangeSpanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
}
