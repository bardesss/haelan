import type { Translate } from '../../format.js'

/** A nutrient's name as Records prints it. Salt is worked out from sodium on this page alone, so its name is this page's own. */
export const nutrientLabel = (key: string, t: Translate): string =>
  t(key === 'salt' ? 'nutrition.period.nutrients.salt' : `records.metric.${key}`)

/** What leads the list, in the order the server sends it. The rest go by their name in the reader's language. */
export const FIRST_NUTRIENTS: ReadonlySet<string> =
  new Set(['dietary_fiber', 'sugar', 'saturated_fat', 'salt', 'caffeine_intake', 'cholesterol'])
