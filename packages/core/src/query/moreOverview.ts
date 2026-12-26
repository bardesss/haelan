// The app's More page: one number for each page it leads to, each the number that page itself shows.
// Computed on read, by the reads of those pages.
//
// - Session kinds: those of the reads it asks (food for Nutrition, exercise and sleep for Records).
// - Override actions: those the same reads honour; an excluded weigh-in or food day is not the latest.
// - Thinned: no.
import type { PersonQuery } from './personQuery.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { showsNutrition } from '../api/intake.ts'
import { loggedOn } from '../api/logbook.ts'
import type { LogbookSource } from '../api/logbook.ts'
import type { AllTime, NewestRecord } from './allTime.ts'
import { bodyLineOf } from './bodyLine.ts'
import { ARCHIVE_START, bodyReadingsOf } from './bodyReadings.ts'
import { readFoodValues } from './foodDays.ts'
import { readDayVitals } from './healthDay.ts'

export interface MoreOverviewInput {
  today: string
  /** The data types this person switched off, which decide whether there is a Nutrition page. */
  excludedDataTypes: readonly string[]
  logbook: LogbookSource
}
export interface MoreOverview {
  /** Null while it cannot be worked out. */
  bodyAge: { years: number } | null
  /**
   * Today's vitals outside their usual, or yesterday's while today has no count yet, as the glance
   * falls back in the morning; `localDate` says which. Null when neither day has a count.
   */
  health: { outside: number, of: number, localDate: string } | null
  /**
   * What the Weight page says over the 30 days up to today: the smoothed weight, or the last weigh-in
   * as it was read when it is older than that. `localDate` is the day of that weigh-in.
   */
  weight: { grams: number, localDate: string } | null
  /** The last day with calories; both null for somebody with drinks only. Null hides the page. */
  nutrition: { kcal: number | null, localDate: string | null } | null
  /** Things logged today: a mood, a note, and every event that began today. */
  logbook: { today: number }
  /** The newest record Records leads with, `value` in the whole units `allTime` gives it in. */
  records: { newest: NewestRecord, value: number } | null
}

export function readMoreOverview(q: PersonQuery, input: MoreOverviewInput): MoreOverview {
  const { today } = input
  const { current } = q.bodyAge({ today })
  return {
    bodyAge: current !== null && current.enough ? { years: current.bodyAge } : null,
    health: healthOf(q, today),
    weight: weightOf(q, today),
    nutrition: nutritionOf(q, today, new Set(input.excludedDataTypes)),
    logbook: { today: loggedOn(input.logbook, today) },
    records: recordOf(q.allTime({ today })),
  }
}

function healthOf(q: PersonQuery, today: string): MoreOverview['health'] {
  for (const localDate of [today, shiftLocalDate(today, -1)]) {
    const { outside, of } = readDayVitals(q, localDate).summary
    if (of > 0) return { outside, of, localDate }
  }
  return null
}

const WEIGHT_DAYS = 30

function weightOf(q: PersonQuery, today: string): MoreOverview['weight'] {
  const last = bodyLineOf(bodyReadingsOf(q, { metric: 'weight', agg: 'last', to: today })).points.at(-1)
  if (last === undefined) return null
  const recent = last.localDate >= shiftLocalDate(today, 1 - WEIGHT_DAYS)
  return { grams: recent ? last.line : last.reading, localDate: last.localDate }
}

function nutritionOf(q: PersonQuery, today: string, excluded: ReadonlySet<string>): MoreOverview['nutrition'] {
  const choices = Object.entries(q.storedIntake()).map(([id, stored]) => ({ id, ...stored, excluded: excluded.has(id) }))
  if (!showsNutrition(choices)) return null
  const kcal = readFoodValues(q, { metric: 'nutrition', span: { from: ARCHIVE_START, to: today }, excluded: q.exclusionsOf('nutrition') })
  const last = [...kcal].reduce<[string, number] | null>((best, day) => (best === null || day[0] > best[0] ? day : best), null)
  return { kcal: last?.[1] ?? null, localDate: last?.[0] ?? null }
}

function recordOf({ newest, records, sessionRecords }: AllTime): MoreOverview['records'] {
  if (newest === null) return null
  const held = newest.of === 'day'
    ? records.find((r) => r.metric === newest.metric)
    : sessionRecords.find((r) => r.category === newest.category && r.kind === newest.kind)
  return held === undefined ? null : { newest, value: held.value }
}
