import { calendarLayout } from './calendar.js'

/**
 * A period's days in Monday-to-Sunday weeks (calendarLayout's), for the range charts' points on
 * 3 months and Year. Clipped to the days given, so the first and last week hold only the days the
 * period does. `days` come in date order; a week none of them falls in is left out.
 */
export function weekGroups<T extends { date: string }>(days: readonly T[]): T[][] {
  const { cells } = calendarLayout(days.map((day) => day.date))
  const groups: T[][] = []
  cells.forEach((cell, index) => { (groups[cell.week] ??= []).push(days[index]!) })
  return groups.filter((group) => group !== undefined)
}
