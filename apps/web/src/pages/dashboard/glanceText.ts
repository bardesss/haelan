import type { GlanceFigure, GlanceStepsPace } from '../../data/useGlance.js'
import type { Translate } from '../../format.js'
import { formatDuration, formatClock, formatMetricValue } from '../../format.js'
import { METRICS } from '@haelan/core/metrics'
import { standingShort } from '../../charts/base.js'

// Which of the four printable shapes a figure's number takes. Not read by formatFigure or
// usualLine as an argument - both take the figure itself and look the metric up. Module-private:
// nothing outside this file needs a figure's shape, since every caller formats through the two.
type FigureKind = 'count' | 'duration' | 'clock' | 'metric'

function figureKind(metric: string): FigureKind {
  if (metric === 'sleep_asleep_minutes') return 'duration'
  if (metric === 'sleep_bedtime_minutes' || metric === 'sleep_waketime_minutes') return 'clock'
  if (metric === 'active_minutes' || metric === 'recovery_index') return 'count'
  return 'metric'
}

// The one place that turns a raw number into the string a card prints for it, shared by
// formatFigure (the figure's own value) and usualLine (the baseline's low / high / center): the
// spec is explicit that the partial clause's `center` must read "formatted the same way as the
// value", and routing both through this rather than duplicating the switch is what keeps that true
// rather than merely documented.
function formatValue(value: number, metric: string, language: string): string {
  switch (figureKind(metric)) {
    case 'duration': return formatDuration(value, language)
    case 'clock': return formatClock(value)
    case 'count': return String(Math.round(value))
    case 'metric': return formatMetricValue(value, metric, language, '')
  }
}

/**
 * The figure's value as the card prints it: a duration for sleep minutes, a clock time for bed and
 * wake, a catalogue-formatted number otherwise. Null when the figure has no value, never a zero or
 * a placeholder string - the absence audit's own point (see format.ts's formatNumber), still true
 * for a glance figure that has not reported yet today.
 */
export function formatFigure(figure: GlanceFigure, language: string): string | null {
  if (figure.value === null) return null
  return formatValue(figure.value, figure.metric, language)
}

/**
 * How the figure's value compares with the person's usual, or null when there is nothing to
 * compare (no value, or no baseline at all).
 *
 * `baseline.thin` outranks everything else: too little history to say what is usual is true
 * regardless of whether today happens to sit inside, above or below the band, and regardless of
 * whether the figure is still partial.
 *
 * A partial figure (today, still running) is worded "so far", never as a shortfall against its
 * usual - the spec's own example is a figure sitting well under its low that must still read "so
 * far" rather than "below", because a day that has not finished yet is not a day that came up
 * short. That is why the partial check runs before the within/above/below comparison rather than
 * after it: a comparison computed first and then overridden would have to be trusted never to leak
 * through, where checking partial first makes leaking it structurally impossible.
 */
export function usualLine(figure: GlanceFigure, t: Translate, language: string): string | null {
  if (figure.value === null || figure.baseline === null) return null
  const baseline = figure.baseline
  if (baseline.thin) return t('glance.usual.thin')
  if (figure.partial) {
    return t('glance.usual.partial', { center: formatValue(baseline.center, figure.metric, language) })
  }
  const low = formatValue(baseline.low, figure.metric, language)
  const high = formatValue(baseline.high, figure.metric, language)
  // The verdict is the server's (GlanceFigure.standing); this only words it. A figure the server
  // left without one here is one it could not judge, which reads as within rather than inventing a side.
  if (figure.standing === 'below') return t('glance.usual.below', { low, high })
  if (figure.standing === 'above') return t('glance.usual.above', { low, high })
  return t('glance.usual.within', { low, high })
}

/**
 * A figure's verdict with its range dropped, for a figure printed inline beside others (the night
 * card's efficiency, bedtime and wake time): usualLine's own words up to the range ("above your
 * usual", "boven je gebruikelijke bereik"), a clock time's later or earlier as the night page words
 * it. standingShort's words, the ones a strip's accessible table prints, so the two cannot disagree.
 * Null inside the usual, or with no verdict at all, since the dashboard keeps "within" out of sight.
 */
export function usualShort(figure: GlanceFigure, t: Translate): string | null {
  if (figure.value === null) return null
  return standingShort(figure.standing, METRICS[figure.metric]?.unit, t) || null
}

