import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import en from '../src/i18n/en.json' with { type: 'json' }

const SRC = fileURLToPath(new URL('../src', import.meta.url))

// i18next's own plural suffixes: a catalogue entry like "summary_one"/"summary_other" is reached
// through the base key "summary" at runtime, i18next itself picks the suffix from {{count}}.
const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other']

function paths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, child]) => paths(child, prefix === '' ? key : `${prefix}.${key}`))
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return tsFiles(path)
    return ['.ts', '.tsx'].includes(extname(entry.name)) ? [path] : []
  })
}

const SOURCE = tsFiles(SRC).map((f) => readFileSync(f, 'utf8')).join('\n')

// Its context suffix, the same way: "label_activity" is reached through "label" with the context the
// page of a session that is not a workout passes (workoutText.ts's wordsFor, NightSessions.tsx).
const CONTEXT_SUFFIXES = ['_activity', '_recording']

function withoutSuffixes(key: string): string {
  const base = withoutPluralSuffix(key)
  const suffix = CONTEXT_SUFFIXES.find((one) => base.endsWith(one))
  return suffix === undefined ? base : base.slice(0, -suffix.length)
}

function withoutPluralSuffix(key: string): string {
  const at = key.lastIndexOf('_')
  if (at === -1) return key
  return PLURAL_SUFFIXES.includes(key.slice(at + 1)) ? key.slice(0, at) : key
}

// A literal like t('foo.bar') covers most of the catalogue. The one case that is not a literal,
// ControlRow's t(`controlRow.ranges.${key}`), builds the key from a runtime variable, so the full
// string never appears in source; what does appear is the template's own fixed prefix immediately
// before the interpolation, which is enough to tell "referenced dynamically" from "not referenced
// anywhere".
function isReferenced(key: string): boolean {
  if (SOURCE.includes(`'${key}'`) || SOURCE.includes(`"${key}"`)) return true
  const segments = key.split('.')
  for (let end = segments.length - 1; end >= 1; end -= 1) {
    const prefix = segments.slice(0, end).join('.')
    if (SOURCE.includes(`\`${prefix}.\${`)) return true
  }
  return false
}

describe('the message catalogue', () => {
  it('has no key that nothing in src references', () => {
    const orphans = paths(en).filter((key) => !isReferenced(key) && !isReferenced(withoutPluralSuffix(key)) && !isReferenced(withoutSuffixes(key)))
    expect(orphans).toEqual([])
  })

  // The other way round: a key that is gone shows its own name on the page, and nothing else fails.
  it('has every key that src asks for by its full name', () => {
    const known = new Set(paths(en).flatMap((key) => [key, withoutPluralSuffix(key), withoutSuffixes(key)]))
    const asked = [...SOURCE.matchAll(/\bt\(\s*['"]([\w.]+)['"]/g)].map((match) => match[1]!)
    expect(asked.length).toBeGreaterThan(500)
    expect([...new Set(asked)].filter((key) => !known.has(key))).toEqual([])
  })
})
