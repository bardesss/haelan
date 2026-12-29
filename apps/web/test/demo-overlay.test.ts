import { describe, it, expect } from 'vitest'
import { dayMetricTarget, sampleTarget, sessionTarget } from '@haelan/core/target-key'
import { applyOverlay, createOverlay, writeThrough } from '../src/demo/overlay.js'
import type { NutritionDayData, NutritionPeriodData, PeriodFigure, WeightPeriodData } from '../src/data/periodTypes.js'
import { nutritionState } from '../src/pages/nutrition/nutritionText.js'
import { NUTRITION_ALL_PARTLY, NUTRITION_DAY, NUTRITION_MONTH, NUTRITION_QUARTER } from './fixtures/nutritionPeriod.js'
import { scaleParts, weightPeriod } from './fixtures/weightPeriod.js'

const PERSON = 'demo'
const notesUrl = `/api/v1/p/${PERSON}/notes?from=2026-09-01&to=2026-09-07`
const seriesUrl = `/api/v1/p/${PERSON}/series?agg=sum&from=2026-09-01&metric=steps&to=2026-09-07`

const CAPTURED_SERIES = {
  series: {
    steps: {
      points: [
        { date: '2026-09-01', value: 8123 },
        { date: '2026-09-02', value: 9111 },
      ],
    },
  },
}

describe('notes', () => {
  it('reads back the note that was just written, on the day it was written', () => {
    const overlay = createOverlay()
    const written = writeThrough('PUT', `/api/v1/p/${PERSON}/notes/2026-09-02`, { body: 'felt awful' }, overlay)
    expect(written).toHaveProperty('id')

    const composed = applyOverlay(notesUrl, { items: [] }, overlay) as { items: { localDate: string, body: string }[] }
    expect(composed.items).toHaveLength(1)
    expect(composed.items[0]).toMatchObject({ localDate: '2026-09-02', body: 'felt awful' })
  })

  it("leaves a note outside the range out of the range's answer", () => {
    const overlay = createOverlay()
    writeThrough('PUT', `/api/v1/p/${PERSON}/notes/2026-08-01`, { body: 'earlier' }, overlay)
    const composed = applyOverlay(notesUrl, { items: [] }, overlay) as { items: unknown[] }
    expect(composed.items).toHaveLength(0)
  })
})