// The day before `today` (a YYYY-MM-DD local date), computed by stepping the UTC calendar date
// rather than subtracting 86_400_000 ms: the local dates this app hands around name a day, not an
// instant, and formatLocalDate's own convention (anchor at UTC midnight, read back in UTC) is the
// one this function has to agree with so "yesterday" names the same day that convention would.
export function yesterdayOf(today: string): string {
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

// The day after `date`, stepped the same way yesterdayOf steps back: a finished day's heart rate
// trace ends at this day's local midnight.
export function nextDayOf(date: string): string {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

/**
 * A local date as a long date ("Wednesday, September 23"). Anchored at UTC midnight and read back in
 * UTC, the convention formatLocalDate uses, so no zone can move it onto a neighbouring day. The
 * page's date line and a finished day's title both read it, so the two cannot name a day differently.
 * With `today`, a date from another year says its year, as formatShortDate's in format.ts does.
 */
export function formatLongDate(localDate: string, language: string, today: string = localDate): string {
  const otherYear = localDate.slice(0, 4) !== today.slice(0, 4)
  return new Intl.DateTimeFormat(language, {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC', ...(otherYear ? { year: 'numeric' } : {}),
  }).format(new Date(`${localDate}T00:00:00Z`))
}

/**
 * The dashboard's title for a past day: the long date, or on a phone the short one ("Tue, Sep 22"),
 * both through Intl in the page language and anchored the way formatLongDate is.
 */
export function formatHeaderDate(localDate: string, language: string, short: boolean): string {
  if (!short) return formatLongDate(localDate, language)
  return new Intl.DateTimeFormat(language, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${localDate}T00:00:00Z`))
}

// How far `timeZone` is ahead of UTC at the instant `utcMs`, in milliseconds: the zone's own wall
// clock read back as if it were UTC, minus the instant itself.
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs))
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)!.value)
  const wall = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
  return wall - Math.floor(utcMs / 1000) * 1000
}

/**
 * The instant local midnight opens `date` (YYYY-MM-DD) in `timeZone`, which is where the
 * dashboard's heart rate trace starts (spec M1: its width is the day so far). The offset is read
 * twice, the second time at the first answer, so a day whose offset changes during it (the clocks
 * going forward or back) is answered with the offset midnight itself was in.
 */
export function localMidnightMs(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`)
  const guess = utcMidnight - zoneOffsetMs(utcMidnight, timeZone)
  return utcMidnight - zoneOffsetMs(guess, timeZone)
}

/**
 * What a recorded day's clock is read in: a real zone, or only when none explains the day, the
 * fixed offset it was recorded under. Exactly one of the two is set.
 */
export type DayClock = { timeZone: string, offsetMinutes: null } | { timeZone: null, offsetMinutes: number }

/**
 * The clock a finished day is drawn in, given the offset its readings were recorded under
 * (`offsetMinutes`, one per day) and the zones that might explain it, in order: the effective zone,
 * then the home zone. The first whose offset at the day's own local midnight equals the recorded
 * one is used as a zone, so a day that gains or loses an hour to daylight saving keeps its 25 or 23
 * hours and its labels after the change. Only when no zone explains the day (recorded somewhere the
 * person neither is nor lives) is the fixed offset used, which is then the best there is. A day with
 * no offset (no readings, an older server) is read in the first zone.
 */
export function recordedDayClock(date: string, offsetMinutes: number | null, zones: readonly (string | null | undefined)[]): DayClock {
  const known = zones.filter((zone): zone is string => typeof zone === 'string' && zone !== '')
  if (offsetMinutes === null) return { timeZone: known[0] ?? 'UTC', offsetMinutes: null }
  for (const zone of known) {
    if (zoneOffsetMs(localMidnightMs(date, zone), zone) === offsetMinutes * 60_000) return { timeZone: zone, offsetMinutes: null }
  }
  return { timeZone: null, offsetMinutes }
}

/** The instant `date` opens on `clock`: the zone's local midnight, or midnight at the fixed offset. */
export function dayClockMidnightMs(date: string, clock: DayClock): number {
  return clock.timeZone !== null
    ? localMidnightMs(date, clock.timeZone)
    : Date.parse(`${date}T00:00:00Z`) - clock.offsetMinutes * 60_000
}

// A moment (asOfMs) as a clock time in the person's own zone, not the browser's: two people
// looking at the same glance in different zones must read different clock times for the same
// instant, the way formatClock's own callers already do for a bed or wake time computed server
// side.
// hour12: false, not left to the language's own default: English's default is a 12-hour clock with
// an AM/PM suffix ("11:32 AM"), and every other clock time this app prints (formatClock, bed and
// wake times) is 24-hour with no suffix - an as-of time in the other form beside them would read
// as a different kind of fact.
export function formatTimeOfDay(atMs: number, language: string, timezone: string): string {
  return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: timezone }).format(new Date(atMs))
}

