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

/** One figure of a week, reduced from the days that carry it; null, a gap on the chart, where none does. */
export function overPresent<T>(group: readonly T[], pick: (day: T) => number | null, reduce: (values: number[]) => number): number | null {
  const present = group.map(pick).filter((value): value is number => value !== null)
  return present.length === 0 ? null : reduce(present)
}

/** What names a range chart's point in its tooltip and table: a day's date, a week's first and last day. */
export const pointName = (point: { date: string, to?: string }): string =>
  (point.to === undefined ? point.date : `${point.date} – ${point.to}`)
