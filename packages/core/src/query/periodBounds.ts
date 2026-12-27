import { shiftLocalDate } from '../derive/localDay.ts'

/**
 * The period the overview pages read: which days a range covers for an anchor, how to step it,
 * and the earlier same-length blocks it is judged against. All arithmetic is on YYYY-MM-DD strings,
 * in UTC.
 *
 * The website reads calendar ranges: the week, month, three months or year an anchor falls in. For
 * those, `periodBounds` and `stepPeriod` are the server's copy of `datesFor` and `stepAnchor` in
 * apps/web/src/controls/range.ts; the parity test in apps/web/test/period-bounds-parity.test.ts
 * keeps the two in step, so the page never prints a verdict about days it is not showing. The
 * Android app reads rolling ranges: the days up to and including the anchor.
 */
export type CalendarRange = 'week' | 'month' | '3months' | 'year'
export type RollingRange = '7days' | '30days' | '90days' | '12months'
export type PeriodRange = CalendarRange | RollingRange
export const PERIOD_RANGES: readonly PeriodRange[] = ['week', 'month', '3months', 'year', '7days', '30days', '90days', '12months']

/** Whether a range counts back from its anchor, rather than being the calendar period around it. */
export function isRolling(range: PeriodRange): range is RollingRange {
  return range === '7days' || range === '30days' || range === '90days' || range === '12months'
}

/** Whether a range is too long to draw by the day, so its strips are a point a week. */
export function drawnByWeeks(range: PeriodRange): boolean {
  return range === '3months' || range === 'year' || range === '90days' || range === '12months'
}

export interface DateSpan { from: string, to: string }

function partsOf(date: string): { year: number, month: number, day: number } {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  return { year, month, day }
}

/** Date.UTC, except that it reads a year under 100 as one in the 1900s. */
function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date
}

function toDate(year: number, month: number, day: number): string {
  return utcDate(year, month, day).toISOString().slice(0, 10)
}

function daysInMonth(year: number, month: number): number {
  return utcDate(year, month + 1, 0).getUTCDate()
}

/** Shifts by whole months, clamping the day onto the target month's length. */
function addMonths(date: string, months: number): string {
  const { year, month, day } = partsOf(date)
  const target = utcDate(year, month + months, 1)
  const ty = target.getUTCFullYear()
  const tm = target.getUTCMonth() + 1
  return toDate(ty, tm, Math.min(day, daysInMonth(ty, tm)))
}

function monthSpan(firstOfMonth: string, months: number): DateSpan {
  const end = addMonths(firstOfMonth, months - 1)
  const { year, month } = partsOf(end)
  return { from: firstOfMonth, to: toDate(year, month, daysInMonth(year, month)) }
}

function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return shiftLocalDate(date, -(weekday === 0 ? 6 : weekday - 1))
}

/** The `days` days ending on `to`. */
function daysUpTo(to: string, days: number): DateSpan {
  return { from: shiftLocalDate(to, 1 - days), to }
}

/** The `count` spans of `days` days before `from`, back to back and oldest first. */
function spansBefore(from: string, count: number, days: number): DateSpan[] {
  return Array.from({ length: count }, (_, i) => daysUpTo(shiftLocalDate(from, -1 - days * (count - 1 - i)), days))
}

export function periodBounds(range: PeriodRange, anchor: string): DateSpan {
  const { year, month } = partsOf(anchor)
  switch (range) {
    case 'week': {
      const from = mondayOf(anchor)
      return { from, to: shiftLocalDate(from, 6) }
    }
    case 'month':
      return monthSpan(toDate(year, month, 1), 1)
    case '3months':
      return monthSpan(addMonths(toDate(year, month, 1), -2), 3)
    case 'year':
      return { from: toDate(year, 1, 1), to: toDate(year, 12, 31) }
    case '7days':
      return daysUpTo(anchor, 7)
    case '30days':
      return daysUpTo(anchor, 30)
    case '90days':
      return daysUpTo(anchor, 90)
    case '12months':
      return { from: shiftLocalDate(addMonths(anchor, -12), 1), to: anchor }
  }
}

export function stepPeriod(range: PeriodRange, anchor: string, direction: -1 | 1): string {
  switch (range) {
    case 'week': return shiftLocalDate(anchor, 7 * direction)
    case 'month': return addMonths(anchor, direction)
    case '3months': return addMonths(anchor, 3 * direction)
    case 'year': return addMonths(anchor, 12 * direction)
    case '7days': return shiftLocalDate(anchor, 7 * direction)
    case '30days': return shiftLocalDate(anchor, 30 * direction)
    case '90days': return shiftLocalDate(anchor, 90 * direction)
    case '12months': return addMonths(anchor, 12 * direction)
  }
}

