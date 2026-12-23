import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { daily, sources } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { dayMetricTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import type { BodyFigure } from '../src/query/weightPeriod.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

// Synthetic weigh-ins only. The Weight page is the reference: /trend has to give its line.
const FIRST = '2026-05-01'
const TODAY = '2026-09-20'
const AUGUST = { from: '2026-08-01', to: '2026-08-31' }
/** Days between weigh-ins: some daily, some weekly, and one gap of 40 days that restarts the line. */
const GAPS = [1, 1, 6, 9, 2, 1, 14, 3, 40, 1, 5, 8, 2, 1, 7, 11, 3, 1, 9, 4]

let test: TestDatabase
let query: PersonQuery
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  for (const id of ['a', 'b']) {
    test.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
  query = new PersonQuery(test.db, 'p1')
})
afterEach(() => test.cleanup())

const DATES = GAPS.reduce((dates, gap) => [...dates, shiftLocalDate(dates.at(-1)!, gap)], [FIRST])
const IN_AUGUST = DATES.filter((d) => d >= AUGUST.from && d <= AUGUST.to)

function seed(metric: string, value: (i: number) => number, source = 'merged', dates = DATES): void {
  dates.forEach((localDate, i) => test.db.insert(daily).values({
    personId: 'p1', localDate, metric, agg: 'last', source, value: value(i), coverage: 1,
    sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run())
}
const grams = (i: number): number => 80_000 - 90 * i + (i % 3) * 700
const percent = (i: number): number => 25 + (i % 4) * 0.8

/** Only the override: the daily row stays, as on a day not derived again yet. */
function exclude(metric: string, localDate: string): void {
  new OverrideStore(test.db, new DeriveQueue(test.db)).put({
    personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action: 'exclude', reason: 'test', nowMs: 2,
  })
}

const trend = (metric: string, range = AUGUST, source?: string) => query.trend({ metric, agg: 'last', ...range, source })
const page = (source?: string) => query.weightPeriod({ range: 'month', anchor: AUGUST.from, today: TODAY, source })
const lineOf = (figure: BodyFigure | null | undefined) => figure!.points.map((p) => ({ localDate: p.localDate, value: p.line }))

describe('trend for weight and body fat', () => {
  it("gives the Weight page's own line on irregular weigh-ins", () => {
    seed('weight', grams)
    seed('body_fat', percent)
    expect(IN_AUGUST.length).toBeGreaterThan(4)
    expect(trend('weight').map((p) => p.localDate)).toEqual(IN_AUGUST)
    expect(trend('weight')).toEqual(lineOf(page().weight))
    expect(trend('body_fat')).toEqual(lineOf(page().parts.find((p) => p.metric === 'body_fat')))
  })

  it('answers a day the same whichever range is asked for, one reading included', () => {
    seed('weight', grams)
    const whole = trend('weight', { from: FIRST, to: TODAY })
    expect(whole).toHaveLength(DATES.length)
    for (const point of whole) {
      expect(trend('weight', { from: point.localDate, to: point.localDate })).toEqual([point])
    }
  })

  it('leaves out an excluded day, and body fat read off an excluded weigh-in', () => {
    seed('weight', grams)
    seed('body_fat', percent)
    const [first, second] = IN_AUGUST
    exclude('weight', first!)
    exclude('body_fat', second!)
    expect(trend('weight').map((p) => p.localDate)).toEqual(IN_AUGUST.filter((d) => d !== first))
    expect(trend('body_fat').map((p) => p.localDate)).toEqual(IN_AUGUST.filter((d) => d !== first && d !== second))
    expect(trend('weight')).toEqual(lineOf(page().weight))
    expect(trend('body_fat')).toEqual(lineOf(page().parts.find((p) => p.metric === 'body_fat')))
  })

  it("smooths a chosen source's own readings", () => {
    seed('weight', grams)
    seed('weight', (i) => 70_000 + 200 * i, 'a')
    expect(trend('weight', AUGUST, 'a')).toEqual(lineOf(page('a').weight))
    expect(trend('weight', AUGUST, 'a')).not.toEqual(trend('weight'))
    expect(trend('weight', AUGUST, 'b')).toEqual([])
  })
})