describe('a day-metric exclusion', () => {
  it('answers the write the way the route does, so the chart is invalidated', () => {
    const overlay = createOverlay()
    const result = writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'steps' }),
      action: 'exclude',
      reason: 'watch on charger',
    }, overlay) as { id: string, applied: boolean, affected: { from: string, to: string } | null }

    expect(result.applied).toBe(true)
    // Not decoration: invalidateAffected returns early on a null affected or applied false, and
    // the chart then never refetches.
    expect(result.affected).toEqual({ from: '2026-09-02', to: '2026-09-02' })
  })

  it('removes the point from the series rather than marking it', () => {
    // deriveDay deletes the excluded metric's daily rows, so in a real instance the point is gone.
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'steps' }),
      action: 'exclude',
      reason: 'watch on charger',
    }, overlay)

    const composed = applyOverlay(seriesUrl, CAPTURED_SERIES, overlay) as typeof CAPTURED_SERIES
    expect(composed.series.steps.points.map((p) => p.date)).toEqual(['2026-09-01'])
  })

  it("leaves a different metric's points alone", () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'calories' }),
      action: 'exclude',
      reason: 'x',
    }, overlay)
    const composed = applyOverlay(seriesUrl, CAPTURED_SERIES, overlay) as typeof CAPTURED_SERIES
    expect(composed.series.steps.points).toHaveLength(2)
  })

  it('puts the point back when the override is removed', () => {
    const overlay = createOverlay()
    const written = writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'steps' }),
      action: 'exclude',
      reason: 'x',
    }, overlay) as { id: string }
    writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${written.id}`, undefined, overlay)

    const composed = applyOverlay(seriesUrl, CAPTURED_SERIES, overlay) as typeof CAPTURED_SERIES
    expect(composed.series.steps.points).toHaveLength(2)
  })

  it('lists the override it wrote', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'steps' }),
      action: 'exclude',
      reason: 'watch on charger',
    }, overlay)
    const composed = applyOverlay(`/api/v1/p/${PERSON}/overrides`, { items: [] }, overlay) as { items: unknown[] }
    expect(composed.items).toHaveLength(1)
  })
})

describe('a day of nutrition marked complete', () => {
  const LISTED = `/api/v1/p/${PERSON}/overrides`
  const write = (overlay: ReturnType<typeof createOverlay>, action: string, metric = 'nutrition', targetKey = dayMetricTarget({ localDate: '2026-09-02', metric })) =>
    (writeThrough('POST', LISTED, { scope: 'day_metric', targetKey, action, reason: action }, overlay) as { id: string }).id
  const listed = (overlay: ReturnType<typeof createOverlay>) =>
    (applyOverlay(LISTED, { items: [] }, overlay) as { items: { id: string, action: string }[] }).items.map((item) => [item.id, item.action])
  const captured = { nutrition: { points: [{ localDate: '2026-09-01', value: 1900 }, { localDate: '2026-09-02', value: 700 }] } }
  const datesIn = (overlay: ReturnType<typeof createOverlay>) =>
    (applyOverlay(seriesUrl.replace('steps', 'nutrition'), captured, overlay) as typeof captured).nutrition.points.map((p) => p.localDate)

  it('keeps its point, loses it to an exclusion and gets it back, with one override at a time', () => {
    const overlay = createOverlay()
    const first = write(overlay, 'confirm')
    expect(listed(overlay)).toEqual([[first, 'confirm']])
    expect(datesIn(overlay)).toEqual(['2026-09-01', '2026-09-02'])
    const excluded = write(overlay, 'exclude', 'nutrition', '{ "metric": "nutrition", "localDate": "2026-09-02" }')
    expect(listed(overlay)).toEqual([[excluded, 'exclude']])
    expect(datesIn(overlay)).toEqual(['2026-09-01'])
    const again = write(overlay, 'confirm')
    expect(listed(overlay)).toEqual([[again, 'confirm']])
    expect(datesIn(overlay)).toEqual(['2026-09-01', '2026-09-02'])
  })

  it('takes a write that says what it replaces, and keeps that out of the list', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric', targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'nutrition' }), action: 'confirm', reason: 'r', replaces: null,
    }, overlay)
    expect([...overlay.overrides.values()]).toEqual([expect.not.objectContaining({ replaces: null })])
  })

  it('replaces nothing on another metric or another day', () => {
    const overlay = createOverlay()
    write(overlay, 'exclude', 'steps')
    write(overlay, 'exclude', 'nutrition', dayMetricTarget({ localDate: '2026-09-01', metric: 'nutrition' }))
    write(overlay, 'confirm')
    expect(listed(overlay).map(([, action]) => action)).toEqual(['exclude', 'exclude', 'confirm'])
  })
})

describe('a weigh-in excluded on the weight page', () => {
  const weightUrl = `/api/v1/p/${PERSON}/weight/period?anchor=2026-12-15&range=month`
  const exclude = (overlay: ReturnType<typeof createOverlay>, localDate: string, metric = 'weight') =>
    (writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action: 'exclude', reason: 'with shoes on',
    }, overlay) as { id: string }).id
  const read = (body: WeightPeriodData, overlay: ReturnType<typeof createOverlay>) => applyOverlay(weightUrl, body, overlay) as WeightPeriodData
  const datesOf = (points: { localDate: string }[] | undefined) => points?.map((point) => point.localDate)
  const DAY = '2026-12-20'

  it('empties its row, names the override on it, and drops its point from the weight and every part', () => {
    const overlay = createOverlay()
    const id = exclude(overlay, DAY)
    const body = weightPeriod()
    const composed = read(body, overlay)
    expect(composed.readings.find((day) => day.localDate === DAY)).toEqual({ localDate: DAY, weight: null, bodyFat: null, excludedBy: id, bodyFatExcludedBy: null })
    for (const [i, figure] of [body.weight!, ...body.parts].entries()) {
      expect([composed.weight!, ...composed.parts][i]).toEqual({ ...figure, points: figure.points.filter((point) => point.localDate !== DAY) })
    }
  })

  it('drops the day from lean mass, body water and bone mass too', () => {
    const overlay = createOverlay()
    exclude(overlay, DAY)
    const body = weightPeriod({ parts: scaleParts() })
    const { parts } = read(body, overlay)
    expect(parts.map((part) => part.metric)).toEqual(['body_fat', 'fat_mass', 'lean_mass', 'body_water', 'bone_mass'])
    for (const [i, part] of parts.entries()) {
      expect(datesOf(part.points)).toEqual(datesOf(body.parts[i]!.points)!.filter((date) => date !== DAY))
    }
  })

  it('drops only the body fat of a weigh-in when that is what was excluded, and what is worked out from it', () => {
    const overlay = createOverlay()
    const id = exclude(overlay, DAY, 'body_fat')
    const body = weightPeriod({ parts: [...weightPeriod().parts, ...scaleParts().slice(2)] })
    const composed = read(body, overlay)
    const was = body.readings.find((day) => day.localDate === DAY)!
    expect(composed.readings.find((day) => day.localDate === DAY)).toEqual({ ...was, bodyFat: null, bodyFatExcludedBy: id })
    expect(composed.weight).toEqual(body.weight)
    for (const [i, part] of composed.parts.entries()) {
      const isFat = ['body_fat', 'fat_mass', 'rest_mass'].includes(part.metric)
      expect(datesOf(part.points)!.includes(DAY), part.metric).toBe(!isFat && datesOf(body.parts[i]!.points)!.includes(DAY))
    }
    writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${id}`, undefined, overlay)
    expect(read(body, overlay)).toEqual(body)
  })

  it('leaves every other day, and the hero\'s recorded figures, as they were', () => {
    const overlay = createOverlay()
    exclude(overlay, DAY)
    const body = weightPeriod()
    const { readings, weight, parts, ...rest } = read(body, overlay)
    const { readings: were, weight: _weight, parts: _parts, ...recorded } = body
    expect(readings.filter((day) => day.localDate !== DAY)).toEqual(were.filter((day) => day.localDate !== DAY))
    expect(weight!.value).toBe(body.weight!.value)
    expect(parts).toHaveLength(3)
    expect(rest).toEqual(recorded)
  })

  it('does not mutate the recorded answer, and gives it back once the exclusion is removed', () => {
    const overlay = createOverlay()
    const body = weightPeriod()
    const id = exclude(overlay, DAY)
    read(body, overlay)
    expect(body).toEqual(weightPeriod())
    writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${id}`, undefined, overlay)
    expect(read(body, overlay)).toBe(body)
  })

  it('answers the recording itself for a day it does not hold, or another metric', () => {
    const overlay = createOverlay()
    exclude(overlay, '2026-11-20')
    exclude(overlay, DAY, 'steps')
    const body = weightPeriod()
    expect(read(body, overlay)).toBe(body)
  })

  it('moves a restart on to the next point left, so the two stretches stay apart', () => {
    const body = weightPeriod()
    for (const figure of [body.weight!, ...body.parts]) figure.points.find((point) => point.localDate === '2026-12-10')!.restart = true
    const overlay = createOverlay()
    exclude(overlay, '2026-12-10')
    exclude(overlay, '2026-12-12')
    const composed = read(body, overlay)
    for (const figure of [composed.weight!, ...composed.parts]) {
      expect(datesOf(figure.points.filter((point) => point.restart))).toEqual(['2026-12-14'])
    }
    expect(body.weight!.points.find((point) => point.localDate === '2026-12-14')!.restart).toBe(false)
  })

  it('has no weight once no point is left, and no part without one', () => {
    const body = weightPeriod()
    // The 22nd holds only a body fat.
    body.readings = body.readings.slice(0, 2).map((day) => (day.localDate === '2026-12-22' ? { ...day, weight: null } : day))
    const last = (points: WeightPeriodData['parts'][number]['points'], from: string) => points.filter((point) => point.localDate >= from)
    body.weight!.points = last(body.weight!.points, '2026-12-23')
    body.parts = body.parts.map((part) => ({ ...part, points: last(part.points, part.metric === 'body_fat' ? '2026-12-22' : '2026-12-23') }))
    const overlay = createOverlay()
    exclude(overlay, '2026-12-23')
    const composed = read(body, overlay)
    expect(composed.weight).toBeNull()
    expect(composed.parts.map((part) => [part.metric, datesOf(part.points)])).toEqual([['body_fat', ['2026-12-22']]])
  })
})

describe('a day corrected on the nutrition page', () => {
  const LIST = `/api/v1/p/${PERSON}/overrides`
  const periodUrl = `/api/v1/p/${PERSON}/nutrition/period?anchor=2026-12-15&range=month`
  const dayUrl = (localDate: string) => `/api/v1/p/${PERSON}/nutrition/day/${localDate}?source=abc`
  type Overlay = ReturnType<typeof createOverlay>
  const send = (overlay: Overlay, body: object) =>
    writeThrough('POST', LIST, { scope: 'day_metric', reason: 'because', ...body }, overlay) as { id: string, applied: boolean }
  const write = (overlay: Overlay, action: string, localDate: string, metric = 'nutrition') =>
    send(overlay, { action, targetKey: dayMetricTarget({ localDate, metric }) }).id
  const read = (overlay: Overlay, body: NutritionPeriodData = NUTRITION_MONTH) => applyOverlay(periodUrl, body, overlay) as NutritionPeriodData
  const readDay = (overlay: Overlay, body: NutritionDayData = NUTRITION_DAY) => applyOverlay(dayUrl(body.localDate), body, overlay) as NutritionDayData
  const rowOf = (data: NutritionPeriodData, localDate: string) => data.log.find((row) => row.localDate === localDate)
  const valueOf = (figure: PeriodFigure, localDate: string) => figure.daily.find((day) => day.from === localDate)?.value
  // In the fixture: 17 December looks partly logged at 630 kcal, the 1st is the highest day, the 22nd an ordinary one.
  const PARTLY = '2026-12-17'
  const HIGHEST = '2026-12-01'
  const DAY = '2026-12-22'

  it('marks a partly logged day complete: its row and its bar change, the recorded average does not', () => {
    const overlay = createOverlay()
    const id = write(overlay, 'confirm', PARTLY)
    const { calories, ...rest } = read(overlay)
    expect(rowOf({ ...rest, calories }, PARTLY)).toEqual({ ...rowOf(NUTRITION_MONTH, PARTLY)!, state: 'confirmed', overrideId: id })
    expect(calories!.partly.map((day) => day.localDate)).toEqual(['2026-12-09', '2026-12-20'])
    expect(valueOf(calories!.figure, PARTLY)).toBe(630)
    expect([calories!.figure.value, calories!.loggedDays, calories!.high]).toEqual([2070, 17, NUTRITION_MONTH.calories.high])
    expect([rest.macros, rest.meals, rest.drinks]).toEqual([NUTRITION_MONTH.macros, NUTRITION_MONTH.meals, NUTRITION_MONTH.drinks])
  })

  it('gives the recording back once that is undone, untouched all along', () => {
    const overlay = createOverlay()
    const before = structuredClone(NUTRITION_MONTH)
    const id = write(overlay, 'confirm', PARTLY)
    read(overlay)
    expect(NUTRITION_MONTH).toEqual(before)
    writeThrough('DELETE', `${LIST}/${id}`, undefined, overlay)
    expect(read(overlay)).toBe(NUTRITION_MONTH)
    expect(readDay(overlay)).toBe(NUTRITION_DAY)
  })

  it('empties an excluded day in the log and in every chart, and names the next highest day', () => {
    const overlay = createOverlay()
    const id = write(overlay, 'exclude', HIGHEST)
    const { calories, macros, meals, drinks, log } = read(overlay)
    expect(log.find((row) => row.localDate === HIGHEST)).toMatchObject({ kcal: null, state: 'excluded', overrideId: id })
    for (const figure of [calories!.figure, macros!.protein, macros!.carbs, macros!.fat, ...meals!.meals.map((meal) => meal.figure)]) {
      expect(valueOf(figure, HIGHEST), figure.metric).toBeNull()
      expect(valueOf(figure, DAY), figure.metric).not.toBeNull()
    }
    expect(calories!.high).toEqual({ localDate: '2026-12-19', value: 2370, good: false })
    expect(calories!.figure.value).toBe(2070)
    expect(drinks).toEqual(NUTRITION_MONTH.drinks)
  })

  it('excludes a partly logged day, and lets an exclusion replace a confirmation', () => {
    const overlay = createOverlay()
    write(overlay, 'confirm', PARTLY)
    const id = write(overlay, 'exclude', PARTLY)
    const data = read(overlay)
    expect(rowOf(data, PARTLY)).toMatchObject({ kcal: null, state: 'excluded', overrideId: id })
    expect(data.calories!.partly.map((day) => day.localDate)).toEqual(['2026-12-09', '2026-12-20'])
    expect(valueOf(data.calories!.figure, PARTLY)).toBeNull()
  })

  it('takes excluded drinks off the drinks alone', () => {
    const overlay = createOverlay()
    write(overlay, 'exclude', DAY, 'hydration')
    const { drinks, ...rest } = read(overlay)
    const { drinks: were, ...recorded } = NUTRITION_MONTH
    expect([valueOf(were.figure, DAY), valueOf(drinks!.figure, DAY)]).toEqual([expect.any(Number), null])
    expect(rest).toEqual(recorded)
    expect(readDay(overlay)).toEqual({ ...NUTRITION_DAY, drinksMilliliters: null })
  })

  it('says the same of the open day, foods and all', () => {
    const overlay = createOverlay()
    const confirmed = write(overlay, 'confirm', DAY)
    expect(readDay(overlay)).toEqual({ ...NUTRITION_DAY, state: 'confirmed', overrideId: confirmed })
    const excluded = write(overlay, 'exclude', DAY)
    expect(readDay(overlay)).toEqual({ ...NUTRITION_DAY, state: 'excluded', kcal: null, overrideId: excluded })
    const noFood = { ...NUTRITION_DAY, state: null, kcal: null, meals: [] }
    expect(readDay(overlay, noFood)).toBe(noFood)
  })

  it('leaves today unfinished when it is marked complete', () => {
    const overlay = createOverlay()
    const id = write(overlay, 'confirm', '2026-12-23')
    expect(rowOf(read(overlay), '2026-12-23')).toMatchObject({ state: 'today', overrideId: id })
  })

  it('changes a day of three months in its log, and leaves the weeks as recorded', () => {
    const overlay = createOverlay()
    write(overlay, 'exclude', DAY)
    const data = read(overlay, NUTRITION_QUARTER)
    expect(rowOf(data, DAY)).toMatchObject({ kcal: null, state: 'excluded' })
    expect(data.calories!.weeks).toEqual(NUTRITION_QUARTER.calories.weeks)
    expect([data.macros, data.meals, data.drinks]).toEqual([NUTRITION_QUARTER.macros, NUTRITION_QUARTER.meals, NUTRITION_QUARTER.drinks])
  })

  it('has no average left once every counted day is excluded, and no section without a day', () => {
    const overlay = createOverlay()
    for (const { from, value } of NUTRITION_MONTH.calories.figure.daily) if (value !== null) write(overlay, 'exclude', from)
    const withPartly = read(overlay)
    expect(withPartly.calories).toMatchObject({ figure: { value: null, days: 0 }, loggedDays: 0, high: null, burned: null })
    expect([withPartly.macros, withPartly.meals]).toEqual([null, null])
    expect(withPartly.drinks).toEqual(NUTRITION_MONTH.drinks)
    expect(withPartly.nutrients).toEqual([])
    for (const row of NUTRITION_MONTH.log) write(overlay, 'exclude', row.localDate)
    expect(read(overlay)).toMatchObject({ calories: null, nutrients: [] })
  })

  it('leads with the days marked complete where the recording had no average', () => {
    const overlay = createOverlay()
    const [first, ...others] = NUTRITION_ALL_PARTLY.calories.partly
    write(overlay, 'confirm', first!.localDate)
    const one = read(overlay, NUTRITION_ALL_PARTLY)
    expect(one.calories).toMatchObject({ figure: { value: 720, days: 1 }, loggedDays: 1, high: { localDate: first!.localDate, value: 720 } })
    expect([one.calories!.partly.length, nutritionState(one, true)]).toEqual([5, 'figure'])
    for (const day of others) write(overlay, 'confirm', day.localDate)
    const all = read(overlay, NUTRITION_ALL_PARTLY)
    // 720, 580, 640, 630, 540 and 670, to the server's 10 kcal.
    expect(all.calories).toMatchObject({ figure: { value: 630, days: 6 }, loggedDays: 6, partly: [] })
    expect(nutritionState(all, true)).toBe('figure')
    for (const day of NUTRITION_ALL_PARTLY.calories.partly) write(overlay, 'exclude', day.localDate)
    expect(nutritionState(read(overlay, NUTRITION_ALL_PARTLY), true)).toBe('excluded')
  })

  it('does not call every day partly logged once one of them is excluded', () => {
    const overlay = createOverlay()
    write(overlay, 'exclude', NUTRITION_ALL_PARTLY.calories.partly[0]!.localDate)
    expect(nutritionState(read(overlay, NUTRITION_ALL_PARTLY), true)).toBe('uncounted')
  })

  it('answers the recording itself for a day it does not hold, or another metric', () => {
    const overlay = createOverlay()
    write(overlay, 'exclude', '2026-10-01')
    write(overlay, 'confirm', '2026-10-02')
    write(overlay, 'exclude', DAY, 'steps')
    expect(read(overlay)).toBe(NUTRITION_MONTH)
    expect(readDay(overlay)).toBe(NUTRITION_DAY)
  })

  describe('one food or drink', () => {
    const leaveOut = (overlay: Overlay, scope: string, targetKey: string) =>
      writeThrough('POST', LIST, { scope, targetKey, action: 'exclude', reason: 'because' }, overlay) as { id: string, applied: boolean, affected: unknown }
    const foodKey = (n: number) => sessionTarget(`food-${n}`)
    const drinkKey = (n: number) => sampleTarget({ source: 'watch', metric: 'hydration', utcMs: NUTRITION_DAY.drinks[n]!.utcMs })
    const AFFECTED = { from: DAY, to: DAY }

    it('leaves a food out of its meal, its day and the bar, keeps it listed, and gives the recording back', () => {
      const overlay = createOverlay()
      readDay(overlay)
      const { id, affected, applied } = leaveOut(overlay, 'session', foodKey(1))
      expect([affected, applied]).toEqual([AFFECTED, true])
      const day = readDay(overlay)
      expect(day).toMatchObject({ state: 'logged', kcal: 1800, drinksMilliliters: 1900 })
      expect(day.meals[0]).toEqual({ meal: 'breakfast', kcal: null, foods: [{ id: 'food-1', name: 'Porridge', kcal: 470, excludedBy: id }] })
      expect(day.meals[1]).toEqual(NUTRITION_DAY.meals[1])
      const was = rowOf(NUTRITION_MONTH, DAY)!
      const data = read(overlay)
      expect(rowOf(data, DAY)).toEqual({ ...was, kcal: was.kcal! - 470, entries: was.entries - 1 })
      expect(valueOf(data.calories!.figure, DAY)).toBe(was.kcal! - 470)
      expect(data.drinks).toEqual(NUTRITION_MONTH.drinks)
      writeThrough('DELETE', `${LIST}/${id}`, undefined, overlay)
      expect(readDay(overlay)).toBe(NUTRITION_DAY)
      expect(read(overlay)).toBe(NUTRITION_MONTH)
    })

    it('says in the corrections list that it was a food and on which day, the recording holding no time for it', () => {
      const overlay = createOverlay()
      readDay(overlay)
      leaveOut(overlay, 'session', foodKey(1))
      const { items } = applyOverlay(LIST, { items: [] }, overlay) as { items: { session?: unknown }[] }
      expect(items.map((item) => item.session)).toEqual([{ kind: 'food', localDate: DAY }])
    })

    it('leaves the day in the log, excluded, once each of its foods is', () => {
      const overlay = createOverlay()
      readDay(overlay)
      for (const n of [1, 2, 3, 4]) leaveOut(overlay, 'session', foodKey(n))
      expect(readDay(overlay)).toMatchObject({ state: 'excluded', kcal: null, overrideId: null })
      const data = read(overlay)
      expect(rowOf(data, DAY)).toMatchObject({ kcal: null, entries: 0, state: 'excluded', overrideId: null })
      expect(valueOf(data.calories!.figure, DAY)).toBeNull()
    })

    it("takes a drink of today off today's row, down to none, and gives it back", () => {
      const overlay = createOverlay()
      const today = { ...NUTRITION_DAY, localDate: '2026-12-23', state: null, kcal: null, meals: [], drinksMilliliters: 800, drinks: NUTRITION_DAY.drinks.slice(0, 2).map((one, n) => ({ ...one, milliliters: n === 0 ? 300 : 500 })) }
      const period = { ...NUTRITION_MONTH, drinksToday: { milliliters: 800 } }
      const readToday = () => (applyOverlay(`/api/v1/p/${PERSON}/nutrition/period?range=month`, period, overlay) as NutritionPeriodData).drinksToday
      applyOverlay(`/api/v1/p/${PERSON}/nutrition/day/2026-12-23`, today, overlay)
      expect(readToday()).toEqual({ milliliters: 800 })
      leaveOut(overlay, 'sample', drinkKey(1))
      expect(readToday()).toEqual({ milliliters: 300 })
      const { id } = leaveOut(overlay, 'sample', drinkKey(0))
      expect(readToday()).toEqual({ milliliters: null })
      writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${id}`, undefined, overlay)
      expect(readToday()).toEqual({ milliliters: 300 })
      writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
        scope: 'day_metric', targetKey: dayMetricTarget({ localDate: '2026-12-23', metric: 'hydration' }), action: 'exclude', reason: 'test',
      }, overlay)
      expect(readToday()).toEqual({ milliliters: null })
    })

    it('leaves a drink out of its day and its bar, and names the day once all are', () => {
      const overlay = createOverlay()
      readDay(overlay)
      const { id, affected } = leaveOut(overlay, 'sample', drinkKey(1))
      expect(affected).toEqual(AFFECTED)
      expect(readDay(overlay)).toMatchObject({ kcal: 2270, drinksMilliliters: 1400, drinks: [{ excludedBy: null }, { milliliters: 500, excludedBy: id }, {}, {}, {}] })
      expect(valueOf(read(overlay).drinks!.figure, DAY)).toBe(valueOf(NUTRITION_MONTH.drinks.figure, DAY)! - 500)
      for (const n of [0, 2, 3, 4]) leaveOut(overlay, 'sample', drinkKey(n))
      expect(readDay(overlay).drinksMilliliters).toBeNull()
      const { drinks } = read(overlay)
      expect(valueOf(drinks!.figure, DAY)).toBeNull()
      expect(drinks!.excludedDays).toEqual([DAY])
    })
  })

  it('refuses what the server refuses, and keeps nothing of it', () => {
    const overlay = createOverlay()
    const refused = (body: object) => expect(() => send(overlay, body)).toThrow(expect.objectContaining({ kind: 'config', status: 400 }))
    refused({ action: 'confirm', targetKey: dayMetricTarget({ localDate: DAY, metric: 'hydration' }) })
    refused({ action: 'confirm', scope: 'session', targetKey: 'some-session' })
    refused({ action: 'confirm', targetKey: dayMetricTarget({ localDate: DAY, metric: 'nutrition' }), correctedValue: 2000 })
    expect(overlay.overrides.size).toBe(0)
  })
})

