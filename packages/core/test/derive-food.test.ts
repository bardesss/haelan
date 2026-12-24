import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { FOOD_METRICS, NUTRIENTS } from '../src/api/nutrients.ts'
import type { FoodAttrs } from '../src/api/mapFood.ts'
import { deriveDayInto } from '../src/derive/deriveDay.ts'
import { deriveFoodDay, expandFoodExclusions, pickFoodSource } from '../src/derive/food.ts'
import type { FoodEntryLike } from '../src/derive/food.ts'
import { priorityFrom } from '../src/derive/priority.ts'
import type { OverrideLike } from '../src/derive/overrides.ts'
import type { DailyRow } from '../src/derive/rollup.ts'
import { DEFAULT_OVERLAP_RATIO } from '../src/derive/sessionOverlap.ts'
import { DEFAULT_NIGHT_GAP_MINUTES } from '../src/derive/sleep.ts'
import { dayMetricTarget, sessionTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { daily, sessions, sources } from '../src/db/schema/index.ts'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

const DAY = '2026-08-18'

const priorityOf = (lists: Record<string, string[]> = {}) => priorityFrom({
  lists: new Map(Object.entries(lists)),
  sources: [{ id: 'google', kind: 'app' }, { id: 'phone', kind: 'app' }],
})

let next = 0
const entry = (attrs: Partial<FoodAttrs>, sourceId = 'google'): FoodEntryLike => ({
  id: `food-${next++}`, sourceId,
  attrs: JSON.stringify({ name: null, mealType: null, kcal: null, nutrients: {}, ...attrs }),
})

/** `without` names the entries thrown out by themselves. */
const derive = (entries: FoodEntryLike[], priority = priorityOf(), without: string[] = []): DailyRow[] =>
  deriveFoodDay({ personId: 'p1', localDate: DAY, entries, kept: new Set(entries.map(({ id }) => id).filter((id) => !without.includes(id))), priority })

const figures = (rows: readonly { metric: string, source: string, value: number | null }[], source = 'merged') =>
  Object.fromEntries(rows.filter((r) => r.source === source).map((r) => [r.metric, r.value]))

describe('pickFoodSource', () => {
  it('takes the best ranked source, in whatever order they come, and none of none', () => {
    const phoneFirst = priorityOf({ nutrition: ['phone', 'google'] })
    expect(pickFoodSource(['google', 'phone'], phoneFirst)).toBe('phone')
    expect(pickFoodSource(['phone', 'google'], phoneFirst)).toBe('phone')
    expect(pickFoodSource([], phoneFirst)).toBeNull()
  })

  it('breaks a tie on the source id', () => {
    // Two sources nobody registered share the last rank.
    expect(pickFoodSource(['y', 'x'], priorityOf())).toBe('x')
    expect(pickFoodSource(['x', 'y'], priorityOf())).toBe('x')
  })
})

describe('deriveFoodDay', () => {
  it('adds up four foods of the same second', () => {
    expect(figures(derive([100, 200, 300, 50].map((kcal) => entry({ kcal }))))).toEqual({ nutrition: 650 })
  })

  it('writes a row per source and one merged row, coverage null', () => {
    const rows = derive([entry({ kcal: 700 }), entry({ kcal: 300 }, 'phone')])
    const row = { personId: 'p1', localDate: DAY, metric: 'nutrition', agg: 'sum', coverage: null, derivationVersion: DERIVATION_VERSION }
    expect(rows).toEqual([
      { ...row, source: 'google', value: 700, sourceMix: null },
      { ...row, source: 'phone', value: 300, sourceMix: null },
      { ...row, source: 'merged', value: 700, sourceMix: '[{"source":"google","hours":24}]' },
    ])
  })

  it('keeps the day with its source when that source has nothing left', () => {
    const [mine, copy] = [entry({ kcal: 410 }), entry({ kcal: 400 }, 'phone')]
    const rows = derive([mine, copy], priorityOf(), [mine.id])
    expect(figures(rows)).toEqual({})
    expect(figures(rows, 'google')).toEqual({})
    expect(figures(rows, 'phone')).toEqual({ nutrition: 400 })
  })

  it('follows the priority list of nutrition', () => {
    const entries = [entry({ kcal: 700 }), entry({ kcal: 300 }, 'phone')]
    expect(figures(derive(entries, priorityOf({ nutrition: ['phone', 'google'] })))).toEqual({ nutrition: 300 })
    // A list of one nutrient does not hand that nutrient to another app.
    expect(figures(derive(entries, priorityOf({ protein: ['phone', 'google'] })))).toEqual({ nutrition: 700 })
  })

  it('takes every merged figure from the one source, also when its entries have no energy', () => {
    const rows = derive([
      entry({ nutrients: { PROTEIN: 20 } }),
      entry({ kcal: 500, nutrients: { PROTEIN: 30, SODIUM: 1 } }, 'phone'),
    ])
    expect(figures(rows)).toEqual({ protein: 20 })
    expect(figures(rows, 'phone')).toEqual({ nutrition: 500, protein: 30, sodium: 1000 })
  })

  it('writes breakfast, lunch, dinner and snacks, and an unknown meal in the total only', () => {
    const meals = [
      ['BREAKFAST', 1], ['LUNCH', 2], ['DINNER', 4], ['SNACK', 8], ['BEFORE_BREAKFAST', 16],
      ['BEFORE_LUNCH', 32], ['BEFORE_DINNER', 64], ['AFTER_DINNER', 128],
      ['ANYTIME', 256], ['constructor', 512], [null, 1024],
    ] as const
    expect(figures(derive(meals.map(([mealType, kcal]) => entry({ mealType, kcal }))))).toEqual({
      nutrition: 2047, nutrition_breakfast: 1, nutrition_lunch: 2, nutrition_dinner: 4, nutrition_snacks: 248,
    })
  })

  it('writes a nutrient only when an entry carries it, in its own unit', () => {
    const rows = derive([
      entry({ nutrients: { SODIUM: 0.6, PROTEIN: 21 } }),
      entry({ nutrients: { PROTEIN: 4.5, VITAMIN_D: 0.000005, SUGAR: 0 } }),
    ])
    expect(figures(rows)).toEqual({ protein: 25.5, sodium: 600, vitamin_d: 5, sugar: 0 })
  })

  it('adds the same entries to the same number in any order, without binary leftovers', () => {
    // Added in this order these are 0.6000000000000001 g, in the other 0.6 g.
    const entries = [0.1, 0.2, 0.3].map((SODIUM) => entry({ nutrients: { SODIUM } }))
    expect(figures(derive(entries))).toEqual({ sodium: 600 })
    expect(figures(derive([...entries].reverse()))).toEqual({ sodium: 600 })
    // Not rounded to what is shown.
    expect(figures(derive([entry({ kcal: 100.25 })]))).toEqual({ nutrition: 100.25 })
  })

  it('writes 0 kcal for a day with only a 0 kcal entry, and no kcal row when no entry has energy', () => {
    expect(figures(derive([entry({ kcal: 0, mealType: 'SNACK' })]))).toEqual({ nutrition: 0, nutrition_snacks: 0 })
    expect(derive([entry({ mealType: 'LUNCH' })])).toEqual([])
  })

  it('can write every food metric and no other', () => {
    const nutrients = Object.fromEntries(NUTRIENTS.map((n) => [n.google, 1]))
    const rows = derive(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'].map((mealType) => entry({ mealType, kcal: 1, nutrients })))
    expect(Object.keys(figures(rows)).sort()).toEqual([...FOOD_METRICS].sort())
  })
})

describe('expandFoodExclusions', () => {
  it('takes all food along with nutrition, and nothing along with one nutrient', () => {
    expect(expandFoodExclusions(new Set(['nutrition', 'steps']))).toEqual(new Set([...FOOD_METRICS, 'steps']))
    expect(expandFoodExclusions(new Set(['sodium']))).toEqual(new Set(['sodium']))
  })
})

describe('deriveDayInto with food', () => {
  let t: TestDatabase
  beforeEach(() => {
    t = createTestDatabase()
    seedPerson(t.db, 'p1')
    for (const id of ['google', 'phone']) {
      t.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'app', createdAtMs: 0 }).run()
    }
  })
  afterEach(() => { t.cleanup() })

  const store = (id: string, o: { attrs: Partial<FoodAttrs>, sourceId?: string, at?: string, localDate?: string }) => {
    const startMs = Date.parse(o.at ?? `${DAY}T18:00:00Z`)
    t.db.insert(sessions).values({
      id, personId: 'p1', sourceId: o.sourceId ?? 'google', kind: 'food', externalId: id,
      startMs, startOffsetMinutes: 0, endMs: startMs + 60_000, endOffsetMinutes: 0,
      localDate: o.localDate ?? DAY, attrs: entry(o.attrs).attrs, rawPayloadId: null,
    }).run()
  }
  const exclude = (scope: OverrideLike['scope'], targetKey: string): OverrideLike =>
    ({ scope, targetKey, action: 'exclude', correctedValue: null })
  const run = (overrides: OverrideLike[] = []) => {
    deriveDayInto(t.db, {
      personId: 'p1', localDate: DAY, birthDate: null, priority: priorityOf(), overrides,
      gapMinutes: DEFAULT_NIGHT_GAP_MINUTES, overlapRatio: DEFAULT_OVERLAP_RATIO, nowMs: 1,
    })
    return t.db.select().from(daily).where(eq(daily.localDate, DAY)).all()
  }
  const drink = () => insertSample(t.db, {
    personId: 'p1', sourceId: 'google', metric: 'hydration', utcMs: Date.parse(`${DAY}T09:00:00Z`), value: 250,
  })

  it('takes one source for the whole day, never a sum', () => {
    store('g', { attrs: { kcal: 700 }, at: `${DAY}T18:00:00Z` })
    store('p', { attrs: { kcal: 700 }, at: `${DAY}T19:00:00Z`, sourceId: 'phone' })
    store('other-day', { attrs: { kcal: 90 }, localDate: '2026-08-19' })
    const rows = run()
    expect(figures(rows)).toEqual({ nutrition: 700 })
    expect(figures(rows, 'phone')).toEqual({ nutrition: 700 })
  })

  it('drops every food figure of a day excluded for nutrition, and leaves hydration', () => {
    store('g', { attrs: { kcal: 700, mealType: 'DINNER', nutrients: { SODIUM: 0.6 } } })
    drink()
    const rows = run([exclude('day_metric', dayMetricTarget({ localDate: DAY, metric: 'nutrition' }))])
    expect(rows.map((r) => [r.metric, r.source]).sort()).toEqual([['hydration', 'google'], ['hydration', 'merged']])
  })

  it('drops only the one nutrient of a day excluded for it', () => {
    store('g', { attrs: { kcal: 700, nutrients: { SODIUM: 0.6, PROTEIN: 20 } } })
    expect(figures(run([exclude('day_metric', dayMetricTarget({ localDate: DAY, metric: 'sodium' }))])))
      .toEqual({ nutrition: 700, protein: 20 })
  })

  it('leaves an excluded entry out, and counts no other source when that was the last', () => {
    store('g1', { attrs: { kcal: 700 } })
    store('g2', { attrs: { kcal: 100 } })
    store('p', { attrs: { kcal: 650 }, sourceId: 'phone' })
    expect(figures(run([exclude('session', sessionTarget('g1'))]))).toEqual({ nutrition: 100 })
    expect(figures(run([exclude('session', sessionTarget('g1')), exclude('session', sessionTarget('g2'))])))
      .toEqual({})
  })

  it('derives a day without food exactly as before', () => {
    drink()
    const row = { personId: 'p1', localDate: DAY, metric: 'hydration', agg: 'sum', value: 250, coverage: 1 / 24, basis: null, derivationVersion: 12, updatedAtMs: 1 }
    expect(run().sort((a, b) => a.source.localeCompare(b.source))).toEqual([
      { ...row, source: 'google', sourceMix: null },
      { ...row, source: 'merged', sourceMix: '[{"source":"google","hours":1}]' },
    ])
  })
})
