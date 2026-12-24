import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dataTypeById } from '../src/api/catalogue.ts'
import { foodAttrsFrom, foodAttrsOf } from '../src/api/mapFood.ts'
import { mapSessions } from '../src/api/mapSessions.ts'
import { FOOD_METRICS, MEAL_OF, NUTRIENTS } from '../src/api/nutrients.ts'
import { body } from '../src/testing/payloads.ts'

const ctx = { personId: 'p1', resolveSource: () => 's1', rawPayloadId: 'r1' }
const nutritionLog = dataTypeById('nutrition-log')!

// Field names from the discovery document, revision 20261217. No real food entry has been seen yet.
const soup = {
  energy: { kcal: 420 },
  totalFat: { grams: 12 },
  totalCarbohydrate: { grams: 55 },
  nutrients: [
    { nutrient: 'PROTEIN', quantity: { grams: 21 } },
    { nutrient: 'SODIUM', quantity: { grams: 0.6 } },
  ],
  mealType: 'LUNCH',
  foodDisplayName: 'Lentil soup',
}

const NOON = {
  startTime: '2026-08-18T10:00:00Z', startUtcOffset: '7200s',
  endTime: '2026-08-18T10:01:00Z', endUtcOffset: '7200s',
}

const foodPoint = (o: {
  name?: string, interval?: Record<string, string>, payload?: Record<string, unknown>,
} = {}) => ({
  ...(o.name === undefined ? {} : { name: o.name }),
  dataSource: { platform: 'FITBIT', recordingMethod: 'MANUAL' },
  nutritionLog: { interval: o.interval ?? NOON, ...(o.payload ?? soup) },
})

const nameOf = (id: string) => `users/me/dataTypes/nutrition-log/dataPoints/${id}`
const map = (...points: unknown[]) => mapSessions({ dataType: nutritionLog, ...ctx, body: body(points) })

describe('a logged food', () => {
  it('maps an entry to one food session', () => {
    const point = foodPoint({ name: nameOf('a') })
    const { sessions, segments, routes } = map(point)
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({ kind: 'food', externalId: point.name, localDate: '2026-08-18' })
    expect(JSON.parse(sessions[0]!.attrs)).toEqual({
      name: 'Lentil soup', mealType: 'LUNCH', kcal: 420,
      nutrients: { TOTAL_FAT: 12, CARBOHYDRATES: 55, PROTEIN: 21, SODIUM: 0.6 },
    })
    expect(segments).toEqual([])
    expect(routes).toEqual([])
  })

  it('keeps four foods logged at the same second', () => {
    const { sessions } = map(...['a', 'b', 'c', 'd'].map((id) => foodPoint({ name: nameOf(id) })))
    expect(new Set(sessions.map((s) => s.id)).size).toBe(4)
  })

  it('gives two unnamed foods at the same second each a row', () => {
    const start = Date.parse(NOON.startTime)
    const { sessions } = map(foodPoint(), foodPoint({ name: nameOf('a') }), foodPoint({ name: '' }))
    // The named one between them does not take a position.
    expect(sessions.map((s) => s.externalId)).toEqual([
      `nutrition-log:${start}:0`, nameOf('a'), `nutrition-log:${start}:1`,
    ])
    expect(new Set(sessions.map((s) => s.id)).size).toBe(3)
  })

  it('counts unnamed foods per start, and gives the same ids when the body comes again', () => {
    const later = { ...NOON, startTime: '2026-08-18T10:00:30Z' }
    const points = [foodPoint(), foodPoint({ interval: later }), foodPoint()]
    const { sessions } = map(...points)
    expect(sessions.map((s) => s.externalId)).toEqual([
      `nutrition-log:${Date.parse(NOON.startTime)}:0`,
      `nutrition-log:${Date.parse(later.startTime)}:0`,
      `nutrition-log:${Date.parse(NOON.startTime)}:1`,
    ])
    expect(map(...points).sessions).toEqual(sessions)
  })

  describe('unnamed foods of two sources at one second', () => {
    const from = (platform: string) => ({ ...foodPoint(), dataSource: { platform } })
    const seen: string[] = []
    const mapBySource = (...points: unknown[]) => mapSessions({
      dataType: nutritionLog, personId: 'p1', rawPayloadId: 'r1', body: body(points),
      resolveSource: (dataSource) => {
        const { platform } = dataSource as { platform: string }
        seen.push(platform)
        return platform
      },
    }).sessions

    it('keep their ids whichever comes first', () => {
      const idOf = (rows: ReturnType<typeof mapBySource>, source: string) => rows.find((r) => r.sourceId === source)?.id
      const ab = mapBySource(from('A'), from('B'))
      const ba = mapBySource(from('B'), from('A'))
      expect(ab).toHaveLength(2)
      for (const source of ['A', 'B']) expect(idOf(ba, source), source).toBe(idOf(ab, source))
    })

    it('leave one row for the first source when a later fetch adds the second', () => {
      // Keyed by id, as the sessions table is.
      const stored = new Map([...mapBySource(from('A')), ...mapBySource(from('B'), from('A'))].map((r) => [r.id, r]))
      expect([...stored.values()].map((r) => r.sourceId).sort()).toEqual(['A', 'B'])
    })

    it('ask for the source of each kept point once, and of a skipped one never', () => {
      seen.length = 0
      const skipped = { ...from('C'), nutritionLog: { ...soup, interval: { startTime: NOON.startTime } } }
      mapBySource(from('A'), skipped, { ...from('B'), name: nameOf('b') })
      // Asking can register a source, so a point that writes no row must not.
      expect(seen).toEqual(['A', 'B'])
    })
  })

  it('files a snack from 23:50 to 00:10 on the day it began', () => {
    const { sessions } = map(foodPoint({
      interval: {
        startTime: '2026-08-18T21:50:00Z', startUtcOffset: '7200s',
        endTime: '2026-08-18T22:10:00Z', endUtcOffset: '7200s',
      },
    }))
    expect(sessions[0]?.localDate).toBe('2026-08-18')
  })

  it('files by the offset of its start on the night the clocks change', () => {
    // 00:30 on the 25th under the start's +02:00; the end's +01:00 would make it 23:30 on the 24th.
    const interval = {
      startTime: '2026-10-24T22:30:00Z', startUtcOffset: '7200s',
      endTime: '2026-10-25T02:30:00Z', endUtcOffset: '3600s',
    }
    expect(map(foodPoint({ interval })).sessions[0]).toMatchObject({
      localDate: '2026-10-25', startOffsetMinutes: 120, endOffsetMinutes: 60,
    })
  })

  it('still files a night on the morning it ended', () => {
    const { sessions } = mapSessions({
      dataType: dataTypeById('sleep')!, ...ctx, body: body([{
        sleep: { interval: {
          startTime: '2026-08-17T21:30:00Z', startUtcOffset: '7200s',
          endTime: '2026-08-18T05:15:00Z', endUtcOffset: '7200s',
        } },
      }]),
    })
    expect(sessions[0]).toMatchObject({
      kind: 'sleep', localDate: '2026-08-18',
      // The unnamed id of the other kinds carries no position.
      externalId: `sleep:${Date.parse('2026-08-17T21:30:00Z')}`,
    })
  })
})