describe('a source alias', () => {
  it('renames the source in the captured list, and clearing restores the captured name', () => {
    const overlay = createOverlay()
    const captured = { items: [{ sourceId: 'ab12', alias: null, displayName: 'ab12' }] }

    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/ab12/alias`, { alias: 'My watch' }, overlay)
    let composed = applyOverlay(`/api/v1/p/${PERSON}/sources`, captured, overlay) as { items: { alias: string | null }[] }
    expect(composed.items[0]?.alias).toBe('My watch')

    writeThrough('DELETE', `/api/v1/p/${PERSON}/sources/ab12/alias`, undefined, overlay)
    composed = applyOverlay(`/api/v1/p/${PERSON}/sources`, captured, overlay) as { items: { alias: string | null }[] }
    expect(composed.items[0]?.alias).toBeNull()
  })
})

describe('an unrelated read', () => {
  it('passes through untouched when the overlay is empty', () => {
    const overlay = createOverlay()
    const captured = { items: [1, 2, 3] }
    expect(applyOverlay(`/api/v1/p/${PERSON}/data-types`, captured, overlay)).toBe(captured)
  })
})

describe('the status panel', () => {
  // Shaped like composeStatus's own answer (packages/core/src/api/statusPanel.ts), trimmed to the
  // fields this overlay actually reads or rewrites - real fields (sync, lastDeliveryAtMs) carry no
  // signal for these tests, the same trimming the sessions fixture below applies to its own capture.
  const CAPTURED_STATUS = {
    connections: [
      {
        kind: 'google',
        problem: null,
        devices: [
          { sourceId: 'watch-1', name: 'Watch', lastReportedDate: '2026-09-20', stale: false, choice: null, metrics: [] },
          { sourceId: 'watch-2', name: 'Old watch', lastReportedDate: '2026-08-01', stale: true, choice: null, metrics: ['heart_rate', 'steps'] },
        ],
      },
    ],
    sync: null,
    problems: 1,
    hiddenDevices: 3,
  }

  it('answers the captured body untouched when nobody has written a choice', () => {
    const overlay = createOverlay()
    expect(applyOverlay('/api/status', CAPTURED_STATUS, overlay)).toBe(CAPTURED_STATUS)
  })

  it('removes a hidden source from the next /api/status read, and drops its stale count too', () => {
    const overlay = createOverlay()
    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/watch-2/panel`, { visible: false }, overlay)

    const composed = applyOverlay('/api/status', CAPTURED_STATUS, overlay) as typeof CAPTURED_STATUS
    expect(composed.connections[0]?.devices.map((d) => d.sourceId)).toEqual(['watch-1'])
    // watch-2 was the panel's one stale device - removing it leaves nothing to report a problem.
    expect(composed.problems).toBe(0)
    expect(composed.hiddenDevices).toBe(4)
    // The captured object itself is never mutated - a second read of the same fixture must still
    // answer the untouched capture, the way composeSeries' own clone-not-mutate comment explains.
    expect(CAPTURED_STATUS.connections[0]?.devices).toHaveLength(2)
  })

  it('marks a shown source with its choice without hiding an already-visible one', () => {
    const overlay = createOverlay()
    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/watch-1/panel`, { visible: true }, overlay)

    const composed = applyOverlay('/api/status', CAPTURED_STATUS, overlay) as typeof CAPTURED_STATUS
    const devices = composed.connections[0]?.devices ?? []
    expect(devices.map((d) => d.sourceId)).toEqual(['watch-1', 'watch-2'])
    expect(devices[0]?.choice).toBe(true)
    // A recomposed read still says what the quiet device stopped sending: the overlay rewrites
    // `choice` and filters rows, and every other field the capture carried passes through as is.
    expect(devices.map((d) => d.metrics)).toEqual([[], ['heart_rate', 'steps']])
  })

  // The Google connection's failing data types (StatusConnection.failures) are the capture's to
  // carry, not the overlay's to rewrite: a recomposed read keeps them as captured, and a capture
  // older than the field (CAPTURED_STATUS above has none) recomposes without inventing one.
  it('carries a captured failures list through a recomposed read, and adds none where there was none', () => {
    const failures = [{ dataType: 'steps', lastError: '[transient] 503 listing steps', lastErrorAtMs: 1 }]
    const captured = {
      ...CAPTURED_STATUS,
      connections: [{ ...CAPTURED_STATUS.connections[0]!, problem: 'sync_failed', failures }],
    }
    const overlay = createOverlay()
    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/watch-2/panel`, { visible: false }, overlay)

    const composed = applyOverlay('/api/status', captured, overlay) as typeof captured
    expect(composed.connections[0]?.failures).toEqual(failures)
    expect(composed.problems).toBe(1)
    const old = applyOverlay('/api/status', CAPTURED_STATUS, overlay) as { connections: Record<string, unknown>[] }
    expect('failures' in old.connections[0]!).toBe(false)
  })

  it('clearing a choice back to the default answers the captured row again', () => {
    const overlay = createOverlay()
    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/watch-2/panel`, { visible: false }, overlay)
    writeThrough('DELETE', `/api/v1/p/${PERSON}/sources/watch-2/panel`, undefined, overlay)

    const composed = applyOverlay('/api/status', CAPTURED_STATUS, overlay) as typeof CAPTURED_STATUS
    expect(composed.connections[0]?.devices.map((d) => d.sourceId)).toEqual(['watch-1', 'watch-2'])
    expect(composed.connections[0]?.devices[1]?.choice).toBeNull()
  })

  it('folds the same choice into the /sources listing as panelChoice', () => {
    const overlay = createOverlay()
    const captured = { items: [{ id: 'watch-2', displayName: 'Old watch', alias: null }] }
    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/watch-2/panel`, { visible: false }, overlay)

    const composed = applyOverlay(`/api/v1/p/${PERSON}/sources?activity=1`, captured, overlay) as
      { items: { panelChoice: boolean | null }[] }
    expect(composed.items[0]?.panelChoice).toBe(false)
  })
})

