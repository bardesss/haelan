import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { everLoggedIntake, showsNutrition } from '../src/api/intake.ts'

// The browser-safe entry point the website's menu and the server's More read share one rule through.
const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

describe('the @haelan/core/intake subpath', () => {
  it('is published, and points at the intake module', () => {
    const pkg = JSON.parse(read('../package.json')) as { exports: Record<string, string> }
    expect(pkg.exports['./intake']).toBe('./src/api/intake.ts')
  })

  it('imports nothing and re-exports nothing', () => {
    const code = read('../src/api/intake.ts')
    expect(code, 'no import of any form, dynamic included').not.toMatch(/\bimport\b/)
    expect(code).not.toMatch(/\bfrom\s*['"]/)
    expect(code).not.toMatch(/\brequire\s*\(/)
  })
})

describe('showsNutrition', () => {
  const food = (o: object = {}) => ({ id: 'nutrition-log', hasData: false, excluded: false, fromPhone: false, ...o })
  const drinks = (o: object = {}) => ({ id: 'hydration-log', hasData: false, excluded: false, fromPhone: false, ...o })

  it('needs an answer, and any food or drink stored', () => {
    expect(showsNutrition(undefined)).toBe(false)
    expect(showsNutrition([food(), drinks()])).toBe(false)
    expect(showsNutrition([food(), drinks({ hasData: true })])).toBe(true)
  })

  it('goes away when both are switched off, unless the phone sent some', () => {
    expect(showsNutrition([food({ hasData: true, excluded: true }), drinks()])).toBe(true)
    expect(showsNutrition([food({ hasData: true, excluded: true }), drinks({ excluded: true })])).toBe(false)
    expect(showsNutrition([food({ hasData: true, excluded: true, fromPhone: true }), drinks({ excluded: true })])).toBe(true)
  })

  it('says never logged only with an answer about both', () => {
    expect(everLoggedIntake([food()])).toBeNull()
    expect(everLoggedIntake([food(), drinks()])).toBe(false)
    expect(everLoggedIntake([food({ hasData: true })])).toBe(true)
  })
})