describe('foodAttrsOf', () => {
  it('leaves out what is missing, negative, not finite or unknown', () => {
    expect(foodAttrsOf({})).toEqual({ name: null, mealType: null, kcal: null, nutrients: {} })
    expect(foodAttrsOf(null)).toEqual({ name: null, mealType: null, kcal: null, nutrients: {} })
    expect(foodAttrsOf({
      foodDisplayName: ' ', mealType: 3, energy: { kcal: -5 },
      totalFat: { grams: 'NaN' }, totalCarbohydrate: {},
      nutrients: [
        { nutrient: 'PROTEIN', quantity: { grams: -1 } },
        { nutrient: 'SODIUM', quantity: { grams: 'Infinity' } },
        { nutrient: 'IRON' },
        { nutrient: 'STARDUST', quantity: { grams: 1 } },
        { nutrient: 'constructor', quantity: { grams: 1 } },
        { quantity: { grams: 1 } },
        null,
      ],
    })).toEqual({ name: null, mealType: null, kcal: null, nutrients: {} })
    expect(foodAttrsOf({ nutrients: 7 }).nutrients).toEqual({})
  })

  it('keeps a measured zero, and reads numbers sent as strings', () => {
    expect(foodAttrsOf({
      energy: { kcal: '0' }, totalFat: { grams: 0 },
      nutrients: [{ nutrient: 'SUGAR', quantity: { grams: '1.5' } }],
    })).toMatchObject({ kcal: 0, nutrients: { TOTAL_FAT: 0, SUGAR: 1.5 } })
  })

  it('reads an amount of only spaces as missing, not as a measured zero', () => {
    expect(foodAttrsOf({
      energy: { kcal: ' ' }, totalFat: { grams: '  ' },
      nutrients: [{ nutrient: 'SUGAR', quantity: { grams: '\t' } }],
    })).toMatchObject({ kcal: null, nutrients: {} })
    expect(foodAttrsFrom('{"kcal":" ","nutrients":{"SUGAR":" "}}')).toMatchObject({ kcal: null, nutrients: {} })
  })

  it('takes carbohydrates from their own field, else from the list, and total fat from its field only', () => {
    const nutrients = [
      { nutrient: 'CARBOHYDRATES', quantity: { grams: 40 } },
      { nutrient: 'TOTAL_FAT', quantity: { grams: 9 } },
    ]
    expect(foodAttrsOf({ totalCarbohydrate: { grams: 55 }, nutrients }).nutrients).toEqual({ CARBOHYDRATES: 55 })
    expect(foodAttrsOf({ totalCarbohydrate: { grams: -1 }, nutrients }).nutrients).toEqual({ CARBOHYDRATES: 40 })
  })

  it('takes the last readable amount of a nutrient listed twice, never the sum', () => {
    expect(foodAttrsOf({
      nutrients: [
        { nutrient: 'PROTEIN', quantity: { grams: 20 } },
        { nutrient: 'PROTEIN', quantity: { grams: 21 } },
        { nutrient: 'PROTEIN', quantity: {} },
      ],
    }).nutrients).toEqual({ PROTEIN: 21 })
  })
})

