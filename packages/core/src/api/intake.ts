// Whether there is a Nutrition page for somebody. The website's menu and the server's /more share
// this rule, so the two can never name the page to different people. Browser safe: no imports, and
// reached through the `@haelan/core/intake` subpath.

/** A data type as GET /data-types lists it, as far as this rule reads it. */
export interface IntakeChoice {
  id: string
  excluded?: boolean
  /** Only on food and drinks: whether any is stored at all, switched off or not. */
  hasData?: boolean
  /** Only on food and drinks: whether the phone app sent some of it. */
  fromPhone?: boolean
}

/** The two types the Nutrition page is made of, and the only two that say whether they have data. */
export const INTAKE_DATA_TYPES: readonly string[] = ['nutrition-log', 'hydration-log']

/**
 * Whether this person ever logged any food or drink: null when that is not known. `false` is a claim
 * about both types, so it needs an answer about both.
 */
export function everLoggedIntake(choices: readonly IntakeChoice[] | undefined): boolean | null {
  const stored = INTAKE_DATA_TYPES.map((id) => choices?.find((item) => item.id === id)?.hasData)
  if (stored.includes(true)) return true
  return stored.every((hasData) => hasData === false) ? false : null
}

/**
 * The Nutrition page is there when any food or drink is stored, unless both are switched off: a
 * switch stops the fetching from Google, so it takes the page away only when none of it came from
 * the phone, which keeps sending. Without an answer it is left out as well, since for somebody who
 * never logs the reverse would flash on every load.
 */
export function showsNutrition(choices: readonly IntakeChoice[] | undefined): boolean {
  const intake = (choices ?? []).filter((item) => INTAKE_DATA_TYPES.includes(item.id))
  const switchedOff = intake.every((item) => item.excluded === true) && !intake.some((item) => item.fromPhone === true)
  return everLoggedIntake(choices) === true && !switchedOff
}
