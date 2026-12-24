import { foodAttrsFrom } from '../api/mapFood.ts'
import type { FoodAttrs } from '../api/mapFood.ts'
import { FOOD_METRICS, MEAL_OF, mealOf, NUTRIENTS } from '../api/nutrients.ts'
import { encodeMix } from './merge.ts'
import type { Priority } from './priority.ts'
import { MERGED_SOURCE } from './rollup.ts'
import type { DailyRow } from './rollup.ts'
import { DERIVATION_VERSION } from './version.ts'

/**
 * Food, from a day's logged entries to its calories, meals and nutrients.
 *
 * The merged rows all come from one source, the best ranked one with any entry that day. mergeDay's
 * choice per hour cannot be used here: the same dinner can arrive through Google and through the
 * phone at different times, and two hours won by two sources would count it twice.
 */

const TOTAL = 'nutrition'

export interface FoodEntryLike {
  id: string
  sourceId: string
  /** The session's stored attrs, still JSON text here. */
  attrs: string
}

/** The source a day's food is read from. A tie goes to the lower source id, so a rebuild agrees. */
export function pickFoodSource(sourceIds: readonly string[], priority: Priority): string | null {
  let best: string | null = null
  let bestRank = Number.POSITIVE_INFINITY
  for (const sourceId of sourceIds) {
    const rank = priority.rank(TOTAL, sourceId)
    if (best === null || rank < bestRank || (rank === bestRank && sourceId < best)) {
      best = sourceId
      bestRank = rank
    }
  }
  return best
}

/**
 * Null for no amounts at all, which is not the same as amounts that add up to 0.
 *
 * Sorted, because adding the same fractions in another order can give another last digit and the
 * rows come back in no promised order. Twelve digits is far finer than any entry is measured and
 * drops what binary fractions leave behind (0.1 + 0.2 g is 300 mg, not 300.00000000000006). It is
 * not the rounding to a metric's precision, which happens where a number is shown.
 */
export function sumOf(amounts: readonly number[], factor = 1): number | null {
  if (amounts.length === 0) return null
  const total = [...amounts].sort((a, b) => a - b).reduce((sum, amount) => sum + amount, 0)
  return Number((total * factor).toPrecision(12))
}

export const present = (amount: number | null | undefined): amount is number => amount !== null && amount !== undefined

/** What one source's entries add up to, by metric. A metric no entry gives a value for is left out. */
function totalsOf(foods: readonly FoodAttrs[]): Map<string, number> {
  const out = new Map<string, number>()
  const put = (metric: string, value: number | null) => { if (value !== null) out.set(metric, value) }

  put(TOTAL, sumOf(foods.map((food) => food.kcal).filter(present)))
  for (const meal of new Set(Object.values(MEAL_OF))) {
    const eaten = foods.filter((food) => mealOf(food.mealType) === meal)
    put(`${TOTAL}_${meal}`, sumOf(eaten.map((food) => food.kcal).filter(present)))
  }
  for (const { google, metric, perGram } of NUTRIENTS) {
    put(metric, sumOf(foods.map((food) => food.nutrients[google]).filter(present), perGram))
  }
  return out
}

/**
 * `entries` are all of the day's, and `kept` the ids of those not thrown out by themselves. A source
 * is chosen from all of them: otherwise a day whose only food was thrown out would count another
 * source's copy of that same food.
 */
export function deriveFoodDay(input: {
  personId: string
  localDate: string
  entries: readonly FoodEntryLike[]
  kept: ReadonlySet<string>
  priority: Priority
}): DailyRow[] {
  const bySource = new Map<string, FoodAttrs[]>()
  for (const entry of input.entries) {
    if (!input.kept.has(entry.id)) continue
    const foods = bySource.get(entry.sourceId)
    if (foods) foods.push(foodAttrsFrom(entry.attrs))
    else bySource.set(entry.sourceId, [foodAttrsFrom(entry.attrs)])
  }

  const rowsOf = (sourceId: string, source: string, sourceMix: string | null): DailyRow[] =>
    [...totalsOf(bySource.get(sourceId)!)].map(([metric, value]) => ({
      personId: input.personId,
      localDate: input.localDate,
      metric,
      agg: 'sum' as const,
      source,
      value,
      // An entry has no samples underneath it, so the fraction of the day's hours carrying one is
      // not a question this row can answer, the same reason derive/exercise.ts leaves it null.
      coverage: null,
      sourceMix,
      derivationVersion: DERIVATION_VERSION,
    }))

  const sourceIds = [...bySource.keys()]
  const picked = pickFoodSource(input.entries.map((entry) => entry.sourceId), input.priority)
  return [
    ...sourceIds.flatMap((sourceId) => rowsOf(sourceId, sourceId, null)),
    // The mix counts hours won, and the source picked won the whole day.
    ...(picked === null || !bySource.has(picked) ? [] : rowsOf(picked, MERGED_SOURCE, encodeMix([{ source: picked, hours: 24 }]))),
  ]
}

/**
 * Widens a day_metric exclusion set so excluding `nutrition` takes the day's meals and nutrients
 * with it: they come from the same entries, and leaving them would keep the day that was thrown out
 * in every average but the calories. Excluding one nutrient takes only that one.
 */
export function expandFoodExclusions(excluded: ReadonlySet<string>): Set<string> {
  return new Set(excluded.has(TOTAL) ? [...excluded, ...FOOD_METRICS] : excluded)
}
