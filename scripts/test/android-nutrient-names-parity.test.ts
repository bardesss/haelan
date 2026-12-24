import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { MEAL_OF, NUTRIENTS } from '../../packages/core/src/api/nutrients.ts'

// The phone writes a food's nutrients and meal under Google's names, and the server drops a name it
// does not know without a word. The Kotlin list is a hand copy of the server's table, so a typo
// there loses that nutrient and nothing else would say so.
const root = new URL('../../', import.meta.url)
const SYNC_ENGINE_PATH = 'apps/android/app/src/main/java/com/haelan/android/SyncEngine.kt'
const source = readFileSync(new URL(SYNC_ENGINE_PATH, root), 'utf8')
const mapper = readFileSync(new URL('packages/core/src/api/mapFood.ts', root), 'utf8')

/** The text of one class level function, up to the bracket that closes it. */
function bodyOf(functionName: string): string {
  const start = source.indexOf(`fun ${functionName}(`)
  expect(start, `${SYNC_ENGINE_PATH}: '${functionName}' not found - has it moved or been renamed?`).toBeGreaterThan(-1)
  const length = source.slice(start).search(/\n {4}[)}]/)
  expect(length, `${SYNC_ENGINE_PATH}: could not find the end of '${functionName}'`).toBeGreaterThan(-1)
  return source.slice(start, start + length)
}

describe('the names a food leaves the phone under', () => {
  const sent = () => [...bodyOf('nutrientMassesOf').matchAll(/"([A-Z_0-9]+)" to record\.(\w+)/g)]
    .map((match) => ({ name: match[1]!, field: match[2]! }))

  it('are every nutrient the server knows, but for the two that travel as fields of their own', () => {
    const own = ['CARBOHYDRATES', 'TOTAL_FAT']
    const known = NUTRIENTS.map((n) => n.google).filter((name) => !own.includes(name))
    expect(sent().map((n) => n.name).sort()).toEqual(known.sort())
  })

  it('each name the field it is read from', () => {
    for (const { name, field } of sent()) {
      expect(name, field).toBe(field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase())
    }
  })

  it('are meals the server counts', () => {
    const meals = [...bodyOf('mealNameOf').matchAll(/-> "([A-Z_]+)"/g)].map((match) => match[1]!)
    expect(meals.sort()).toEqual(['BREAKFAST', 'DINNER', 'LUNCH', 'SNACK'])
    for (const meal of meals) expect(MEAL_OF[meal], meal).toBeDefined()
  })

  it('sit in the fields the server reads', () => {
    const written = bodyOf('nutritionPayload') + source.slice(source.indexOf('fun gramsJson('), source.indexOf('fun mealNameOf('))
    const paths = ['foodDisplayName', 'mealType', 'energy.kcal', 'totalFat.grams', 'totalCarbohydrate.grams', 'nutrients', 'nutrient', 'quantity.grams']
    for (const path of paths) {
      expect(mapper, 'mapFood.ts').toContain(`, '${path}')`)
      for (const key of path.split('.')) expect(written, path).toContain(`put("${key}", `)
    }
  })
})
