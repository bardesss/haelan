import type { PersonQuery } from './personQuery.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { LOGGED_DAYS, partlyLogged } from './loggedDays.ts'
import type { DateSpan } from './periodBounds.ts'
import { readPoints } from './periodRead.ts'

export type FoodDayState = 'logged' | 'partly' | 'confirmed' | 'excluded' | 'today'

/** A span's days as the food log shows them. The period and the day read share it, so they agree on every day. */
export interface FoodDays {
  /** Calories by day, without the excluded days, and from before the span as far as judging it needs. */
  kcal: ReadonlyMap<string, number>
  partly: ReadonlySet<string>
  /** Excluded dates, each with its override's id. */
  excluded: ReadonlyMap<string, string>
  stateOf: (localDate: string) => FoodDayState
  /** What undoes the day's exclusion or confirmation. */
  overrideIdOf: (localDate: string) => string | null
}

/** A day whose every food was thrown out by itself reads as excluded: it has foods and none of them counts. */
export const foodStateOf = (days: FoodDays, localDate: string, entries: number): FoodDayState =>
  (entries === 0 ? 'excluded' : days.stateOf(localDate))

export function readFoodDays(q: PersonQuery, input: { span: DateSpan, today: string, source?: string }): FoodDays {
  const { span, today, source } = input
  const excluded = q.exclusionsOf('nutrition')
  const confirmed = q.confirmationsOf('nutrition')
  const from = shiftLocalDate(span.from, -LOGGED_DAYS.windowDays)
  const kcal = readFoodValues(q, { metric: 'nutrition', span: { from, to: span.to }, source, excluded })
  const partly = partlyLogged(kcal, new Set(confirmed.keys()))
  return {
    kcal,
    partly,
    excluded,
    stateOf: (localDate) => {
      if (excluded.has(localDate)) return 'excluded'
      if (localDate === today) return 'today'
      if (partly.has(localDate)) return 'partly'
      return confirmed.has(localDate) ? 'confirmed' : 'logged'
    },
    overrideIdOf: (localDate) => excluded.get(localDate) ?? confirmed.get(localDate) ?? null,
  }
}

/**
 * A daily total by day, less the excluded days. Derivation drops those rows too, but only once it
 * has caught up, and until then the log would call a day excluded that still counts.
 */
export function readFoodValues(
  q: PersonQuery, o: { metric: string, span: DateSpan, source?: string, excluded: ReadonlyMap<string, string> },
): Map<string, number> {
  return new Map(readPoints(q, { ...o, agg: 'sum' })
    .filter((point) => !o.excluded.has(point.localDate)).map((point) => [point.localDate, point.value]))
}
