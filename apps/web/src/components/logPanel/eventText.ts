import type { StoredEvent } from '../../data/useAnnotations.js'
import { formatRecordedClock, formatShortDate, recordedLocalDate } from '../../format.js'
import type { Translate } from '../../format.js'

/**
 * An event's value has no metric to look a precision up under: it is whatever number was typed into
 * a chart's panel. So at most two decimals, and none added to a whole number.
 */
function formatEventValue(value: number, language: string): string {
  return value.toLocaleString(language, { maximumFractionDigits: 2 })
}

/** The time an event began, on the clock of the place it was recorded in. */
export function eventClock(event: StoredEvent): string {
  return formatRecordedClock(event.startedAtMs, event.startedAtOffsetMinutes)
}

/** What an event holds besides its name: until when, its value and its own note, those it has. */
export function eventDetails(event: StoredEvent, language: string, t: Translate): string[] {
  const details: string[] = []
  if (event.endedAtMs !== null) {
    const offset = event.endedAtOffsetMinutes ?? event.startedAtOffsetMinutes
    const time = formatRecordedClock(event.endedAtMs, offset)
    const day = recordedLocalDate(event.endedAtMs, offset)
    details.push(day === event.localDate
      ? t('logPanel.events.untilTime', { time })
      : t('logPanel.events.until', { time, date: formatShortDate(day, event.localDate, language) }))
  }
  if (event.value !== null) details.push(formatEventValue(event.value, language))
  if (event.note !== null) details.push(event.note)
  return details
}