describe('foodAttrsFrom', () => {
  it('reads back what was stored', () => {
    const attrs = foodAttrsOf(soup)
    expect(foodAttrsFrom(JSON.stringify(attrs))).toEqual(attrs)
  })

  it('answers nulls and no nutrients for a row it cannot read', () => {
    const empty = { name: null, mealType: null, kcal: null, nutrients: {} }
    for (const attrs of ['', 'not json', 'null', '42', '[]', '{}', '{"nutrients":[1]}']) {
      expect(foodAttrsFrom(attrs), attrs).toEqual(empty)
    }
    expect(foodAttrsFrom('{"kcal":-1,"nutrients":{"PROTEIN":"x","SODIUM":0.6,"STARDUST":1}}'))
      .toEqual({ ...empty, nutrients: { SODIUM: 0.6 } })
  })
})

describe('the nutrient table', () => {
  it('has the 39 nutrients of Google plus total fat, each under a metric of its own', () => {
    expect(NUTRIENTS).toHaveLength(40)
    expect(new Set(NUTRIENTS.map((n) => n.google)).size).toBe(40)
    expect(new Set(FOOD_METRICS).size).toBe(45)
    expect(FOOD_METRICS.slice(0, 5)).toEqual([
      'nutrition', 'nutrition_breakfast', 'nutrition_lunch', 'nutrition_dinner', 'nutrition_snacks',
    ])
    const factor = { grams: 1, milligrams: 1_000, micrograms: 1_000_000 }
    for (const n of NUTRIENTS) expect(n.perGram, n.google).toBe(factor[n.unit])
  })

  it('names, measures and rounds each nutrient as decided', () => {
    const spec = (google: string) => NUTRIENTS.find((n) => n.google === google)
    expect(spec('TOTAL_FAT')).toEqual({ google: 'TOTAL_FAT', metric: 'total_fat', unit: 'grams', perGram: 1, precision: 0 })
    expect(spec('SUGAR')).toMatchObject({ metric: 'sugar', unit: 'grams', precision: 1 })
    // `caffeine` alone would read as a note about coffee; the metric is what was taken in.
    expect(spec('CAFFEINE')).toMatchObject({ metric: 'caffeine_intake', unit: 'milligrams', precision: 0 })
    expect(spec('IRON')).toMatchObject({ metric: 'iron', unit: 'milligrams', precision: 1 })
    expect(spec('VITAMIN_B12')).toMatchObject({ metric: 'vitamin_b12', unit: 'micrograms', precision: 1 })
  })

  it('counts everything around the three meals as snacks, and gives an unknown meal none', () => {
    expect(MEAL_OF).toEqual({
      BREAKFAST: 'breakfast', LUNCH: 'lunch', DINNER: 'dinner',
      BEFORE_BREAKFAST: 'snacks', BEFORE_LUNCH: 'snacks', BEFORE_DINNER: 'snacks', AFTER_DINNER: 'snacks', SNACK: 'snacks',
    })
  })

  // The browser will import both, so neither may reach node:crypto or the database.
  it('imports nothing but the parsers and itself', () => {
    const imports = (file: string) => [...readFileSync(
      fileURLToPath(new URL(`../src/api/${file}`, import.meta.url)), 'utf8',
    ).matchAll(/\bfrom\s*'([^']+)'|^import\s*'([^']+)'/gm)].map((m) => m[1] ?? m[2])
    expect(imports('nutrients.ts')).toEqual([])
    expect(imports('parse.ts')).toEqual([])
    expect(imports('mapFood.ts').sort()).toEqual(['./nutrients.ts', './parse.ts'])
  })
})
