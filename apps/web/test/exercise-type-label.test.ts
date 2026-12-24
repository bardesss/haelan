import { describe, expect, it } from 'vitest'
import { exerciseTypeLabel } from '../src/data/exerciseTypeLabel.js'
import en from '../src/i18n/en.json' with { type: 'json' }
import nl from '../src/i18n/nl.json' with { type: 'json' }
import { EXERCISE_TYPES } from '../../../packages/core/src/api/enums.js'

// A stand in for i18next's t: returns the key itself when the catalogue has no entry, which is what
// react-i18next does, so the fallback path is exercised rather than mocked away.
const t = (catalogue: Record<string, string>) => (key: string) => catalogue[key] ?? key

describe('exerciseTypeLabel', () => {
  it('uses the catalogue string for a type it has', () => {
    const label = exerciseTypeLabel(t({ 'activity.exerciseTypes.RUNNING': 'Hardlopen' }), 'RUNNING')
    expect(label).toBe('Hardlopen')
  })

  // Every type Google declares, minus the enum's own "not set", has a name in both languages. A type
  // left out prints its humanised English fallback on a Dutch page, and says nothing about it.
  it.each([['en', en], ['nl', nl]] as const)('has a name in %s for every type the API declares, and for nothing else', (_, catalogue) => {
    const declared = EXERCISE_TYPES.filter((type) => type !== 'EXERCISE_TYPE_UNSPECIFIED')
    expect(Object.keys(catalogue.activity.exerciseTypes).sort()).toEqual([...declared, 'unknown'].sort())
  })

  // The workout list filters by type, so two types with one name are two buttons a reader cannot
  // tell apart.
  it.each([['en', en], ['nl', nl]] as const)('gives no two types the same name in %s', (_, catalogue) => {
    const names = Object.values(catalogue.activity.exerciseTypes).map((name) => name.toLowerCase())
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([])
  })

  // A type Google adds before this app knows it must still be readable: showing SNOWBOARDING is the
  // same failure as the source picker showing a 32 character hex id.
  it('humanises a type the catalogue does not have rather than showing the raw constant', () => {
    const fallback = t({})
    expect(exerciseTypeLabel(fallback, 'SNOWBOARDING')).toBe('Snowboarding')
    expect(exerciseTypeLabel(fallback, 'CROSS_COUNTRY_SKI')).toBe('Cross country ski')
  })

  it('reads the enum\'s own "not set" as unknown', () => {
    const label = exerciseTypeLabel(t({ 'activity.exerciseTypes.unknown': 'Onbekend' }), 'EXERCISE_TYPE_UNSPECIFIED')
    expect(label).toBe('Onbekend')
  })

  it('answers a stated unknown for a session with no type at all', () => {
    const label = exerciseTypeLabel(t({ 'activity.exerciseTypes.unknown': 'Onbekend' }), null)
    expect(label).toBe('Onbekend')
  })
})
