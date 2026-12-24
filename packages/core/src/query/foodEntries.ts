import { and, asc, count, desc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { daily, overrides, samples, sessions, sources } from '../db/schema/index.ts'
import { SampleKeys } from '../db/keys.ts'
import { foodAttrsFrom } from '../api/mapFood.ts'
import type { FoodAttrs } from '../api/mapFood.ts'
import { pickFoodSource } from '../derive/food.ts'
import { MERGED_SOURCE, PROVIDER_SOURCE } from '../derive/rollup.ts'
import { COMPANION_SOURCE, RawArchive } from '../store/rawArchive.ts'
import { loadPriority } from '../store/sourcePriority.ts'
import { dayMetricNotExcluded } from './dayExclusion.ts'

/**
 * The SQL behind the Nutrition reads: which foods and drinks are stored, not what they add up to.
 *
 * - **Session kinds:** `food` only. Drinks are not sessions: they come from the `hydration` rows of
 *   `daily`, and from `samples` where the question is only whether there are any.
 * - **Override actions:** `exclude`. A food thrown out by itself is left out, and so is an excluded
 *   day of `hydration` in the last date. An excluded day of `nutrition` keeps its foods here, since
 *   the log lists that day; the callers leave it out of every average. `readStoredIntake` honours
 *   none, because it asks what is stored. There is no `correct` for a session or a day, and
 *   `confirm` changes no row.
 * - **Thinned:** no. Every entry.
 */

/** One person's foods, less any thrown out by itself, which derivation does not count either. */
const foodsOf = (personId: string, source: string | undefined) => and(
  eq(sessions.personId, personId),
  eq(sessions.kind, 'food'),
  source === undefined ? undefined : eq(sessions.sourceId, source),
  // Not correlated, so the overrides are read once. IS NOT NULL because NOT IN is never true
  // against a list holding a null.
  sql`${sessions.id} NOT IN (SELECT json_extract(${overrides.targetKey}, '$.session') FROM ${overrides}
    WHERE ${overrides.personId} = ${personId} AND ${overrides.scope} = 'session' AND ${overrides.action} = 'exclude'
    AND json_extract(${overrides.targetKey}, '$.session') IS NOT NULL)`,
)

/** Counted in SQL: a year holds thousands of entries, and only the day read needs what is in them. */
export function readFoodCounts(
  db: DbOrTx, input: { personId: string, from: string, to: string, source?: string },
): Map<string, number> {
  const rows = db.select({ localDate: sessions.localDate, sourceId: sessions.sourceId, entries: count() }).from(sessions)
    .where(and(foodsOf(input.personId, input.source), gte(sessions.localDate, input.from), lte(sessions.localDate, input.to)))
    .groupBy(sessions.localDate, sessions.sourceId).orderBy(asc(sessions.localDate)).all()
  const byDate = new Map<string, Map<string, number>>()
  for (const { localDate, sourceId, entries } of rows) {
    const day = byDate.get(localDate)
    if (day) day.set(sourceId, entries)
    else byDate.set(localDate, new Map([[sourceId, entries]]))
  }
  const priority = loadPriority(db, input.personId)
  return new Map([...byDate].map(([localDate, bySource]) => [localDate, bySource.get(pickFoodSource([...bySource.keys()], priority)!)!]))
}

export function readFoodsOn(db: DbOrTx, input: { personId: string, localDate: string, source?: string }): FoodAttrs[] {
  // The id settles foods logged at the same moment, as it does in readSessions.
  const rows = db.select({ sourceId: sessions.sourceId, attrs: sessions.attrs }).from(sessions)
    .where(and(foodsOf(input.personId, input.source), eq(sessions.localDate, input.localDate)))
    .orderBy(asc(sessions.startMs), asc(sessions.id)).all()
  const picked = pickFoodSource(rows.map((row) => row.sourceId), loadPriority(db, input.personId))
  return rows.filter((row) => row.sourceId === picked).map((row) => foodAttrsFrom(row.attrs))
}

export function readLastIntakeDate(db: DbOrTx, input: { personId: string, to: string, source?: string }): string | null {
  const food = db.select({ localDate: sessions.localDate }).from(sessions)
    .where(and(foodsOf(input.personId, input.source), lte(sessions.localDate, input.to)))
    .orderBy(desc(sessions.localDate)).limit(1).get()
  const drink = db.select({ localDate: daily.localDate }).from(daily).where(and(
    eq(daily.personId, input.personId), eq(daily.metric, 'hydration'), lte(daily.localDate, input.to), isNotNull(daily.value),
    input.source === undefined ? inArray(daily.source, [MERGED_SOURCE, PROVIDER_SOURCE]) : eq(daily.source, input.source),
    dayMetricNotExcluded(),
  )).orderBy(desc(daily.localDate)).limit(1).get()
  const dates = [food, drink].flatMap((row) => (row === undefined ? [] : [row.localDate]))
  return dates.length === 0 ? null : dates.reduce((a, b) => (a > b ? a : b))
}

export type StoredIntake = Record<'nutrition-log' | 'hydration-log', { hasData: boolean, fromPhone: boolean }>

/**
 * Whether any food and any drink is stored at all, an excluded one included, and whether the phone
 * app sent some of it.
 *
 * A phone source is told from Google's by the archive, as the status panel does it: an upload names
 * the source it resolved to. The platform in a source's name cannot say, because Google passes on
 * payloads that name HEALTH_CONNECT too.
 */
export function readStoredIntake(db: DbOrTx, personId: string): StoredIntake {
  const archive = new RawArchive(db)
  const answer = (dataType: keyof StoredIntake, holding: string[]) => ({
    hasData: holding.length > 0,
    fromPhone: holding.length > 0 && archive.hasFetchFrom({ personId, dataType, source: COMPANION_SOURCE, dataSources: holding }),
  })

  const own = db.select({ id: sources.id }).from(sources).where(eq(sources.personId, personId)).all().map((row) => row.id)
  const keys = new SampleKeys(db)
  const personRef = keys.personRefIfKnown(personId)
  const metricRef = keys.metricRefIfKnown('hydration')
  // One lookup per source in the natural key, which stops at its first row.
  const withFood = own.filter((sourceId) => db.select({ id: sessions.id }).from(sessions)
    .where(and(eq(sessions.personId, personId), eq(sessions.sourceId, sourceId), eq(sessions.kind, 'food')))
    .limit(1).get() !== undefined)
  const withDrinks = personRef === undefined || metricRef === undefined ? [] : own.filter((sourceId) => {
    const sourceRef = keys.sourceRefIfKnown(sourceId)
    return sourceRef !== undefined && db.select({ utcMs: samples.utcMs }).from(samples)
      .where(and(eq(samples.personRef, personRef), eq(samples.sourceRef, sourceRef), eq(samples.metricRef, metricRef)))
      .limit(1).get() !== undefined
  })
  return { 'nutrition-log': answer('nutrition-log', withFood), 'hydration-log': answer('hydration-log', withDrinks) }
}