describe('the groups of the sources', () => {
  const activity = { lastReportedDate: '2026-09-20', reportingDates: 5, status: 'reporting', reportingNow: true, panelChoice: null }
  const item = (id: string, displayName: string) =>
    ({ id, externalId: id, displayName, alias: null, name: displayName, kind: 'device', createdAtMs: 0, defaultName: null, ...activity })
  const CAPTURED = {
    items: [item('w1', 'Pixel Watch 4'), item('w2', 'Google Pixel Watch 4'), item('s1', 'Scale')],
    groups: [
      { key: 'watch', name: 'Pixel Watch 4', alias: null, defaultName: null, sourceIds: ['w1', 'w2'], ownIds: ['w1', 'w2'], joined: [], returnsTo: null, ...activity },
      { key: 'scale', name: 'Scale', alias: null, defaultName: null, sourceIds: ['s1'], ownIds: ['s1'], joined: [], returnsTo: null, ...activity },
    ],
  }
  type Group = Omit<(typeof CAPTURED)['groups'][number], 'returnsTo' | 'alias' | 'panelChoice'>
    & { returnsTo: { name: string } | null, alias: string | null, panelChoice: boolean | null }
  const write = (overlay: ReturnType<typeof createOverlay>, method: string, path: string, body?: unknown) =>
    writeThrough(method, `/api/v1/p/${PERSON}/sources/${path}`, body, overlay)
  const read = (overlay: ReturnType<typeof createOverlay>): Group[] =>
    (applyOverlay(`/api/v1/p/${PERSON}/sources?activity=1`, CAPTURED, overlay) as { groups: Group[] }).groups

  it('are the captured ones until something is written', () => {
    expect(applyOverlay(`/api/v1/p/${PERSON}/sources`, CAPTURED, createOverlay())).toBe(CAPTURED)
  })

  it('let go of a source and take it back', () => {
    const overlay = createOverlay()
    expect(write(overlay, 'PUT', 'w2/ungrouped')).toEqual({ ungrouped: true })
    expect(read(overlay).map((g) => [g.name, g.sourceIds, g.returnsTo?.name])).toEqual([
      ['Pixel Watch 4', ['w1'], undefined], ['Google Pixel Watch 4', ['w2'], 'Pixel Watch 4'], ['Scale', ['s1'], undefined],
    ])
    expect(read(overlay)[1]).toMatchObject({ reportingDates: 5, reportingNow: true })
    expect(write(overlay, 'DELETE', 'w2/ungrouped')).toEqual({ ungrouped: false })
    expect(read(overlay).map((g) => g.sourceIds)).toEqual([['w1', 'w2'], ['s1']])
  })

  it('take one choice for every source, which the status panel follows', () => {
    const overlay = createOverlay()
    // The page has read the list before it can write to it.
    read(overlay)
    expect(write(overlay, 'PUT', 'w1/group-panel', { visible: false })).toEqual({ visible: false })
    expect(read(overlay).map((g) => g.panelChoice)).toEqual([false, null])
    const status = applyOverlay('/api/status', {
      connections: [{ kind: 'google', problem: null, devices: ['w1', 'w2', 's1'].map((sourceId) => ({ sourceId, choice: null, stale: false })) }],
      problems: 0, hiddenDevices: 0,
    }, overlay) as { connections: { devices: { sourceId: string }[] }[] }
    expect(status.connections[0]!.devices.map((d) => d.sourceId)).toEqual(['s1'])
    expect(write(overlay, 'DELETE', 'w2/group-panel')).toEqual({ visible: null })
    expect(read(overlay).map((g) => g.panelChoice)).toEqual([null, null])
  })

  it('carry a name given in this visit, and lose it again', () => {
    const overlay = createOverlay()
    write(overlay, 'PUT', 'w2/alias', { alias: 'My watch' })
    expect(read(overlay)[0]).toMatchObject({ name: 'My watch', alias: 'My watch' })
    write(overlay, 'DELETE', 'w2/alias')
    expect(read(overlay)[0]).toMatchObject({ name: 'Pixel Watch 4', alias: null })
  })

  it('join two rows into the one asked for, which keeps its place, and part them again', () => {
    const overlay = createOverlay()
    read(overlay)
    expect(write(overlay, 'PUT', 's1/joined', { with: 'w2' })).toEqual({ joined: true })
    expect(read(overlay)).toEqual([expect.objectContaining({
      name: 'Scale', sourceIds: ['s1', 'w1', 'w2'], ownIds: ['s1'],
      joined: [expect.objectContaining({ name: 'Pixel Watch 4', sourceIds: ['w1', 'w2'], reportingDates: 5 })],
    })])
    expect(write(overlay, 'DELETE', 'w1/joined')).toEqual({ joined: false })
    expect(read(overlay).map((g) => g.sourceIds)).toEqual([['s1'], ['w1', 'w2']])
  })

  it('part without a name that the other row was given meanwhile', () => {
    const overlay = createOverlay()
    read(overlay)
    write(overlay, 'PUT', 's1/alias', { alias: 'Mine' })
    write(overlay, 'PUT', 'w1/joined', { with: 's1' })
    read(overlay)
    write(overlay, 'PUT', 'w1/alias', { alias: 'Mine' })
    read(overlay)
    write(overlay, 'DELETE', 's1/joined')
    expect(read(overlay).map((g) => g.name)).toEqual(['Mine', 'Scale'])
  })

  it('are one line in the status panel once joined, under the connection with the last day', () => {
    const overlay = createOverlay()
    read(overlay)
    // No read of the list after it: the page asks for both at once.
    write(overlay, 'PUT', 's1/joined', { with: 'w1' })
    const line = (sourceId: string, lastReportedDate: string, stale: boolean) =>
      ({ sourceId, name: sourceId, lastReportedDate, stale, choice: null, metrics: stale ? ['steps'] : [] })
    const status = () => applyOverlay('/api/status', {
      connections: [
        { kind: 'google', problem: null, devices: [line('w1', '2026-09-01', true)] },
        { kind: 'phone', problem: null, devices: [line('s1', '2026-09-20', false)] },
      ],
      problems: 1, hiddenDevices: 0,
    }, overlay) as { problems: number, hiddenDevices: number, connections: { devices: object[] }[] }
    expect(status().connections.map((c) => c.devices)).toEqual([[], [expect.objectContaining({ sourceId: 's1', name: 'Scale', stale: false })]])
    expect(status().problems).toBe(0)
    write(overlay, 'PUT', 's1/group-panel', { visible: false })
    expect(status()).toMatchObject({ hiddenDevices: 1, connections: [{ devices: [] }, { devices: [] }] })
  })
})

