import type { PersonQuery } from './personQuery.ts'
import { mealOf, MEALS } from '../api/nutrients.ts'
import type { Meal } from '../api/nutrients.ts'
import { present, sumOf } from '../derive/food.ts'
import { foodStateOf, readFoodDays, readFoodValues } from './foodDays.ts'
import type { FoodDayState } from './foodDays.ts'
import type { LoggedDrink, LoggedFood } from './foodEntries.ts'

export interface NutritionDayInput { localDate: string, today: string, source?: string }
export interface NutritionDay {
  localDate: string
  /** Null for a day without foods. */
  state: FoodDayState | null
  /** The day's total as the period read lists it, so null on an excluded day although its foods are here. */
  kcal: number | null
  overrideId: string | null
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
  const days = readFoodDays(q, { span, today, source })
  const drinks = readFoodValues(q, { metric: 'hydration', span, source, excluded: q.exclusionsOf('hydration') })
  const logged = foods.length > 0
  return {
    localDate,
    state: logged ? foodStateOf(days, localDate, foods.filter(({ excludedBy }) => excludedBy === null).length) : null,
    kcal: logged ? days.kcal.get(localDate) ?? null : null,
    overrideId: logged ? days.overrideIdOf(localDate) : null,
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
