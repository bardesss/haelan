import { shiftLocalDate } from '../derive/localDay.ts'
import { minDate, weeksIn } from './periodBounds.ts'
import type { DateSpan } from './periodBounds.ts'

/**
 * Which days of a food log count. A day somebody stopped logging halfway looks like a light day,
 * so it is judged against their own earlier days and left out when it falls far short of them.
 */
export const LOGGED_DAYS = { windowDays: 60, minDays: 14, share: 0.5, weekMinDays: 3, burnedShare: 0.7 } as const

/** Of a non-empty list sorted low to high; an even count takes the mean of the middle two. */
function medianOf(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * The days under half the median of the calories logged in the 60 days before them. A day of 0 kcal
 * (black coffee) stays out of that median, and earlier flagged days stay in it, so somebody who
 * really starts eating less stops being flagged after about a month.
 */
export function partlyLogged(kcal: ReadonlyMap<string, number>, confirmed: ReadonlySet<string>): Set<string> {
  const partly = new Set<string>()
  const days = [...kcal].sort(([a], [b]) => (a < b ? -1 : 1))
  for (const [at, [date, value]] of days.entries()) {
    if (confirmed.has(date)) continue
    const from = shiftLocalDate(date, -LOGGED_DAYS.windowDays)
    const before: number[] = []
    for (let i = at - 1; i >= 0 && days[i]![0] >= from; i--) {
      if (days[i]![1] > 0) before.push(days[i]![1])
    }
    if (before.length < LOGGED_DAYS.minDays) continue
    if (value < LOGGED_DAYS.share * medianOf(before.sort((a, b) => a - b))) partly.add(date)
  }
  return partly
}

/** The values a figure rests on: finished days that do not look partly logged. */
export function countedValues(
  values: ReadonlyMap<string, number>, partly: ReadonlySet<string>, today: string,
): Map<string, number> {
  return new Map([...values].filter(([date]) => date < today && !partly.has(date)))
}

/** One meal over the counted days. A day with other meals but not this one is 0, not missing. */
export function mealValues(
  meal: ReadonlyMap<string, number>, anyMeal: ReadonlySet<string>, counted: ReadonlySet<string>,
): Map<string, number> {
  return new Map([...counted].filter((date) => anyMeal.has(date)).map((date) => [date, meal.get(date) ?? 0]))
}

/** The mean per Monday-start week of `bounds` up to `lastDay`; too few days with a value is a gap. */
export function weekBars(
  values: ReadonlyMap<string, number>, bounds: DateSpan, lastDay: string,
): { from: string, to: string, value: number | null, days: number }[] {
  const to = minDate(bounds.to, lastDay)
  if (to < bounds.from) return []
  return weeksIn({ from: bounds.from, to }).map((week) => {
    const logged = [...values].filter(([date]) => date >= week.from && date <= week.to).map(([, value]) => value)
    const value = logged.length < LOGGED_DAYS.weekMinDays ? null : logged.reduce((sum, v) => sum + v, 0) / logged.length
    return { ...week, value, days: logged.length }
  })
}

/**
 * Each of protein, carbs and fat as a whole percent of the calories from the three, at 4, 4 and 9
 * kcal a gram. Points lost to rounding down go to the largest remainders, so they add up to 100.
 */
export function sharesOf(protein: number, carbs: number, fat: number): { protein: number, carbs: number, fat: number } | null {
  const kcal = [protein * 4, carbs * 4, fat * 9]
  const total = kcal[0]! + kcal[1]! + kcal[2]!
  if (total === 0) return null
  const exact = kcal.map((k) => (k * 100) / total)
  const whole = exact.map(Math.floor)
  const left = 100 - whole[0]! - whole[1]! - whole[2]!
  const byRemainder = [0, 1, 2].sort((a, b) => (exact[b]! - whole[b]!) - (exact[a]! - whole[a]!))
  for (const i of byRemainder.slice(0, left)) whole[i]! += 1
  return { protein: whole[0]!, carbs: whole[1]!, fat: whole[2]! }
}
