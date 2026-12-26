import { localToday } from '../../controls/range.js'
import { formatNumber, formatShortDate } from '../../format.js'

/** A sentence that can start with a relative time ("gisteren gesynchroniseerd") with its capital. */
export function startOfLine(text: string, language: string): string {
  return text.slice(0, 1).toLocaleUpperCase(language) + text.slice(1)
}

/** "Jan 2" in the reader's zone, with the year when that is another one. */
export function shortDay(atMs: number, timezone: string | undefined, language: string, nowMs: number): string {
  return formatShortDate(localToday(timezone, new Date(atMs)), localToday(timezone, new Date(nowMs)), language)
}

/** "Today", "Yesterday", or the short date before that, by the calendar and not by 24 hours. */
export function namedDay(atMs: number, timezone: string | undefined, language: string, nowMs: number): string {
  const day = localToday(timezone, new Date(atMs))
  const today = localToday(timezone, new Date(nowMs))
  const ago = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000)
  if (ago !== 0 && ago !== 1) return formatShortDate(day, today, language)
  return startOfLine(new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-ago, 'day'), language)
}

/** Megabytes the decimal way, as du and df count them; a decimal only below ten. */
export function megabytes(bytes: number, language: string): string {
  const tenths = Math.round(bytes / 100_000) / 10
  return formatNumber(tenths, tenths < 10 && !Number.isInteger(tenths) ? 1 : 0, language, '')
}
