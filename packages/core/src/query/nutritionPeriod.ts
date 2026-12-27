// The Nutrition overview: what somebody ate and drank a day over a week, month, three months or year,
// compared only with their own earlier periods. Computed on read from existing rows, as Weight's.
// It calls no amount good or bad.
//
// - Session kinds: `food` only, for the log's entry counts. Every amount comes from `daily` rows.
// - Override actions: `exclude`, of a food by itself, a day and a day's single metric, and `confirm`,
//   which lets a day count that would look partly logged. A corrected reading (a drink, or calories
//   burned) is already in its daily row; food has no correction.
// - Thinned: no. Averages rest on every counted day; only the wire drops strips, after they are taken.
import type { PersonQuery } from './personQuery.ts'
import { MEALS, NUTRIENTS } from '../api/nutrients.ts'
import type { Meal } from '../api/nutrients.ts'
import { METRICS } from '../derive/metrics.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { foodStateOf, readFoodDays, readFoodValues } from './foodDays.ts'
import type { FoodDays, FoodDayState } from './foodDays.ts'
import { countedValues, LOGGED_DAYS, mealValues, sharesOf, weekBars } from './loggedDays.ts'
import { drawnByWeeks, isRolling, minDate, nextYearDate, periodBounds, yearEarlierDate } from './periodBounds.ts'
import type { DateSpan, PeriodRange } from './periodBounds.ts'
import { blockMinDays, highOf } from './periodFigure.ts'
import type { PeriodChange, PeriodFigure, PeriodHeader, PeriodHigh } from './periodFigure.ts'
import { orNull, periodChanges, periodHeader, readPoints, readSpan, shown, valuesFigure } from './periodRead.ts'

export interface NutritionPeriodInput { range: PeriodRange, anchor: string, today: string, source?: string }
export interface MacroShares { protein: number, carbs: number, fat: number }
/** A week's average, null under three logged days, and how many days it rests on. */
export interface WeekBar { from: string, to: string, value: number | null, days: number }
/**
 * `entries` are the foods that count. 0 on an `excluded` day says each was thrown out by itself, so
 * `overrideId` is no exclusion there unless the day was thrown out as well.
 */
export interface FoodLogRow { localDate: string, kcal: number | null, entries: number, state: FoodDayState, overrideId: string | null }
export interface NutritionPeriod {
  period: PeriodHeader
  /**
   * Null when nothing in the period, today included, has calories. With calories but no day that
   * counts, because only today is logged or every day looks partly logged, `figure.value` is null.
   */
  calories: {
    figure: PeriodFigure
    /** The days left out because they look partly logged, oldest first. */
    partly: { localDate: string, value: number }[]
    /** The days the average rests on. */
    loggedDays: number
    /** One bar a week on the ranges drawn by weeks, null on the shorter ones. */
    weeks: WeekBar[] | null
    high: PeriodHigh | null
    /** Calories burned a day over the same days, null when too few of them have it. */
    burned: number | null
    yearEarlier: PeriodChange
    /** Last year's days on this year's dates, or its weeks by their first day where `weeks` has them. */
    lastYear: { localDate: string, value: number }[]
  } | null
  /** Over the days carrying all three, so the shares fit together. */
  macros: { protein: PeriodFigure, carbs: PeriodFigure, fat: PeriodFigure, shares: MacroShares } | null
  /**
   * All four meals, and the calories a day from foods that name none. Both rest on the counted days
   * with a food that names a meal, so together they are those days' calories. That can be fewer days
   * than `calories.loggedDays`: `figure.days` says how many, and the page has to say so when it is.
   */
  meals: { meals: { meal: Meal, figure: PeriodFigure }[], unknownKcal: number | null } | null
  /**
   * Null without a drink before today: today's are in `drinksToday` and in no figure. `excludedDays` are
   * the finished days whose every drink was thrown out by itself, oldest first. While there is one the
   * section stays, with a figure of null if need be, or it could not be put back.
   */
  drinks: { figure: PeriodFigure, weeks: WeekBar[] | null, excludedDays: string[] } | null
  /**
   * What was drunk today so far, null without a drink today or in a period that today is not in. Its
   * amount is null when all of it is excluded, which can only be put back while the page still names it.
   */
  drinksToday: { milliliters: number | null } | null
  /**
   * `days` of the `ofDays` counted days with an entry carry the nutrient. Its figure is judged as a
   * whole only: a line of text shows no days, so `counts` has them all unjudged and `weekly` is null.
   */
  nutrients: { key: string, unit: string, figure: PeriodFigure, days: number, ofDays: number }[]
  /** Newest first, today included. */
  log: FoodLogRow[]
  /**
   * The last day with a food or a drink up to today, whichever period is asked for. Null does not
   * mean never logged: it follows the chosen source, and an excluded day of drinks or a food thrown
   * out by itself does not count. Whether anything is stored at all is `hasData` on data-types.
   */
  lastLogged: string | null
  /** The numbers behind "partly logged", and the logged days a week's bar and a full week in a strip need. */
  method: { windowDays: number, minDays: number, share: number, weekMinDays: number, weekStripMinDays: number }
}

