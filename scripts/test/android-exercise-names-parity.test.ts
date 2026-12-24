import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { EXERCISE_TYPES } from '../../packages/core/src/api/enums.ts'
import en from '../../apps/web/src/i18n/en.json' with { type: 'json' }
import nl from '../../apps/web/src/i18n/nl.json' with { type: 'json' }

// The exercise names exist twice: in the web's i18n files, and in the phone's string resources, which
// the Today card's workout rows print. The Kotlin tests hold the phone's lookup and its resources to
// the phone's own test text, and nothing there can see the web. This reads the real files, the same
// idiom as android-seed-kinds-parity.test.ts.
const APP = 'apps/android/app/src'
const PREFIX = 'activity_exercise_types_'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

const byResourceName = (names: Record<string, string>) =>
  Object.fromEntries(Object.entries(names).map(([type, name]) => [PREFIX + type.toLowerCase(), name]))

function resourceNames(dir: string): Record<string, string> {
  const xml = read(`${APP}/main/res/${dir}/strings.xml`)
  const found = [...xml.matchAll(/<string name="(activity_exercise_types_[a-z0-9_]+)">([^<]*)<\/string>/g)]
  return Object.fromEntries(found.map((m) => [m[1]!, m[2]!.replaceAll("\\'", "'").replaceAll('&amp;', '&')]))
}

describe('the exercise names, one list spelled in two places', () => {
  it.each([['values', en], ['values-nl', nl]] as const)('are the web\'s names in %s', (dir, catalogue) => {
    expect(resourceNames(dir)).toEqual(byResourceName(catalogue.activity.exerciseTypes))
  })

  it('are all in the phone\'s lookup, each under its own resource', () => {
    const source = read(`${APP}/main/java/com/haelan/android/glance/ui/GlanceStrings.kt`)
    const entries = [...source.matchAll(/"(activity_exercise_types_[a-z0-9_]+)" to R\.string\.([a-z0-9_]+)/g)]
    expect(entries.filter((m) => m[1] !== m[2]).map((m) => m[1])).toEqual([])
    expect(entries.map((m) => m[1]).sort()).toEqual(Object.keys(byResourceName(en.activity.exerciseTypes)).sort())
  })
})

describe('v4-exercise-types.txt, the list the phone maps onto', () => {
  it('holds the types core knows, without the unset sentinel', () => {
    const lines = read(`${APP}/test/resources/v4-exercise-types.txt`).split(/\r?\n/)
    const values = lines.map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'))
    expect(values.sort()).toEqual(EXERCISE_TYPES.filter((t) => t !== 'EXERCISE_TYPE_UNSPECIFIED').sort())
  })
})
