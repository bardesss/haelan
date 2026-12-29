import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { overrides } from '../db/schema/index.ts'
import { deviceGroups, excludedFollowers, handGroups, pairsAmong, undoneWith, workoutGroups } from '../derive/handMerge.ts'
import type { GroupRule, WorkoutGroup } from '../derive/handMerge.ts'
import { countsAsWorkout, namesNoActivity } from '../api/exerciseCategory.ts'
import { shiftLocalDateClamped } from '../derive/localDay.ts'
import { loadPriority } from '../store/sourcePriority.ts'
import { datesMergedInto, overlapRatioOf, readHandPairs } from '../store/handPairs.ts'
import type { StoredPair } from '../store/handPairs.ts'
import { workoutSummary } from '../api/workoutSummary.ts'
import { readSessions, sessionRateOf } from './sessions.ts'
import { samplesFiller } from './fillFromSamples.ts'
import type { WorkoutSession } from './sessions.ts'
import { overlaps } from '../derive/sessionOverlap.ts'
import type { SourceFilter } from './sourceFilter.ts'

/**
 * One workout per event, however many sources recorded it.
 *
 * Since the companion app joined the Google Health API as a second source, every workout a watch
 * records reaches the archive twice: once through Google, once through Health Connect on the
 * phone. The rows stay two, because section 9 retains an alternate rather than deleting it and
 * every merge is computed on read, never stored. What changes is the answer a reader gets: the
 * list, the detail, the glance and the tools all read through here, so the Activity page, an agent
 * and the API agree that a run was one run, and they agree with `workout_count`, which
 * deriveExerciseDay has always computed from the same groupSessions call with the same ratio.
 *
 * Asymmetric with sleep on purpose. A night already has its own merge (sleepMerge.ts), built on
 * stage timelines rather than fields, and readSleepNights answers per source for the night page's
 * own source picker; neither is touched here.
 *
 * **Which member is primary.** Priority first, the person's own list for the metric `exercise`,
 * exactly as derivation ranks it.
 *
 * **Excluded copies.** Copies that were excluded and copies that were kept are listed as workouts apart
 * (workoutGroups), so an excluded one links no two kept workouts and gives a kept one no figures. It stays
 * in the list as excluded, where the person can take that back. A read that counts workouts back, or steps
 * from one to the next, leaves it out (`distinct`), or one workout would take two places.
 *
 * A connected app's copy counts as excluded when another copy is (excludedConnectorCopies), here and
 * in deriveDay.
 *
 * **Around midnight.** A workout is on the date of its primary, wherever its other copies end, in the
 * list and in the day's figures. deriveDay reads the days on either side for that, as this does.
 *
 * **Merged by hand.** Two workouts the person made one (workout_merges) are joined after the grouping
 * by time and answer exactly as if they had been one recording: the best ranked copy of all is the
 * primary, on whichever day it is. A read therefore also reads the days that a merge ties to its
 * range (datesMergedInto). When one of the two is excluded as a whole, so is the merged workout
 * (excludedFollowers).
 *
 * **Enrichment.** The merged workout is the primary's row, with attrs filled field by field from
 * the next member that has a value where the primary stored null (enrichAttrs). The primary's
 * start, end, dates and source stand: which device's clock bounds the event is the priority
 * list's decision, not something to average. Joined detail follows the same first-non-null order
 * where it is read (readWorkoutRoute walks `[id, ...alternateIds]`; cardio load and splits read
 * the merged attrs).
 *
 * **Not a workout.** A sauna or a train journey (countsAsWorkout) is listed like any session but
 * grouped apart from the workouts, through the split the count uses (splitWorkouts), so it neither
 * swallows a walk nor lends it a distance. The phone's unnamed copy of one is the same event, and
 * the merged session carries the name whichever source ranks first. Excluding the sauna excludes that
 * copy too (copiesOfExcluded), here and in deriveDay.
 *
 * **Filling.** A workout with no metricsSummary left after merging is a phone copy whose Google copy
 * has not arrived; the two readers below fill it from its own samples (fillFromSamples.ts), after
 * the merge, so a Google value always wins, and only when the caller asks (`fill`): a read that
 * displays its rows does, a history or baseline read does not, so an estimate never becomes part of
 * a usual, a comparison or a record, and a workout Google never receives is not refilled on every
 * history read. mergeWorkouts itself stays pure and unfilled.
 */