type Values = ReadonlyMap<string, number>

export const MACRO_METRICS = ['protein', 'carbohydrates', 'total_fat'] as const
const SALT = { key: 'salt', unit: 'grams', precision: 1 } as const
/** Sodium in milligrams to salt in grams. */
const saltOf = (sodium: number): number => sodium * 2.5 / 1000
/** What leads the list. The rest follow by metric name, and the page sorts those by its own labels. It keeps these in labels.ts too, which a test compares. */
export const FIRST_NUTRIENTS = ['dietary_fiber', 'sugar', 'saturated_fat', SALT.key, 'caffeine_intake', 'cholesterol']
/** Under this, what the meals leave of a day is a binary fraction's remainder and not food. */
const KCAL_DUST = 1e-6

export function readNutritionPeriod(q: PersonQuery, input: NutritionPeriodInput): NutritionPeriod {
  const { range, anchor, today, source } = input
  const bounds = periodBounds(range, anchor)
  const soFar = { from: bounds.from, to: minDate(today, bounds.to) }
  // Today is still being logged, so it is listed and never averaged.
  const lastDay = minDate(shiftLocalDate(today, -1), bounds.to)
  const span = { from: readSpan(range, bounds).from, to: soFar.to }
  const byWeek = drawnByWeeks(range)

  const days = readFoodDays(q, { span, today, source })
  const log = logOf(q.foodCounts({ ...soFar, source }), days)
  const foodValues = (metric: string) => readFoodValues(q, { metric, span, source, excluded: days.excluded })
  const counted = (metric: string) => countedValues(foodValues(metric), days.partly, today)
  const figureOf: FigureOf = (metric, values, o) => {
    const { unit, precision } = o?.spec ?? METRICS[metric]!
    return valuesFigure({
      metric, unit, precision, direction: 'neutral', range, anchor, bounds, lastDay, values,
      // A total would shrink with every day left out, and the page speaks of days only.
      additive: false,
      ...(o?.strip === false && { dailyBands: new Map(), weekly: false }),
    })
  }
  const weeksOf = (values: Values) => (byWeek ? weekBars(values, bounds, lastDay, range) : null)

  const kcal = countedValues(days.kcal, days.partly, today)
  const inPeriod = within(days.kcal, soFar)
  let calories: NutritionPeriod['calories'] = null
  if (inPeriod.size > 0) {
    const figure = figureOf('nutrition', kcal)
    calories = {
      figure,
      partly: [...inPeriod].filter(([date]) => date <= lastDay && days.partly.has(date)).map(([localDate, value]) => ({ localDate, value })),
      loggedDays: figure.days,
      weeks: weeksOf(kcal),
      high: highOf(figure.daily),
      burned: burnedOver(q, within(kcal, bounds), soFar, source),
      yearEarlier: periodChanges(kcal, range, anchor, bounds, figure.value, lastDay).yearEarlier,
      lastYear: lastYearOf(kcal, bounds, lastDay, range),
    }
  }

  const drinkDaysOut = q.exclusionsOf('hydration')
  const drunk = readFoodValues(q, { metric: 'hydration', span, source, excluded: drinkDaysOut })
  const drinkValues = countedValues(drunk, new Set(), today)
  // Without the days thrown out as a whole, whose own override says so.
  const drinksOut = q.daysWithoutTheirDrinks({ ...soFar, source }).filter((date) => date < today && !drinkDaysOut.has(date))
  const drinks = figureOf('hydration', drinkValues)
  const drankToday = bounds.from <= today && today <= bounds.to && q.drinksOn({ localDate: today, source }).length > 0

  return {
    period: periodHeader(range, bounds, today, lastDay),
    calories,
    macros: macrosOf(MACRO_METRICS.map(counted), figureOf),
    meals: mealsOf(q, kcal, foodValues, bounds, figureOf),
    drinks: drinks.value === null && drinksOut.length === 0 ? null : { figure: drinks, weeks: weeksOf(drinkValues), excludedDays: drinksOut },
    drinksToday: drankToday ? { milliliters: drunk.get(today) ?? null } : null,
    nutrients: nutrientsOf(counted, bounds, log.filter((row) => row.state === 'logged' || row.state === 'confirmed').length, figureOf),
    log,
    lastLogged: q.lastIntakeDate({ to: today, source }),
    method: {
      windowDays: LOGGED_DAYS.windowDays, minDays: LOGGED_DAYS.minDays, share: LOGGED_DAYS.share,
      weekMinDays: LOGGED_DAYS.weekMinDays, weekStripMinDays: blockMinDays(7),
    },
  }
}

