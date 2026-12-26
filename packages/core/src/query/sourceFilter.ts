import { eq, inArray } from 'drizzle-orm'
import type { SQL, SQLWrapper } from 'drizzle-orm'

/** The source a read is narrowed to: one, those of one device highest first, or none. */
export type SourceFilter = string | readonly string[] | undefined

export function ofSource(column: Parameters<typeof eq>[0] & SQLWrapper, source: SourceFilter): SQL | undefined {
  if (source === undefined) return undefined
  return typeof source === 'string' ? eq(column, source) : inArray(column, [...source])
}

/** The rows of the highest source that has any, per `keyOf`: how a device answers a day it reported twice. */
export function ofHighest<T>(
  rows: readonly T[], ranked: readonly string[], sourceOf: (row: T) => string, keyOf: (row: T) => string,
): T[] {
  const place = new Map(ranked.map((id, at) => [id, at]))
  const placeOf = (row: T): number => place.get(sourceOf(row)) ?? ranked.length
  const best = new Map<string, number>()
  for (const row of rows) best.set(keyOf(row), Math.min(placeOf(row), best.get(keyOf(row)) ?? ranked.length))
  return rows.filter((row) => placeOf(row) === best.get(keyOf(row)))
}

/**
 * `ofHighest` for rows that can be thrown out by themselves: the highest source with a row that still
 * counts, for only that one has a daily figure. With none, it is the highest with a row at all, which
 * lists what was thrown out.
 */
export function ofHighestCounted<T>(
  rows: readonly T[], ranked: readonly string[], sourceOf: (row: T) => string, keyOf: (row: T) => string, counts: (row: T) => boolean,
): T[] {
  const winners = [...ofHighest(rows, ranked, sourceOf, keyOf), ...ofHighest(rows.filter(counts), ranked, sourceOf, keyOf)]
  const winner = new Map(winners.map((row) => [keyOf(row), sourceOf(row)]))
  return rows.filter((row) => winner.get(keyOf(row)) === sourceOf(row))
}
