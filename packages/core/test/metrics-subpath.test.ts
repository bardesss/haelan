import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { METRICS, DAILY_AGGS, metricSpec, SLEEP_METRICS } from '../src/derive/metrics.ts'

// The browser-safe half of this package. `.` reaches better-sqlite3 and @node-rs/argon2 through
// the barrel, native modules no bundle can carry, which is why apps/web could not depend on core
// at all and every page hand-copied the pieces of the catalogue it needed. `./metrics` is the
// second entry point that ends that: a page imports the catalogue, and unit, precision, direction
// and aggs have one definition again instead of one per page.
//
// The whole guarantee rests on a single fact, and this file is where the fact is checked rather
// than asserted in a comment: derive/metrics.ts imports only api/nutrients.ts, which imports
// nothing. A module graph of exactly those two leaves no path from this entry point to anything
// native, under any bundler and with no bundler configuration to get wrong. Add another import to
// either file and the guarantee is gone whether or not what it reaches happens to be pure today,
// which is why this names the one import allowed rather than trying to keep a list of the
// forbidden ones.

const SUBPATH = './metrics'
const TARGET = './src/derive/metrics.ts'

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

/**
 * The source with its comments removed, because the scan below looks for the word `import` and a
 * comment is entitled to say it. Naive on purpose: it would also strip a `//` inside a string
 * literal, and neither file scanned has one. If one ever appears the scan trips and this test goes
 * red, which is the failure direction to be naive in.
 */
const codeOf = (relative: string): string => read(relative)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

const NUTRIENTS_IMPORT = "import { NUTRIENTS } from '../api/nutrients.ts'"

describe('the @haelan/core/metrics subpath', () => {
  it('is published, and points at the catalogue module', () => {
    const pkg = JSON.parse(read('../package.json')) as { exports: Record<string, string> }
    expect(pkg.exports[SUBPATH]).toBe(TARGET)
    // The barrel is still the only other way in besides the ten named subpaths. `exports`
    // without a wildcard is what stops a page reaching, say, ../src/store/accounts.ts and
    // dragging argon2 along behind it. ./cardio-load, ./coverage-signal, ./target-key,
    // ./baseline-window, ./metric-data-type, ./workout-summary, ./workout-comparison,
    // ./split-heart-rate, ./training-load and ./source-cadence are the other ten browser-safe
    // entry points; cardio-load.test.ts,
    // coverage-signal-subpath.test.ts, target-key-subpath.test.ts, baseline-window-subpath.test.ts,
    // metric-data-type-subpath.test.ts, workout-summary.test.ts, workout-comparison-subpath.test.ts
    // and split-heart-rate.test.ts carry their own guarantees, each a different shape: the middle
    // four modules are not import-free, so each of those tests allow-lists the specific imports it
    // carries; workout-summary.test.ts and cardio-load.test.ts's own 'stays importable from a
    // browser bundle' block both allow-list an empty list;
    // workout-comparison-subpath.test.ts allow-lists the one import workoutComparison.ts makes, into
    // workout-summary.ts; split-heart-rate.test.ts allow-lists the two imports splitHeartRate.ts
    // makes, into workoutSummary.ts and cardioLoad.ts;
    // source-cadence-subpath.test.ts allow-lists an empty list, since that module is arithmetic
    // over dates and imports nothing at all; nights-subpath.test.ts holds ./nights, the
    // one-night-per-date rule the glance and apps/web share, to the same empty list;
    // and status-panel-subpath.test.ts holds ./status-panel, whose 30-day default rule the server's
    // panel and the source list's switch share, to that empty list too; fastest-efforts-subpath.test.ts
    // holds ./fastest-efforts to the one pure module it reads, workoutThrough.ts;
    // exercise-category-subpath.test.ts holds ./exercise-category to an empty import list;
    // body-age-factors.test.ts holds ./body-age to an empty import list too;
    // intake-subpath.test.ts holds ./intake to an empty import list;
    // logbook-subpath.test.ts holds ./logbook to the three pure modules it reads;
    // target-key-subpath.test.ts holds ./errors, read for its type RefusalCode, to an empty list.
    expect(Object.keys(pkg.exports).sort()).toEqual([
      '.', './baseline-window', './body-age', './cardio-load', './coverage-signal', './errors', './event-kinds', './exercise-category', './fastest-efforts', './intake', './logbook', './metric-data-type', SUBPATH,
      './nights', './recovery-index', './source-cadence', './source-groups', './split-heart-rate', './status-panel', './target-key', './training-load',
      './workout-comparison', './workout-summary',
    ])
  })

  it('reaches the nutrient table and no other module, which is the whole of why it is browser safe', () => {
    const metrics = codeOf('../src/derive/metrics.ts')
    expect(metrics, 'derive/metrics.ts must import the nutrient table').toContain(NUTRIENTS_IMPORT)
    for (const [file, code] of [
      ['derive/metrics.ts', metrics.replace(NUTRIENTS_IMPORT, '')],
      ['api/nutrients.ts', codeOf('../src/api/nutrients.ts')],
    ] as const) {
      expect(code, `${file} must not import anything else`).not.toMatch(/\bimport\b/)
      expect(code, `${file} must not re-export from another module`).not.toMatch(/\bfrom\s*['"]/)
      expect(code, `${file} must not require anything`).not.toMatch(/\brequire\s*\(/)
    }
  })

  it('carries everything a page needs to describe a number', () => {
    // Named one by one rather than spot-checked, because this is the subpath's contract with
    // apps/web: a page states a headline number's unit and rounds it to the catalogue's
    // precision, and reads direction to know which way is better.
    for (const [metric, spec] of Object.entries(METRICS)) {
      expect(spec.unit, `${metric} has no unit`).toBeTypeOf('string')
      expect(spec.precision, `${metric} has no precision`).toBeTypeOf('number')
      expect(['up', 'down', 'neutral'], `${metric} has an unreadable direction`).toContain(spec.direction)
      expect(spec.aggs.length, `${metric} lists no aggs`).toBeGreaterThan(0)
      for (const agg of spec.aggs) expect(DAILY_AGGS).toContain(agg)
    }
  })

  it('carries the lookups a page reaches for by name', () => {
    expect(metricSpec('steps')).toBe(METRICS['steps'])
    expect(metricSpec('not_a_metric')).toBeUndefined()
    expect(SLEEP_METRICS.length).toBeGreaterThan(0)
  })
})
