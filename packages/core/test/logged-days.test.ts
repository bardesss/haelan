import { describe, expect, it } from 'vitest'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { countedValues, mealValues, partlyLogged, sharesOf, weekBars } from '../src/query/loggedDays.ts'

const DAY = '2026-08-20'
const none: ReadonlySet<string> = new Set()
const back = (days: number) => shiftLocalDate(DAY, -days)
/** `count` days of `kcal` each, the newest `from` days before DAY. */
const earlier = (count: number, kcal: number, from = 1): [string, number][] =>
  Array.from({ length: count }, (_, i) => [back(from + i), kcal])
const flaggedOn = (entries: [string, number][], value: number, confirmed = none) =>
  partlyLogged(new Map([...entries, [DAY, value]]), confirmed).has(DAY)

describe('partlyLogged', () => {
  it('needs 14 earlier days with calories', () => {
    expect(flaggedOn(earlier(13, 2000), 100)).toBe(false)
    expect(flaggedOn(earlier(14, 2000), 100)).toBe(true)
  })

  it('flags under half of the median, not half itself', () => {
    expect(flaggedOn(earlier(14, 2000), 1000)).toBe(false)
    expect(flaggedOn(earlier(14, 2000), 999)).toBe(true)
  })

  it('takes the mean of the middle two on an even count', () => {
    const entries = [...earlier(7, 1000), ...earlier(7, 3000, 8)]
    expect(flaggedOn(entries, 1000)).toBe(false)
    expect(flaggedOn(entries, 999)).toBe(true)
  })

  it('looks 60 days back and no further', () => {
    expect(flaggedOn([...earlier(13, 2000), [back(60), 2000]], 100)).toBe(true)
    expect(flaggedOn([...earlier(13, 2000), [back(61), 2000]], 100)).toBe(false)
  })

  it('leaves the day itself and later days out of the median', () => {
    expect(flaggedOn([...earlier(13, 2000), [shiftLocalDate(DAY, 1), 2000]], 100)).toBe(false)
  })

  it('counts a confirmed day', () => {
    expect(flaggedOn(earlier(14, 2000), 100, new Set([DAY]))).toBe(false)
  })

  it('returns every flagged day, not only the last', () => {
    const kcal = new Map([...earlier(14, 2000, 2), [back(1), 500], [DAY, 500]])
    expect(partlyLogged(kcal, none)).toEqual(new Set([back(1), DAY]))
  })

  it('flags nothing for somebody who only logs breakfast', () => {
    const kcal = new Map(Array.from({ length: 90 }, (_, i): [string, number] => [back(i), 380 + (i % 5) * 10]))
    expect(partlyLogged(kcal, none).size).toBe(0)
  })

  it('keeps days of 0 kcal out of the median and flags them', () => {
    // Counted into the median, twenty zeroes would pull it to 0 and excuse the 999.
    const entries = [...earlier(14, 2000), ...earlier(20, 0, 15)]
    expect(flaggedOn(entries, 999)).toBe(true)
    expect(flaggedOn(entries, 0)).toBe(true)
    expect(flaggedOn([...earlier(13, 2000), ...earlier(20, 0, 14)], 100)).toBe(false)
  })

  it('stops flagging a real change within 35 days', () => {
    const before = earlier(60, 2200)
    const after = Array.from({ length: 60 }, (_, i): [string, number] => [shiftLocalDate(DAY, i), 900])
    const flagged = partlyLogged(new Map([...before, ...after]), none)
    expect(flagged.has(DAY)).toBe(true)
    expect(after.slice(35).filter(([date]) => flagged.has(date))).toEqual([])
  })
})

describe('countedValues', () => {
  it('drops partly logged days, today and later days', () => {
    const values = new Map([[back(2), 2000], [back(1), 300], [DAY, 1500], [shiftLocalDate(DAY, 1), 1800]])
    expect(countedValues(values, new Set([back(1)]), DAY)).toEqual(new Map([[back(2), 2000]]))
  })
})

describe('mealValues', () => {
  it('gives a counted day with other meals 0, and leaves the rest absent', () => {
    const meal = new Map([[back(3), 400], [back(1), 300]])
    const anyMeal = new Set([back(3), back(2), back(1)])
    const counted = new Set([back(4), back(3), back(2)])
    expect(mealValues(meal, anyMeal, counted)).toEqual(new Map([[back(3), 400], [back(2), 0]]))
  })
})

describe('weekBars', () => {
  // 2026-08-03 is a Monday.
  const bounds = { from: '2026-08-01', to: '2026-08-31' }

  it('gives a week of 2 days no value and a week of 3 their mean', () => {
    const values = new Map([['2026-08-03', 1800], ['2026-08-04', 2000], ['2026-08-10', 1800], ['2026-08-11', 2000], ['2026-08-16', 2500]])
    expect(weekBars(values, bounds, '2026-08-16', '3months')).toEqual([
      { from: '2026-08-01', to: '2026-08-02', value: null, days: 0 },
      { from: '2026-08-03', to: '2026-08-09', value: null, days: 2 },
      { from: '2026-08-10', to: '2026-08-16', value: 2100, days: 3 },
    ])
  })

  it('clips the last week to lastDay and leaves later values out', () => {
    const values = new Map([['2026-07-31', 9000], ['2026-08-03', 100], ['2026-08-04', 200], ['2026-08-05', 300], ['2026-08-06', 9000]])
    expect(weekBars(values, bounds, '2026-08-05', '3months')).toEqual([
      { from: '2026-08-01', to: '2026-08-02', value: null, days: 0 },
      { from: '2026-08-03', to: '2026-08-05', value: 200, days: 3 },
    ])
  })

  it('stops at the end of the bounds', () => {
    const weeks = weekBars(new Map(), bounds, '2026-09-20', '3months')
    expect(weeks.at(-1)).toEqual({ from: '2026-08-31', to: '2026-08-31', value: null, days: 0 })
  })

  it('counts the weeks of a rolling range back from lastDay', () => {
    expect(weekBars(new Map(), bounds, '2026-08-16', '90days').map((w) => [w.from, w.to])).toEqual([
      ['2026-08-01', '2026-08-02'], ['2026-08-03', '2026-08-09'], ['2026-08-10', '2026-08-16'],
    ])
    expect(weekBars(new Map(), bounds, '2026-08-13', '90days').map((w) => [w.from, w.to])).toEqual([
      ['2026-08-01', '2026-08-06'], ['2026-08-07', '2026-08-13'],
    ])
  })

  it('has no weeks before the period begins', () => {
    expect(weekBars(new Map(), { from: '2026-08-05', to: '2026-08-31' }, '2026-08-04', '3months')).toEqual([])
  })
})

describe('sharesOf', () => {
  it('gives whole percents of the calories that add up to 100', () => {
    expect(sharesOf(85, 252, 81)).toEqual({ protein: 16, carbs: 49, fat: 35 })
  })

  it('gives a leftover point to the first in order when the remainders tie', () => {
    // 36 kcal from each, so a third each.
    expect(sharesOf(9, 9, 4)).toEqual({ protein: 34, carbs: 33, fat: 33 })
  })

  it('has no shares when all three are 0', () => {
    expect(sharesOf(0, 0, 0)).toBeNull()
  })
})
