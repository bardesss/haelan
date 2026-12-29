// Rewrites src/exercises.json from a checkout of openGym, whose catalogue holds one file per exercise.
// Workouts store only the id of an exercise, and openGym's API has no route that names one.
//
// Usage: node scripts/update-exercises.mjs <checkout of https://github.com/DuarteSantos8/openGym>

import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const checkout = process.argv[2]
if (!checkout) {
  console.error('usage: node scripts/update-exercises.mjs <openGym checkout>')
  process.exit(1)
}

const dir = join(checkout, 'catalogue', 'exercises')
const exercises = readdirSync(dir).filter((file) => file.endsWith('.json')).sort()
  .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')))
const main = exercises.filter((exercise) => !exercise.variantOf)

// openGym's own rule (assistedShape in frontend/src/lib/exercises.ts): the mark, else the name of a machine.
const isAssisted = ({ assisted, equipment, name }) =>
  (typeof assisted === 'boolean' ? assisted : equipment === 'leverage machine' && /\bassist(ed)?\b/i.test(name))

const catalogue = {
  source: {
    commit: execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    version: /^## v(\S+)/m.exec(readFileSync(join(checkout, 'CHANGELOG.md'), 'utf8'))[1],
  },
  /** The weight of these is the help of the machine, not a load. */
  assisted: main.filter(isAssisted).map(({ id }) => id),
  cardio: main.filter(({ bodyPart }) => bodyPart === 'cardio').map(({ id }) => id),
  /** A second drawing of an exercise, by the id of the exercise itself. */
  variants: Object.fromEntries(exercises.filter(({ variantOf }) => variantOf).map(({ id, variantOf }) => [id, variantOf])),
  names: Object.fromEntries(main.map(({ id, name }) => [id, name])),
}
// One line per part and per name, so that an update can be read in a diff.
const lines = Object.entries(catalogue).map(([key, value]) => (key === 'names'
  ? `"names": {\n${Object.entries(value).map((pair) => `${JSON.stringify(pair[0])}: ${JSON.stringify(pair[1])}`).join(',\n')}\n}`
  : `${JSON.stringify(key)}: ${JSON.stringify(value)}`))
writeFileSync(new URL('../src/exercises.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`)
console.log(`${main.length} exercises of openGym ${catalogue.source.version}`)