/** `strip: false` leaves its days unjudged and its weeks out, which is most of the work of a figure. */
type FigureOf = (metric: string, values: Values, o?: { spec: { unit: string, precision: number }, strip: false }) => PeriodFigure

const within = (values: Values, span: DateSpan): Values =>
  new Map([...values].filter(([date]) => date >= span.from && date <= span.to))

const meanOf = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length

function logOf(entries: ReadonlyMap<string, number>, days: FoodDays): FoodLogRow[] {
  return [...entries].reverse().map(([localDate, n]) => ({
    localDate, kcal: days.kcal.get(localDate) ?? null, entries: n, state: foodStateOf(days, localDate, n), overrideId: days.overrideIdOf(localDate),
  }))
}

function burnedOver(q: PersonQuery, eaten: Values, span: DateSpan, source?: string): number | null {
  if (eaten.size === 0) return null
  const burned = readPoints(q, { metric: 'total_calories', agg: 'sum', span, source })
    .filter((point) => eaten.has(point.localDate)).map((point) => point.value)
  return burned.length / eaten.size < LOGGED_DAYS.burnedShare ? null : meanOf(burned)
}

/**
 * The whole period a year earlier, so a running one still shows what last year's remaining days were.
 * A rolling range's weeks are cut back from its last finished day, so there last year's stop at it too
 * and stand under the same dates as this year's.
 */
function lastYearOf(values: Values, bounds: DateSpan, lastDay: string, range: PeriodRange): { localDate: string, value: number }[] {
  // This year has no date for a 29 February of last year.
  const earlier = [...within(values, { from: yearEarlierDate(bounds.from), to: yearEarlierDate(bounds.to) })]
    .filter(([date]) => !date.endsWith('-02-29'))
  const shifted = within(new Map(earlier.map(([date, value]) => [nextYearDate(date), value])), bounds)
  if (!drawnByWeeks(range)) return [...shifted].map(([localDate, value]) => ({ localDate, value }))
  return weekBars(shifted, bounds, isRolling(range) ? lastDay : bounds.to, range).flatMap(({ from, value }) => (value === null ? [] : [{ localDate: from, value }]))
}

/** The shares, or three zeros for grams that are all zero: a measured nothing has no parts. */
export const macroSharesOf = (protein: number, carbs: number, fat: number): MacroShares =>
  sharesOf(protein, carbs, fat) ?? { protein: 0, carbs: 0, fat: 0 }

