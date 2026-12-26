import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, rawPayloads, sessions, sources } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { dayMetricTarget, sampleTarget, sessionTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import type { NutritionDay } from '../src/query/nutritionDay.ts'
import { macroSharesOf } from '../src/query/nutritionPeriod.ts'
import type { NutritionPeriod, NutritionPeriodInput } from '../src/query/nutritionPeriod.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import type { PeriodRange } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { COMPANION_SOURCE, RawArchive } from '../src/store/rawArchive.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'

// Synthetic food only, stored as entries and derived as a sync would.
/** A Thursday, so its week began on 2026-09-14. */
const TODAY = '2026-09-17'
const AUGUST = '2026-08-15'
/** The last finished Monday-to-Sunday week. */
const WEEK = '2026-09-07'

let test: TestDatabase
let queue: DeriveQueue
let store: OverrideStore
let priority: SourcePriorityStore
let next: number
beforeEach(() => {
  next = 0
  test = createTestDatabase()
  for (const personId of ['p1', 'p2']) seedPerson(test.db, personId)
  for (const [id, personId] of [['a', 'p1'], ['b', 'p1'], ['other', 'p2']] as const) {
    test.db.insert(sources).values({ id, personId, externalId: id, displayName: id, kind: 'app', createdAtMs: 0 }).run()
  }
  queue = new DeriveQueue(test.db)
  store = new OverrideStore(test.db, queue)
  priority = new SourcePriorityStore(test.db, queue)
})
afterEach(() => test.cleanup())

interface Food { name?: string | null, kcal?: number | null, meal?: string | null, nutrients?: Record<string, number>, minute?: number }

/** Logs foods on one day, a minute apart unless told otherwise, and returns their ids. */
function eat(localDate: string, foods: Food[], sourceId = 'a', personId = 'p1'): string[] {
  const rows = foods.map((food, i) => {
    const startMs = Date.parse(`${localDate}T08:00:00Z`) + (food.minute ?? i) * 60_000
    const id = `food-${String(next++).padStart(5, '0')}`
    return {
      id, personId, sourceId, kind: 'food' as const, externalId: id, startMs, startOffsetMinutes: 0,
      endMs: startMs + 60_000, endOffsetMinutes: 0, localDate, rawPayloadId: null,
      attrs: JSON.stringify({ name: food.name ?? null, mealType: food.meal ?? null, kcal: food.kcal ?? null, nutrients: food.nutrients ?? {} }),
    }
  })
  test.db.insert(sessions).values(rows).run()
  queue.markDirty({ personId, localDate, nowMs: 1 })
  return rows.map((row) => row.id)
}

/** One entry of `kcal` on every day of a span; a function may leave days out with null. */
function eatDaily(from: string, to: string, kcal: number | ((date: string) => number | null), sourceId = 'a'): void {
  for (const date of datesIn({ from, to })) {
    const value = typeof kcal === 'number' ? kcal : kcal(date)
    if (value !== null) eat(date, [{ kcal: value }], sourceId)
  }
}

function drink(localDate: string, milliliters: number, sourceId = 'a', at = '10:00'): void {
  insertSample(test.db, { personId: 'p1', sourceId, metric: 'hydration', utcMs: Date.parse(`${localDate}T${at}:00Z`), value: milliliters })
  queue.markDirty({ personId: 'p1', localDate, nowMs: 1 })
}

function burn(localDate: string, value: number): void {
  test.db.insert(daily).values({
    personId: 'p1', localDate, metric: 'total_calories', agg: 'sum', source: 'provider', value, coverage: null, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

/** Drains the whole queue: one call takes a batch. */
function derive(): void {
  const deps = { db: test.db, queue, priority, overrides: store, settings: new SettingsStore(test.db), nowMs: 1 }
  while (runDerive(deps).daysDerived > 0);
}
const override = (action: 'exclude' | 'confirm', localDate: string, metric = 'nutrition') =>
  store.put({ personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action, reason: 'test', nowMs: 2 })
/** Throws one food out by itself, and returns the id that undoes it. */
const leaveOut = (sessionId: string): string =>
  store.put({ personId: 'p1', scope: 'session', targetKey: sessionTarget(sessionId), action: 'exclude', reason: 'test', nowMs: 2 })
const leaveOutDrink = (localDate: string, at: string, sourceId = 'a'): string => store.put({
  personId: 'p1', scope: 'sample', action: 'exclude', reason: 'test', nowMs: 2,
  targetKey: sampleTarget({ source: sourceId, metric: 'hydration', utcMs: Date.parse(`${localDate}T${at}:00Z`) }),
})

function read(range: PeriodRange, anchor: string, o: Partial<NutritionPeriodInput> = {}): NutritionPeriod {
  derive()
  return new PersonQuery(test.db, 'p1').nutritionPeriod({ range, anchor, today: TODAY, ...o })
}
function readDay(localDate: string, o: { today?: string, source?: string } = {}): NutritionDay {
  derive()
  return new PersonQuery(test.db, 'p1').nutritionDay({ localDate, today: TODAY, ...o })
}
const nutrient = (page: NutritionPeriod, key: string) => page.nutrients.find((n) => n.key === key)
const stateOn = (page: NutritionPeriod, date: string) => page.log.find((row) => row.localDate === date)

describe('nutritionPeriod: calories', () => {
  it('averages the days that count and names the ones left out', () => {
    eatDaily('2026-06-01', '2026-08-31', (d) => (d === '2026-08-10' || d === '2026-08-20' ? 500 : d === AUGUST ? 2600 : 2000))
    const { period, calories, method } = read('month', AUGUST)
    expect(period).toEqual({ range: 'month', from: '2026-08-01', to: '2026-08-31', today: TODAY, periodDays: 31, daysSoFar: 31, partial: false })
    expect(calories!.figure).toMatchObject({ metric: 'nutrition', unit: 'kcal', direction: 'neutral', days: 29, total: null, weekly: null })
    expect(calories!.figure.value).toBeCloseTo((28 * 2000 + 2600) / 29, 6)
    expect(calories!.loggedDays).toBe(29)
    expect(calories!.partly).toEqual([{ localDate: '2026-08-10', value: 500 }, { localDate: '2026-08-20', value: 500 }])
    expect(calories!.figure.daily.find((p) => p.from === '2026-08-10')).toMatchObject({ value: null, days: 0 })
    expect(calories!.high).toEqual({ localDate: AUGUST, value: 2600, good: false })
    expect(calories!.weeks).toBeNull()
    expect(method).toEqual({ windowDays: 60, minDays: 14, share: 0.5, weekMinDays: 3, weekStripMinDays: 5 })
  })

  it('leaves partly logged days out of the usual as well', () => {
    // The usual's first month is August 2025. Its first days are judged on June and July, which
    // only a read that starts 60 days before the usual does can see.
    eatDaily('2025-06-02', '2026-08-31', (d) => (['2025-08-02', '2025-08-05', '2026-01-10'].includes(d) ? 100 : 2000))
    const { usual, standing, reason } = read('month', AUGUST).calories!.figure
    expect(usual).toMatchObject({ center: 2000, low: 2000, high: 2000, thin: false, periods: 12 })
    expect([standing, reason]).toEqual(['within', null])
  })

  it('counts a day of a period that is still running only once it is over', () => {
    eatDaily('2026-09-14', '2026-09-16', 2000)
    eat(TODAY, [{ kcal: 300 }])
    const { period, calories } = read('week', TODAY)
    expect(period).toMatchObject({ daysSoFar: 3, partial: true })
    expect(calories!.figure).toMatchObject({ value: 2000, days: 3 })
    expect(calories!.figure.daily.map((p) => p.from)).toEqual(['2026-09-14', '2026-09-15', '2026-09-16'])
  })

  it('gives burned only when 70% of the counted days have it', () => {
    eatDaily('2026-08-01', '2026-08-10', 2000)
    for (let day = 1; day <= 6; day += 1) burn(`2026-08-0${day}`, 2300)
    // A day without food is not one of the days compared.
    burn('2026-08-20', 9000)
    expect(read('month', AUGUST).calories!.burned).toBeNull()
    burn('2026-08-07', 3000)
    expect(read('month', AUGUST).calories!.burned).toBeCloseTo((6 * 2300 + 3000) / 7, 6)
  })

  it('bars a week from 3 days and judges it from 5', () => {
    // 2026-08-03 is a Monday; the twelve weeks before the last one are whole.
    eatDaily('2026-04-06', '2026-08-02', 2000)
    eatDaily('2026-08-03', '2026-08-05', 2100)
    eatDaily('2026-08-10', '2026-08-14', 2200)
    eatDaily('2026-08-17', '2026-08-18', 2300)
    eatDaily('2026-08-24', '2026-08-27', 2400)
    const { calories, method } = read('3months', AUGUST)
    const { figure, weeks } = calories!
    const bar = (from: string) => weeks!.find((w) => w.from === from)
    expect(bar('2026-08-03')).toEqual({ from: '2026-08-03', to: '2026-08-09', value: 2100, days: 3 })
    expect(bar('2026-08-10')).toMatchObject({ value: 2200, days: 5 })
    expect(bar('2026-08-17')).toMatchObject({ value: null, days: 2 })
    const judged = (from: string) => figure.weekly!.find((w) => w.from === from)
    expect(judged('2026-08-03')).toMatchObject({ value: null, standing: null })
    expect(judged('2026-08-10')).toMatchObject({ value: 2200, standing: 'above', judged: null })
    // What the page's caption says: one day short is a gap, that many is drawn.
    expect(judged('2026-08-24')).toMatchObject({ value: null, days: method.weekStripMinDays - 1 })
    expect(judged('2026-08-10')!.days).toBe(method.weekStripMinDays)
  })

  it("places last year on this year's dates past 29 February", () => {
    const kcalOf = (d: string) => 2000 + Number(d.slice(8))
    eatDaily('2024-02-20', '2024-03-05', kcalOf)
    const week = read('week', '2025-02-26', { today: '2025-03-20' })
    // Nothing this year, so the hero is left out, and last year with it.
    expect(week.calories).toBeNull()
    eat('2025-02-26', [{ kcal: 2000 }])
    expect(read('week', '2025-02-26', { today: '2025-03-20' }).calories!.lastYear).toEqual([
      ['2025-02-24', 2024], ['2025-02-25', 2025], ['2025-02-26', 2026], ['2025-02-27', 2027], ['2025-02-28', 2028],
      ['2025-03-01', 2001], ['2025-03-02', 2002],
    ].map(([localDate, value]) => ({ localDate, value })))
  })

  it('gives last year a mean per week on three months, over the whole period', () => {
    eatDaily('2025-06-02', '2025-09-30', 1800)
    eatDaily('2026-07-01', '2026-07-05', 2000)
    const { lastYear } = read('3months', TODAY).calories!
    // July opens on a Wednesday. The last weeks lie after today, and last year had them.
    expect(lastYear[0]).toEqual({ localDate: '2026-07-01', value: 1800 })
    expect(lastYear.at(-1)).toEqual({ localDate: '2026-09-28', value: 1800 })
    expect(lastYear.map((w) => w.localDate).slice(1, 3)).toEqual(['2026-07-06', '2026-07-13'])
  })

  it('leaves partly logged days of last year out, and compares with that year when it was logged', () => {
    eatDaily('2025-06-02', '2025-08-31', (d) => (d === '2025-08-10' ? 200 : 1800))
    eatDaily('2026-08-01', '2026-08-31', 2000)
    const { lastYear, yearEarlier } = read('month', AUGUST).calories!
    expect(lastYear).toHaveLength(30)
    expect(lastYear.some((d) => d.localDate === '2026-08-10')).toBe(false)
    expect(yearEarlier).toEqual({ from: '2025-08-01', to: '2025-08-31', value: 1800, delta: 200 })
  })

  it('counts a day of 0 kcal as logged, not as missing', () => {
    eatDaily('2026-08-01', '2026-08-02', (d) => (d === '2026-08-01' ? 0 : 1000))
    const { calories, log } = read('month', AUGUST)
    expect(calories).toMatchObject({ loggedDays: 2, figure: { value: 500 } })
    expect(log.map((row) => row.kcal)).toEqual([1000, 0])
  })
})

describe('nutritionPeriod: meals, nutrients and drinks', () => {
  it('counts a skipped breakfast as 0 on a day with other meals', () => {
    eat('2026-08-01', [{ kcal: 400, meal: 'BREAKFAST' }, { kcal: 800, meal: 'DINNER' }])
    eat('2026-08-02', [{ kcal: 900, meal: 'DINNER' }, { kcal: 100, meal: 'BEFORE_LUNCH' }])
    const { meals } = read('month', AUGUST)
    expect(meals!.meals.map(({ meal, figure }) => [meal, figure.value, figure.days])).toEqual([
      ['breakfast', 200, 2], ['lunch', 0, 2], ['dinner', 850, 2], ['snacks', 50, 2],
    ])
    expect(meals!.unknownKcal).toBeNull()
  })

  it('does not read a meal thrown out for a day as a meal not eaten', () => {
    for (const day of ['2026-08-01', '2026-08-02']) eat(day, [{ kcal: 400, meal: 'BREAKFAST' }, { kcal: 800, meal: 'DINNER' }])
    override('exclude', '2026-08-02', 'nutrition_breakfast')
    const { meals } = read('month', AUGUST)
    expect(meals!.meals[0]!.figure).toMatchObject({ value: 400, days: 1 })
    expect(meals!.meals[2]!.figure).toMatchObject({ value: 800, days: 2 })
    expect(meals!.unknownKcal).toBeNull()
  })

  it('answers the same before and after deriving a day whose only meal was thrown out', () => {
    for (const day of ['2026-08-01', '2026-08-02']) eat(day, [{ kcal: 400, meal: 'BREAKFAST' }, { kcal: 800, meal: 'DINNER' }])
    eat('2026-08-03', [{ kcal: 500, meal: 'BREAKFAST' }])
    eat('2026-07-01', [{ kcal: 500, meal: 'BREAKFAST' }])
    derive()
    for (const day of ['2026-08-03', '2026-07-01']) override('exclude', day, 'nutrition_breakfast')
    const mealsNow = (anchor: string) => new PersonQuery(test.db, 'p1').nutritionPeriod({ range: 'month', anchor, today: TODAY }).meals
    const before = [mealsNow(AUGUST), mealsNow('2026-07-01')]
    derive()
    expect(before).toEqual([mealsNow(AUGUST), mealsNow('2026-07-01')])
    expect(before[0]!.meals.map(({ figure }) => [figure.value, figure.days])).toEqual([[400, 2], [0, 2], [800, 2], [0, 2]])
    expect(before[1]).toBeNull()
  })

  it('keeps an entry without a known meal in the total and in unknownKcal', () => {
    eat('2026-08-01', [{ kcal: 700.1, meal: 'LUNCH' }, { kcal: 300, meal: 'ANYTIME' }])
    eat('2026-08-02', [{ kcal: 500 }])
    const { calories, meals } = read('month', AUGUST)
    expect(calories!.figure.value).toBeCloseTo(750.05, 6)
    // Both rest on the one day that names a meal, so together they are that day's 1000.1 and not the average.
    expect(calories!.loggedDays).toBe(2)
    expect(meals!.meals[1]!.figure).toMatchObject({ value: 700.1, days: 1 })
    expect(meals!.unknownKcal).toBeCloseTo(300, 6)
  })

  it('has no meals when no counted entry names one, and no unknown part from float dust', () => {
    eat('2026-08-01', [{ kcal: 500 }])
    eat('2026-07-01', [{ kcal: 0.1, meal: 'LUNCH' }, { kcal: 0.2, meal: 'DINNER' }, { kcal: 0.7, meal: 'SNACK' }])
    expect(read('month', AUGUST).meals).toBeNull()
    expect(read('month', '2026-07-01').meals!.unknownKcal).toBeNull()
  })

  it('rests protein, carbs and fat on days carrying all three', () => {
    eat('2026-08-01', [{ kcal: 900, nutrients: { PROTEIN: 85, CARBOHYDRATES: 252, TOTAL_FAT: 81 } }])
    eat('2026-08-02', [{ kcal: 900, nutrients: { PROTEIN: 10, CARBOHYDRATES: 10 } }])
    const { macros } = read('month', AUGUST)
    expect(macros!.protein).toMatchObject({ metric: 'protein', value: 85, days: 1 })
    expect(macros!.carbs).toMatchObject({ metric: 'carbohydrates', value: 252, days: 1 })
    expect(macros!.fat).toMatchObject({ metric: 'total_fat', value: 81, days: 1 })
    expect(macros!.shares).toEqual({ protein: 16, carbs: 49, fat: 35 })
    expect(read('month', '2026-07-01').macros).toBeNull()
  })

  it('keeps three measured zeros as zeros', () => {
    eat('2026-08-01', [{ kcal: 0, nutrients: { PROTEIN: 0, CARBOHYDRATES: 0, TOTAL_FAT: 0 } }])
    expect(read('month', AUGUST).macros).toMatchObject({ protein: { value: 0 }, shares: { protein: 0, carbs: 0, fat: 0 } })
  })

  it('says on how many days a nutrient rests', () => {
    eatDaily('2026-06-01', '2026-07-31', 2000)
    eat('2026-08-01', [{ kcal: 2000, nutrients: { DIETARY_FIBER: 30, SODIUM: 2, CAFFEINE: 0.08 } }])
    eat('2026-08-02', [{ kcal: 2000, nutrients: { DIETARY_FIBER: 20, ZINC: 0.01, IRON: 0.01 } }])
    eat('2026-08-03', [{ kcal: 2000 }])
    // Without calories a day cannot look unfinished, so it counts.
    eat('2026-08-04', [{ nutrients: { DIETARY_FIBER: 10 } }])
    // Partly logged and excluded days count for nothing.
    eat('2026-08-05', [{ kcal: 100, nutrients: { DIETARY_FIBER: 1 } }])
    eat('2026-08-06', [{ kcal: 2000, nutrients: { DIETARY_FIBER: 90 } }])
    override('exclude', '2026-08-06')
    const page = read('month', AUGUST)
    expect(page.nutrients.map((n) => n.key)).toEqual(['dietary_fiber', 'salt', 'caffeine_intake', 'iron', 'zinc'])
    expect(nutrient(page, 'dietary_fiber')).toMatchObject({ unit: 'grams', days: 3, ofDays: 4, figure: { value: 20, days: 3 } })
    expect(nutrient(page, 'salt')).toMatchObject({ unit: 'grams', days: 1, ofDays: 4, figure: { metric: 'salt', unit: 'grams', precision: 1, value: 5 } })
    expect(nutrient(page, 'caffeine_intake')).toMatchObject({ unit: 'milligrams', figure: { value: 80 } })
    // No strip is drawn for a nutrient, so its days are listed as unjudged and its weeks not at all.
    const byWeek = nutrient(read('3months', AUGUST), 'dietary_fiber')!.figure
    expect(byWeek).toMatchObject({ weekly: null, counts: { within: 0, above: 0, below: 0, unjudged: 3 } })
  })

  it('rests drinks on finished days with one, whatever the food log looks like', () => {
    eatDaily('2026-06-01', '2026-07-31', 2000)
    eat('2026-08-01', [{ kcal: 100 }])
    drink('2026-08-01', 1500)
    drink('2026-08-02', 2500)
    expect(read('month', AUGUST).drinks).toMatchObject({ figure: { metric: 'hydration', unit: 'milliliters', value: 2000, days: 2 }, weeks: null })
    drink('2026-08-03', 3500)
    expect(read('3months', AUGUST).drinks!.weeks!.find((w) => w.from === '2026-08-03')).toMatchObject({ value: null, days: 1 })
    drink(TODAY, 500)
    expect(read('month', TODAY).drinks).toBeNull()
  })

  it('calls nothing better or worse', () => {
    eatDaily('2025-08-01', '2026-07-31', 2000)
    for (const date of datesIn({ from: '2025-08-01', to: '2026-08-31' })) drink(date, date < '2026-08-01' ? 1500 : 3000)
    eatDaily('2026-08-01', '2026-08-31', 3000)
    const { calories, drinks } = read('month', AUGUST)
    for (const figure of [calories!.figure, drinks!.figure]) {
      expect(figure).toMatchObject({ direction: 'neutral', standing: 'above', judged: null })
      expect(figure.daily.every((p) => p.judged === null)).toBe(true)
    }
  })
})

describe('nutritionPeriod: the food log', () => {
  it('lists today, an excluded day and a confirmed day in the log', () => {
    eatDaily('2026-07-01', '2026-09-13', 2000)
    eat('2026-09-14', [{ kcal: 1200 }, { kcal: 900 }])
    eat('2026-09-15', [{ kcal: 2000 }])
    eat('2026-09-16', [{ kcal: 300 }])
    eat(TODAY, [{ kcal: 250 }])
    const excluded = override('exclude', '2026-09-15')
    const page = read('week', TODAY)
    expect(page.log).toEqual([
      { localDate: TODAY, kcal: 250, entries: 1, state: 'today', overrideId: null },
      { localDate: '2026-09-16', kcal: 300, entries: 1, state: 'partly', overrideId: null },
      { localDate: '2026-09-15', kcal: null, entries: 1, state: 'excluded', overrideId: excluded },
      { localDate: '2026-09-14', kcal: 2100, entries: 2, state: 'logged', overrideId: null },
    ])
    expect(page.calories).toMatchObject({ loggedDays: 1, partly: [{ localDate: '2026-09-16', value: 300 }] })

    const confirmed = override('confirm', '2026-09-16')
    const today = override('confirm', TODAY)
    const after = read('week', TODAY)
    expect(stateOn(after, '2026-09-16')).toMatchObject({ state: 'confirmed', kcal: 300, overrideId: confirmed })
    expect(stateOn(after, TODAY)).toMatchObject({ state: 'today', overrideId: today })
    expect(after.calories).toMatchObject({ loggedDays: 2, partly: [] })
  })

  it('leaves an excluded day out before derivation has caught up', () => {
    eat('2026-08-01', [{ kcal: 1000, meal: 'LUNCH', nutrients: { SUGAR: 10 } }])
    eat('2026-08-02', [{ kcal: 2000, meal: 'LUNCH', nutrients: { SUGAR: 20 } }])
    derive()
    override('exclude', '2026-08-02')
    const page = new PersonQuery(test.db, 'p1').nutritionPeriod({ range: 'month', anchor: AUGUST, today: TODAY })
    expect(page.calories).toMatchObject({ loggedDays: 1, figure: { value: 1000 } })
    expect(page.meals!.meals[1]!.figure.value).toBe(1000)
    expect(nutrient(page, 'sugar')).toMatchObject({ days: 1, ofDays: 1 })
    expect(stateOn(page, '2026-08-02')).toMatchObject({ state: 'excluded', kcal: null })
  })

  it('does not count an entry that was thrown out by itself', () => {
    const [, thrown] = eat('2026-08-01', [{ kcal: 700 }, { kcal: 9000 }])
    const [only] = eat('2026-08-02', [{ kcal: 400 }])
    const ids = [thrown!, only!].map(leaveOut)
    const page = read('month', AUGUST)
    // The day with nothing left stays listed, or its food could not be put back.
    expect(page.log).toEqual([
      { localDate: '2026-08-02', kcal: null, entries: 0, state: 'excluded', overrideId: null },
      { localDate: '2026-08-01', kcal: 700, entries: 1, state: 'logged', overrideId: null },
    ])
    expect(page.lastLogged).toBe('2026-08-01')
    expect(page.calories).toMatchObject({ loggedDays: 1, figure: { value: 700 } })
    for (const id of ids) store.remove({ personId: 'p1', id, nowMs: 3 })
    expect(read('month', AUGUST).log.map((row) => [row.kcal, row.entries, row.state])).toEqual([[400, 1, 'logged'], [9700, 2, 'logged']])
  })

  it("does not count another source's copy in the place of an entry thrown out by itself", () => {
    const [only] = eat('2026-08-01', [{ kcal: 410 }])
    eat('2026-08-01', [{ kcal: 400 }], 'b')
    leaveOut(only!)
    expect(read('month', AUGUST).log).toEqual([{ localDate: '2026-08-01', kcal: null, entries: 0, state: 'excluded', overrideId: null }])
    expect(readDay('2026-08-01')).toMatchObject({ state: 'excluded', kcal: null })
    // The source by itself still has what it logged.
    expect(read('month', AUGUST, { source: 'b' }).log).toMatchObject([{ kcal: 400, entries: 1, state: 'logged' }])
  })

  it('names the days whose drinks were all thrown out one by one', () => {
    drink('2026-08-01', 1000)
    drink('2026-08-02', 200, 'a', '08:00')
    drink('2026-08-02', 300, 'a', '12:00')
    drink('2026-08-03', 500)
    leaveOutDrink('2026-08-02', '08:00')
    expect(read('month', AUGUST).drinks).toMatchObject({ figure: { days: 3 }, excludedDays: [] })
    leaveOutDrink('2026-08-02', '12:00')
    // A whole day thrown out has an override of its own to say so.
    override('exclude', '2026-08-03', 'hydration')
    leaveOutDrink('2026-08-03', '10:00')
    expect(read('month', AUGUST).drinks).toMatchObject({ figure: { days: 1, value: 1000 }, excludedDays: ['2026-08-02'] })
    expect(read('month', AUGUST, { source: 'a' }).drinks!.excludedDays).toEqual(['2026-08-02'])
  })

  it('keeps the drinks without a figure while there is one to put back, but not for today alone', () => {
    drink('2026-08-02', 200)
    drink(TODAY, 300)
    leaveOutDrink(TODAY, '10:00')
    leaveOutDrink('2026-08-02', '10:00')
    expect(read('month', AUGUST).drinks).toMatchObject({ figure: { value: null, days: 0 }, excludedDays: ['2026-08-02'] })
    expect(read('month', TODAY).drinks).toBeNull()
  })

  it('tells what was drunk today beside the figures, and no more once all of it is thrown out', () => {
    expect(read('month', TODAY).drinksToday).toBeNull()
    drink(TODAY, 300, 'a', '08:00')
    drink(TODAY, 200, 'a', '10:00')
    const today = (o = {}) => read('month', TODAY, o).drinksToday
    expect(read('month', TODAY)).toMatchObject({ drinks: null, drinksToday: { milliliters: 500 } })
    expect(read('year', TODAY).drinksToday).toEqual({ milliliters: 500 })
    // Not in a period without today, nor for a source without a drink today.
    expect(read('month', '2026-06-01').drinksToday).toBeNull()
    drink('2026-08-01', 100, 'b')
    expect([today({ source: 'a' }), today({ source: 'b' })]).toEqual([{ milliliters: 500 }, null])
    leaveOutDrink(TODAY, '08:00')
    expect(today()).toEqual({ milliliters: 200 })
    leaveOutDrink(TODAY, '10:00')
    expect(today()).toEqual({ milliliters: null })
  })

  it('has no amount for a today whose drinks are excluded as a whole', () => {
    drink(TODAY, 300)
    override('exclude', TODAY, 'hydration')
    expect(read('month', TODAY).drinksToday).toEqual({ milliliters: null })
  })

  it('follows a chosen source', () => {
    eatDaily('2026-08-01', '2026-08-03', 2000)
    eat('2026-08-03', [{ kcal: 700 }, { kcal: 800 }], 'b')
    eat('2026-08-04', [{ kcal: 1000 }], 'b')
    drink('2026-08-01', 1000)
    const merged = read('month', AUGUST)
    // 'a' ranks first, so on the 3rd only its entry counts; the 4th has 'b' alone.
    expect(merged.log.map((row) => [row.localDate, row.kcal, row.entries])).toEqual([
      ['2026-08-04', 1000, 1], ['2026-08-03', 2000, 1], ['2026-08-02', 2000, 1], ['2026-08-01', 2000, 1],
    ])
    const own = read('month', AUGUST, { source: 'b' })
    expect(own.log.map((row) => [row.localDate, row.kcal, row.entries])).toEqual([['2026-08-04', 1000, 1], ['2026-08-03', 1500, 2]])
    expect(own.calories).toMatchObject({ loggedDays: 2, figure: { value: 1250 } })
    expect(own.drinks).toBeNull()
    expect(own.lastLogged).toBe('2026-08-04')
    expect(read('month', AUGUST, { source: 'a' }).lastLogged).toBe('2026-08-03')

    priority.put({ personId: 'p1', metric: 'nutrition', sourceIds: ['b', 'a'], nowMs: 3 })
    expect(stateOn(read('month', AUGUST), '2026-08-03')).toMatchObject({ kcal: 1500, entries: 2 })
  })

  it('refuses an unknown source, a day range and a period not yet started', () => {
    expect(() => read('month', AUGUST, { source: 'nope' })).toThrow(ConfigError)
    expect(() => read('month', AUGUST, { source: 'other' })).toThrow(ConfigError)
    expect(() => read('day' as PeriodRange, AUGUST)).toThrow(ConfigError)
    expect(() => read('week', '2026-09-21')).toThrow(ConfigError)
  })
})

// One test for each row of the design's States table.
describe('nutritionPeriod: the states of the page', () => {
  it('answers nothing at all for somebody who never logged', () => {
    eat('2026-08-01', [{ kcal: 999, name: 'not theirs' }], 'other', 'p2')
    expect(read('month', AUGUST)).toMatchObject({
      calories: null, macros: null, meals: null, drinks: null, nutrients: [], log: [], lastLogged: null,
    })
  })

  it('answers an empty period with the last logged day', () => {
    eat('2026-06-10', [{ kcal: 2000 }])
    expect(read('month', AUGUST)).toMatchObject({ calories: null, drinks: null, log: [], lastLogged: '2026-06-10' })
    drink('2026-06-12', 500)
    expect(read('month', AUGUST).lastLogged).toBe('2026-06-12')
    // The last one of all, also when it comes after the period asked for.
    eat('2026-09-02', [{ kcal: 2000 }])
    expect(read('month', AUGUST).lastLogged).toBe('2026-09-02')
  })

  it('tells only today logged from nothing logged', () => {
    eat(TODAY, [{ kcal: 400, meal: 'BREAKFAST', nutrients: { SUGAR: 5 } }])
    const page = read('week', TODAY)
    expect(page.calories).toMatchObject({
      loggedDays: 0, partly: [], high: null, burned: null, figure: { value: null, days: 0, reason: 'no-data' },
    })
    expect(page).toMatchObject({ meals: null, macros: null, nutrients: [], lastLogged: TODAY })
    expect(page.log).toEqual([{ localDate: TODAY, kcal: 400, entries: 1, state: 'today', overrideId: null }])
  })

  it('has no drinks figure and no log for only a drink today, which is the last logged day', () => {
    drink(TODAY, 300)
    expect(read('week', TODAY)).toMatchObject({ calories: null, drinks: null, log: [], lastLogged: TODAY })
  })

  it('answers on the first day of a period, before any of its days is over', () => {
    eat('2026-09-14', [{ kcal: 400 }])
    const page = read('week', '2026-09-14', { today: '2026-09-14' })
    expect(page.period).toMatchObject({ daysSoFar: 0, partial: true })
    expect(page.calories!.figure).toMatchObject({ value: null, daily: [] })
    expect(page.log).toHaveLength(1)
  })

  it('has the days but no figure when every day looks partly logged', () => {
    eatDaily('2026-07-01', '2026-09-06', 2000)
    eatDaily(WEEK, '2026-09-13', 300)
    const page = read('week', WEEK)
    expect(page.calories).toMatchObject({ loggedDays: 0, figure: { value: null, reason: 'no-data' } })
    expect(page.calories!.partly).toHaveLength(7)
    expect(page.log.every((row) => row.state === 'partly')).toBe(true)
    expect(page.meals).toBeNull()
  })

  it('gives a figure without a usual while there are too few earlier periods', () => {
    eatDaily('2026-07-01', '2026-08-31', 2000)
    expect(read('month', AUGUST).calories!.figure).toMatchObject({ value: 2000, standing: null, reason: 'thin-usual' })
  })

  it('leaves the calories out and keeps the rest for entries without calories', () => {
    eat('2026-08-01', [{ nutrients: { SUGAR: 12 } }, {}])
    const page = read('month', AUGUST)
    expect(page).toMatchObject({ calories: null, meals: null })
    expect(nutrient(page, 'sugar')).toMatchObject({ days: 1, ofDays: 1 })
    expect(page.log).toEqual([{ localDate: '2026-08-01', kcal: null, entries: 2, state: 'logged', overrideId: null }])
  })

  it('keeps drinks when there is no food, and food when there are no drinks', () => {
    drink('2026-08-01', 1500)
    eat('2026-07-01', [{ kcal: 2000 }])
    expect(read('month', AUGUST)).toMatchObject({ calories: null, log: [], drinks: { figure: { value: 1500 } }, lastLogged: '2026-08-01' })
    expect(read('month', '2026-07-01')).toMatchObject({ calories: { figure: { value: 2000 } }, drinks: null })
  })
})

describe('nutritionDay', () => {
  it('lists the foods by meal in the order they were logged', () => {
    eat('2026-08-01', [
      { name: 'Coffee', kcal: 0, meal: 'BREAKFAST', minute: 5 }, { name: 'Bread', kcal: 200, meal: 'BREAKFAST', minute: 1 },
      { name: 'Something', kcal: 50, minute: 0 }, { name: null, meal: 'SNACK', minute: 300 },
      { name: 'Soup', kcal: 300.5, meal: 'DINNER', minute: 600 }, { name: 'Odd', kcal: 1, meal: 'constructor', minute: 700 },
    ])
    drink('2026-08-01', 1250)
    const food = (n: number, name: string | null, kcal: number | null) => ({ id: `food-0000${n}`, name, kcal, excludedBy: null })
    expect(readDay('2026-08-01')).toEqual({
      localDate: '2026-08-01', state: 'logged', kcal: 551.5, overrideId: null, drinksMilliliters: 1250, macros: null, standing: null, usual: null,
      meals: [
        { meal: 'breakfast', kcal: 200, foods: [food(1, 'Bread', 200), food(0, 'Coffee', 0)] },
        { meal: 'dinner', kcal: 300.5, foods: [food(4, 'Soup', 300.5)] },
        { meal: 'snacks', kcal: null, foods: [food(3, null, null)] },
        { meal: null, kcal: 51, foods: [food(2, 'Something', 50), food(5, 'Odd', 1)] },
      ],
      drinks: [{ sourceId: 'a', utcMs: Date.parse('2026-08-01T10:00:00Z'), tzOffsetMinutes: 0, milliliters: 1250, excludedBy: null }],
    })
  })

  it('keeps a food thrown out by itself in its place, out of its meal and the day, until it is put back', () => {
    const [bread, , soup] = eat('2026-08-01', [
      { name: 'Bread', kcal: 200, meal: 'LUNCH' }, { name: 'Milk', kcal: 100, meal: 'LUNCH' }, { name: 'Soup', kcal: 300, meal: 'DINNER' },
    ])
    const before = readDay('2026-08-01')
    const ids = [leaveOut(bread!), leaveOut(soup!)]
    const day = readDay('2026-08-01')
    expect(day).toMatchObject({ state: 'logged', kcal: 100 })
    expect(day.meals).toMatchObject([
      { meal: 'lunch', kcal: 100, foods: [{ name: 'Bread', kcal: 200, excludedBy: ids[0] }, { name: 'Milk', kcal: 100, excludedBy: null }] },
      { meal: 'dinner', kcal: null, foods: [{ name: 'Soup', kcal: 300, excludedBy: ids[1] }] },
    ])
    for (const id of ids) store.remove({ personId: 'p1', id, nowMs: 3 })
    expect(readDay('2026-08-01')).toEqual(before)
  })

  it('gives no id for a food its sender did not name, whose place another can take', () => {
    const [id, named] = eat('2026-08-01', [{ name: 'Bread', kcal: 200 }, { name: 'Milk', kcal: 100 }])
    test.db.update(sessions).set({ externalId: 'nutrition-log:1786000000000:0' }).where(eq(sessions.id, id!)).run()
    expect(readDay('2026-08-01').meals[0]!.foods.map((food) => food.id)).toEqual([null, named])
  })

  it("lists each drink that counts with its time, and does not fill a thrown out one's hour from another source", () => {
    drink('2026-08-01', 330, 'a', '12:00')
    drink('2026-08-01', 200, 'a', '08:15')
    drink('2026-08-01', 300, 'b', '12:10')
    drink('2026-08-01', 150, 'b', '18:00')
    const drinksOf = (source?: string) => readDay('2026-08-01', { source }).drinks.map((d) => [d.sourceId, d.milliliters, d.excludedBy])
    expect(drinksOf()).toEqual([['a', 200, null], ['a', 330, null], ['b', 150, null]])
    expect(drinksOf('b')).toEqual([['b', 300, null], ['b', 150, null]])
    expect(readDay('2026-08-01').drinksMilliliters).toBe(680)
    const id = leaveOutDrink('2026-08-01', '12:00')
    expect(readDay('2026-08-01').drinksMilliliters).toBe(350)
    expect(drinksOf()).toEqual([['a', 200, null], ['a', 330, id], ['b', 150, null]])
    expect(readDay('2026-08-01', { source: 'b' }).drinksMilliliters).toBe(450)
    store.remove({ personId: 'p1', id, nowMs: 3 })
    expect(readDay('2026-08-01').drinksMilliliters).toBe(680)
  })

  it("agrees with the period's log row in every state and for every source", () => {
    eatDaily('2026-07-01', '2026-09-13', 2000)
    eat('2026-09-14', [{ kcal: 2000 }])
    eat('2026-09-15', [{ kcal: 300 }])
    eat('2026-09-16', [{ kcal: 300 }])
    eat(TODAY, [{ kcal: 250 }])
    eat('2026-09-14', [{ kcal: 1 }, { kcal: 2 }], 'b')
    override('exclude', '2026-09-14')
    override('confirm', '2026-09-16')
    for (const source of [undefined, 'a', 'b']) {
      const { log } = read('week', TODAY, { source })
      expect(log.length).toBeGreaterThan(0)
      for (const { entries, ...row } of log) {
        const { meals, drinksMilliliters: _total, drinks: _drinks, macros: _macros, standing: _standing, usual: _usual, ...day } = readDay(row.localDate, { source })
        expect(day).toEqual(row)
        expect(meals.flatMap((m) => m.foods)).toHaveLength(entries)
      }
    }
    expect(readDay('2026-09-14').meals[0]!.foods).toHaveLength(1)
  })

  it('has no state without entries, and keeps the drinks', () => {
    drink('2026-08-01', 700)
    expect(readDay('2026-08-01')).toEqual({
      localDate: '2026-08-01', state: null, kcal: null, overrideId: null, meals: [], drinksMilliliters: 700,
      drinks: [expect.objectContaining({ milliliters: 700 })], macros: null, standing: null, usual: null,
    })
    expect(readDay('2026-08-02').drinksMilliliters).toBeNull()
  })

  it('gives the macros with their shares only on a day that carries all three', () => {
    eat('2026-08-01', [
      { kcal: 400, nutrients: { PROTEIN: 20, CARBOHYDRATES: 50, TOTAL_FAT: 10 } }, { kcal: 300, nutrients: { PROTEIN: 11, CARBOHYDRATES: 30, TOTAL_FAT: 9 } },
    ])
    eat('2026-08-02', [{ kcal: 400, nutrients: { PROTEIN: 20, CARBOHYDRATES: 50 } }])
    const { macros } = readDay('2026-08-01')
    expect(macros).toEqual({ protein: 31, carbs: 80, fat: 19, shares: macroSharesOf(31, 80, 19) })
    expect(macros!.shares.protein + macros!.shares.carbs + macros!.shares.fat).toBe(100)
    expect(readDay('2026-08-02').macros).toBeNull()
    expect(readDay('2026-08-03').macros).toBeNull()
    override('exclude', '2026-08-01')
    expect(readDay('2026-08-01').macros).toBeNull()
  })

  it('judges a day as the period judges it, and never today, a partly logged or an excluded one', () => {
    eatDaily('2026-07-01', '2026-09-13', (date) => [2000, 1900, 2100][Number(date.slice(8)) % 3]!)
    eat('2026-09-14', [{ kcal: 3000 }])
    eat('2026-09-15', [{ kcal: 300 }])
    eat('2026-09-16', [{ kcal: 2900 }])
    eat(TODAY, [{ kcal: 2900 }])
    override('exclude', '2026-09-16')
    const daily = read('month', TODAY).calories!.figure.daily
    const pointOn = (date: string) => daily.find((point) => point.from === date)!
    for (const date of ['2026-09-12', '2026-09-14']) {
      const day = readDay(date)
      expect([day.standing, day.usual], date).toEqual([pointOn(date).standing, pointOn(date).band])
    }
    expect(readDay('2026-09-12').standing).toBe('within')
    expect(readDay('2026-09-14').standing).toBe('above')
    expect(readDay('2026-09-15')).toMatchObject({ state: 'partly', standing: null })
    expect(readDay('2026-09-16')).toMatchObject({ state: 'excluded', standing: null })
    expect(readDay(TODAY)).toMatchObject({ state: 'today', standing: null })
  })

  it('refuses a date after today, a malformed one and an unknown source', () => {
    expect(readDay(TODAY).state).toBeNull()
    expect(() => readDay(shiftLocalDate(TODAY, 1))).toThrow(ConfigError)
    expect(() => readDay('2026-02-30')).toThrow(ConfigError)
    expect(() => readDay('2026-08-01', { source: 'other' })).toThrow(ConfigError)
  })
})

describe('storedIntake', () => {
  const stored = () => new PersonQuery(test.db, 'p1').storedIntake()
  const none = { hasData: false, fromPhone: false }

  it('has no food or drink without a stored row, whatever another person has', () => {
    eat('2026-08-01', [{ kcal: 1 }], 'other', 'p2')
    // Under p1's own source id, so that only the person on the entry tells them apart.
    eat('2026-08-02', [{ kcal: 1 }], 'a', 'p2')
    expect(stored()).toEqual({ 'nutrition-log': none, 'hydration-log': none })
  })

  it('counts a food of an excluded day, and tells what the phone sent from what Google did', () => {
    eat('2026-08-01', [{ kcal: 1 }])
    override('exclude', '2026-08-01')
    drink('2026-08-01', 200, 'b')
    expect(stored()).toEqual({ 'nutrition-log': { hasData: true, fromPhone: false }, 'hydration-log': { hasData: true, fromPhone: false } })
    const upload = (dataType: string, dataSource: string) => new RawArchive(test.db).put({
      personId: 'p1', dataType, requestParams: { source: COMPANION_SOURCE, dataType, dataSource },
      windowStartMs: 0, windowEndMs: 1, fetchedAtMs: 1, httpStatus: 200, body: `{"${dataType}":"${dataSource}"}`,
    })
    // An upload of another type, or whose rows are gone again, says nothing about the food.
    upload('steps', 'a')
    upload('nutrition-log', 'b')
    expect(stored()['nutrition-log'].fromPhone).toBe(false)
    upload('nutrition-log', 'a')
    expect(stored()).toEqual({ 'nutrition-log': { hasData: true, fromPhone: true }, 'hydration-log': { hasData: true, fromPhone: false } })
    expect(test.db.select().from(rawPayloads).all()).toHaveLength(3)
  })

  it('answers past an archived row whose params are not JSON', () => {
    eat('2026-08-01', [{ kcal: 1 }])
    test.db.insert(rawPayloads).values({
      id: 'broken', personId: 'p1', dataType: 'nutrition-log', requestParams: 'not json at all', windowStartMs: 1, windowEndMs: 2,
      fetchedAtMs: 1, httpStatus: 200, bodyGzip: Buffer.from('{}'), bodyHash: 'h-broken', bodyBytes: 2,
    }).run()
    expect(stored()['nutrition-log']).toEqual({ hasData: true, fromPhone: false })
  })
})
