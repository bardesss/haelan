import { afterEach, describe, expect, it } from 'vitest'
import { DERIVATION_VERSION, dayMetricTarget, highOf, insertSample, runDerive, sampleTarget, schema, sessionTarget, shiftLocalDate } from '@haelan/core'
import type { NutritionDay, NutritionPeriod, PeriodFigure, PeriodStripPoint } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'
import { roundNutritionDay, roundNutritionPeriod, trimNutritionPeriod } from '../src/routes/v1/nutrition.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// 12:00 in Europe/Amsterdam, a Thursday, so p1's today is 2026-09-10.
const NOW_MS = Date.parse('2026-09-10T10:00:00Z')
const TODAY = '2026-09-10'
/** A finished Monday-to-Sunday week. */
const WEEK = '2026-08-31'
const PERIOD = `/nutrition/period?range=week&anchor=${WEEK}`

const get = (h: Harness, token: string, path: string, headers: Record<string, string> = {}) =>
  h.app.inject({ method: 'GET', url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}`, ...headers } })

async function started(): Promise<{ h: Harness, token: string }> {
  harness = await withServer()
  harness.clock.nowMs = NOW_MS
  // Signing in is what creates p1.
  const token = await harness.signIn()
  for (const id of ['a', 'b']) {
    harness.app.haelan.instance.db.insert(schema.sources).values({
      id, personId: 'p1', externalId: id, displayName: id, kind: 'app', createdAtMs: 0,
    }).run()
  }
  return { h: harness, token }
}

interface Food { name?: string, kcal?: number, meal?: string, nutrients?: Record<string, number> }
let next = 0
function eat(h: Harness, localDate: string, foods: Food[], sourceId = 'a'): void {
  const { db, deriveQueue } = h.app.haelan.instance
  foods.forEach((food, i) => {
    const id = `food-${String(next++).padStart(5, '0')}`
    const startMs = Date.parse(`${localDate}T08:00:00Z`) + i * 60_000
    db.insert(schema.sessions).values({
      id, personId: 'p1', sourceId, kind: 'food', externalId: id, startMs, startOffsetMinutes: 120,
      endMs: startMs + 60_000, endOffsetMinutes: 120, localDate, rawPayloadId: null,
      attrs: JSON.stringify({ name: food.name ?? null, mealType: food.meal ?? null, kcal: food.kcal ?? null, nutrients: food.nutrients ?? {} }),
    }).run()
  })
  deriveQueue.markDirty({ personId: 'p1', localDate, nowMs: 1 })
}
function drink(h: Harness, localDate: string, value: number): void {
  const { db, deriveQueue } = h.app.haelan.instance
  insertSample(db, { personId: 'p1', sourceId: 'a', metric: 'hydration', utcMs: Date.parse(`${localDate}T10:00:00Z`), tzOffsetMinutes: 120, value })
  deriveQueue.markDirty({ personId: 'p1', localDate, nowMs: 1 })
}
function derive(h: Harness): void {
  const { db, deriveQueue, overrides, settings, sourcePriority } = h.app.haelan.instance
  // One call takes a batch.
  while (runDerive({ db, queue: deriveQueue, priority: sourcePriority, overrides, settings, nowMs: 1 }).daysDerived > 0);
}

const band = (center: number, low: number, high: number) => ({ center, low, high, thin: false })
const WINDOW = { unit: 'week' as const, count: 12, from: '2026-06-08', to: '2026-08-30' }
const point = (from: string, value: number | null, over: Partial<PeriodStripPoint> = {}): PeriodStripPoint =>
  ({ from, to: from, value, band: null, standing: null, judged: null, days: value === null ? 0 : 1, ...over })
function figure(over: Partial<PeriodFigure> = {}): PeriodFigure {
  return {
    metric: 'nutrition', unit: 'kcal', precision: 0, direction: 'neutral', per: 'day', value: 2084.4, total: null, days: 7,
    usual: { ...band(2060, 2036, 2083.9), window: WINDOW, periods: 12 }, usualTotal: null, totalStanding: null, totalJudged: null,
    standing: 'above', judged: null, reason: null, counts: { within: 0, above: 0, below: 0, unjudged: 0 },
    daily: [point('2026-08-31', 2496, { band: band(2000, 1900, 2495.6), standing: 'above' }), point('2026-09-01', 2504)],
    weekly: null, ...over,
  }
}
function period(over: Partial<NutritionPeriod> = {}): NutritionPeriod {
  return {
    period: { range: 'week', from: '2026-08-31', to: '2026-09-06', today: TODAY, periodDays: 7, daysSoFar: 7, partial: false },
    calories: null, macros: null, meals: null, drinks: null, nutrients: [], log: [], drinksToday: null, lastLogged: null,
    method: { windowDays: 60, minDays: 14, share: 0.5, weekMinDays: 3, weekStripMinDays: 5 }, ...over,
  }
}

describe('roundNutritionPeriod', () => {
  it('sends calories to 10 kcal with the standing, the counts, the high and the change taken again', () => {
    const { calories } = roundNutritionPeriod(period({
      calories: {
        figure: figure(), partly: [{ localDate: '2026-09-02', value: 304.9 }], loggedDays: 7,
        weeks: [{ from: '2026-08-31', to: '2026-09-06', value: 2085, days: 7 }, { from: '2026-09-07', to: '2026-09-13', value: null, days: 1 }],
        high: { localDate: '2026-09-01', value: 2504, good: false }, burned: 2376.2,
        yearEarlier: { from: '2025-08-31', to: '2025-09-06', value: 1994.9, delta: 89.5 },
        lastYear: [{ localDate: '2026-08-31', value: 1996 }],
      },
    }))
    // 2084 lies above 2083.9; on the wire both are 2080.
    expect(calories!.figure).toMatchObject({
      value: 2080, usual: { center: 2060, low: 2040, high: 2080 }, standing: 'within', judged: null,
      counts: { within: 1, above: 0, below: 0, unjudged: 1 },
    })
    expect(calories!.figure.daily.map((p) => [p.value, p.band?.high ?? null, p.standing])).toEqual([[2500, 2500, 'within'], [2500, null, null]])
    // Both days are 2,500 as printed, so the first one is named.
    expect(calories!.high).toEqual(highOf(calories!.figure.daily))
    expect(calories!.high!.localDate).toBe('2026-08-31')
    expect(calories).toMatchObject({
      partly: [{ value: 300 }], weeks: [{ value: 2090 }, { value: null }], burned: 2380,
      yearEarlier: { value: 1990, delta: 90 }, lastYear: [{ value: 2000 }],
    })
  })

  it('rounds weekly points and their bands to the same 10 kcal', () => {
    const weekly = [point('2026-08-31', 2104.9, { band: band(2000, 1900, 2104), standing: 'above' })]
    const { calories } = roundNutritionPeriod(period({
      calories: {
        figure: figure({ weekly }), partly: [], loggedDays: 7, weeks: null, high: null, burned: null,
        yearEarlier: { from: '', to: '', value: null, delta: null }, lastYear: [],
      },
    }))
    expect(calories!.figure.weekly).toMatchObject([{ value: 2100, band: { high: 2100 }, standing: 'within' }])
    expect(calories).toMatchObject({ burned: null, yearEarlier: { value: null, delta: null } })
  })

  it('sends meals and the log to 10 kcal, and no unknown part that rounds to nothing', () => {
    const page = (unknownKcal: number | null) => roundNutritionPeriod(period({
      meals: { meals: [{ meal: 'lunch', figure: figure({ value: 706 }) }], unknownKcal },
      log: [
        { localDate: '2026-09-01', kcal: 2504, entries: 3, state: 'logged', overrideId: null },
        { localDate: '2026-08-31', kcal: null, entries: 1, state: 'excluded', overrideId: 'x' },
      ],
    }))
    expect(page(46).meals).toMatchObject({ meals: [{ figure: { value: 710 } }], unknownKcal: 50 })
    expect(page(4.9).meals!.unknownKcal).toBeNull()
    expect(page(null).meals!.unknownKcal).toBeNull()
    expect(page(46).log.map((row) => row.kcal)).toEqual([2500, null])
  })

  it("sends today's drinks to 100 ml", () => {
    expect(roundNutritionPeriod(period({ drinksToday: { milliliters: 1249 } })).drinksToday).toEqual({ milliliters: 1200 })
    expect(roundNutritionPeriod(period({ drinksToday: { milliliters: null } })).drinksToday).toEqual({ milliliters: null })
    expect(roundNutritionPeriod(period({})).drinksToday).toBeNull()
  })

  it('sends drinks to 100 ml', () => {
    const { drinks } = roundNutritionPeriod(period({
      drinks: {
        figure: figure({ metric: 'hydration', unit: 'milliliters', value: 1851, usual: { ...band(1700, 1600, 1849), window: WINDOW, periods: 12 } }),
        weeks: [{ from: '2026-08-31', to: '2026-09-06', value: 1949, days: 7 }], excludedDays: ['2026-09-01'],
      },
    }))
    expect(drinks).toMatchObject({ figure: { value: 1900, usual: { high: 1800 }, standing: 'above' }, weeks: [{ value: 1900 }] })
  })

  it('takes the shares again from the grams it sends', () => {
    const grams = (value: number) => figure({ unit: 'grams', value })
    const { macros } = roundNutritionPeriod(period({
      macros: { protein: grams(1.4), carbs: grams(1.4), fat: grams(0.6), shares: { protein: 34, carbs: 33, fat: 33 } },
    }))
    expect([macros!.protein.value, macros!.carbs.value, macros!.fat.value]).toEqual([1, 1, 1])
    expect(macros!.shares).toEqual({ protein: 24, carbs: 23, fat: 53 })
    const none = roundNutritionPeriod(period({
      macros: { protein: grams(0.1), carbs: grams(0.1), fat: grams(0.1), shares: { protein: 24, carbs: 23, fat: 53 } },
    }))
    expect(none.macros!.shares).toEqual({ protein: 0, carbs: 0, fat: 0 })
  })
})

describe('trimNutritionPeriod', () => {
  const strips = () => figure({ weekly: [point('2026-08-31', 1)] })
  const full = () => period({
    calories: {
      figure: strips(), partly: [], loggedDays: 7, weeks: [], high: null, burned: null,
      yearEarlier: { from: '', to: '', value: null, delta: null }, lastYear: [],
    },
    macros: { protein: strips(), carbs: strips(), fat: strips(), shares: { protein: 1, carbs: 1, fat: 98 } },
    meals: { meals: [{ meal: 'lunch', figure: strips() }], unknownKcal: null },
    drinks: { figure: strips(), weeks: [], excludedDays: [] },
    nutrients: [{ key: 'sugar', unit: 'grams', figure: strips(), days: 1, ofDays: 1 }],
  })
  const lengths = (p: NutritionPeriod) => ({
    calories: p.calories!.figure.daily.length, macros: p.macros!.fat.daily.length, meals: p.meals!.meals[0]!.figure.daily.length,
    drinks: p.drinks!.figure.daily.length, nutrients: p.nutrients[0]!.figure.daily.length,
  })

  it('keeps the calorie days on every range and drops every nutrient strip', () => {
    for (const range of ['month', '30days'] as const) {
      expect(lengths(trimNutritionPeriod(full(), range))).toEqual({ calories: 2, macros: 2, meals: 2, drinks: 2, nutrients: 0 })
    }
    for (const range of ['3months', 'year', '90days', '12months'] as const) {
      const trimmed = trimNutritionPeriod(full(), range)
      expect(lengths(trimmed)).toEqual({ calories: 2, macros: 0, meals: 0, drinks: 0, nutrients: 0 })
      expect(trimmed.macros!.fat.weekly).toHaveLength(1)
      expect(trimmed.nutrients[0]!.figure.weekly).toBeNull()
    }
  })
})

describe('roundNutritionDay', () => {
  it("sends foods and meals to 1 kcal, the day to the log row's 10 and drinks to 100 ml", () => {
    const day: NutritionDay = {
      localDate: WEEK, state: 'logged', kcal: 1234.6, overrideId: null, drinksMilliliters: 1249, usual: null, standing: null, macros: null,
      meals: [{ meal: 'lunch', kcal: 1234.6, foods: [
        { id: 's1', name: 'Soup', kcal: 1234.4, excludedBy: 'o1' }, { id: null, name: null, kcal: null, excludedBy: null },
      ] }, { meal: null, kcal: null, foods: [] }],
      drinks: [{ sourceId: 'a', utcMs: 1, tzOffsetMinutes: 0, milliliters: 236.6, excludedBy: null }],
    }
    expect(roundNutritionDay(day)).toEqual({
      ...day, kcal: 1230, drinksMilliliters: 1200,
      meals: [{ meal: 'lunch', kcal: 1235, foods: [
        { id: 's1', name: 'Soup', kcal: 1234, excludedBy: 'o1' }, { id: null, name: null, kcal: null, excludedBy: null },
      ] }, { meal: null, kcal: null, foods: [] }],
      drinks: [{ sourceId: 'a', utcMs: 1, tzOffsetMinutes: 0, milliliters: 237, excludedBy: null }],
    })
    expect(roundNutritionDay({ ...day, kcal: null, drinksMilliliters: null })).toMatchObject({ kcal: null, drinksMilliliters: null })

    // Above by a hair before rounding, level with the edge after it: the verdict follows what is printed.
    const judged = { ...day, kcal: 2496, usual: band(2000, 1900, 2495.6), standing: 'above' as const }
    expect(roundNutritionDay(judged)).toMatchObject({ kcal: 2500, usual: band(2000, 1900, 2500), standing: 'within' })
    // A partly logged day is not judged, and rounding does not start to.
    expect(roundNutritionDay({ ...judged, standing: null }).standing).toBeNull()
  })
})

describe('GET /nutrition/period', () => {
  it('answers every range, rounded, with neutral figures and without a food name', async () => {
    const { h, token } = await started()
    for (let i = 0; i < 7; i += 1) {
      const date = shiftLocalDate(WEEK, i)
      eat(h, date, [
        { name: 'secret-soup', kcal: 1503.4, meal: 'LUNCH', nutrients: { PROTEIN: 80, CARBOHYDRATES: 200, TOTAL_FAT: 60, SODIUM: 2.345 } },
        { kcal: 400 },
      ])
      drink(h, date, 1849)
    }
    derive(h)
    for (const range of ['week', 'month', '3months', 'year']) {
      const response = await get(h, token, `/nutrition/period?range=${range}&anchor=2026-09-06`)
      expect(response.statusCode, range).toBe(200)
      expect(response.body).not.toContain('secret-soup')
      expect(response.body).not.toMatch(/"direction":"(up|down)"|"judged":"/)
      expect(response.body).not.toMatch(/\d\.\d{4}/)
    }
    const body = (await get(h, token, PERIOD)).json() as NutritionPeriod
    expect(body.calories).toMatchObject({ figure: { value: 1900 }, high: { localDate: WEEK, value: 1900 }, loggedDays: 7 })
    expect(body.meals).toMatchObject({ unknownKcal: 400 })
    expect(body.drinks!.figure.value).toBe(1800)
    // 2,345 mg of sodium is 5.8625 g of salt.
    expect(body.nutrients).toEqual([expect.objectContaining({ key: 'salt', unit: 'grams', days: 7, ofDays: 7 })])
    expect(body.nutrients[0]!.figure.value).toBe(5.9)
    expect(body.log).toHaveLength(7)
    expect(body.log[0]).toEqual({ localDate: '2026-09-06', kcal: 1900, entries: 2, state: 'logged', overrideId: null })
  })

  it('judges salt after converting it, on the tenths it sends', async () => {
    const { h, token } = await started()
    // Twelve weeks at 2,000 mg are 5.0 g. 2,010 mg is 5.025 g: above in milligrams, 5.0 g as printed.
    for (let d = shiftLocalDate(WEEK, -84); d < shiftLocalDate(WEEK, 7); d = shiftLocalDate(d, 1)) {
      eat(h, d, [{ kcal: 2000, nutrients: { SODIUM: d < WEEK ? 2 : 2.01 } }])
    }
    derive(h)
    const { nutrients } = (await get(h, token, PERIOD)).json() as NutritionPeriod
    expect(nutrients[0]).toMatchObject({ key: 'salt', figure: { value: 5, usual: { low: 5, high: 5 }, standing: 'within' } })
  })

  it('refuses a day range, an unknown range, a bad anchor, a later period and an unknown source', async () => {
    const { h, token } = await started()
    for (const query of [
      'range=day&anchor=2026-09-01', 'range=quarter&anchor=2026-09-01', 'anchor=2026-09-01', 'range=month',
      'range=month&anchor=2026-13-01', 'range=week&anchor=2026-09-14', `range=week&anchor=${WEEK}&source=nope`,
    ]) {
      const response = await get(h, token, `/nutrition/period?${query}`)
      expect(response.statusCode, query).toBe(400)
      expect(response.json()).toMatchObject({ error: { kind: 'config' } })
    }
  })

  it("answers 304 to a repeat request carrying the first one's ETag, on both routes", async () => {
    const { h, token } = await started()
    eat(h, WEEK, [{ name: 'Soup', kcal: 500 }])
    derive(h)
    for (const path of [PERIOD, `/nutrition/day/${WEEK}`]) {
      const first = await get(h, token, path)
      expect(first.statusCode).toBe(200)
      expect((await get(h, token, path, { 'if-none-match': first.headers.etag as string })).statusCode).toBe(304)
    }
    const before = (await get(h, token, PERIOD)).headers.etag
    h.app.haelan.instance.overrides.put({
      personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: WEEK, metric: 'nutrition' }),
      action: 'confirm', reason: 'test', nowMs: 2,
    })
    expect((await get(h, token, PERIOD)).headers.etag).not.toBe(before)
  })
})

describe('GET /nutrition/day/:date', () => {
  it('groups by meal and takes the same source as the period', async () => {
    const { h, token } = await started()
    eat(h, WEEK, [{ name: 'Soup', kcal: 304.4, meal: 'LUNCH' }, { name: 'Bread', kcal: 200, meal: 'BREAKFAST' }, { name: 'Tea', kcal: 2 }])
    eat(h, WEEK, [{ name: 'Pasta', kcal: 700, meal: 'DINNER' }], 'b')
    drink(h, WEEK, 1560)
    derive(h)
    for (const [source, kcal, names] of [['', 510, ['Bread', 'Soup', 'Tea']], ['b', 700, ['Pasta']], ['all', 510, ['Bread', 'Soup', 'Tea']]] as const) {
      const query = source === '' ? '' : `source=${source}`
      const day = (await get(h, token, `/nutrition/day/${WEEK}?${query}`)).json() as NutritionDay
      expect(day.meals.flatMap((m) => m.foods.map((f) => f.name)), source).toEqual(names)
      expect(day).toMatchObject({ localDate: WEEK, state: 'logged', kcal, overrideId: null })
      const { log } = (await get(h, token, `${PERIOD}&${query}`)).json() as NutritionPeriod
      expect(log[0]).toMatchObject({ localDate: WEEK, state: 'logged', kcal, entries: names.length })
    }
    const day = (await get(h, token, `/nutrition/day/${WEEK}`)).json() as NutritionDay
    expect(day.meals.map((m) => [m.meal, m.kcal])).toEqual([['breakfast', 200], ['lunch', 304], [null, 2]])
    expect(day.drinksMilliliters).toBe(1600)
  })

  it('takes one food and one drink out of the day and puts them back, by what the day read sends', async () => {
    const { h, token } = await started()
    eat(h, WEEK, [{ name: 'Soup', kcal: 300, meal: 'LUNCH' }, { name: 'Bread', kcal: 200, meal: 'LUNCH' }])
    drink(h, WEEK, 1500)
    drink(h, shiftLocalDate(WEEK, 1), 1000)
    derive(h)
    const readDay = async () => (await get(h, token, `/nutrition/day/${WEEK}`)).json() as NutritionDay
    const readPeriod = async () => (await get(h, token, PERIOD)).json() as NutritionPeriod
    const send = async (method: 'POST' | 'DELETE', path: string, payload?: Record<string, string>) => {
      const response = await h.app.inject({ method, url: `/api/v1/p/p1/overrides${path}`, headers: { authorization: `Bearer ${token}` }, ...(payload && { payload }) })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ applied: true, affected: { from: WEEK, to: WEEK } })
      return (response.json() as { id: string }).id
    }
    const before = [await readDay(), await readPeriod()] as const
    const [soup] = before[0].meals[0]!.foods
    const [glass] = before[0].drinks
    const ids = [
      await send('POST', '', { scope: 'session', targetKey: sessionTarget(soup!.id!), action: 'exclude', reason: 'test' }),
      await send('POST', '', {
        scope: 'sample', targetKey: sampleTarget({ source: glass!.sourceId, metric: 'hydration', utcMs: glass!.utcMs }), action: 'exclude', reason: 'test',
      }),
    ]
    expect(await readDay()).toMatchObject({
      kcal: 200, drinksMilliliters: null, meals: [{ kcal: 200, foods: [{ name: 'Soup', kcal: 300, excludedBy: ids[0] }, { name: 'Bread', excludedBy: null }] }],
      drinks: [{ milliliters: 1500, excludedBy: ids[1] }],
    })
    expect(await readPeriod()).toMatchObject({ log: [{ kcal: 200, entries: 1 }], drinks: { excludedDays: [WEEK], figure: { value: 1000 } } })
    for (const id of ids) await send('DELETE', `/${id}`)
    expect([await readDay(), await readPeriod()]).toEqual(before)
  })

  it('refuses a date after today, a malformed one and an unknown source, and answers a day without food', async () => {
    const { h, token } = await started()
    for (const path of ['2026-09-11', '2026-02-30', 'yesterday', `${WEEK}?source=nope`]) {
      const response = await get(h, token, `/nutrition/day/${path}`)
      expect(response.statusCode, path).toBe(400)
      expect(response.json()).toMatchObject({ error: { kind: 'config' } })
    }
    expect((await get(h, token, `/nutrition/day/${TODAY}`)).json()).toEqual({
      localDate: TODAY, state: null, kcal: null, overrideId: null, meals: [], drinksMilliliters: null, drinks: [],
      macros: null, standing: null, usual: null,
    })
  })
})

// Kept here rather than as a timing test: a year has to stay a page's worth of answer.
describe('the size of a year', () => {
  it('keeps a year of food with every nutrient under 250 kB', async () => {
    const { h, token } = await started()
    const { db } = h.app.haelan.instance
    const metrics = ['nutrition', 'nutrition_breakfast', 'nutrition_lunch', 'nutrition_dinner', 'protein', 'carbohydrates', 'total_fat',
      'dietary_fiber', 'sugar', 'saturated_fat', 'sodium', 'iron', 'zinc', 'vitamin_c', 'vitamin_d', 'hydration']
    for (let d = '2025-01-01'; d < '2026-09-10'; d = shiftLocalDate(d, 1)) {
      db.insert(schema.daily).values(metrics.map((metric, i) => ({
        personId: 'p1', localDate: d, metric, agg: 'sum', source: 'merged', value: 1000 + i * 37 + Number(d.slice(8)) * 11, coverage: null,
        sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }))).run()
    }
    const response = await get(h, token, '/nutrition/period?range=year&anchor=2026-09-01')
    expect(response.statusCode).toBe(200)
    expect(response.body.length).toBeLessThan(250_000)
  })
})
