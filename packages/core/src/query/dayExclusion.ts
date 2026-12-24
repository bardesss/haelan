import { and, eq, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { daily, overrides } from '../db/schema/index.ts'

/**
 * True for a `daily` row unless it is a provider row and its person excluded that metric for
 * that day.
 *
 * A provider row is ingested rather than derived, so derivation cannot rewrite it and no longer
 * deletes it either: deleting it made an exclusion permanent, because removing the override
 * could not bring the figure back until the next sync of that metric. Derived rows are rebuilt
 * without an excluded metric, so only provider rows need this at read time. A derived row is
 * left visible until derivation rebuilds it, so a day that is not yet re-derived is not half-hidden.
 *
 * Correlated over `daily`, so a reader that selects from it adds this to its WHERE. The key is
 * matched with `json_extract` rather than string equality so key formatting never matters.
 */
export function dayMetricNotExcluded(): SQL {
  return sql`(${daily.source} <> 'provider' OR NOT EXISTS (SELECT 1 FROM ${overrides} WHERE ${overrides.personId} = ${daily.personId}
    AND ${overrides.scope} = 'day_metric' AND ${overrides.action} = 'exclude'
    AND json_extract(${overrides.targetKey}, '$.localDate') = ${daily.localDate}
    AND json_extract(${overrides.targetKey}, '$.metric') = ${daily.metric}))`
}

/** The days this person excluded or confirmed a metric for, each with its override's id, which is what undoes it. */
export function dayOverrideIdsOf(
  db: DbOrTx, input: { personId: string, metric: string, action: 'exclude' | 'confirm' },
): Map<string, string> {
  const localDate = sql<string>`json_extract(${overrides.targetKey}, '$.localDate')`
  const rows = db.select({ localDate, id: overrides.id }).from(overrides).where(and(
    eq(overrides.personId, input.personId),
    eq(overrides.scope, 'day_metric'),
    eq(overrides.action, input.action),
    sql`json_extract(${overrides.targetKey}, '$.metric') = ${input.metric}`,
  )).all()
  return new Map(rows.map((row) => [row.localDate, row.id]))
}

/**
 * The local dates in an inclusive range this person excluded a metric for.
 *
 * For a value read under one name to answer another (DEVICE_ROLLED_EQUIVALENT in personQuery.ts).
 * The person excluded the name they saw, and the row standing in for it carries a different one, so
 * neither derivation nor `dayMetricNotExcluded` can tell that the exclusion is about that row.
 */
export function excludedDatesOf(
  db: DbOrTx, input: { personId: string, metric: string, from: string, to: string },
): Set<string> {
  return new Set([...dayOverrideIdsOf(db, { ...input, action: 'exclude' }).keys()].filter((d) => d >= input.from && d <= input.to))
}