/** What a merged read needs besides the rows: the ranking, the overlap threshold and the person's own merges. */
export interface MergeRule extends GroupRule {
  pairs?: readonly StoredPair[]
}

/**
 * Groups exercise sessions into events and answers one merged workout per event, oldest first
 * by (startMs, id), the order readSessions answers in. A session of any other kind passes through
 * untouched; workoutGroups never groups across kinds, and this never sees a sleep row from its
 * own callers, but a pure function should not have to trust that.
 */
export function mergeWorkouts(list: readonly WorkoutSession[], rule: MergeRule, distinct = false): WorkoutSession[] {
  const byId = new Map(list.map((s) => [s.id, s]))
  markFollowers(byId, rule)
  const groups = workoutGroups(recordedOf(byId.values()), rule)
  return mergedOf(distinct ? withoutExcludedCopies(groups, byId, rule.overlapRatio) : groups, byId)
}

/**
 * The workouts without an excluded one of which any copy is one recording with any copy of a kept one:
 * which copy of either ranks best says nothing about that.
 */
function withoutExcludedCopies(
  groups: readonly WorkoutGroup[], byId: ReadonlyMap<string, WorkoutSession>, overlapRatio: number,
): readonly WorkoutGroup[] {
  const isExcluded = (group: WorkoutGroup) => byId.get(group.members[0]!.id)!.excluded
  if (!groups.some(isExcluded)) return groups
  const all = groups.flatMap((group) => {
    const about = { group, excluded: isExcluded(group), isWorkout: group.members.every(({ id }) => countsAsWorkout(typeOf(byId.get(id)!))) }
    return group.members.map((member) => ({ member, ...about }))
  }).sort((a, b) => a.member.startMs - b.member.startMs)
  const copies = new Set<WorkoutGroup>()
  all.forEach((one, at) => {
    // By their start, so the first that begins after this one ends is the last to look at.
    for (let next = at + 1; next < all.length && all[next]!.member.startMs < one.member.endMs; next += 1) {
      const other = all[next]!
      if (one.excluded === other.excluded || one.isWorkout !== other.isWorkout) continue
      if (overlaps(one.member, other.member, overlapRatio)) copies.add(one.excluded ? one.group : other.group)
    }
  })
  return groups.filter((group) => !copies.has(group))
}