/**
 * The period right before `span`: as many calendar months for one of whole calendar months, so
 * November is set against October, and as many days for any other.
 */
export function spanBefore(span: DateSpan): DateSpan {
  const start = partsOf(span.from)
  const end = partsOf(span.to)
  if (start.day === 1 && end.day === daysInMonth(end.year, end.month)) {
    const months = 12 * (end.year - start.year) + end.month - start.month + 1
    return monthSpan(addMonths(span.from, -months), months)
  }
  return daysUpTo(shiftLocalDate(span.from, -1), daysIn(span))
}

/** The earlier same-length blocks a period is judged against, oldest first. */
export function earlierBlocks(
  range: PeriodRange, bounds: DateSpan,
): { unit: 'week' | 'month' | 'quarter' | 'year' | '7days' | '30days' | '90days', blocks: DateSpan[] } {
  const { from } = bounds
  switch (range) {
    case 'week': {
      const blocks = Array.from({ length: 12 }, (_, i) => {
        const start = shiftLocalDate(from, -7 * (12 - i))
        return { from: start, to: shiftLocalDate(start, 6) }
      })
      return { unit: 'week', blocks }
    }
    case 'month':
      return { unit: 'month', blocks: Array.from({ length: 12 }, (_, i) => monthSpan(addMonths(from, i - 12), 1)) }
    case '3months':
      return { unit: 'quarter', blocks: Array.from({ length: 4 }, (_, i) => monthSpan(addMonths(from, 3 * (i - 4)), 3)) }
    case 'year': {
      // One year has no spread of its own, so it is judged against the previous year's quarters.
      const { year } = partsOf(from)
      return { unit: 'year', blocks: Array.from({ length: 4 }, (_, i) => monthSpan(toDate(year - 1, 1 + 3 * i, 1), 3)) }
    }
    case '7days':
      return { unit: '7days', blocks: spansBefore(from, 12, 7) }
    case '30days':
      return { unit: '30days', blocks: spansBefore(from, 12, 30) }
    case '90days':
    case '12months':
      // Twelve months have no spread of their own either, so they too are judged against 90 days at a time.
      return { unit: '90days', blocks: spansBefore(from, 4, 90) }
  }
}

/**
 * The weeks covering `span`, oldest first, each clipped to it: Monday to Sunday for a calendar range,
 * seven days at a time back from the span's last day for a rolling one, whose oldest may be short.
 */
export function weeksIn(span: DateSpan, range: PeriodRange): DateSpan[] {
  const weeks: DateSpan[] = []
  if (isRolling(range)) {
    for (let to = span.to; to >= span.from; to = shiftLocalDate(to, -7)) {
      const { from } = daysUpTo(to, 7)
      weeks.push({ from: from < span.from ? span.from : from, to })
    }
    return weeks.reverse()
  }
  for (let monday = mondayOf(span.from); monday <= span.to; monday = shiftLocalDate(monday, 7)) {
    const sunday = shiftLocalDate(monday, 6)
    weeks.push({ from: monday < span.from ? span.from : monday, to: sunday > span.to ? span.to : sunday })
  }
  return weeks
}

/** The earlier of two YYYY-MM-DD dates, which compare as strings. */
export const minDate = (a: string, b: string): string => (a < b ? a : b)

/** The same calendar date a year earlier; a leap day falls to 28 February. */
export function yearEarlierDate(date: string): string {
  const { year, month, day } = partsOf(date)
  return toDate(year - 1, month, Math.min(day, daysInMonth(year - 1, month)))
}

/** The same calendar date a year later. Only for a date that is not a 29 February. */
export const nextYearDate = (date: string): string => `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`

export function daysIn(span: DateSpan): number {
  return Math.round((Date.parse(`${span.to}T00:00:00Z`) - Date.parse(`${span.from}T00:00:00Z`)) / 86_400_000) + 1
}

export function datesIn(span: DateSpan): string[] {
  // Parsed once: a year's figures walk some thousands of these spans.
  const from = Date.parse(`${span.from}T00:00:00Z`)
  return Array.from({ length: daysIn(span) }, (_, i) => new Date(from + i * 86_400_000).toISOString().slice(0, 10))
}
