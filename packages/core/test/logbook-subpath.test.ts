import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The logbook's rules run in the server and, in the demo, in the browser, so the module may reach
// nothing native. Vitest runs under Node, where better-sqlite3 loads without complaint, so only
// this scan stands between a stray import and a bundle that breaks.

const SUBPATH = './logbook'
const TARGET = './src/api/logbook.ts'

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

// The same scan source-cadence-subpath.test.ts uses, a re-export included.
const IMPORT_LINE = /^(?:import\s.*|export\s.*\bfrom\s*['"].*)$/gm
const importsOf = (relative: string): string[] => [...read(relative).matchAll(IMPORT_LINE)].map((m) => m[0])

describe('the @haelan/core/logbook subpath', () => {
  it('is published, and points at the logbook module', () => {
    const pkg = JSON.parse(read('../package.json')) as { exports: Record<string, string> }
    expect(pkg.exports[SUBPATH]).toBe(TARGET)
  })

  it('imports the chip rule, the harvested kind and the day arithmetic, and nothing else', () => {
    expect(importsOf('../src/api/logbook.ts')).toEqual([
      "import { shiftLocalDate, localDateOf } from '../derive/localDay.ts'",
      "import { kindMatcher, SEED_KINDS } from './eventKinds.ts'",
      "import { RECOVERY_HARVEST_EVENT_KIND } from './recoveryIndex.ts'",
    ])
  })

  it('reaches no module beyond those that is not import free', () => {
    // baseline-window-subpath.test.ts holds baseline.ts to localDay.ts and insights.ts.
    expect(importsOf('../src/api/eventKinds.ts')).toEqual([])
    expect(importsOf('../src/derive/localDay.ts')).toEqual([])
    expect(importsOf('../src/api/recoveryIndex.ts')).toEqual([
      "import { shiftLocalDate } from '../derive/localDay.ts'",
      "import { BASELINE_WINDOW_DAYS, baselineOf, baselineWindow, zScoreOf } from '../query/baseline.ts'",
    ])
  })
})
