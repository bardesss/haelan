import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { sessions, overrides as overridesTable } from '../db/schema/index.ts'
import { parseSessionTarget } from '../derive/targetKey.ts'
import { averageSpeedOf, durationSecondsOrNull, numberOrNull, paceOf, swimPaceOf, workoutSummary } from '../api/workoutSummary.ts'
import { exerciseCategory, isIndoor, RATE_FIGURES, rateOf } from '../api/exerciseCategory.ts'
import type { RateKey, SessionRate } from '../api/exerciseCategory.ts'
import { ofSource } from './sourceFilter.ts'
import type { SourceFilter } from './sourceFilter.ts'

// Named WorkoutSession rather than a generic SessionRow: the reader also serves readSleepNights'
// underlying rows for kind 'sleep', but a workout list is its most interesting caller.
export interface WorkoutSession {
  id: string
  /**
   * 'sleep' or 'exercise', never 'ecg' or 'food': both readers below only ever hand back a row of
   * one of these two kinds (readSessions filters on it, readSession's own inArray excludes the rest).
   * Carried here rather than left implicit because workoutDerived.ts's readWorkoutCardioLoad and
   * readWorkoutSplits need to refuse a sleep session on sight - a cardio load computed over a
   * night is a wrong number, not a differently-typed right one.
   */
  kind: 'sleep' | 'exercise'
  sourceId: string
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
  localDate: string
  attrs: unknown
  /**
   * Whether this person excluded this session. Marked rather than filtered: `workout_count` and
   * every other derived figure already drop it at derivation (applyToSessions), so a list that
   * dropped it too would leave a reader with a number that fell and no way to see what left. The
   * two disagreeing visibly is the point.
   */
  excluded: boolean
  /** The reason the person gave, so the list can say why rather than only that. */
  excludeReason: string | null
  /**
   * Every source that recorded this event, the one whose row this is first, each named once.
   *
   * A raw row read here is one source's recording, so this is always `[sourceId]` and
   * `alternateIds` is always empty. mergedWorkouts.ts is what widens both: a workout two sources
   * recorded answers as the primary's row with the other copy named here, which is how a reader
   * learns that a second device saw the same run without being shown the run twice. Carried on
   * the raw shape too, rather than only on a merged subtype, so every caller reads one shape
   * whether or not it asked for a source by name.
   */
  sources: string[]
  /** The ids of the other rows merged into this one, best ranked first. Empty for a raw row. */
  alternateIds: string[]
  /**
   * The session's average rate as its category reads it (sessionRateOf), sent so a row prints the
   * rate the workout page leads with, already worded by key and unit and rounded; null for a
   * category with no rate and a session its page leads with a time for.
   */
  rate: SessionRate | null
}

/**
 * A session's average rate by the workout page's own rules for its hero (workoutPage.ts's FIGURES
 * and heroOf): on foot the device's pace, else its moving time over its distance (a treadmill run's);
 * on a bike that covered ground (not isIndoor, with a distance) the device's speed, else its distance
 * over its moving time, and no rate for an indoor bike, whose page leads with its moving time; in
 * the water the pace per 100 m, always worked out. Null for a category with no rate, and for a
 * rate at or below zero, which no page prints. Rounded to the figure's own precision (RATE_FIGURES),
 * so every route that sends a session sends the one value the row prints.
 *
 * Read off the few fields it needs rather than through workoutDetail, which parses every split;
 * every session list pays for this.
 */