describe('the order of the sources', () => {
  const URL = `/api/v1/p/${PERSON}/source-priority`
  const body = (configured: boolean, ...ids: string[]) => ({ configured, order: ids.map((sourceId) => ({ sourceId, configured })) })
  const CAPTURED = body(false, 'a', 'b', 'c')

  it('is the captured one until something moves', () => {
    expect(applyOverlay(URL, CAPTURED, createOverlay())).toBe(CAPTURED)
  })

  it('answers a move with the new order, and every read after it', () => {
    const overlay = createOverlay()
    applyOverlay(URL, CAPTURED, overlay)
    expect(writeThrough('PUT', URL, { sourceIds: ['b', 'a', 'c'] }, overlay)).toEqual(body(true, 'b', 'a', 'c'))
    expect(applyOverlay(URL, CAPTURED, overlay)).toEqual(body(true, 'b', 'a', 'c'))
  })

  it('goes back to the default order', () => {
    const overlay = createOverlay()
    applyOverlay(URL, CAPTURED, overlay)
    writeThrough('PUT', URL, { sourceIds: ['c', 'b', 'a'] }, overlay)
    applyOverlay(URL, CAPTURED, overlay)
    expect(writeThrough('PUT', URL, { sourceIds: [] }, overlay)).toEqual(CAPTURED)
    expect(applyOverlay(URL, CAPTURED, overlay)).toEqual(CAPTURED)
  })
})

// Every fixture below this line is copied verbatim (trimmed of provider-attribute noise that
// carries no signal for these tests) from a real file under demo/capture/out/, not hand built:
// the review that approved this task found every composer's shape tolerance untested against the
// real branch it exists for, with only the brief's own (wrong) fixture shapes covered. See the
// manifest keys named in each block below for exactly which capture each one came from.

describe('a real captured series body', () => {
  // demo/capture/out/manifest.json's
  // "/api/v1/p/demo/series?agg=sum&from=2026-09-01&metric=sleep_asleep_minutes&metric=steps&to=2026-09-30",
  // `steps` only - the real wire shape has no `series` wrapper and spells a point's day
  // `localDate`, not `date`, unlike this task's own brief.
  const REAL_STEPS_SERIES = {
    steps: {
      points: [
        { localDate: '2026-09-01', value: 7199, coverage: 1, source: 'merged', sourceMix: '[{"source":"927acb5da30fb1fd4d844a9e10723c10","hours":24}]', updatedAtMs: 1789321089021 },
        { localDate: '2026-09-02', value: 7218, coverage: 1, source: 'merged', sourceMix: '[{"source":"927acb5da30fb1fd4d844a9e10723c10","hours":24}]', updatedAtMs: 1789321089021 },
        { localDate: '2026-09-03', value: 12989, coverage: 1, source: 'merged', sourceMix: '[{"source":"927acb5da30fb1fd4d844a9e10723c10","hours":24}]', updatedAtMs: 1789321089021 },
        { localDate: '2026-09-04', value: 7378, coverage: 1, source: 'merged', sourceMix: '[{"source":"927acb5da30fb1fd4d844a9e10723c10","hours":24}]', updatedAtMs: 1789321089021 },
        { localDate: '2026-09-05', value: 6999, coverage: 1, source: 'merged', sourceMix: '[{"source":"927acb5da30fb1fd4d844a9e10723c10","hours":24}]', updatedAtMs: 1789321089021 },
        { localDate: '2026-09-06', value: 15031, coverage: 1, source: 'merged', sourceMix: '[{"source":"927acb5da30fb1fd4d844a9e10723c10","hours":24}]', updatedAtMs: 1789321089021 },
      ],
      reduction: null,
    },
  }

  it('drops the excluded day from the real, unwrapped shape', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-09-02', metric: 'steps' }),
      action: 'exclude',
      reason: 'watch on charger',
    }, overlay)

    const composed = applyOverlay(
      `/api/v1/p/${PERSON}/series?agg=sum&from=2026-09-01&metric=steps&to=2026-09-06`,
      REAL_STEPS_SERIES,
      overlay,
    ) as typeof REAL_STEPS_SERIES
    expect(composed.steps.points.map((p) => p.localDate)).toEqual([
      '2026-09-01', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06',
    ])
  })
})

