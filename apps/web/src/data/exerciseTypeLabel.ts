import type { Translate } from '../format.js'

/** The API's own "not set" (packages/core/src/api/enums.ts), which names no activity. */
const UNSET_TYPE = 'EXERCISE_TYPE_UNSPECIFIED'

/**
 * Turns a raw constant such as CROSS_COUNTRY_SKI into "Cross country ski": lowercase, underscores
 * to spaces, first letter capitalised. This is not a translation and must not be mistaken for
 * one, but it beats a screaming snake case constant on screen, which is the source picker's own
 * hex id problem.
 */
function humanise(type: string): string {
  const lower = type.toLowerCase().replace(/_/g, ' ')
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

/**
 * The label a reader sees for a session's exercise type. Both catalogues name every type the API
 * declares (exercise-type-label.test.ts holds them to core's list). A type Google adds after that
 * has no entry, for which t answers the key itself, and is humanised: English on a Dutch page, but
 * readable until `pnpm check:enums` reports it and it gets its name.
 */
export function exerciseTypeLabel(t: Translate, type: string | null): string {
  if (type === null || type === UNSET_TYPE) return t('activity.exerciseTypes.unknown')
  const key = `activity.exerciseTypes.${type}`
  const translated = t(key)
  return translated === key ? humanise(type) : translated
}
