import { localHourStartUtcMs } from './localDay.ts'
import { rollUpDay, MERGED_SOURCE } from './rollup.ts'
import type { DailyRow, SampleLike } from './rollup.ts'
import type { Priority } from './priority.ts'

export interface MixEntry {
  source: string
  hours: number
}

export interface MergeDayInput {
  personId: string
  localDate: string
  /** One person, one local day, per source, and already override applied. */
  rows: readonly SampleLike[]
  /** heldDrinks' rows: they hold their hour for their source and are in no figure. */
  held?: readonly SampleLike[]
  priority: Priority
}

/**
 * The drinks thrown out by themselves. A reading thrown out is a device's error, and another device
 * may fill its hour. A drink thrown out was not drunk or was logged twice, and the hour's other
 * source can hold its copy: counting that instead would leave the day as it was, or raise it.
 */
export function heldDrinks(rows: readonly SampleLike[], kept: readonly SampleLike[]): SampleLike[] {
  const drinks = rows.filter((row) => row.metric === 'hydration')
  if (drinks.length === 0) return drinks
  const counted = new Set(kept)
  return drinks.filter((row) => !counted.has(row))
}

/**
 * The hour-by-hour choice mergeDay makes, on its own: per metric, per local hour, the rows of the
 * one source that wins by priority, re-sourced as merged, and how many hours each source won.
 * Exported because the glance's steps pace counts a partial day and must count it exactly the way
 * the daily total is counted (query/glance.ts, readStepsPace); two copies of this loop would be two
 * answers to "how many steps by 14:05" that could disagree.
 */
export function selectHourWinners<R extends SampleLike>(
  rows: readonly R[], priority: Priority, held: readonly R[] = [],
): { winning: R[], mixes: Map<string, Map<string, number>> } {
  // metric -> instant the local hour began -> source -> rows
  // Sources that disagree on the offset by a fraction of an hour get different keys. That is rare,
  // and the instant key is right for whole-hour mismatches.
  const byMetric = new Map<string, Map<number, Map<string, R[]>>>()

  const bucketOf = (row: R): R[] | null => {
    // A null is a reading the device did not take, so it cannot win an hour. Letting it win
    // would hand the hour to a source that observed nothing and hide the one that did.
    if (row.value === null) return null
    const hour = localHourStartUtcMs(row.utcMs, row.tzOffsetMinutes)
    let byHour = byMetric.get(row.metric)
    if (!byHour) { byHour = new Map(); byMetric.set(row.metric, byHour) }
    let bySource = byHour.get(hour)
    if (!bySource) { bySource = new Map(); byHour.set(hour, bySource) }
    let bucket = bySource.get(row.sourceId)
    if (!bucket) { bucket = []; bySource.set(row.sourceId, bucket) }
    return bucket
  }
  for (const row of rows) bucketOf(row)?.push(row)
  // An empty bucket can win its hour, which then counts nothing.
  for (const row of held) bucketOf(row)

  const winning: R[] = []
  const mixes = new Map<string, Map<string, number>>()

  for (const [metric, byHour] of byMetric) {
    const hoursWon = new Map<string, number>()
    for (const bySource of byHour.values()) {
      let winner: string | null = null
      let best = Number.POSITIVE_INFINITY
      for (const source of bySource.keys()) {
        const rank = priority.rank(metric, source)
        // The id breaks a tie, so the winner never depends on Map insertion order, which is
        // whatever order the rows happened to arrive in. rank is always finite, so the first
        // candidate always takes the left branch and the tie branch never sees a null winner.
        if (rank < best || (rank === best && source < winner!)) {
          best = rank
          winner = source
        }
      }
      if (winner === null || bySource.get(winner)!.length === 0) continue
      for (const row of bySource.get(winner)!) winning.push({ ...row, sourceId: MERGED_SOURCE })
      hoursWon.set(winner, (hoursWon.get(winner) ?? 0) + 1)
    }
    mixes.set(metric, hoursWon)
  }

  return { winning, mixes }
}

/**
 * Choosing between sources, per metric, per local hour. Master design section 9: sum within a
 * source, choose between sources, and fill a gap from a lower priority source rather than
 * averaging two devices into a number neither of them measured.
 *
 * The hour is the bucket because coverageOf already partitions the day that way, so a merged
 * row's mix and its coverage describe the same hours on every day except a daylight saving
 * change. There the repeated hour is its own bucket here, while coverage stays capped at 24.
 *
 * It decides only which rows survive. The arithmetic stays rollUpDay's, run over the winning
 * rows with their source rewritten, so a merged mean and a per source mean cannot come to
 * disagree about what a mean is.
 */
export function mergeDay(input: MergeDayInput): DailyRow[] {
  const { winning, mixes } = selectHourWinners(input.rows, input.priority, input.held)
  const rows = rollUpDay({ personId: input.personId, localDate: input.localDate, rows: winning })
  return rows.map((row) => ({
    ...row,
    sourceMix: encodeMix([...(mixes.get(row.metric) ?? new Map<string, number>())]
      .map(([source, hours]) => ({ source, hours }))),
  }))
}

/**
 * Hours descending, then source ascending. A stable string matters because M2e's rebuild
 * regenerates these rows, and a reordered mix would read as a changed merge.
 */
export function encodeMix(entries: readonly MixEntry[]): string {
  const ordered = [...entries].sort((a, b) => (
    b.hours - a.hours || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0)
  ))
  return JSON.stringify(ordered)
}