describe('a real captured sources body', () => {
  // demo/capture/out/manifest.json's "/api/v1/p/demo/sources".
  const REAL_SOURCES = {
    items: [
      { id: '927acb5da30fb1fd4d844a9e10723c10', externalId: 'FITBIT', displayName: 'FITBIT', alias: null, name: 'FITBIT', kind: 'app', createdAtMs: 1789321089021 },
      { id: 'a595c27bd1062babb5b7e50ac025fa83', externalId: 'IOS', displayName: 'IOS', alias: null, name: 'IOS', kind: 'app', createdAtMs: 1789321089021 },
    ],
  }

  it("resolves the real `id` field, and clearing falls back to the real displayName, matching nameFor's own output", () => {
    const overlay = createOverlay()
    writeThrough('PUT', `/api/v1/p/${PERSON}/sources/927acb5da30fb1fd4d844a9e10723c10/alias`, { alias: 'My watch' }, overlay)
    let composed = applyOverlay(`/api/v1/p/${PERSON}/sources`, REAL_SOURCES, overlay) as typeof REAL_SOURCES
    expect(composed.items[0]).toMatchObject({ alias: 'My watch', name: 'My watch' })
    // Untouched: only the renamed source's row changes.
    expect(composed.items[1]).toEqual(REAL_SOURCES.items[1])

    writeThrough('DELETE', `/api/v1/p/${PERSON}/sources/927acb5da30fb1fd4d844a9e10723c10/alias`, undefined, overlay)
    composed = applyOverlay(`/api/v1/p/${PERSON}/sources`, REAL_SOURCES, overlay) as typeof REAL_SOURCES
    // nameFor falls back to the real captured displayName ('FITBIT'), not to the id, once the
    // alias clears - the same real branch the brief's own `ab12`/`ab12` fixture could never
    // exercise, since there the id and the fallback displayName were identical strings.
    expect(composed.items[0]).toMatchObject({ alias: null, name: 'FITBIT' })
  })
})

describe('intraday', () => {
  // demo/capture/out/manifest.json's
  // "/api/v1/p/demo/intraday?date=2026-09-06&metric=heart_rate&points=720&source=927acb5da30fb1fd4d844a9e10723c10",
  // first two points, trimmed to a length that keeps the test readable.
  const SOURCE = '927acb5da30fb1fd4d844a9e10723c10'
  const REAL_INTRADAY = {
    points: [
      { sourceId: SOURCE, utcMs: 1788645600000, min: 52, mean: 52, max: 52, n: 1, excluded: false },
      { sourceId: SOURCE, utcMs: 1788649200000, min: 53, mean: 53, max: 53, n: 1, excluded: false },
    ],
    reduction: null,
  }
  const intradayUrl = `/api/v1/p/${PERSON}/intraday?date=2026-09-06&metric=heart_rate&points=720&source=${SOURCE}`

  it("rewrites a corrected sample's min, mean and max, and leaves the other point alone", () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'sample',
      targetKey: sampleTarget({ source: SOURCE, metric: 'heart_rate', utcMs: 1788645600000 }),
      action: 'correct',
      correctedValue: 60,
      reason: 'strap slipped',
    }, overlay)

    const composed = applyOverlay(intradayUrl, REAL_INTRADAY, overlay) as typeof REAL_INTRADAY
    expect(composed.points[0]).toMatchObject({ min: 60, mean: 60, max: 60, excluded: false })
    expect(composed.points[1]).toEqual(REAL_INTRADAY.points[1])
  })

  it('flags an excluded sample rather than dropping it, so the chart can still anchor a marker on it', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'sample',
      targetKey: sampleTarget({ source: SOURCE, metric: 'heart_rate', utcMs: 1788649200000 }),
      action: 'exclude',
      reason: 'watch on charger',
    }, overlay)

    const composed = applyOverlay(intradayUrl, REAL_INTRADAY, overlay) as typeof REAL_INTRADAY
    expect(composed.points).toHaveLength(2)
    expect(composed.points[1]).toMatchObject({ excluded: true, min: 53 })
  })
})

