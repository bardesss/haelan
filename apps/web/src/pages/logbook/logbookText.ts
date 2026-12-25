import type { useTranslation } from '../../i18n/index.js'
import { MOOD_LABELS } from '../../components/logPanel/MoodFaces.js'
import { formatLongDate, yesterdayOf } from '../dashboard/glanceText.js'

type T = ReturnType<typeof useTranslation>['t']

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
export function dayWithMood(day: string, mood: number | null, language: string, t: T): string {
  const name = formatLongDate(day, language)
  return mood === null ? t('logbook.days.noMood', { day: name }) : t('logbook.days.mood', { day: name, mood: t(MOOD_LABELS[mood - 1]!) })
}