export function sessionRateOf(attrs: unknown): SessionRate | null {
  const summary = workoutSummary(attrs)
  const key = rateOf(exerciseCategory(summary.exerciseType))
  if (key === null) return null
  // A record: a category with a rate came off its exerciseType, which only a record carries.
  const record = attrs as { metricsSummary?: unknown, activeDuration?: unknown }
  const moving = durationSecondsOrNull(record.activeDuration)
  const distance = summary.distanceMeters
  let value: number | null
  if (key === 'pace') value = paceOf(summary.paceSecondsPerKm, distance, moving, true)
  else if (key === 'swimPace') value = swimPaceOf(distance, moving)
  else if (isIndoor(summary.exerciseType) || distance === null) value = null
  else {
    const metrics = typeof record.metricsSummary === 'object' && record.metricsSummary !== null
      ? record.metricsSummary as { averageSpeedMillimetersPerSecond?: unknown } : {}
    const device = numberOrNull(metrics.averageSpeedMillimetersPerSecond)
    value = averageSpeedOf(device === null ? null : device / 1000, distance, moving, true)
  }
  if (value === null || value <= 0) return null
  const { unit, precision } = RATE_FIGURES[key]
  const rate = { key, unit, value: Number(value.toFixed(precision)) }
  return rateFilledFromElapsed(attrs, key) ? { ...rate, fromElapsed: true } : rate
}

/** The metricsSummary field fillFromSamples writes a rate into, per rate it fills. */
const FILLED_RATE_FIELDS: Partial<Record<RateKey, string>> = {
  pace: 'averagePaceSecondsPerMeter', speed: 'averageSpeedMillimetersPerSecond',
}

/**
 * Answers: whether this rate was filled from the phone's samples, distance over elapsed time
 * (fillFromSamples.ts lists what it filled in `attrs.filled`). A swim's pace is never filled.
 */
export function rateFilledFromElapsed(attrs: unknown, key: RateKey): boolean {
  const field = FILLED_RATE_FIELDS[key]
  const filled = typeof attrs === 'object' && attrs !== null ? (attrs as { filled?: unknown }).filled : undefined
  return field !== undefined && Array.isArray(filled) && filled.includes(field)
}

/**
 * Sessions of one kind in a local date range, oldest first.
 *
 * Every kind shares one table and one natural key, so the kind filter is load bearing:
 * without it a sleep read and an exercise read would answer with the same rows.
 *
 * With no sourceId this answers with every device's sessions in range, the same "never choose
 * between sources" contract readSleepNights and readIntraday already give. Choosing between
 * sources stays the derive layer's job, applied once through its priority list; a caller that
 * wants one device's sessions asks for it explicitly instead.
 */
export function readSessions(db: DbOrTx, input: {
  personId: string
  kind: 'sleep' | 'exercise'
  from: string
  to: string
  sourceId?: SourceFilter
  /**
   * A provider exercise type, from EXERCISE_TYPES. Applied after the blob is decoded rather than
   * as a json_extract predicate: `attrs` field names belong to workoutSummary, and a SQL
   * predicate naming them would be a second reader of the shape it is the only reader of.
   */
  type?: string
  /**
   * At most the N most recent matches, applied after `type` so it cannot answer the wrong
   * session. Not the same operation as the HTTP route's `limit`, which is pagination — the first
   * N of an ascending list. This is the last N. They will eventually sit in one query string.
   */
  last?: number
}): WorkoutSession[] {
  const rows = db.select().from(sessions).where(and(
    eq(sessions.personId, input.personId),
    eq(sessions.kind, input.kind),
    gte(sessions.localDate, input.from),
    lte(sessions.localDate, input.to),
    ofSource(sessions.sourceId, input.sourceId),
  // id breaks a tie between two devices reporting a session at the same startMs, which startMs
  // alone leaves to sqlite's own unspecified order and flaps a snapshot or an ETag over rows that
  // did not actually change.
  )).orderBy(asc(sessions.startMs), asc(sessions.id)).all()

  const excluded = readSessionExclusions(db, input.personId)
  const mapped = rows.map((row) => toWorkoutSession(row, excluded))

  // A session whose provider recorded no exercise type is never a match: "my last run" must not
  // be answered by a session nobody can say was a run.
  const matched = input.type === undefined
    ? mapped
    : mapped.filter((session) => workoutSummary(session.attrs).exerciseType === input.type)

  // The rows arrived oldest first, so the most recent N are the last N, and slicing after the
  // type filter is what stops `last` answering with a bike ride.
  return input.last === undefined ? matched : matched.slice(-input.last)
}

