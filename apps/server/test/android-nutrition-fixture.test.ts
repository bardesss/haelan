import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, insertSample, schema, sessionTarget } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Nutrition page parses what these two routes send, and its tests read these bodies, as
// android-glance-fixture.test.ts does for the dashboard. After a deliberate change to a payload,
// rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The person and the food are made up.
const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/nutrition/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

function matchesFixture(name: string, body: unknown): void {
  const text = `${JSON.stringify(body)}\n`
  const path = `${FIXTURES}${name}`
  if (UPDATE) {
    mkdirSync(FIXTURES, { recursive: true })
    writeFileSync(path, text)
    return
  }
  expect(readFileSync(path, 'utf8') === text, `${name} differs from what the server sends; rerun with UPDATE_ANDROID_FIXTURES=1`).toBe(true)
}

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// 08:58Z is 10:58 on a Sunday in Europe/Amsterdam, every harness person's zone.
const NOW = Date.parse('2026-09-06T08:58:00Z')
const TODAY = '2026-09-06'
const SATURDAY = '2026-09-05'
const THURSDAY = '2026-09-03'
const OFFSET = 120

function dateBefore(days: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

interface Food { name: string | null, kcal: number, meal: string | null, excluded?: boolean }
interface Day { foods: Food[], macros?: [number, number, number], drinks?: number[], burned?: number }

/** A day's foods and drinks, with the daily rows derivation would make of them. */
function log(h: Harness, localDate: string, { foods, macros, drinks = [], burned }: Day): void {
  const db = h.app.haelan.instance.db
  foods.forEach(({ name, kcal, meal, excluded }, i) => {
    const id = `food-${localDate}-${i}`
    const startMs = Date.parse(`${localDate}T06:00:00Z`) + i * 60_000
    db.insert(schema.sessions).values({
      id, personId: 'p1', sourceId: 'app', kind: 'food', externalId: id, startMs, startOffsetMinutes: OFFSET,
      endMs: startMs + 60_000, endOffsetMinutes: OFFSET, localDate, rawPayloadId: null,
      attrs: JSON.stringify({ name, mealType: meal, kcal, nutrients: {} }),
    }).run()
    if (excluded) {
      db.insert(schema.overrides).values({
        id: `o-${id}`, personId: 'p1', scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: 'made up', createdAtMs: 0,
      }).run()
    }
  })
  drinks.forEach((value, i) => insertSample(db, {
    personId: 'p1', sourceId: 'app', metric: 'hydration', utcMs: Date.parse(`${localDate}T05:30:00Z`) + i * 7_200_000, tzOffsetMinutes: OFFSET, value,
  }))
  const daily: Record<string, number | undefined> = {
    nutrition: foods.length > 0 ? foods.filter((food) => !food.excluded).reduce((sum, food) => sum + food.kcal, 0) : undefined,
    protein: macros?.[0], carbohydrates: macros?.[1], total_fat: macros?.[2],
    hydration: drinks.length > 0 ? drinks.reduce((sum, value) => sum + value, 0) : undefined,
    total_calories: burned,
  }
  for (const [metric, value] of Object.entries(daily)) {
    if (value === undefined) continue
    db.insert(schema.daily).values({
      personId: 'p1', localDate, metric, agg: 'sum', source: 'merged', value, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
  }
}

/** A day that swings around its middle without ever repeating a week, the same on every run. */
function usualDay(daysAgo: number): Day {
  const swing = (step: number) => Math.sin(daysAgo * step)
  const kcal = 2150 + Math.round(swing(1.7) * 240 + swing(0.31) * 90)
  return {
    foods: [
      { name: 'Oats', kcal: 480, meal: 'BREAKFAST' },
      { name: 'Bread', kcal: 620, meal: 'LUNCH' },
      { name: 'Pasta', kcal: kcal - 1100, meal: 'DINNER' },
    ],
    macros: [95 + Math.round(swing(1.1) * 8), 238 + Math.round(swing(0.9) * 20), 70 + Math.round(swing(1.3) * 7)],
    // Not every day has its drinks in it.
    drinks: daysAgo % 7 === 5 ? [] : [500, 400, 700 + Math.round(swing(0.7) * 200)],
    burned: 2470 + Math.round(swing(1.9) * 110),
  }
}

async function person(): Promise<{ h: Harness, get: (path: string) => Promise<unknown> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  h.app.haelan.instance.db.insert(schema.sources).values({
    id: 'app', personId: 'p1', externalId: 'app', displayName: 'Food app', kind: 'app', createdAtMs: 0,
  }).run()
  const get = async (path: string) => {
    const reply = await h.app.inject({ method: 'GET', url: `/api/v1/p/p1/nutrition/${path}`, headers: { authorization: `Bearer ${token}` } })
    expect(reply.statusCode, path).toBe(200)
    return reply.json()
  }
  return { h, get }
}

const period = (range: string) => `period?range=${range}&anchor=${TODAY}`

const FULL_SATURDAY: Day = {
  foods: [
    { name: 'Oats', kcal: 310, meal: 'BREAKFAST' },
    { name: 'Banana', kcal: 100, meal: 'BREAKFAST' },
    { name: 'Milk', kcal: 70, meal: 'BREAKFAST' },
    { name: 'Bread with cheese', kcal: 540, meal: 'LUNCH' },
    { name: 'Soup', kcal: 150, meal: 'LUNCH', excluded: true },
    { name: 'Pasta', kcal: 700, meal: 'DINNER' },
    { name: 'Salad', kcal: 90, meal: 'DINNER' },
    { name: 'Meatballs', kcal: 210, meal: 'DINNER' },
    { name: 'Tomato sauce', kcal: 60, meal: 'DINNER' },
    { name: 'Yoghurt', kcal: 120, meal: 'DINNER' },
    { name: 'Nuts', kcal: 130, meal: 'SNACK' },
    { name: null, kcal: 80, meal: null },
  ],
  macros: [104, 251, 82],
  drinks: [300, 250, 200, 500, 300, 250],
  burned: 2510,
}

describe('the Android nutrition fixtures', () => {
  it('a person with two years of food, a partly logged Thursday and a Sunday still running', async () => {
    const { h, get } = await person()
    // One transaction: with one for every row this takes four times as long.
    h.app.haelan.instance.db.transaction(() => {
      for (let i = 2; i < 760; i += 1) {
        if (dateBefore(i) !== THURSDAY) log(h, dateBefore(i), usualDay(i))
      }
    })
    log(h, THURSDAY, { foods: [{ name: 'Oats', kcal: 480, meal: 'BREAKFAST' }], macros: [17, 80, 10], drinks: [250], burned: 2400 })
    log(h, SATURDAY, FULL_SATURDAY)
    log(h, TODAY, { foods: [{ name: 'Oats', kcal: 480, meal: 'BREAKFAST' }], macros: [17, 80, 10], drinks: [300, 200] })

    matchesFixture('7days.json', await get(period('7days')))
    matchesFixture('30days.json', await get(period('30days')))
    matchesFixture('12months.json', await get(period('12months')))
    matchesFixture('day-saturday.json', await get(`day/${SATURDAY}`))
    matchesFixture('day-thursday.json', await get(`day/${THURSDAY}`))
    matchesFixture('day-today.json', await get(`day/${TODAY}`))
  })

  it('somebody with two days of data has no usual', async () => {
    const { h, get } = await person()
    log(h, SATURDAY, { foods: [{ name: 'Oats', kcal: 480, meal: 'BREAKFAST' }, { name: 'Pasta', kcal: 1350, meal: 'DINNER' }], drinks: [500, 700] })
    log(h, TODAY, { foods: [{ name: 'Oats', kcal: 480, meal: 'BREAKFAST' }], drinks: [300] })
    matchesFixture('two-days-7days.json', await get(period('7days')))
    matchesFixture('two-days-12months.json', await get(period('12months')))
    matchesFixture('two-days-saturday.json', await get(`day/${SATURDAY}`))
  })

  it('somebody who logs drinks and no food', async () => {
    const { h, get } = await person()
    for (let i = 0; i < 6; i += 1) log(h, dateBefore(i), { foods: [], drinks: [500, 600 + i * 100] })
    matchesFixture('drinks-7days.json', await get(period('7days')))
    matchesFixture('drinks-saturday.json', await get(`day/${SATURDAY}`))
  })

  it('somebody who never logged anything', async () => {
    const { get } = await person()
    matchesFixture('nothing-7days.json', await get(period('7days')))
    matchesFixture('nothing-saturday.json', await get(`day/${SATURDAY}`))
  })
})
