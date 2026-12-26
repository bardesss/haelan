import { and, asc, count, desc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { daily, overrides, samples, sessions, sources } from '../db/schema/index.ts'
import { SampleKeys } from '../db/keys.ts'
import { foodAttrsFrom } from '../api/mapFood.ts'
import type { FoodAttrs } from '../api/mapFood.ts'
import { isUnnamedFood } from '../api/mapSessions.ts'
import { pickFoodSource } from '../derive/food.ts'
import { localDateOf, widenedUtcWindow } from '../derive/localDay.ts'
import { selectHourWinners } from '../derive/merge.ts'
import { applyToSamples } from '../derive/overrides.ts'
import type { SampleLike } from '../derive/rollup.ts'
import { parseSampleTarget, parseSessionTarget, sampleTarget } from '../derive/targetKey.ts'
import { MERGED_SOURCE, PROVIDER_SOURCE } from '../derive/rollup.ts'
import { COMPANION_SOURCE, RawArchive } from '../store/rawArchive.ts'
import { loadPriority } from '../store/sourcePriority.ts'
import { dayMetricNotExcluded } from './dayExclusion.ts'
import { ofHighestCounted, ofSource } from './sourceFilter.ts'
import type { SourceFilter } from './sourceFilter.ts'

/**
 * The SQL behind the Nutrition reads: which foods and drinks are stored, not what they add up to.
 *
 * - **Session kinds:** `food` only. Drinks are not sessions: their totals come from the `hydration`
 *   rows of `daily`, and `samples` say which there are.
 * - **Override actions:** `exclude`. A food or a drink thrown out by itself counts nowhere. A day lists
 *   it with the override that did it, and a day with nothing left counts 0 foods. It still decides
 *   which source its day or its hour is read from, as in derivation. An excluded day of `hydration`
 *   is left out of the last date. An excluded day of `nutrition` keeps its foods here, since
 *   the log lists that day; the callers leave it out of every average. `readStoredIntake` honours
 *   none, because it asks what is stored. `correct` changes a drink's amount and exists for no food
 *   or day, and `confirm` changes no row.
 * - **Thinned:** no. Every entry.
 */

/** One person's foods, those thrown out by themselves included. */
const foodsOf = (personId: string, source: SourceFilter) => and(
  eq(sessions.personId, personId),
  eq(sessions.kind, 'food'),
  ofSource(sessions.sourceId, source),
)

/** Whether a food was not thrown out by itself. Derivation does not count one that was either. */
const isKept = (personId: string): SQL =>
  // Not correlated, so the overrides are read once. IS NOT NULL because NOT IN is never true
  // against a list holding a null.
  sql`${sessions.id} NOT IN (SELECT json_extract(${overrides.targetKey}, '$.session') FROM ${overrides}
    WHERE ${overrides.personId} = ${personId} AND ${overrides.scope} = 'session' AND ${overrides.action} = 'exclude'
    AND json_extract(${overrides.targetKey}, '$.session') IS NOT NULL)`

/** The foods that count, 0 on a day whose every food was thrown out. Counted in SQL: a year holds thousands of entries, and only the day read needs what is in them. */
export function readFoodCounts(
  db: DbOrTx, input: { personId: string, from: string, to: string, source?: SourceFilter },
): Map<string, number> {
  const rows = db.select({ localDate: sessions.localDate, sourceId: sessions.sourceId, entries: count(sql`CASE WHEN ${isKept(input.personId)} THEN 1 END`) }).from(sessions)
    .where(and(foodsOf(input.personId, input.source), gte(sessions.localDate, input.from), lte(sessions.localDate, input.to)))
    .groupBy(sessions.localDate, sessions.sourceId).orderBy(asc(sessions.localDate)).all()
  if (typeof input.source === 'object') {
    return new Map(ofHighestCounted(rows, input.source, (row) => row.sourceId, (row) => row.localDate, (row) => row.entries > 0)
      .map((row) => [row.localDate, row.entries]))
  }
  const byDate = new Map<string, Map<string, number>>()
  for (const { localDate, sourceId, entries } of rows) {
    const day = byDate.get(localDate)
    if (day) day.set(sourceId, entries)
    else byDate.set(localDate, new Map([[sourceId, entries]]))
  }
  const priority = loadPriority(db, input.personId)
  return new Map([...byDate].map(([localDate, bySource]) => [localDate, bySource.get(pickFoodSource([...bySource.keys()], priority)!)!]))
}

const exclusionsBy = (db: DbOrTx, personId: string, scope: 'session' | 'sample') => db.select().from(overrides)
  .where(and(eq(overrides.personId, personId), eq(overrides.scope, scope), eq(overrides.action, 'exclude'))).all()

export interface LoggedFood extends FoodAttrs {
  /** The session an override names, or null for a food that came without an ID of its own (isUnnamedFood). */
  id: string | null
  /** The override that threw it out by itself, which is what undoes that. */
  excludedBy: string | null
}

export function readFoodsOn(db: DbOrTx, input: { personId: string, localDate: string, source?: SourceFilter }): LoggedFood[] {
  // The id settles foods logged at the same moment, as it does in readSessions.
  const rows = db.select({ id: sessions.id, externalId: sessions.externalId, sourceId: sessions.sourceId, attrs: sessions.attrs }).from(sessions)
    .where(and(foodsOf(input.personId, input.source), eq(sessions.localDate, input.localDate)))
    .orderBy(asc(sessions.startMs), asc(sessions.id)).all()
  const thrownOut = new Map(exclusionsBy(db, input.personId, 'session').map((row) => [parseSessionTarget(row.targetKey), row.id]))
  const picked = pickFoodSource(rows.map((row) => row.sourceId), loadPriority(db, input.personId))
  const listed = typeof input.source === 'object'
    ? ofHighestCounted(rows, input.source, (row) => row.sourceId, () => input.localDate, (row) => !thrownOut.has(row.id))
    : rows.filter((row) => row.sourceId === picked)
  return listed.map((row) => ({
    ...foodAttrsFrom(row.attrs), id: isUnnamedFood(row.externalId) ? null : row.id, excludedBy: thrownOut.get(row.id) ?? null,
  }))
}

export interface LoggedDrink {
  /** With `utcMs`, what an override names it by. */
  sourceId: string
  utcMs: number
  tzOffsetMinutes: number
  milliliters: number
  excludedBy: string | null
}

/**
 * The drinks of each day in the order they were drunk: one source's, or those of the source each hour
 * is counted from, chosen with the ones thrown out still in it, as derivation does.
 */
export function readDrinks(db: DbOrTx, input: { personId: string, from: string, to: string, source?: SourceFilter }): Map<string, LoggedDrink[]> {
  const byDate = new Map<string, LoggedDrink[]>()
  const keys = new SampleKeys(db)
  const personRef = keys.personRefIfKnown(input.personId)
  const metricRef = keys.metricRefIfKnown('hydration')
  if (personRef === undefined || metricRef === undefined) return byDate
  const stored = db.select().from(samples).where(and(
    eq(samples.personRef, personRef), eq(samples.metricRef, metricRef),
    gte(samples.utcMs, widenedUtcWindow(input.from).start), lte(samples.utcMs, widenedUtcWindow(input.to).end),
  )).orderBy(asc(samples.utcMs)).all().map((row) => keys.sampleText(row))
  const corrections = db.select().from(overrides)
    .where(and(eq(overrides.personId, input.personId), eq(overrides.scope, 'sample'), eq(overrides.action, 'correct'))).all()
  // Its own source beside the one selectHourWinners renames to merged.
  const rows = applyToSamples(stored, corrections).map((row) => ({ ...row, from: row.sourceId }))
  const thrownOut = new Map(exclusionsBy(db, input.personId, 'sample').map((row) => [sampleTarget(parseSampleTarget(row.targetKey)), row.id]))
  const ofDevice = (all: typeof rows, ranked: readonly string[]) => ofHighestCounted(
    all.filter((row) => row.value !== null && ranked.includes(row.from)), ranked,
    (row) => row.from, (row) => localDateOf(row.utcMs, row.tzOffsetMinutes),
    (row) => !thrownOut.has(sampleTarget({ source: row.from, metric: row.metric, utcMs: row.utcMs })),
  )
  const listed = input.source === undefined ? selectHourWinners(rows, loadPriority(db, input.personId)).winning
    : typeof input.source === 'string' ? rows.filter((row) => row.from === input.source)
      : ofDevice(rows, input.source)
  for (const { from, metric, utcMs, tzOffsetMinutes, value } of listed.sort((a, b) => a.utcMs - b.utcMs)) {
    const localDate = localDateOf(utcMs, tzOffsetMinutes)
    if (value === null || localDate < input.from || localDate > input.to) continue
    const drink = { sourceId: from, utcMs, tzOffsetMinutes, milliliters: value, excludedBy: thrownOut.get(sampleTarget({ source: from, metric, utcMs })) ?? null }
    const day = byDate.get(localDate)
    if (day) day.push(drink)
    else byDate.set(localDate, [drink])
  }
  return byDate
}

/** Whether any drink was thrown out by itself, which most people never do: it saves reading a period's drinks. */
export const hasDrinksOut = (db: DbOrTx, personId: string): boolean => db.select({ id: overrides.id }).from(overrides).where(and(
  eq(overrides.personId, personId), eq(overrides.scope, 'sample'), eq(overrides.action, 'exclude'),
  sql`json_extract(${overrides.targetKey}, '$.metric') = 'hydration'`,
)).limit(1).get() !== undefined

export function readLastIntakeDate(db: DbOrTx, input: { personId: string, to: string, source?: SourceFilter }): string | null {
  const food = db.select({ localDate: sessions.localDate }).from(sessions)
    .where(and(foodsOf(input.personId, input.source), isKept(input.personId), lte(sessions.localDate, input.to)))
    .orderBy(desc(sessions.localDate)).limit(1).get()
  const drink = db.select({ localDate: daily.localDate }).from(daily).where(and(
    eq(daily.personId, input.personId), eq(daily.metric, 'hydration'), lte(daily.localDate, input.to), isNotNull(daily.value),
    input.source === undefined ? inArray(daily.source, [MERGED_SOURCE, PROVIDER_SOURCE]) : ofSource(daily.source, input.source),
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