/**
 * The greeting by the hour in the person's zone: morning 05-12, afternoon 12-18, evening otherwise.
 * The zone rather than the browser's, for the reason formatTimeOfDay gives: the page's clock times
 * are the person's, and a greeting that disagreed with the "today until 11:40" beside it would read
 * as a second clock.
 */
export function greetingKey(nowMs: number, timezone: string): 'glance.greeting.morning' | 'glance.greeting.afternoon' | 'glance.greeting.evening' {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: timezone }).format(new Date(nowMs)))
  if (hour >= 5 && hour < 12) return 'glance.greeting.morning'
  if (hour >= 12 && hour < 18) return 'glance.greeting.afternoon'
  return 'glance.greeting.evening'
}

// A local date as "5 Sep", the short form a "night of ..." clause reads best in - formatLocalDate's
// own `dateStyle: 'medium'` carries the year, which a night from this week does not need to state.
// Same UTC-midnight anchoring as formatLocalDate, for the same reason: the day printed must not
// depend on which zone the browser sits in.
/**
 * The pace line's key from the server's verdict; null on a thin or absent pace, where the so-far
 * line speaks instead.
 */
export function paceKey(pace: GlanceStepsPace | null): 'glance.pace.ahead' | 'glance.pace.on' | 'glance.pace.behind' | null {
  if (pace === null || pace.standing === null) return null
  return `glance.pace.${pace.standing}`
}

/**
 * What the pace is measured against, "usual by 13:52 is between 5,000 and 6,800": the range the
 * verdict compares with, since a count well under its middle is still on pace. One value where both
 * ends print the same. The low end is the middle minus a spread, which early in the day can fall
 * below zero; nobody has walked fewer steps than none.
 */
export function paceUsual(pace: GlanceStepsPace, metric: string, time: string, t: Translate, language: string): string {
  const low = formatValue(Math.max(0, pace.low), metric, language)
  const high = formatValue(pace.high, metric, language)
  if (low === high) return t('glance.pace.usualBy', { time, value: formatValue(pace.center, metric, language) })
  return t('glance.pace.usualBetween', { time, low, high })
}

function formatShortDate(date: string, language: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleString(language, { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/**
 * What the figure is current to: an instant read as a clock time ("as of 11:32") when `asOfMs` is
 * known and lands on today, a day read as today/yesterday from `asOfDate` otherwise, or - for a
 * sleep figure, whose `asOfDate` names the night rather than the moment it was read - "night of 5
 * Sep" regardless of any instant carried alongside it. Null when there is no value to be current
 * to. `finished` (a past day's page) words the day as "that day" / "the day before" and drops the
 * clock time: a reading taken during a day already over is simply that day's.
 */
export function asOfLine(
  figure: GlanceFigure,
  o: { today: string, timezone: string, night?: boolean, finished?: boolean },
  t: Translate,
  language: string,
): string | null {
  if (figure.value === null) return null
  if (o.night) {
    if (figure.asOfDate === null) return null
    return t('glance.asOf.night', { date: formatShortDate(figure.asOfDate, language) })
  }
  if (figure.asOfMs !== null && figure.asOfDate === o.today && o.finished !== true) {
    return t('glance.asOf.time', { time: formatTimeOfDay(figure.asOfMs, language, o.timezone) })
  }
  // A finished day's page is about that day, not about the reader's today: the same two facts in
  // words that do not say "today" of a day already over.
  if (figure.asOfDate === o.today) return t(o.finished === true ? 'glance.asOf.thatDay' : 'glance.asOf.today')
  if (figure.asOfDate === yesterdayOf(o.today)) return t(o.finished === true ? 'glance.asOf.dayBefore' : 'glance.asOf.yesterday')
  return null
}
