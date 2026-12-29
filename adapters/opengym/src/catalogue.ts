import { readFileSync } from 'node:fs'

interface CatalogueFile {
  source: { commit: string, version: string }
  assisted: string[]
  cardio: string[]
  variants: Record<string, string>
  names: Record<string, string>
}

/** openGym's own exercises at a fixed version. Made by scripts/update-exercises.mjs. */
const file = JSON.parse(readFileSync(new URL('./exercises.json', import.meta.url), 'utf8')) as CatalogueFile

// Maps and sets, because an id comes from a document: `constructor` must not name an exercise.
const names = new Map(Object.entries(file.names))
const variants = new Map(Object.entries(file.variants))
const assisted = new Set(file.assisted)
const cardio = new Set(file.cardio)

export interface CatalogueExercise {
  /** The id of the exercise itself, also when a second drawing of it was asked for. */
  id: string
  name: string
  assisted: boolean
  cardio: boolean
}

export function catalogueExercise(asked: string): CatalogueExercise | null {
  const id = variants.get(asked) ?? asked
  const name = names.get(id)
  return name === undefined ? null : { id, name, assisted: assisted.has(id), cardio: cardio.has(id) }
}