function mergedOf(groups: readonly WorkoutGroup[], byId: ReadonlyMap<string, WorkoutSession>): WorkoutSession[] {
  return groups.map(({ members }) => mergeGroup(members.map(({ id }) => byId.get(id)!)))
    .sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

const recordedOf = (list: Iterable<WorkoutSession>) => [...list].map((s) => ({
  id: s.id, sourceId: s.sourceId, kind: s.kind, startMs: s.startMs, endMs: s.endMs, localDate: s.localDate,
  exerciseType: s.kind === 'exercise' ? typeOf(s) : null, excluded: s.excluded,
}))

/** Marks in `byId` the copies that are excluded because another one is (excludedFollowers), with the reason of the copy each follows. */
function markFollowers(byId: Map<string, WorkoutSession>, rule: MergeRule): void {
  for (const [id, followed] of excludedFollowers(recordedOf(byId.values()).filter((s) => s.kind === 'exercise'), rule)) {
    byId.set(id, { ...byId.get(id)!, excluded: true, excludeReason: byId.get(followed)!.excludeReason })
  }
}

/**
 * The exercise rows of a period, with those of the days a merge by hand ties to it: the rows a read
 * has to group to answer that period.
 */
function readRecorded(db: DbOrTx, input: {
  personId: string, from: string, to: string, rule: MergeRule, sourceId?: SourceFilter
}): WorkoutSession[] {
  const { personId, sourceId } = input
  const periods = [
    { from: input.from, to: input.to },
    ...datesMergedInto(input.rule.pairs ?? [], input.from, input.to).map((date) => ({ from: date, to: date })),
  ]
  return periods.flatMap((period) => readSessions(db, { personId, kind: 'exercise', ...period, sourceId }))
}

/**
 * The workouts of a read narrowed to some sources. What is excluded and what was merged by hand can
 * hang on a copy of another source, so both are worked out over every source, a day wider on either
 * side, and then applied to the rows asked for. Without a merge near them, a kept copy of a
 * connected app among them, or an unnamed one of a person who excluded a session, nothing more is read.
 *
 * One device answers the workouts its figures count (deviceGroups). One source by name answers its own
 * rows, and only what the person merged is one.
 */
function readNarrowed(db: DbOrTx, input: {
  personId: string, from: string, to: string, rule: MergeRule, sourceId: string | readonly string[], distinct: boolean
}): WorkoutSession[] {
  const rows = readRecorded(db, input)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const from = shiftLocalDateClamped(input.from, -1)
  const to = shiftLocalDateClamped(input.to, 1)
  const merges = (input.rule.pairs ?? []).some(({ aDate, bDate }) => [aDate, bDate].some((date) => date >= from && date <= to))
  let groups: WorkoutGroup[] = []
  const canFollow = (s: WorkoutSession) => !s.excluded && input.rule.priority.isConnector?.(s.sourceId) === true
  if (merges || rows.some(canFollow) || (rows.some((s) => namesNoActivity(typeOf(s))) && hasExcludedSession(db, input.personId))) {
    const around = readRecorded(db, { personId: input.personId, from, to, rule: input.rule })
    const marked = new Map(around.map((s) => [s.id, s]))
    markFollowers(marked, input.rule)
    for (const { id } of rows) byId.set(id, marked.get(id) ?? byId.get(id)!)
    if (merges) groups = workoutGroups(recordedOf(marked.values()), input.rule)
  }
  // Marked already, over all sources: marked again over these few, a part could seem to be out as a whole.
  const own = recordedOf(byId.values())
  if (typeof input.sourceId === 'string') {
    return mergedOf(handGroups(own, { ...input.rule, pairs: pairsAmong(groups, (id) => byId.has(id)) }), byId)
  }
  const ofDevice = deviceGroups(own, groups, input.rule, input.sourceId)
  return mergedOf(input.distinct ? withoutExcludedCopies(ofDevice, byId, input.rule.overlapRatio) : ofDevice, byId)
}

const hasExcludedSession = (db: DbOrTx, personId: string): boolean => db.select({ id: overrides.id }).from(overrides)
  .where(and(eq(overrides.personId, personId), eq(overrides.scope, 'session'), eq(overrides.action, 'exclude'))).get() !== undefined

const typeOf = (session: WorkoutSession) => workoutSummary(session.attrs).exerciseType

function mergeGroup(members: readonly WorkoutSession[]): WorkoutSession {
  const primary = members[0]!
  if (members.length === 1) return primary
  const merged = enrichAttrs(members.map((m) => m.attrs))
  const named = members.find((m) => !countsAsWorkout(typeOf(m)))
    // A watch files a gym session as a bare WORKOUT where another app names it, and the bare word is
    // no more an answer than a null: the best ranked copy that names the activity does.
    ?? (namesNoActivity(typeOf(primary)) ? members.find((m) => !namesNoActivity(typeOf(m))) : undefined)
  const attrs = named !== undefined && isRecord(merged) ? { ...merged, exerciseType: typeOf(named) } : merged
  return {
    ...primary,
    attrs,
    // Read again off the merged attrs: a watch's speed can fill in a ride the phone recorded first.
    rate: sessionRateOf(attrs),
    // Every member's source, not only the ones that filled a field: "also recorded by" is a fact
    // about the event, and a phone copy that added nothing still recorded it.
    sources: [...new Set(members.map((m) => m.sourceId))],
    alternateIds: members.slice(1).map((m) => m.id),
  }
}

/**
 * Paths whose record is taken whole from one member rather than filled field by field. The one
 * exception to the generic rule, and it is there because of how the provider writes the record:
 * proto3 JSON omits a zero Duration, so a zone missing from the primary's breakdown is a zero it
 * spent there, not an unknown. Filling it from another member would add peak minutes to a run
 * that had none, and the four durations would stop summing to the time the primary recorded.
 */
const WHOLE_RECORDS: ReadonlySet<string> = new Set(['metricsSummary.heartRateZoneDurations'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * attrs, best ranked member first, into one: each field from the first member whose value is not
 * null, recursing into records so one missing field inside `metricsSummary` can be filled without
 * taking the whole summary from a lower ranked source.
 *
 * Null and absent are the only gaps. A recorded zero, a recorded false and an empty array are
 * each something a device said, and workoutSummary already goes to some length to keep "0 km"
 * apart from "no distance recorded"; treating either as missing here would undo that one step
 * before it. Arrays are values, never merged element by element: a split list is one device's
 * cut of the run, and interleaving two would describe neither.
 */
export function enrichAttrs(values: readonly unknown[], path = ''): unknown {
  const present = values.filter((v) => v !== null && v !== undefined)
  // Null when some member stored an explicit null, absent (undefined) when none had the key: the
  // stored shape keeps every one of mapSessions' keys, and this should hand back the same keys.
  if (present.length === 0) return values.some((v) => v === null) ? null : undefined
  const first = present[0]
  if (!isRecord(first) || WHOLE_RECORDS.has(path)) return first

  // A later member holding a scalar where the first holds a record has nothing to fill it with.
  const records = present.filter(isRecord)
  const keys = [...new Set(records.flatMap((r) => Object.keys(r)))]
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const value = enrichAttrs(records.map((r) => r[key]), path === '' ? key : `${path}.${key}`)
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * The person's own ranking and merges and the instance's overlap ratio, which the derivation reads
 * too, so the list and the count group with one rule.
 */
export function mergeRuleFor(db: DbOrTx, personId: string): MergeRule {
  return {
    priority: loadPriority(db, personId),
    overlapRatio: overlapRatioOf(db),
    pairs: readHandPairs(db, personId),
  }
}

/**
 * Merged workouts whose primary falls in a local date range.
 *
 * Read one day wider on each side, then filtered on the primary's own date. Two copies of one
 * event can be filed under different dates: a run ending just after midnight on one device and
 * just before it on the other, or the same clock under two offsets. Grouping only the rows inside
 * the range would answer the in-range copy as a workout of its own, and a reader paging from one
 * week to the next would see the run twice, once at the end of each. A chain longer than a day is
 * not a workout.
 *
 * `type` and `last` are applied after merging, not before. Filtered first, a phone copy carrying
 * RUNNING could be kept while the primary it merges into was not asked for; and `last` counted on
 * raw rows answers two copies of one run as "your last two".
 */
export function readMergedWorkouts(db: DbOrTx, input: {
  personId: string
  from: string
  to: string
  type?: string
  last?: number
  /**
   * Leave out the excluded copies of a workout that is kept, which are listed apart. `last` does so too.
   * One source by name answers its own rows all the same, each of which is one of its recordings.
   */
  distinct?: boolean
  rule: MergeRule
  /** The sources of one device, or one source by name (readNarrowed); every source without it. */
  sourceId?: SourceFilter
  /** Fill a workout still waiting for Google's copy from its samples; only for rows a read displays. */
  fill?: boolean
  /** The reading clock a filled row's promise of Google's figures is measured against (fillFromSamples.ts). */
  nowMs?: number
}): WorkoutSession[] {
  const from = shiftLocalDateClamped(input.from, -1)
  const to = shiftLocalDateClamped(input.to, 1)
  const read = { personId: input.personId, from, to, rule: input.rule }
  const distinct = input.distinct === true || input.last !== undefined
  const merged = input.sourceId === undefined ? mergeWorkouts(readRecorded(db, read), input.rule, distinct)
    : readNarrowed(db, { ...read, sourceId: input.sourceId, distinct })
  const inRange = merged
    .filter((w) => w.localDate >= input.from && w.localDate <= input.to)
  const matched = input.type === undefined
    ? inRange
    : inRange.filter((w) => workoutSummary(w.attrs).exerciseType === input.type)
  const answered = input.last === undefined ? matched : matched.slice(-input.last)
  if (input.fill !== true) return answered
  // Last, so only a workout this read answers pays for its samples (fillFromSamples.ts).
  return answered.map(samplesFiller(db, { personId: input.personId, nowMs: input.nowMs }))
}

/**
 * The merged workout a session id belongs to, whichever copy the id names.
 *
 * An alternate's id answers its event's merged workout, whose `id` is the primary's. Links made
 * before this merge existed named whichever copy a reader clicked, and exclusions and notes were
 * made against those ids too, so an old link has to keep opening the workout rather than 404.
 * The caller answers the merged workout under the id it was asked about; the response's own `id`
 * says which row now stands for it.
 */
export function mergedWorkoutFor(db: DbOrTx, input: {
  personId: string
  session: WorkoutSession
  rule: MergeRule
  /** As readMergedWorkouts' `fill` and `nowMs`. */
  fill?: boolean
  nowMs?: number
}): WorkoutSession {
  const { session } = input
  if (session.kind !== 'exercise') return session
  const merged = mergeWorkouts(readAround(db, { ...input, localDate: session.localDate }), input.rule)
  const found = merged.find((w) => w.id === session.id || w.alternateIds.includes(session.id)) ?? session
  return input.fill === true ? samplesFiller(db, { personId: input.personId, nowMs: input.nowMs })(found) : found
}

/** The merges by hand that hold together the workout a session is a copy of, oldest first. */
export function mergesHolding(db: DbOrTx, input: OfSession): StoredPair[] {
  const pairs = input.rule.pairs ?? []
  if (pairs.length === 0) return []
  const group = workoutGroups(markedAround(db, input), input.rule)
    .find(({ members }) => members.some(({ id }) => id === input.session.id))
  const held = new Set(group?.heldBy.map(({ id }) => id))
  return pairs.filter(({ id }) => held.has(id))
}

/** The merges that go when the person undoes this one, whose workout the session is in (undoneWith). */
export function mergesUndoneWith(db: DbOrTx, input: OfSession & { id: string }): StoredPair[] {
  const undone = new Set(undoneWith(markedAround(db, input), input.rule, input.id))
  return (input.rule.pairs ?? []).filter(({ id }) => undone.has(id))
}

interface OfSession { personId: string, session: { id: string, localDate: string }, rule: MergeRule }

function markedAround(db: DbOrTx, input: OfSession) {
  const byId = new Map(readAround(db, { ...input, localDate: input.session.localDate }).map((s) => [s.id, s]))
  markFollowers(byId, input.rule)
  return recordedOf(byId.values())
}

/** The rows that decide what a session of this day is a copy of. */
const readAround = (db: DbOrTx, { personId, localDate, rule }: { personId: string, localDate: string, rule: MergeRule }) =>
  readRecorded(db, { personId, from: shiftLocalDateClamped(localDate, -1), to: shiftLocalDateClamped(localDate, 1), rule })
