import type { PersonQuery } from './personQuery.ts'
import { mealOf, MEALS } from '../api/nutrients.ts'
import type { Meal } from '../api/nutrients.ts'
import { present, sumOf } from '../derive/food.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { BASELINE_WINDOW_DAYS, baselinesOver } from './baseline.ts'
import { foodStateOf, readFoodDays, readFoodValues } from './foodDays.ts'
import type { FoodDayState } from './foodDays.ts'
import type { LoggedDrink, LoggedFood } from './foodEntries.ts'
import { standingOf, toGlanceBaseline } from './glance.ts'
import type { GlanceBaseline, GlanceStanding } from './glance.ts'
import { countedValues } from './loggedDays.ts'
import { MACRO_METRICS, macroSharesOf } from './nutritionPeriod.ts'
import type { MacroShares } from './nutritionPeriod.ts'

export interface NutritionDayInput { localDate: string, today: string, source?: string }
export interface NutritionDay {
  localDate: string
  /** Null for a day without foods. */
  state: FoodDayState | null
  /** The day's total as the period read lists it, so null on an excluded day although its foods are here. */
  kcal: number | null
  overrideId: string | null
  /** The calories a day of the sixty days before it, over the days that count; null without any. */
  usual: GlanceBaseline | null
  /**
   * The day against that usual, as the period judges it: a position, never good or bad. Null for a
   * day that is left out of the averages (today, partly logged, excluded) and on a thin usual.
   */
  standing: GlanceStanding | null
  /** Grams, and their shares of the calories in whole percents that add up to 100. Null unless the day carries all three. */
  macros: { protein: number, carbs: number, fat: number, shares: MacroShares } | null
  /**
   * Breakfast, lunch, dinner, snacks, then the foods that name no meal; only those with foods. A food
   * thrown out by itself stays in its place with `excludedBy`, and is in no amount but its own.
   */
  meals: { meal: Meal | null, kcal: number | null, foods: Pick<LoggedFood, 'id' | 'name' | 'kcal' | 'excludedBy'>[] }[]
  drinksMilliliters: number | null
  /** The drinks behind that total, and those thrown out by themselves. */
  drinks: LoggedDrink[]
}

export function readNutritionDay(q: PersonQuery, input: NutritionDayInput): NutritionDay {
  const { localDate, today, source } = input
  const span = { from: localDate, to: localDate }
  const foods = q.foodsOn({ localDate, source })
  // The days its usual rests on too, or a partly logged one among them would count.
  const days = readFoodDays(q, { span: { from: shiftLocalDate(localDate, -BASELINE_WINDOW_DAYS), to: localDate }, today, source })
  const counted = countedValues(days.kcal, days.partly, today)
  const usual = toGlanceBaseline(baselinesOver(counted, [localDate]).get(localDate) ?? null)
  const [protein, carbs, fat] = MACRO_METRICS.map((metric) => readFoodValues(q, { metric, span, source, excluded: days.excluded }).get(localDate))
  const drinks = readFoodValues(q, { metric: 'hydration', span, source, excluded: q.exclusionsOf('hydration') })
  const logged = foods.length > 0
  return {
    localDate,
    state: logged ? foodStateOf(days, localDate, foods.filter(({ excludedBy }) => excludedBy === null).length) : null,
    kcal: logged ? days.kcal.get(localDate) ?? null : null,
    overrideId: logged ? days.overrideIdOf(localDate) : null,
    usual,
    standing: standingOf(counted.get(localDate) ?? null, usual, false),
    macros: protein === undefined || carbs === undefined || fat === undefined
      ? null : { protein, carbs, fat, shares: macroSharesOf(protein, carbs, fat) },
    meals: mealsOf(foods),
    drinksMilliliters: drinks.get(localDate) ?? null,
    drinks: q.drinksOn({ localDate, source }),
  }
}

function mealsOf(foods: readonly LoggedFood[]): NutritionDay['meals'] {
  return [...MEALS, null].flatMap((meal) => {
    const eaten = foods.filter((food) => mealOf(food.mealType) === meal)
    if (eaten.length === 0) return []
    return [{
      meal,
      kcal: sumOf(eaten.filter((food) => food.excludedBy === null).map((food) => food.kcal).filter(present)),
      foods: eaten.map(({ id, name, kcal, excludedBy }) => ({ id, name, kcal, excludedBy })),
    }]
  })
}
