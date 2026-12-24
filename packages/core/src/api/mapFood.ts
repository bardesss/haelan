import { NUTRIENTS } from './nutrients.ts'
import { parseNumeric, valueAt } from './parse.ts'

/** What a food session's `attrs` holds. Null, or a nutrient left out, means not given, never zero. */
export interface FoodAttrs {
  name: string | null
  /** Google's own value, `MEAL_OF` says which meal it counts toward. */
  mealType: string | null
  kcal: number | null
  /** Google's nutrient name to grams. */
  nutrients: Record<string, number>
}

const KNOWN = new Set(NUTRIENTS.map((n) => n.google))

const textOf = (node: unknown): string | null =>
  typeof node === 'string' && node.trim() !== '' ? node : null

// Nobody eats a negative amount, so one is unreadable rather than something to subtract from a day.
function amountOf(node: unknown): number | null {
  // Number(' ') is 0, which would read as a measured zero.
  if (typeof node === 'string' && node.trim() === '') return null
  const amount = parseNumeric(node)
  return amount !== null && amount >= 0 ? amount : null
}

export function foodAttrsOf(payload: unknown): FoodAttrs {
  const nutrients: Record<string, number> = {}
  const keep = (name: unknown, node: unknown) => {
    const grams = amountOf(node)
    if (typeof name === 'string' && KNOWN.has(name) && grams !== null) nutrients[name] = grams
  }

  const listed = valueAt(payload, 'nutrients')
  for (const item of Array.isArray(listed) ? listed : []) {
    const name = valueAt(item, 'nutrient')
    // TOTAL_FAT is our key for the field below, not a name Google lists.
    if (name === 'TOTAL_FAT') continue
    // A nutrient listed twice is stated twice, not eaten twice: the last readable amount stands.
    keep(name, valueAt(item, 'quantity.grams'))
  }
  // After the list, so an entry's own total wins over the list and an unreadable one leaves it.
  keep('CARBOHYDRATES', valueAt(payload, 'totalCarbohydrate.grams'))
  keep('TOTAL_FAT', valueAt(payload, 'totalFat.grams'))

  return {
    name: textOf(valueAt(payload, 'foodDisplayName')),
    mealType: textOf(valueAt(payload, 'mealType')),
    kcal: amountOf(valueAt(payload, 'energy.kcal')),
    nutrients,
  }
}

/** Reads a stored food session's `attrs`. What cannot be read is null or left out, never a throw. */
export function foodAttrsFrom(attrs: string): FoodAttrs {
  let stored: unknown = null
  try {
    stored = JSON.parse(attrs)
  } catch {
    // Falls through to an entry with nothing in it.
  }
  const nutrients: Record<string, number> = {}
  for (const name of KNOWN) {
    const grams = amountOf(valueAt(stored, `nutrients.${name}`))
    if (grams !== null) nutrients[name] = grams
  }
  return {
    name: textOf(valueAt(stored, 'name')),
    mealType: textOf(valueAt(stored, 'mealType')),
    kcal: amountOf(valueAt(stored, 'kcal')),
    nutrients,
  }
}
