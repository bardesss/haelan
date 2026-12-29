import { hasNoType } from '@haelan/core/exercise-category'
import type { Translate } from '../format.js'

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
  if (hasNoType(type)) return t('activity.exerciseTypes.unknown')
  const key = `activity.exerciseTypes.${type}`
  const translated = t(key)
  return translated === key ? humanise(type) : translated
}

/**
 * What one workout is called: its type, or its own title where nothing says what type it was, or else
 * just "Workout". "Unknown" is for the type itself, in a filter or a total by type.
 */
export function workoutTitle(t: Translate, type: string | null, ownTitle: string | null | undefined): string {
  if (!hasNoType(type)) return exerciseTypeLabel(t, type)
  return ownTitle?.trim() || t('activity.workout.page.untitled')
}
