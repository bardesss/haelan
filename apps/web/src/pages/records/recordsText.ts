import { hasNoType, PLAIN_TYPE, RATE_FIGURES, rateOf } from '@haelan/core/exercise-category'
import type { ExerciseCategory } from '@haelan/core/exercise-category'
import { effortDistancesOf } from '@haelan/core/fastest-efforts'
import { METRICS } from '@haelan/core/metrics'
import { formatLocalDate, formatLocalDateRange, formatNumber, formatShortDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { exerciseTypeLabel } from '../../data/exerciseTypeLabel.js'
import type { MetricRecord, PeriodSum, PeriodTotal, RecordMark, SessionRecordKind, SessionRecordStory } from '../../data/useAllTime.js'
import { distanceText, sessionRateText } from '../activity/categoryText.js'
import { figureAs, formatFigureValue, formatStopwatch, noBreak } from '../detail/figureText.js'
import { emphasise } from '../detail/periodText.js'
import type { Emphasised } from '../detail/periodText.js'

/** A best day or a workout's record, which says what it gained and can be the newest. */
export type ComparedRecord = { of: 'day', record: MetricRecord } | { of: 'session', record: SessionRecordStory }
/** One of those, or a best week or month: one tile, one panel, one set of words. */
export type AnyRecord = ComparedRecord | { of: 'period', record: PeriodTotal }

/** As much of a record as its name and its value need, which is all the dashboard has of one. */
export type NamedRecord =
  | { of: 'day', record: Pick<MetricRecord, 'metric'> }
  | { of: 'session', record: Pick<SessionRecordStory, 'category' | 'kind'> }
  | { of: 'period', record: Pick<PeriodTotal, 'metric' | 'range'> }

/** `today` is the person's own day, which decides what is said with its year and how long ago it was. */
export interface TextContext { t: Translate, language: string, today: string }

const DAY_MS = 86_400_000
const MINUTE_S = 60
/** Up to this many days ago is said in days. */
const MONTH_DAYS = 30

export function recordKey(of: AnyRecord): string {
  if (of.of === 'session') return `${of.record.category}:${of.record.kind}`
  return `${of.of === 'day' ? 'day' : of.record.range}:${of.record.metric}`
}

/** A record's name inside its own card, where the card says the sport or that it is a day. */
export function recordName(of: NamedRecord, t: Translate): string {
  if (of.of === 'session') return t(`records.sessions.${of.record.kind}`)
  const metric = t(`records.metric.${of.record.metric}`)
  return of.of === 'day' ? metric : t(of.record.range === 'week' ? 'records.titledWeek' : 'records.titledMonth', { metric })
}

/** Its name where nothing around it says more: "Most climb, running", "Steps, best day". */
export function recordTitle(of: NamedRecord, { t, language }: TextContext): string {
  const name = recordName(of, t)
  if (of.of === 'day') return t('records.titledDay', { metric: name })
  if (of.of === 'period') return name
  return t('records.titled', { record: name, sport: t(`records.categories.${of.record.category}`).toLocaleLowerCase(language) })
}

export const isFastest = (kind: SessionRecordKind): boolean => kind.startsWith('fastest-')
/** Whether a lower value is the better one. */
export const isLower = (of: AnyRecord): boolean => of.of === 'session' && isFastest(of.record.kind)

/** The distance a fastest time was run or ridden over, through core's own list. */
export function effortOf(category: ExerciseCategory, kind: SessionRecordKind): { key: string, meters: number } | null {
  if (!isFastest(kind)) return null
  return effortDistancesOf(category).find(({ key }) => `fastest-${key}` === kind) ?? null
}

export function stepsText(steps: number, { t, language }: Pick<TextContext, 't' | 'language'>): string {
  return noBreak(t('records.steps', { count: steps, value: formatNumber(steps, 0, language, '') }))
}

/** `value` as this record prints one, its own or another day's or workout's. */
export function recordValueText(of: NamedRecord, value: number, c: TextContext): string {
  const { t, language } = c
  if (of.of === 'period') return of.record.metric === 'steps' ? stepsText(value, c) : distanceText(null, value / 1000, language, t)
  if (of.of === 'day') {
    const { metric } = of.record
    if (metric === 'steps') return stepsText(value, c)
    const { unit = 'count', precision } = METRICS[metric] ?? {}
    return formatFigureValue(figureAs(metric, unit, precision), value, language, t)
  }
  const { category, kind } = of.record
  if (kind === 'longest') return formatFigureValue(figureAs('longest', 'minutes'), value / 60_000, language, t)
  if (kind === 'furthest') return distanceText(category, value, language, t)
  if (kind === 'most-climb') return formatFigureValue(figureAs('climb', 'meters'), value, language, t)
  return formatStopwatch(value)
}

/** What a fastest time comes to: a pace on foot, a speed on a bike. Null for 1 km, whose time is its pace, and for any other kind. */
export function recordRateText({ category, kind, value }: SessionRecordStory, { t, language }: TextContext): string | null {
  const effort = effortOf(category, kind)
  if (effort === null || effort.key === '1k' || value <= 0) return null
  return rateText(category, rateValue(category, effort.meters, value), language, t)
}

const rateKeyOf = (category: ExerciseCategory) => (rateOf(category) === 'speed' ? 'speed' : 'pace')

/** Seconds a kilometre on foot, metres a second on a bike. */
export function rateValue(category: ExerciseCategory, meters: number, seconds: number): number {
  return rateKeyOf(category) === 'speed' ? meters / seconds : seconds / (meters / 1000)
}

export function rateText(category: ExerciseCategory, value: number, language: string, t: Translate): string | null {
  const key = rateKeyOf(category)
  return sessionRateText({ key, unit: RATE_FIGURES[key].unit, value }, language, t)
}

/** Named only where it says more than the sport does: "Trail run" under Running. A sport with no one plain type names every type. */
export function recordTypeText({ category, exerciseType }: SessionRecordStory, { t }: TextContext): string | null {
  return hasNoType(exerciseType) || exerciseType === PLAIN_TYPE[category] ? null : exerciseTypeLabel(t, exerciseType)
}

const secondsText = (seconds: number, { t, language }: TextContext) =>
  noBreak(t('activity.workout.page.efforts.seconds', { value: formatNumber(seconds, 0, language, '') }))

/** A difference between two values of this record: "31 s", "5 min", "1:05", "230 m", "51 steps". */
export function amountText(of: ComparedRecord, difference: number, c: TextContext): string {
  const { t, language } = c
  const amount = Math.abs(difference)
  if (of.of === 'day') return of.record.metric === 'distance' ? distanceText(null, amount / 1000, language, t) : recordValueText(of, amount, c)
  if (of.record.kind === 'longest') {
    const seconds = Math.round(amount / 1000)
    return seconds < MINUTE_S ? secondsText(seconds, c) : noBreak(`${formatNumber(Math.round(seconds / MINUTE_S), 0, language, '')} ${t('activity.units.min')}`)
  }
  if (isFastest(of.record.kind)) return amount < MINUTE_S ? secondsText(amount, c) : formatStopwatch(amount)
  return recordValueText(of, amount, c)
}

function gainWord(of: ComparedRecord): 'longer' | 'further' | 'more' | 'faster' {
  if (of.of === 'day' || of.record.kind === 'most-climb') return 'more'
  if (of.record.kind === 'longest') return 'longer'
  return of.record.kind === 'furthest' ? 'further' : 'faster'
}

/** "230 m more", the record against the best before it. */
function gainOver(of: ComparedRecord, before: RecordMark, c: TextContext): string {
  return c.t(`records.gain.${gainWord(of)}`, { amount: amountText(of, of.record.value - before.value, c) })
}

/** The day instead of the month where both fall in one: "than in May" would say nothing of a record of May. */
export function gainText(of: ComparedRecord, c: TextContext): string {
  const { before, localDate } = of.record
  if (before === null) return c.t('records.notBeaten')
  const gain = gainOver(of, before, c)
  return before.localDate.slice(0, 7) === localDate.slice(0, 7)
    ? c.t('records.gain.sinceDay', { gain, date: noBreak(formatShortDate(before.localDate, c.today, c.language)) })
    : c.t('records.gain.sinceMonth', { gain, month: monthOf(before.localDate, c) })
}

export function heroGain(of: ComparedRecord, c: TextContext): Emphasised | null {
  const { before } = of.record
  if (before === null) return null
  return emphasise(c.t, 'records.newest.gain', { gain: gainOver(of, before, c), date: noBreak(formatLocalDate(before.localDate, c.language)) }, ['gain'])
}

/** "Beaten 3 times since September 2025", or null for a first value. */
export function beatenText(of: AnyRecord, c: TextContext): string | null {
  const { history } = of.record
  if (history.length < 2) return null
  // The first week can begin in the month before the first day it counts.
  const since = of.of === 'period' ? of.record.since : of.record.history[0]!.localDate
  return c.t('records.beaten', { count: history.length - 1, month: monthOf(since, c, 'long') })
}

const shortDate = (localDate: string, { today, language }: TextContext) => noBreak(formatShortDate(localDate, today, language))

/** "Best this year: 4:55, Jul 2", where the record itself is from an earlier year. */
export function yearBestText(of: ComparedRecord, c: TextContext): string | null {
  const { yearBest } = of.record
  return yearBest === null ? null : c.t('records.yearBest', { value: recordValueText(of, yearBest.value, c), date: shortDate(yearBest.localDate, c) })
}

/** "Almost on May 21: 12 s off": how close a later day or workout came. */
export function almostText(of: ComparedRecord, c: TextContext): string | null {
  const { almost, value } = of.record
  return almost === null ? null : c.t('records.almost', { date: shortDate(almost.localDate, c), difference: amountText(of, almost.value - value, c) })
}

/** The one line a tile adds: the near miss, else the best of this year. */
export function extraLine(of: AnyRecord, c: TextContext): string | null {
  return of.of === 'period' ? null : almostText(of, c) ?? yearBestText(of, c)
}

/** A week by its days, a month by its name and year. */
export function periodText(range: PeriodTotal['range'], { from, to }: Pick<PeriodSum, 'from' | 'to'>, { language }: TextContext): string {
  if (range === 'week') return formatLocalDateRange(from, to, language)
  return noBreak(new Date(`${from}T00:00:00Z`).toLocaleString(language, { month: 'long', year: 'numeric', timeZone: 'UTC' }))
}

/** "8,900 a day", and that a week or month still running is not done. */
export function perDayText({ metric, perDay, running }: PeriodTotal, { t, language }: TextContext): string {
  const value = metric === 'steps' ? formatNumber(perDay, 0, language, '') : distanceText(null, perDay / 1000, language, t)
  return [noBreak(t('records.perDay', { value })), ...(running ? [noBreak(t('records.soFar'))] : [])].join(' · ')
}

/** Whole calendar months from one date to a later one. */
function monthsBetween(from: string, to: string): number {
  const [y0, m0, d0] = from.split('-').map(Number) as [number, number, number]
  const [y1, m1, d1] = to.split('-').map(Number) as [number, number, number]
  return (y1 - y0) * 12 + m1 - m0 - (d1 < d0 ? 1 : 0)
}

/** How long ago a day was. One after today, which a flight west can leave, is today. */
export function agoText(localDate: string, { language, today }: TextContext): string {
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(localDate)) / DAY_MS))
  if (days <= MONTH_DAYS) return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(days === 0 ? 0 : -days, 'day')
  // Counted from here on: "last month" is the calendar's, and five weeks ago can be the month before it.
  const relative = new Intl.RelativeTimeFormat(language)
  const months = monthsBetween(localDate, today)
  return months < 12 ? relative.format(-Math.max(1, months), 'month') : relative.format(-Math.floor(months / 12), 'year')
}

/** A date's month, with its year where that is not the present one. */
export function monthOf(localDate: string, { language, today }: TextContext, month: 'short' | 'long' = 'short'): string {
  const year = localDate.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' as const }
  return noBreak(new Date(`${localDate}T00:00:00Z`).toLocaleString(language, { month, timeZone: 'UTC', ...year }))
}