/** Protein, carbs and fat over the days that have all three. */
export const macroValues = (counted: readonly Values[]): Values[] =>
  counted.map((values) => new Map([...values].filter(([date]) => counted.every((other) => other.has(date)))))

// A nutrient excluded by itself, here and in nutrientsOf, still counts until its day is derived again:
// only an excluded day of calories or drinks and an excluded meal are left out on read as well.
function macrosOf(counted: readonly Values[], figureOf: FigureOf): NutritionPeriod['macros'] {
  const figures = macroValues(counted).map((values, i) => figureOf(MACRO_METRICS[i]!, values))
  const [protein, carbs, fat] = figures as [PeriodFigure, PeriodFigure, PeriodFigure]
  if (!shown(protein)) return null
  return { protein, carbs, fat, shares: macroSharesOf(protein.value!, carbs.value!, fat.value!) }
}

/** Each meal's calories as read, and as counted: over the days in `kcal`, 0 on one where only other meals were logged. */
export function mealSeries(q: PersonQuery, kcal: Values, foodValues: (metric: string) => Values) {
  const read = MEALS.map((meal) => {
    const metric = `nutrition_${meal}`
    const excluded = q.exclusionsOf(metric)
    // Left out on read too, or a day whose only meal was thrown out would count until it is derived again.
    const values = new Map([...foodValues(metric)].filter(([date]) => !excluded.has(date)))
    return { meal, metric, values, excluded }
  })
  const anyMeal = new Set(read.flatMap(({ values }) => [...values.keys()]))
  const meals = read.map((own) => {
    // A meal thrown out for a day is unknown on it, which is not the same as not eaten.
    const days = new Set([...kcal.keys()].filter((date) => !own.excluded.has(date)))
    return { ...own, counted: mealValues(own.values, anyMeal, days) }
  })
  return { meals, anyMeal }
}

function mealsOf(
  q: PersonQuery, kcal: Values, foodValues: (metric: string) => Values, bounds: DateSpan, figureOf: FigureOf,
): NutritionPeriod['meals'] {
  const { meals: read, anyMeal } = mealSeries(q, kcal, foodValues)
  if (![...within(kcal, bounds).keys()].some((date) => anyMeal.has(date))) return null

  const meals = read.map(({ meal, metric, counted }) => ({ meal, figure: figureOf(metric, counted) }))
  const rests = [...within(kcal, bounds)]
    .filter(([date]) => anyMeal.has(date) && !read.some(({ excluded }) => excluded.has(date)))
    .map(([date, total]) => total - read.reduce((sum, { values }) => sum + (values.get(date) ?? 0), 0))
  const unknownKcal = rests.length === 0 ? 0 : meanOf(rests)
  return { meals, unknownKcal: unknownKcal > KCAL_DUST ? unknownKcal : null }
}

function nutrientsOf(
  counted: (metric: string) => Values, bounds: DateSpan, ofDays: number, figureOf: FigureOf,
): NutritionPeriod['nutrients'] {
  const rankOf = (key: string) => (FIRST_NUTRIENTS.includes(key) ? FIRST_NUTRIENTS.indexOf(key) : FIRST_NUTRIENTS.length)
  return NUTRIENTS.filter(({ metric }) => !MACRO_METRICS.some((macro) => macro === metric))
    .flatMap(({ metric, unit, precision }) => {
      const values = counted(metric)
      // Asked before the figure is made: most of the list is absent for most people.
      if (within(values, bounds).size === 0) return []
      if (metric !== 'sodium') return [{ key: metric, unit: unit as string, figure: figureOf(metric, values, { spec: { unit, precision }, strip: false }) }]
      const salt = new Map([...values].map(([date, milligrams]) => [date, saltOf(milligrams)]))
      return [{ key: SALT.key, unit: SALT.unit, figure: figureOf(SALT.key, salt, { spec: SALT, strip: false }) }]
    })
    .sort((a, b) => rankOf(a.key) - rankOf(b.key) || (a.key < b.key ? -1 : 1))
    .map((nutrient) => ({ ...nutrient, days: nutrient.figure.days, ofDays }))
}
