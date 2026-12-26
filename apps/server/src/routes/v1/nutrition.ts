import type { FastifyInstance } from 'fastify'
import { highOf, macroSharesOf } from '@haelan/core'
import type { NutritionDay, NutritionPeriod, PeriodFigure, PeriodRange } from '@haelan/core'
import { periodQuery, roundChange, roundedOrNull, roundPeriodFigure, sourceOf, trimFigures } from './period.ts'
import type { PeriodQuery } from './period.ts'
import {
  personAndToday, personIdOf, personQueryOf, roundBandBy, roundMetricValue, roundTo, roundToStep, sendHashed, standingAfterRounding,
} from './shared.ts'

interface PersonParams { personId: string }

/** A food log is an estimate, so its calories go out in tens and its drinks in tenths of a litre. */
export const roundKcal = (value: number): number => roundToStep(10, value)
const kcal = roundKcal
const milliliters = (value: number): number => roundToStep(100, value)

/**
 * The Nutrition overview at the wire's precision. Calories and drinks are rounded in steps, bands
 * included, and every other figure by its own precision. The high, the change and the shares are
 * taken again from the rounded numbers, so none of them disagrees with what is printed beside it.
 */
export function roundNutritionPeriod(p: NutritionPeriod): NutritionPeriod {
  const { calories, macros, meals, drinks } = p
  const inTens = <V extends { value: number | null }>(row: V): V => ({ ...row, value: roundedOrNull(kcal, row.value) })
  let roundedCalories: NutritionPeriod['calories'] = null
  if (calories !== null) {
    const figure = roundPeriodFigure(calories.figure, kcal)
    roundedCalories = {
      ...calories,
      figure,
      partly: calories.partly.map(inTens),
      weeks: calories.weeks === null ? null : calories.weeks.map(inTens),
      high: highOf(figure.daily),
      burned: roundedOrNull(kcal, calories.burned),
      yearEarlier: roundChange(calories.yearEarlier, figure, kcal),
      lastYear: calories.lastYear.map(inTens),
    }
  }
  let roundedMacros: NutritionPeriod['macros'] = null
  if (macros !== null) {
    const [protein, carbs, fat] = [roundPeriodFigure(macros.protein), roundPeriodFigure(macros.carbs), roundPeriodFigure(macros.fat)]
    roundedMacros = { protein, carbs, fat, shares: macroSharesOf(protein.value ?? 0, carbs.value ?? 0, fat.value ?? 0) }
  }
  return {
    ...p,
    calories: roundedCalories,
    macros: roundedMacros,
    meals: meals === null ? null : {
      meals: meals.meals.map((m) => ({ ...m, figure: roundPeriodFigure(m.figure, kcal) })),
      // A part that rounds to nothing is not worth a line.
      unknownKcal: roundedOrNull(kcal, meals.unknownKcal) || null,
    },
    drinks: drinks === null ? null : {
      ...drinks,
      figure: roundPeriodFigure(drinks.figure, milliliters),
      weeks: drinks.weeks === null ? null : drinks.weeks.map((w) => ({ ...w, value: roundedOrNull(milliliters, w.value) })),
    },
    drinksToday: p.drinksToday === null ? null : { milliliters: roundedOrNull(milliliters, p.drinksToday.milliliters) },
    nutrients: p.nutrients.map((n) => ({ ...n, figure: roundPeriodFigure(n.figure) })),
    log: p.log.map((row) => ({ ...row, kcal: roundedOrNull(kcal, row.kcal) })),
  }
}

/**
 * Drops the strips the page never draws, as trimForWire does for its siblings: a nutrient is a line
 * of text on every range, and on three months and a year all but the calories are drawn by week.
 */
export function trimNutritionPeriod(p: NutritionPeriod, range: PeriodRange): NutritionPeriod {
  const byWeek = range === '3months' || range === 'year'
  const withoutDays = <V>(section: V): V => (byWeek ? trimFigures(section, (f: PeriodFigure) => ({ ...f, daily: [] })) as V : section)
  return {
    ...p,
    macros: withoutDays(p.macros),
    meals: withoutDays(p.meals),
    drinks: withoutDays(p.drinks),
    nutrients: p.nutrients.map((n) => ({ ...n, figure: { ...n.figure, daily: [], weekly: null } })),
  }
}

function roundMacros(macros: NonNullable<NutritionDay['macros']>): NonNullable<NutritionDay['macros']> {
  const protein = roundMetricValue('protein', macros.protein)
  const carbs = roundMetricValue('carbohydrates', macros.carbs)
  const fat = roundMetricValue('total_fat', macros.fat)
  return { protein, carbs, fat, shares: macroSharesOf(protein, carbs, fat) }
}

/** One day at the wire's precision. Its total goes to 10 kcal like its row in the log; a food or a drink is a single number and keeps its last digit. The verdict and the shares are taken again from the rounded numbers, as the period's are. */
export function roundNutritionDay(day: NutritionDay): NutritionDay {
  const whole = <V extends { kcal: number | null }>(row: V): V => ({ ...row, kcal: roundedOrNull((v) => roundTo(0, v), row.kcal) })
  const total = roundedOrNull(kcal, day.kcal)
  const usual = roundBandBy(kcal, day.usual)
  return {
    ...day,
    kcal: total,
    usual,
    standing: standingAfterRounding(day.standing, total, usual),
    macros: day.macros === null ? null : roundMacros(day.macros),
    meals: day.meals.map((meal) => ({ ...whole(meal), foods: meal.foods.map(whole) })),
    drinksMilliliters: roundedOrNull(milliliters, day.drinksMilliliters),
    drinks: day.drinks.map((drink) => ({ ...drink, milliliters: roundTo(0, drink.milliliters) })),
  }
}

/** The Nutrition overview and one day of it. Only the day answers with the names of foods. Hashed, as the other overviews are. */
export function registerNutritionRoutes(app: FastifyInstance): void {
  app.get<{ Params: PersonParams, Querystring: PeriodQuery }>('/p/:personId/nutrition/period', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    const { range, anchor, source } = periodQuery(request.query)
    const period = personQueryOf(request).nutritionPeriod({ range, anchor, today, source })
    return sendHashed(reply, request, trimNutritionPeriod(roundNutritionPeriod(period), range))
  })

  app.get<{ Params: PersonParams & { date: string }, Querystring: { source?: string } }>('/p/:personId/nutrition/day/:date', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    const day = personQueryOf(request).nutritionDay({ localDate: request.params.date, today, source: sourceOf(request.query.source) })
    return sendHashed(reply, request, roundNutritionDay(day))
  })
}
