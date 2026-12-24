import type { DailyBar } from '../../charts/DailyBarChart.js'
import { annotationsFor, overridesByMetric } from '../../data/chartAnnotations.js'
import { datesBetween } from '../../data/pageShell.js'
import type { FoodLogRow, NutritionPeriodData, PeriodFigure } from '../../data/periodTypes.js'
import type { StoredOverride } from '../../data/useAnnotations.js'
import { formatWeekdayDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { formatFigureValue } from '../detail/figureText.js'
import { emphasise, periodVerdictLine, thisPeriod } from '../detail/periodText.js'
import type { Emphasised } from '../detail/periodText.js'

// The words and the bars of the Nutrition page. The server has judged, rounded and left out every
// day; this only says it, and never as good or bad.

export const SEPARATOR = ' · '

type Calories = NonNullable<NutritionPeriodData['calories']>

/**
 * What the page can say of the period:
 * - `empty`: nothing was ever logged, the page's own empty state.
 * - `nothing`: nothing in this period.
 * - `unfinished`: only today, which no figure counts yet.
 * - `partly`: every finished day with food looks partly logged, so there are bars and no figure.
 * - `uncounted`: finished days, none with calories that count, for no single one of these reasons.
 * - `excluded`: every finished day with food is excluded.
 * - `noCalories`: something to show, but no calories, so no hero.
 * - `figure`: an average to lead with.
 */
export type NutritionState = 'empty' | 'nothing' | 'unfinished' | 'partly' | 'uncounted' | 'excluded' | 'noCalories' | 'figure'

/** `stored` is whether food or a drink was ever stored, undefined while that is loading or could not be read. */
export function nutritionState(data: NutritionPeriodData, stored: boolean | undefined): NutritionState {
  const { period, calories, drinks, log, lastLogged } = data
  if (calories !== null) {
    if (calories.figure.value !== null) return 'figure'
    if (finishedDaysAll(data, 'partly') > 0) return 'partly'
    if (finishedDaysAll(data, 'excluded') > 0) return 'excluded'
    // A finished day with only drinks is finished too.
    return drinks === null && log.every((row) => row.localDate === period.today) ? 'unfinished' : 'uncounted'
  }
  if (finishedDaysAll(data, 'excluded') > 0) return 'excluded'
  if (drinks !== null) return 'noCalories'
  if (log.length > 0) return log.every((row) => row.localDate === period.today) ? 'unfinished' : 'noCalories'
  // A drink of today is in no section, only in `lastLogged`.
  if (lastLogged === period.today && period.from <= period.today && period.today <= period.to) return 'unfinished'
  // A last logged day outranks an older answer that nothing is stored.
  return stored === false && lastLogged === null ? 'empty' : 'nothing'
}

/** How many finished days have food, when every one of them is in `state`; otherwise 0. */
function finishedDaysAll({ log, period: { today } }: NutritionPeriodData, state: FoodLogRow['state']): number {
  const finished = log.filter((row) => row.localDate !== today)
  return finished.every((row) => row.state === state) ? finished.length : 0
}

/** What stands in the figure's place, or null where there is a figure or no hero to say it in. */
export function stateLine(state: NutritionState, data: NutritionPeriodData, language: string, t: Translate): string | null {
  const { period, lastLogged } = data
  if (state === 'unfinished') return t('nutrition.period.unfinished')
  if (state === 'partly') return t('nutrition.period.allPartly', { count: finishedDaysAll(data, 'partly') })
  if (state === 'uncounted') return t('nutrition.period.noneCounted')
  if (state === 'excluded') return t('nutrition.period.allExcluded', { count: finishedDaysAll(data, 'excluded') })
  if (state !== 'nothing') return null
  const said = thisPeriod(period.range, t)
  // An earlier period can lie before the last logged day, which then says nothing about it.
  return lastLogged === null || lastLogged > period.to ? t('nutrition.period.nothing', { period: said })
    : t('nutrition.period.nothingLast', { period: said, date: formatWeekdayDate(lastLogged, language, period.today) })
}

/** Under the verdict: the days the average rests on and those left out, the highest day, and what was burned on the same days. */
export function heroLines({ figure, loggedDays, partly, high, burned }: Calories, language: string, t: Translate): Emphasised[] {
  const kcal = (value: number) => formatFigureValue(figure, value, language, t)
  const days = t('nutrition.period.loggedDays', { count: loggedDays })
  const lines = [partly.length === 0 ? emphasise(t, 'nutrition.period.average', { days }, ['days'])
    : emphasise(t, 'nutrition.period.averageWithout', { days, leftOut: t('nutrition.period.leftOut', { count: partly.length }) }, ['days'])]
  if (high !== null) {
    lines.push(emphasise(t, 'nutrition.period.most', { value: kcal(high.value), date: formatWeekdayDate(high.localDate, language) }, ['value']))
  }
  if (burned !== null) lines.push(emphasise(t, 'nutrition.period.burned', { value: kcal(burned), count: loggedDays }, ['value']))
  return lines
}

/** The key to the chart, naming only what it draws; empty for plain bars. */
export function chartCaption(
  drawn: { striped: boolean, weekly: boolean, band: boolean, lastYear: boolean }, { weekMinDays }: NutritionPeriodData['method'], t: Translate,
): string {
  return (['striped', 'weekly', 'band', 'lastYear'] as const)
    .filter((part) => drawn[part]).map((part) => t(`nutrition.period.caption.${part}`, { min: weekMinDays })).join(SEPARATOR)
}

/** A row's verdict as the overview pages' rows word it, without the window, which the hero names. Never toned here. */
export function rowVerdict(figure: PeriodFigure, language: string, t: Translate): string {
  return periodVerdictLine(figure, language, t) ?? t('glance.usual.none')
}

/** Whether there is anything to draw or to open, and so to explain: every bar can be a gap, as with only weeks of too few days. */
export const anyBarIn = (bars: readonly DailyBar[]): boolean => bars.some((bar) => bar.value !== null || bar.opens === true)

/** The period's Monday-to-Sunday weeks, clipped to it. */
function weeksOf(from: string, to: string): { from: string, to: string }[] {
  const weeks: { from: string, to: string }[] = []
  for (const date of datesBetween(from, to)) {
    const week = weeks.at(-1)
    if (week === undefined || new Date(`${date}T00:00:00Z`).getUTCDay() === 1) weeks.push({ from: date, to: date })
    else week.to = date
  }
  return weeks
}

/**
 * The bars of the calories or the drinks for DailyBarChart, one for every day of the period, or for
 * every week where the read has weeks. The read stops at the last finished day and last year's line
 * does not, so the rest of the period is filled in. A bar without a value says why, except where
 * nothing was logged, which the chart says itself. Memoise it: the chart is rebuilt for a new list.
 */
export function intakeBars(
  data: NutritionPeriodData, of: 'calories' | 'drinks', overrides: readonly StoredOverride[] | undefined, t: Translate,
): DailyBar[] {
  const section = data[of]
  if (section === null) return []
  const { from, to, today } = data.period
  const later = { value: null, striped: false, note: null, absent: t('nutrition.period.absent.future'), future: true }
  const unfinished = { value: null, striped: false, note: null, absent: t('nutrition.period.absent.today') }
  // The log is of foods, so it knows nothing about a day's drinks.
  const log = of === 'calories' ? data.log : []

  if (section.weeks !== null) {
    const sent = new Map(section.weeks.map((week) => [week.from, week]))
    return weeksOf(from, to).map((slot): DailyBar => {
      if (slot.from > today) return { ...slot, ...later }
      const week = sent.get(slot.from)
      // Only the week that starts today has begun and is not sent.
      if (week === undefined) return { ...slot, ...unfinished }
      const bar = { from: week.from, to: week.to, value: week.value, striped: false, note: null }
      const logged = week.days > 0 || log.some((row) => row.localDate >= week.from && row.localDate <= week.to)
      return week.value === null && logged ? { ...bar, absent: t('nutrition.period.absent.fewDays', { min: data.method.weekMinDays }) } : bar
    })
  }

  // Exclusions only: the reason of a day marked complete is the app's own text and no note.
  const exclusions = annotationsFor(overridesByMetric((overrides ?? []).filter((row) => row.action === 'exclude')), section.figure.metric)
  const notes = new Map(exclusions.annotations.map((note) => [note.date, note.text]))
  const excluded = new Set([...exclusions.excluded, ...log.filter((row) => row.state === 'excluded').map((row) => row.localDate)])
  const counted = new Map(section.figure.daily.map((day) => [day.from, day.value]))
  const partly = new Map('partly' in section ? section.partly.map((day) => [day.localDate, day.value]) : [])
  const withFood = new Set(log.map((row) => row.localDate))
  // Excluded one by one, which leaves no reason to show as a note.
  const emptied = new Set('excludedDays' in section ? section.excludedDays : log.filter((row) => row.state === 'excluded' && row.entries === 0).map((row) => row.localDate))
  return datesBetween(from, to).map((date): DailyBar => {
    const slot = { from: date, to: date }
    if (date > today) return { ...slot, ...later }
    const value = partly.get(date) ?? counted.get(date) ?? null
    const bar = { ...slot, value, striped: partly.has(date), note: notes.get(date) ?? null }
    if (value !== null) return bar
    if (emptied.has(date)) return { ...bar, absent: t('charts.absence.excluded'), opens: true }
    if (excluded.has(date)) return { ...bar, absent: t('charts.absence.excluded') }
    if (date === today) return { ...bar, absent: unfinished.absent }
    return withFood.has(date) ? { ...bar, absent: t('nutrition.period.absent.noCalories') } : bar
  })
}