/**
 * One session by id, or null.
 *
 * Scoped by person as well as id. A session belonging to somebody else is null here, exactly as
 * an id that names nothing is, which is what lets the route answer 404 for both without ever
 * having to distinguish them: a 403 would confirm the id exists, and the caller asking is by
 * definition not entitled to that.
 *
 * No kind parameter, unlike readSessions, where the caller's kind is load bearing because a range
 * read of one kind would otherwise answer with the other's rows. An id already names exactly one
 * row, so a kind parameter here could only be passed wrongly.
 *
 * The table holds four kinds, not two: SESSION_KINDS is sleep, exercise, ecg and food. This reader
 * answers the first two and refuses the others, because WorkoutSession is the only shape it can
 * answer in and that shape has nothing to say about an ECG - no classification, no waveform, and
 * fourteen exercise attrs that would all read null - or about a food. The list route already
 * refuses `kind=ecg` and `kind=food` for exactly that reason; a by-id read that happily answered one
 * would have made the two routes disagree about whether such a row is readable at all.
 *
 * Refused by answering null, not by throwing or by a distinct error: an ECG or food id is then
 * indistinguishable from an id that names nothing and from an id belonging to somebody else, all
 * three reaching the same 404. A caller who learned that an id was "an ECG, which this route does
 * not serve" would have learned that the id exists, which is the thing the person scoping above
 * exists to withhold.
 */
export function readSession(db: DbOrTx, input: {
  personId: string
  sessionId: string
}): WorkoutSession | null {
  const row = db.select().from(sessions).where(and(
    eq(sessions.personId, input.personId),
    eq(sessions.id, input.sessionId),
    inArray(sessions.kind, ['sleep', 'exercise']),
  )).get()
  if (row === undefined) return null
  return toWorkoutSession(row, readSessionExclusions(db, input.personId))
}

// Extracted from readSessions when readSession joined it. Two readers building this object from
// two literals is how one of them comes to omit a field the other has, and attrs is exactly the
// field a by-id reader would be tempted to hand back unparsed.
function toWorkoutSession(
  row: typeof sessions.$inferSelect,
  excluded: Map<string, string | null>,
): WorkoutSession {
  const attrs = parseAttrs(row.attrs)
  return {
    id: row.id,
    // Cast rather than widened: the column's own type is the four-kind SessionKind, but both
    // callers of this function (readSessions' kind equality filter, readSession's inArray) only
    // ever hand it a 'sleep' or 'exercise' row, and no other kind reaches here to disprove it.
    kind: row.kind as 'sleep' | 'exercise',
    sourceId: row.sourceId,
    startMs: row.startMs,
    endMs: row.endMs,
    startOffsetMinutes: row.startOffsetMinutes,
    endOffsetMinutes: row.endOffsetMinutes,
    localDate: row.localDate,
    attrs,
    excluded: excluded.has(row.id),
    excludeReason: excluded.get(row.id) ?? null,
    sources: [row.sourceId],
    alternateIds: [],
    rate: row.kind === 'exercise' ? sessionRateOf(attrs) : null,
  }
}

// Extracted for the same reason: readSession needs exactly the map readSessions builds, and a
// second copy of this loop would be a second place to forget the action filter.
//
// Read here rather than taken as a parameter: every caller of this reader wants the same answer,
// and one that forgot to pass them would silently answer as though the person had corrected
// nothing. Overrides are hand-entered and few, so this is one small indexed read.
function readSessionExclusions(db: DbOrTx, personId: string): Map<string, string | null> {
  const excluded = new Map<string, string | null>()
  for (const row of db.select().from(overridesTable)
    .where(and(eq(overridesTable.personId, personId), eq(overridesTable.scope, 'session'))).all()) {
    if (row.action !== 'exclude') continue
    excluded.set(parseSessionTarget(row.targetKey), row.reason ?? null)
  }
  return excluded
}

// attrs is stored as a JSON string so the schema does not have to know each provider's shape.
// Parsing it here means every caller gets a value rather than a string it has to remember to
// parse itself.
function parseAttrs(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
