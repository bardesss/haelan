import type { LogbookOverview } from '@haelan/core/logbook'
import { MOOD_LABELS } from '../../components/logPanel/MoodFaces.js'
import { formatLocalDateRange } from '../../format.js'
import type { Translate } from '../../format.js'
import { formatLongDate, yesterdayOf } from '../dashboard/glanceText.js'

/** `today` and the days before it, oldest first. */
export function daysUpTo(today: string, count: number): string[] {
  const days = [today]
  while (days.length < count) days.unshift(yesterdayOf(days[0]!))
  return days
}

/** "Tue", "di". */
export function weekdayOf(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
}

/** A day with its mood in words, for a button that shows them as a number and a face. */
export function dayWithMood(day: string, mood: number | null, language: string, t: Translate): string {
  const name = formatLongDate(day, language)
  return mood === null ? t('logbook.days.noMood', { day: name }) : t('logbook.days.mood', { day: name, mood: t(MOOD_LABELS[mood - 1]!) })
}

/** The line under the page's title: the span and the number of logged days, or only today's date before anything was logged. */
export function headerLine({ today, firstDay, loggedDays }: LogbookOverview, language: string, t: Translate): string {
  if (firstDay === null) {
    return new Intl.DateTimeFormat(language, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${today}T00:00:00Z`))
  }
  return t('logbook.line', { range: formatLocalDateRange(firstDay, today, language), count: loggedDays })
}

/**
 * The day a press on `localDate` opens: the day itself, or for a day that holds nothing but lies
 * inside a trip or an illness, the day that began on, where it is listed and can be removed.
 */
export function openDayOf(overview: LogbookOverview, localDate: string): string {
  if (overview.days.find((day) => day.localDate === localDate)?.logged === true) return localDate
  const began = overview.spans.filter((span) => span.from <= localDate && localDate <= span.to).map((span) => span.startedOn).sort()
  return began.at(-1) ?? localDate
}
