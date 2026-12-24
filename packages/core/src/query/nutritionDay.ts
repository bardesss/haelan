import type { PersonQuery } from './personQuery.ts'
import { mealOf, MEALS } from '../api/nutrients.ts'
import type { Meal } from '../api/nutrients.ts'
import type { FoodAttrs } from '../api/mapFood.ts'
import { present, sumOf } from '../derive/food.ts'
import { readFoodDays, readFoodValues } from './foodDays.ts'
import type { FoodDayState } from './foodDays.ts'

export interface NutritionDayInput { localDate: string, today: string, source?: string }
export interface NutritionDay {
  localDate: string
  /** Null for a day without foods. */
  state: FoodDayState | null
  /** The day's total as the period read lists it, so null on an excluded day although its foods are here. */
  kcal: number | null
  overrideId: string | null
  /** Breakfast, lunch, dinner, snacks, then the foods that name no meal; only those with foods. */
  meals: { meal: Meal | null, kcal: number | null, foods: { name: string | null, kcal: number | null }[] }[]
  drinksMilliliters: number | null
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
    state: logged ? days.stateOf(localDate) : null,
    kcal: logged ? days.kcal.get(localDate) ?? null : null,
    overrideId: logged ? days.overrideIdOf(localDate) : null,
    meals: mealsOf(foods),
    drinksMilliliters: drinks.get(localDate) ?? null,
  }
}

function mealsOf(foods: readonly FoodAttrs[]): NutritionDay['meals'] {
  return [...MEALS, null].flatMap((meal) => {
    const eaten = foods.filter((food) => mealOf(food.mealType) === meal)
    if (eaten.length === 0) return []
    return [{
      meal, kcal: sumOf(eaten.map((food) => food.kcal).filter(present)), foods: eaten.map(({ name, kcal }) => ({ name, kcal })),
    }]
  })
}