describe('events', () => {
  it('writes the year of a mistyped date in four digits, as core does, so dates still compare as text', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/events`, { kind: 'travel', startedAtMs: Date.parse('0202-09-04T10:00:00Z') }, overlay)
    const { items } = applyOverlay(`/api/v1/p/${PERSON}/events?from=0202-09-04&to=0202-09-04`, { items: [] }, overlay) as { items: { localDate: string }[] }
    expect(items.map((item) => item.localDate)).toEqual(['0202-09-04'])
  })

  const eventsUrl = `/api/v1/p/${PERSON}/events?from=2026-09-01&to=2026-09-07`

  it('reads back an added event on the day it falls, and drops it once removed', () => {
    const overlay = createOverlay()
    const written = writeThrough('POST', `/api/v1/p/${PERSON}/events`, {
      kind: 'meal',
      startedAtMs: Date.parse('2026-09-02T10:00:00Z'),
      startedAtOffsetMinutes: 120,
      note: 'lunch',
    }, overlay) as { id: string }
    expect(written).toHaveProperty('id')

    const withEvent = applyOverlay(eventsUrl, { items: [] }, overlay) as { items: { localDate: string, kind: string, note: string | null }[] }
    expect(withEvent.items).toHaveLength(1)
    // 10:00 UTC + a 120 minute (UTC+2) offset is still 2026-09-02, not the next day.
    expect(withEvent.items[0]).toMatchObject({ localDate: '2026-09-02', kind: 'meal', note: 'lunch' })

    writeThrough('DELETE', `/api/v1/p/${PERSON}/events/${written.id}`, undefined, overlay)
    const afterRemoval = applyOverlay(eventsUrl, { items: [] }, overlay) as { items: unknown[] }
    expect(afterRemoval.items).toHaveLength(0)
  })
})

describe('a session-scope exclusion', () => {
  // demo/capture/out/manifest.json's "/api/v1/p/demo/sessions/e2836c272f9838b927be0f4ae9133caa"
  // (detail) and its matching row in
  // "/api/v1/p/demo/sessions?from=2026-09-06&kind=exercise&to=2026-09-06" (list), both trimmed of
  // the provider `attrs` blob, which carries no signal for this test.
  const SESSION_ID = 'e2836c272f9838b927be0f4ae9133caa'
  const REAL_SESSION_ROW = {
    id: SESSION_ID, kind: 'exercise', sourceId: '927acb5da30fb1fd4d844a9e10723c10',
    startMs: 1788670800000, endMs: 1788674067706, startOffsetMinutes: 120, endOffsetMinutes: 120,
    localDate: '2026-09-06', excluded: false, excludeReason: null,
  }
  const REAL_SESSION_DETAIL = { ...REAL_SESSION_ROW, cardioLoad: null, autoSplits: [], laps: [] }
  const detailUrl = `/api/v1/p/${PERSON}/sessions/${SESSION_ID}`
  const listUrl = `/api/v1/p/${PERSON}/sessions?from=2026-09-06&kind=exercise&to=2026-09-06`

  it('sets excluded and excludeReason on both the detail and the matching list row, so the workout page actually changes', () => {
    const overlay = createOverlay()
    const written = writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session',
      targetKey: sessionTarget(SESSION_ID),
      action: 'exclude',
      reason: 'GPS lost signal',
    }, overlay) as { id: string }

    const detail = applyOverlay(detailUrl, REAL_SESSION_DETAIL, overlay) as typeof REAL_SESSION_DETAIL
    expect(detail).toMatchObject({ excluded: true, excludeReason: 'GPS lost signal' })

    const list = applyOverlay(listUrl, { items: [REAL_SESSION_ROW], cursor: null }, overlay) as { items: typeof REAL_SESSION_ROW[] }
    expect(list.items[0]).toMatchObject({ excluded: true, excludeReason: 'GPS lost signal' })

    // Removing the override falls back to the captured (un-excluded) row, matching what a real
    // instance would answer once the row itself is gone: session scope has no opposing "include"
    // action to write, only the override's own removal.
    writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${written.id}`, undefined, overlay)
    const restored = applyOverlay(detailUrl, REAL_SESSION_DETAIL, overlay) as typeof REAL_SESSION_DETAIL
    expect(restored).toEqual(REAL_SESSION_DETAIL)
  })

  // The dashboard's "Today's activities" reads the same merged rows out of /glance's day.workouts,
  // not out of /sessions, so an overlay that marked only the two session routes left the dashboard
  // listing the workout unmarked right after the visitor excluded it. The rest of the glance is
  // captured figures and is left exactly as recorded; only the rows' two recorded fields change.
  it('marks the same workout in the glance, so the dashboard list agrees with the workout page', () => {
    const overlay = createOverlay()
    const glanceUrl = `/api/v1/p/${PERSON}/glance`
    const other = { ...REAL_SESSION_ROW, id: 'some-other-session' }
    const captured = {
      sleep: null,
      recovery: { score: 71 },
      day: { steps: { value: 8123 }, workouts: [REAL_SESSION_ROW, other] },
    }
    const written = writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session', targetKey: sessionTarget(SESSION_ID), action: 'exclude', reason: 'GPS lost signal',
    }, overlay) as { id: string }

    const glance = applyOverlay(glanceUrl, captured, overlay) as typeof captured
    expect(glance.day.workouts[0]).toEqual({ ...REAL_SESSION_ROW, excluded: true, excludeReason: 'GPS lost signal' })
    expect(glance.day.workouts[1]).toEqual(other)
    expect(glance.day.steps).toEqual(captured.day.steps)
    expect(glance.recovery).toEqual(captured.recovery)
    // The captured object itself is untouched: the manifest's response is shared by every read.
    expect(captured.day.workouts[0]!.excluded).toBe(false)

    writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${written.id}`, undefined, overlay)
    expect(applyOverlay(glanceUrl, captured, overlay)).toBe(captured)
  })

  // Since M9c the demo also replays a past day's glance (`/glance?day=`), whose "That day's
  // activities" list reads the same day.workouts rows. The url the transport hands applyOverlay is
  // the one the page asked for, query string and all, so the marking has to survive the query.
  it("marks the workout in a past day's glance too", () => {
    const overlay = createOverlay()
    const captured = {
      sleep: null, recovery: { score: 71 }, finished: true,
      day: { steps: { value: 8123 }, workouts: [REAL_SESSION_ROW] },
    }
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session', targetKey: sessionTarget(SESSION_ID), action: 'exclude', reason: 'GPS lost signal',
    }, overlay)

    const glance = applyOverlay(`/api/v1/p/${PERSON}/glance?day=2026-09-06`, captured, overlay) as typeof captured
    expect(glance.day.workouts[0]).toEqual({ ...REAL_SESSION_ROW, excluded: true, excludeReason: 'GPS lost signal' })
    expect(captured.day.workouts[0]!.excluded).toBe(false)
  })

  // The calendar's verdicts are sleep and steps against their bands, neither of which a session
  // exclusion touches, so its captured body is answered as it is even with an exclusion written.
  it('leaves the glance calendar as captured', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session', targetKey: sessionTarget(SESSION_ID), action: 'exclude', reason: 'GPS lost signal',
    }, overlay)
    const calendar = { month: '2026-09', firstDay: '2026-08-03', days: [{ localDate: '2026-09-06', sleep: 'within', steps: 'above' }] }
    expect(applyOverlay(`/api/v1/p/${PERSON}/glance/calendar?month=2026-09`, calendar, overlay)).toBe(calendar)
  })

  // The corrections list names a left out session by what the server says of it, so the demo has to say it too.
  it('says in the list of corrections what the left out workout or sleep recording was', () => {
    const overlay = createOverlay()
    const list = `/api/v1/p/${PERSON}/overrides`
    const leaveOut = (id: string) => writeThrough('POST', list, {
      scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: id,
    }, overlay)
    applyOverlay(detailUrl, { ...REAL_SESSION_DETAIL, attrs: { exerciseType: 'RUNNING' } }, overlay)
    const span = { id: 'night-1', startMs: 1788123220916, endMs: 1788152129424, startOffsetMinutes: 120, endOffsetMinutes: 120 }
    applyOverlay(`/api/v1/p/${PERSON}/night/2026-08-31`, { night: { localDate: '2026-08-31', sessionSpans: [span] } }, overlay)
    for (const id of [SESSION_ID, 'night-1', 'never-read']) leaveOut(id)

    const { items } = applyOverlay(list, { items: [] }, overlay) as { items: { reason: string, session?: unknown }[] }
    expect(items.map((item) => [item.reason, item.session])).toEqual([
      [SESSION_ID, { kind: 'exercise', startMs: 1788670800000, startOffsetMinutes: 120, localDate: '2026-09-06', exerciseType: 'RUNNING' }],
      ['night-1', { kind: 'sleep', startMs: 1788123220916, startOffsetMinutes: 120, localDate: '2026-08-31' }],
      ['never-read', undefined],
    ])
  })

  // Activity lists its workouts out of /activity/period, with `excluded` on each and no reason.
  describe('on Activity', () => {
    const HOUR = 3_600_000
    const row = (id: string, type: string, localDate: string, over = {}) => ({
      id, type, localDate, startMs: 0, endMs: HOUR, durationSeconds: 3000, distanceMeters: 5000 as number | null, filled: false, excluded: false, ...over,
    })
    const usualCount = { center: 1, low: 1, high: 1, thin: false }
    const time = {
      metric: 'workout_minutes', direction: 'neutral', value: 80, total: 240, days: 3,
      usual: { low: 70, high: 100 }, standing: 'within', judged: null,
      usualTotal: { low: 100, high: 200 }, totalStanding: 'above', totalJudged: null, daily: [],
    }
    const captured = {
      period: { today: '2026-09-07' },
      workoutCount: 5,
      workouts: [
        row('today', 'WALKING', '2026-09-07', { filled: true }), row('walk2', 'WALKING', '2026-09-06', { distanceMeters: 1000 }),
        row(SESSION_ID, 'RUNNING', '2026-09-06'), row('sauna', 'SAUNA', '2026-09-06'), row('gone', 'RUNNING', '2026-09-05', { excluded: true }),
        row('walk3', 'WALKING', '2026-09-04', { distanceMeters: null }), row('run2', 'RUNNING', '2026-08-30'),
      ],
      workoutMonths: [{ month: '2026-09', count: 4, seconds: 12_000 }, { month: '2026-08', count: 1, seconds: 3000 }],
      types: [
        // The day with a filled distance counts, and its estimate is not in the sum.
        { type: 'WALKING', count: 3, seconds: 9000, distanceMeters: 1000, usualCount, standing: 'above', judged: 'better' },
        { type: 'RUNNING', count: 2, seconds: 6000, distanceMeters: 10_000, usualCount, standing: 'above', judged: 'better' },
      ],
      more: [{ metric: 'floors', total: 10 }, time],
      hero: { metric: 'steps', value: 8000 },
    }
    const url = `/api/v1/p/${PERSON}/activity/period?anchor=2026-09-06&range=3months`
    const after = (...ids: string[]) => {
      const overlay = createOverlay()
      for (const id of ids) {
        writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, { scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: 'GPS lost signal' }, overlay)
      }
      return { overlay, data: applyOverlay(url, captured, overlay) as typeof captured }
    }

    it('marks the workout in the list and works out again what is added up from it', () => {
      const { data } = after(SESSION_ID)
      expect(data.workouts).toEqual(captured.workouts.map((own) => (own.id === SESSION_ID ? { ...own, excluded: true } : own)))
      expect(data.workoutCount).toBe(4)
      expect(data.workoutMonths).toEqual([{ month: '2026-09', count: 3, seconds: 9000 }, captured.workoutMonths[1]])
      expect(data.types).toEqual([captured.types[0], { ...captured.types[1], count: 1, seconds: 3000, distanceMeters: 5000, standing: 'within', judged: null }])
      expect(data.more).toEqual([captured.more[0], { ...time, total: 180, value: 60, standing: 'below', totalStanding: 'within' }])
      expect(data.hero).toBe(captured.hero)
    })

    it('leaves an estimated distance out of the sum, and prints no distance where none is left', () => {
      expect(after('today').data.types[0]).toMatchObject({ count: 2, distanceMeters: 1000 })
      expect(after('walk2').data.types.find(({ type }) => type === 'WALKING')).toMatchObject({ count: 2, distanceMeters: null })
    })

    it("takes today's workout out of the count, and out of no time, which runs to yesterday", () => {
      const { data } = after('today')
      expect(data.workoutCount).toBe(4)
      expect(data.more[1]).toEqual(time)
    })

    it('drops a month, a type and the time with the last workout in each', () => {
      const { data } = after(SESSION_ID, 'run2', 'walk2', 'walk3')
      expect(data.workoutMonths).toEqual([{ month: '2026-09', count: 1, seconds: 3000 }])
      expect(data.types.map(({ type, count }) => [type, count])).toEqual([['WALKING', 1]])
      expect(data.more).toEqual([captured.more[0]])
    })

    it('changes no count for one that was in none, and nothing once it is put back', () => {
      const { overlay, data } = after('sauna', 'gone')
      expect(data.workouts.filter(({ excluded }) => excluded).map(({ id }) => id)).toEqual(['sauna', 'gone'])
      expect({ ...data, workouts: captured.workouts }).toEqual(captured)
      for (const id of [...overlay.overrides.keys()]) writeThrough('DELETE', `/api/v1/p/${PERSON}/overrides/${id}`, undefined, overlay)
      expect(applyOverlay(url, captured, overlay)).toBe(captured)
    })
  })

  it('names each copy of a merged workout in the list of corrections', () => {
    const overlay = createOverlay()
    const list = `/api/v1/p/${PERSON}/overrides`
    applyOverlay(detailUrl, { ...REAL_SESSION_DETAIL, alternateIds: ['the-other-copy'] }, overlay)
    for (const id of [SESSION_ID, 'the-other-copy']) {
      writeThrough('POST', list, { scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: 'x' }, overlay)
    }
    const { items } = applyOverlay(list, { items: [] }, overlay) as { items: { session?: { localDate: string } }[] }
    expect(items.map((item) => item.session?.localDate)).toEqual(['2026-09-06', '2026-09-06'])
  })

  it('leaves an unrelated session out of the exclusion', () => {
    const overlay = createOverlay()
    writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session', targetKey: sessionTarget('some-other-session'), action: 'exclude', reason: 'x',
    }, overlay)
    const detail = applyOverlay(detailUrl, REAL_SESSION_DETAIL, overlay) as typeof REAL_SESSION_DETAIL
    expect(detail).toEqual(REAL_SESSION_DETAIL)
  })

  it("answers the write's own affected range once the session's date has been read, so invalidateAffected reaches the /sessions list", () => {
    // The real order a visitor's browser actually produces: WorkoutDetail mounts and reads the
    // session (which is what composeSessionDetail's own read-path recording exists for) before
    // AnnotatePanel can ever be opened to write an exclusion against it. WriteOverrideInput
    // carries no localDate of its own (useAnnotations.ts's own type), so without that prior read
    // this has nothing to answer with.
    const overlay = createOverlay()
    applyOverlay(detailUrl, REAL_SESSION_DETAIL, overlay)

    const written = writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session', targetKey: sessionTarget(SESSION_ID), action: 'exclude', reason: 'GPS lost signal',
    }, overlay) as { affected: { from: string, to: string } | null }

    // Not decoration: this is the exact range invalidateAffected (useAnnotations.ts) scans every
    // cached query's own {from, to} key params against, which is how a demo visitor returning to
    // Activity within staleTime sees the session they just excluded actually struck through in the
    // list, not merely on the detail page invalidateResource(..., 'session') already covers.
    expect(written.affected).toEqual({ from: '2026-09-06', to: '2026-09-06' })
  })

  it('answers null, not a guess, for a session this overlay has never read', () => {
    const overlay = createOverlay()
    const written = writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session', targetKey: sessionTarget(SESSION_ID), action: 'exclude', reason: 'x',
    }, overlay) as { affected: unknown }
    expect(written.affected).toBeNull()
  })
})

describe('notes upsert semantics', () => {
  it('replaces a captured day rather than doubling it, matching one-note-per-person-per-day', () => {
    const overlay = createOverlay()
    const captured = { items: [{ id: 'captured-1', localDate: '2026-09-02', body: 'original', updatedAtMs: 1 }] }
    writeThrough('PUT', `/api/v1/p/${PERSON}/notes/2026-09-02`, { body: 'edited' }, overlay)

    const composed = applyOverlay(notesUrl, captured, overlay) as { items: { localDate: string, body: string }[] }
    expect(composed.items).toHaveLength(1)
    expect(composed.items[0]).toMatchObject({ localDate: '2026-09-02', body: 'edited' })
  })
})

describe('quick logging', () => {
  // The demo clock's own day (DEMO_CLOCK_MS, midday on 2026-09-06 in Amsterdam) and the day before.
  // What a day's log then says is demo-client.test.ts's, since the client works that out from the lists.
  const TODAY = '2026-09-06'
  const YESTERDAY = '2026-09-05'

  it("files a past day's tap at 21:00 local on that day, and today's at the demo's own time", () => {
    const overlay = createOverlay()
    const tap = (day: string) => writeThrough('POST', `/api/v1/p/${PERSON}/quick-log`, { kind: ' alcohol ', day }, overlay)
    // 21:00 CEST is 19:00 UTC. The kind is trimmed, as the route trims it.
    expect(tap(YESTERDAY)).toMatchObject({
      kind: 'alcohol', localDate: YESTERDAY, startedAtMs: Date.parse('2026-09-05T19:00:00Z'), startedAtOffsetMinutes: 120, endedAtMs: null,
    })
    expect(tap(TODAY)).toMatchObject({ localDate: TODAY })
  })

  it('refuses a day after today, as the route does', () => {
    expect(() => writeThrough('POST', `/api/v1/p/${PERSON}/quick-log`, { kind: 'caffeine', day: '2026-09-07' }, createOverlay()))
      .toThrow('2026-09-07 is after today')
  })

  it('puts a mood in the list of moods, over a captured one, and takes a cleared one out', () => {
    const overlay = createOverlay()
    const url = `/api/v1/p/${PERSON}/moods?from=2026-09-01&to=2026-09-06`
    const captured = { items: [{ localDate: YESTERDAY, score: 2, updatedAtMs: 1 }, { localDate: '2026-09-04', score: 5, updatedAtMs: 1 }] }
    expect(applyOverlay(url, captured, overlay)).toBe(captured)
    writeThrough('PUT', `/api/v1/p/${PERSON}/moods/${TODAY}`, { score: 4 }, overlay)
    writeThrough('PUT', `/api/v1/p/${PERSON}/moods/${YESTERDAY}`, { score: 3 }, overlay)
    writeThrough('PUT', `/api/v1/p/${PERSON}/moods/2026-08-01`, { score: 1 }, overlay)
    writeThrough('DELETE', `/api/v1/p/${PERSON}/moods/2026-09-04`, undefined, overlay)
    const { items } = applyOverlay(url, captured, overlay) as { items: { localDate: string, score: number }[] }
    expect(items.map(({ localDate, score }) => [localDate, score])).toEqual([[TODAY, 4], [YESTERDAY, 3]])
  })

  it('answers the saved chips, trimmed', () => {
    const overlay = createOverlay()
    expect(writeThrough('PUT', `/api/v1/p/${PERSON}/quick-log/presets`, { kinds: ['caffeine', ' sauna '] }, overlay))
      .toEqual({ kinds: ['caffeine', 'sauna'] })
    expect(applyOverlay(`/api/v1/p/${PERSON}/quick-log/presets`, { kinds: ['illness'] }, overlay)).toEqual({ kinds: ['caffeine', 'sauna'] })
  })
})

describe('a workout marked as strength training in the demo', () => {
  it('is stored and listed, where confirming a session any other way is refused', () => {
    const overlay = createOverlay()
    const post = (scope: string) => writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope, targetKey: JSON.stringify({ session: 'w1' }), action: 'confirm', reason: 'r',
    }, overlay)
    expect(() => post('session')).toThrow()
    post('session_strength')
    expect([...overlay.overrides.values()].map((row) => row.scope)).toEqual(['session_strength'])
  })

  it('gives way to the opposite answer', () => {
    const overlay = createOverlay()
    const post = (action: string, session = 'w1') => writeThrough('POST', `/api/v1/p/${PERSON}/overrides`, {
      scope: 'session_strength', targetKey: JSON.stringify({ session }), action, reason: 'r',
    }, overlay)
    post('confirm')
    post('confirm', 'w2')
    post('exclude')
    expect([...overlay.overrides.values()].map((row) => [row.targetKey, row.action])).toEqual([['{"session":"w2"}', 'confirm'], ['{"session":"w1"}', 'exclude']])
  })
})
