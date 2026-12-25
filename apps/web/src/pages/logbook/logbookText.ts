import type { LogbookOverview } from '@haelan/core/logbook'
import { SEED_KINDS, kindLabel } from '../../data/eventKinds.js'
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
export function dayWithMood(day: string, today: string, mood: number | null, language: string, t: Translate): string {
  const name = formatLongDate(day, language, today)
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

// The one spelling core's pageOf searches in, so what is marked is what was found.
const searchable = (text: string): string => text.toLowerCase().normalize('NFC')

/** The kinds with a translation whose name on screen contains the search: the server knows only their stored names. */
export function matchingKinds(t: Translate, query: string): string[] {
  const wanted = searchable(query.trim())
  return wanted === '' ? [] : SEED_KINDS.filter((kind) => searchable(kindLabel(t, kind)).includes(wanted))
}

/** `text` cut into the parts that match the search and the parts between them, as it is written. */
export function marked(text: string, query: string): { text: string, hit: boolean }[] {
  const wanted = searchable(query.trim())
  if (wanted === '') return [{ text, hit: false }]
  // A letter with its accents at a time, since folding can change how many characters it takes: for
  // each character of the folded text, where its letter begins and ends in the text itself.
  let folded = ''
  const from: number[] = []
  const to: number[] = []
  for (const letter of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const plain = searchable(letter[0])
    folded += plain
    for (let i = 0; i < plain.length; i++) {
      from.push(letter.index)
      to.push(letter.index + letter[0].length)
    }
  }
  const parts: { text: string, hit: boolean }[] = []
  let done = 0
  for (let at = folded.indexOf(wanted); at !== -1; at = folded.indexOf(wanted, at + wanted.length)) {
    const start = Math.max(from[at]!, done)
    const end = to[at + wanted.length - 1]!
    if (end <= start) continue
    if (start > done) parts.push({ text: text.slice(done, start), hit: false })
    parts.push({ text: text.slice(start, end), hit: true })
    done = end
  }
  if (done < text.length) parts.push({ text: text.slice(done), hit: false })
  return parts
}
