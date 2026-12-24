// No happy-dom here, deliberately. This file renders to a string and needs no DOM, and under
// happy-dom `import.meta.url` is not a file: URL - so fileURLToPath refuses it and the catalogue
// read below throws "The URL must be of scheme file" rather than checking anything.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { Sidebar, RAIL_PATHS, pagesWithoutData, railItemsFor } from '../src/components/Sidebar.js'
import { RailDrawer } from '../src/components/RailDrawer.js'
import { INTAKE_DATA_TYPES, everLoggedIntake } from '../src/data/useDataTypes.js'
import type { DataTypeChoice } from '../src/data/useDataTypes.js'

/**
 * The catalogue's own ids, read out of its source.
 *
 * Read rather than imported because `@haelan/core` publishes no `./catalogue` subpath, and adding
 * one to satisfy a test would be a new public entry point bought for nothing. Reading the source
 * is what css-classes.test.ts and grid-collapse.test.ts already do for the same kind of question.
 */
const catalogueIds = (): Set<string> => {
  const source = readFileSync(
    fileURLToPath(new URL('../../../packages/core/src/api/catalogue.ts', import.meta.url)),
    'utf8',
  ).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ' ')
  return new Set([...source.matchAll(/listable\(\s*'([a-z0-9-]+)'/g)].map((m) => m[1]!))
}

type Intake = Partial<Pick<DataTypeChoice, 'excluded' | 'hasData' | 'fromPhone'>>

/** The answer for somebody with these two types, and an ordinary one beside them that never counts. */
const answer = (food: Intake, drinks: Intake): DataTypeChoice[] => [
  { id: 'steps', tier: 'intraday', excluded: false },
  { id: 'nutrition-log', tier: 'daily', excluded: false, hasData: false, fromPhone: false, ...food },
  { id: 'hydration-log', tier: 'daily', excluded: false, hasData: false, fromPhone: false, ...drinks },
]

/**
 * Nutrition is in the menu only for somebody who has food or drinks to show.
 *
 * Hidden from the menu rather than removed from the router, deliberately. A bookmark, a deep link
 * and a browser history entry all keep working, and `RAIL_PATHS` stays the complete static list -
 * so shell.test.tsx's assertion that the rail and the router name exactly the same paths keeps
 * proving what it was written to prove, instead of being weakened to a subset check to accommodate
 * this. menu-nutrition.test.tsx has the same rule in the running shell, and the address opening.
 */
const CASES: [name: string, items: DataTypeChoice[] | undefined, listed: boolean][] = [
  ['the answer is loading or has failed', undefined, false],
  ['nothing was ever logged', answer({}, {}), false],
  ['only food was logged', answer({ hasData: true }, {}), true],
  ['only drinks were logged', answer({}, { hasData: true }), true],
  ['food is switched off and drinks are not', answer({ hasData: true, excluded: true }, {}), true],
  ['both are switched off', answer({ hasData: true, excluded: true }, { hasData: true, excluded: true }), false],
  ['both are switched off, but the phone sent food',
    answer({ hasData: true, excluded: true, fromPhone: true }, { excluded: true }), true],
  ['both are switched off, but the phone sent drinks',
    answer({ excluded: true }, { hasData: true, excluded: true, fromPhone: true }), true],
  ['both are switched off and nothing was logged', answer({ excluded: true }, { excluded: true }), false],
  ['the answer names neither type', [{ id: 'steps', tier: 'intraday', excluded: false }], false],
]

describe('which pages the menu offers', () => {
  it('asks only about data types the catalogue actually has', () => {
    // A typo here is invisible in the worst way: an id nothing matches never has data, so the page
    // would never be listed and nobody would know why.
    const known = catalogueIds()
    expect(known.size, 'the catalogue scan found nothing, so the check below is vacuous').toBeGreaterThan(20)
    for (const id of INTAKE_DATA_TYPES) expect(known).toContain(id)
  })

  it('offers every page when none is hidden', () => {
    expect(railItemsFor(new Set()).map((item) => item.path)).toEqual([...RAIL_PATHS])
  })

  // Settings and the dashboard are the ones that matter: no answer may take away the way back.
  it.each(CASES)('hides no page but Nutrition when %s', (_name, items, listed) => {
    const hidden = pagesWithoutData(items)
    expect([...hidden]).toEqual(listed ? [] : ['/nutrition'])
    expect(railItemsFor(hidden).map((item) => item.path))
      .toEqual(RAIL_PATHS.filter((path) => listed || path !== '/nutrition'))
  })

  it.each(CASES)('renders the rail by that rule when %s', (_name, items, listed) => {
    const html = renderToStaticMarkup(
      <Sidebar person="Wilma" active="/" onSignOut={() => {}} hiddenPages={pagesWithoutData(items)} />,
    )
    expect(html.includes('href="/nutrition"')).toBe(listed)
    expect(html).toContain('href="/weight"')
  })

  // The phone drawer is the same rail inside a dialog, and Shell swaps one for the other by
  // breakpoint while passing both the same props. The drawer once accepted the hidden pages and
  // dropped them on the floor, so a page gone from the desktop rail came straight back on a phone.
  it.each(CASES)('renders the phone drawer by that rule when %s', (_name, items, listed) => {
    const html = renderToStaticMarkup(
      <RailDrawer person="Wilma" active="/" onSignOut={() => {}} hiddenPages={pagesWithoutData(items)} />,
    )
    expect(html.includes('href="/nutrition"')).toBe(listed)
    expect(html).toContain('href="/weight"')
  })

  // Rendered without being told, a rail knows no more than one whose answer is still loading.
  it('leaves Nutrition out of a rail and a drawer that were told nothing', () => {
    for (const html of [
      renderToStaticMarkup(<Sidebar person="Wilma" active="/" onSignOut={() => {}} />),
      renderToStaticMarkup(<RailDrawer person="Wilma" active="/" onSignOut={() => {}} />),
    ]) {
      expect(html).toContain('href="/weight"')
      expect(html).not.toContain('href="/nutrition"')
    }
  })
})

describe('whether any food or drink was ever logged', () => {
  it('is not known while there is no answer', () => {
    expect(everLoggedIntake(undefined)).toBeNull()
  })

  it('is yes when either has any, switched off or not', () => {
    expect(everLoggedIntake(answer({ hasData: true }, {}))).toBe(true)
    expect(everLoggedIntake(answer({}, { hasData: true }))).toBe(true)
    expect(everLoggedIntake(answer({ hasData: true, excluded: true }, { excluded: true }))).toBe(true)
  })

  it('is no only when the answer says so for both', () => {
    expect(everLoggedIntake(answer({}, {}))).toBe(false)
    expect(everLoggedIntake(answer({}, { hasData: undefined }))).toBeNull()
    expect(everLoggedIntake([])).toBeNull()
  })
})
