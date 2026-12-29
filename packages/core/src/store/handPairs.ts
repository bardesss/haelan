import { and, between, eq, inArray } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { DbOrTx } from '../db/open.ts'
import { sessions, workoutMerges } from '../db/schema/index.ts'
import { exerciseTypeOf } from '../derive/exercise.ts'
import type { GroupRule, HandPair, WorkoutGroup } from '../derive/handMerge.ts'
import { workoutGroups } from '../derive/handMerge.ts'
import { shiftLocalDateClamped } from '../derive/localDay.ts'
import { DEFAULT_OVERLAP_RATIO } from '../derive/sessionOverlap.ts'
import { SettingsStore } from './settings.ts'

/** A merge by hand of which both workouts are stored. */
export interface StoredPair extends HandPair {
  id: string
  aDate: string
  bDate: string
}

/** A person's merges by hand, oldest first, without those of which a workout is gone. */
export function readHandPairs(db: DbOrTx, personId: string): StoredPair[] {
  const first = alias(sessions, 'first')
  const second = alias(sessions, 'second')
  return db.select({ id: workoutMerges.id, a: first.id, b: second.id, aDate: first.localDate, bDate: second.localDate })
    .from(workoutMerges)
    .innerJoin(first, and(
      eq(first.personId, workoutMerges.personId), eq(first.sourceId, workoutMerges.firstSourceId),
      eq(first.kind, 'exercise'), eq(first.externalId, workoutMerges.firstExternalId),
    ))
    .innerJoin(second, and(
      eq(second.personId, workoutMerges.personId), eq(second.sourceId, workoutMerges.secondSourceId),
      eq(second.kind, 'exercise'), eq(second.externalId, workoutMerges.secondExternalId),
    ))
    .where(eq(workoutMerges.personId, personId))
    .orderBy(workoutMerges.createdAtMs, workoutMerges.id).all()
}

/**
 * The days to read besides a period to have every copy of the workouts merged by hand with one in it.
 * A correction can put the two any number of days apart. With a day on either side of each, since the
 * copies of one workout can end on either side of midnight.
 */
export function datesMergedInto(pairs: readonly StoredPair[], from: string, to: string): string[] {
  const dates = new Set<string>()
  const isRead = (date: string) => (date >= from && date <= to) || dates.has(date)
  let left = [...pairs]
  for (let before = -1; before !== left.length;) {
    before = left.length
    left = left.filter(({ aDate, bDate }) => {
      if (!isRead(aDate) && !isRead(bDate)) return true
      for (const date of [aDate, bDate]) for (const by of [-1, 0, 1]) dates.add(shiftLocalDateClamped(date, by))
      return false
    })
  }
  return [...dates].filter((date) => date < from || date > to).sort()
}

type ExerciseRow = typeof sessions.$inferSelect & { exerciseType: string | null }

/**
 * The exercise rows a day's workouts are worked out from: those of the day, of a day on either side for
 * the copies across midnight, and of the days a merge by hand ties to these. The list of that one day
 * reads the same rows (query/mergedWorkouts.ts).
 */
export function exerciseRowsAround(
  db: DbOrTx, { personId, localDate, pairs }: { personId: string, localDate: string, pairs: readonly StoredPair[] },
): ExerciseRow[] {
  const from = shiftLocalDateClamped(localDate, -1)
  const to = shiftLocalDateClamped(localDate, 1)
  return db.select().from(sessions).where(and(
    eq(sessions.personId, personId), eq(sessions.kind, 'exercise'),
    inArray(sessions.localDate, [...new Set([from, localDate, to]), ...datesMergedInto(pairs, from, to)]),
  )).all().map((row) => ({ ...row, exerciseType: exerciseTypeOf(row.attrs) }))
}

/**
 * The workouts merged by hand that have a copy filed on this day, excluded or not, with the rows of all
 * their copies, whichever day those are on. Without a merge near the day it reads nothing but the merges.
 */
export function handMergedOn(
  db: DbOrTx, input: { personId: string, localDate: string, pairs: readonly StoredPair[], rule: Omit<GroupRule, 'pairs'> },
): { groups: WorkoutGroup[], rows: Map<string, ExerciseRow> } {
  const { localDate, pairs, rule } = input
  const around = [-1, 0, 1].map((by) => shiftLocalDateClamped(localDate, by))
  if (!pairs.some(({ aDate, bDate }) => around.includes(aDate) || around.includes(bDate))) return { groups: [], rows: new Map() }
  const recorded = exerciseRowsAround(db, input).map((row) => ({ ...row, excluded: false }))
  const all = new Map(recorded.map((row) => [row.id, row]))
  const groups = workoutGroups(recorded, { ...rule, pairs })
    .filter(({ byHand, members }) => byHand && members.some(({ id }) => all.get(id)!.localDate === localDate))
  return { groups, rows: new Map(groups.flatMap(({ members }) => members.map(({ id }) => [id, all.get(id)!]))) }
}

/**
 * The days beside this one with a workout that overlaps one of this day. The two can be copies of one
 * workout, or link others that are, and then a change here can change what the other day counts.
 */
function datesAcrossMidnight(db: DbOrTx, personId: string, localDate: string): string[] {
  const near = db.select({ localDate: sessions.localDate, startMs: sessions.startMs, endMs: sessions.endMs })
    .from(sessions).where(and(
      eq(sessions.personId, personId), eq(sessions.kind, 'exercise'),
      between(sessions.localDate, shiftLocalDateClamped(localDate, -1), shiftLocalDateClamped(localDate, 1)),
    )).all()
  const own = near.filter((row) => row.localDate === localDate)
  return near.filter((row) => row.localDate !== localDate
    && own.some((one) => one.startMs < row.endMs && row.startMs < one.endMs)).map((row) => row.localDate)
}

/**
 * The other days whose figures hang on this one, through a workout merged by hand or with copies on
 * either side of midnight: it counts on the day of its best ranked copy, and a change on either day can
 * make that another copy.
 */
export function datesMergedWith(db: DbOrTx, personId: string, localDate: string): string[] {
  const dates = datesTiedTo(db, personId, localDate, readHandPairs(db, personId))
  dates.delete(localDate)
  return [...dates].sort()
}

/**
 * Every day whose figures hang on a workout, as in datesMergedWith, that a session on this day can be
 * part of or can take apart, this day included when it is one. Ask before a session is written over or deleted:
 * afterwards nothing may tie its day to the others any more. A copy ends on the other side of midnight
 * from the rest at most, so the days beside this one are asked about too.
 */
export function datesMergedNear(db: DbOrTx, personId: string, localDate: string): string[] {
  const pairs = readHandPairs(db, personId)
  return [...new Set([-1, 0, 1].flatMap((by) =>
    [...datesTiedTo(db, personId, shiftLocalDateClamped(localDate, by), pairs)]))].sort()
}

/**
 * The days that have to be derived again with a session that is about to be written, because of a merge
 * by hand near where it was or will be, or a copy across midnight from where it was: a corrected copy
 * can leave a workout, and a sauna can turn the phone's copy of one into something else.
 */
export function datesMergedBefore(
  db: DbOrTx, row: Pick<typeof sessions.$inferInsert, 'id' | 'personId' | 'kind' | 'localDate'>,
): string[] {
  if (row.kind !== 'exercise') return []
  const previous = db.select({ localDate: sessions.localDate }).from(sessions).where(eq(sessions.id, row.id)).get()
  return [...new Set([previous?.localDate ?? row.localDate, row.localDate])]
    .flatMap((date) => datesMergedNear(db, row.personId, date))
}

function datesTiedTo(db: DbOrTx, personId: string, localDate: string, pairs: readonly StoredPair[]): Set<string> {
  const across = datesAcrossMidnight(db, personId, localDate)
  if (pairs.length === 0) return new Set(across.length === 0 ? [] : [localDate, ...across])
  const { groups, rows } = handMergedOn(db, {
    personId, localDate, pairs,
    // Which copy is best does not matter for which days they are on.
    rule: { priority: { rank: () => 0 }, overlapRatio: overlapRatioOf(db) },
  })
  const dates = new Set(groups.flatMap(({ members }) => members.map(({ id }) => rows.get(id)!.localDate)))
  // Also of a pair that no longer makes one workout, as when a copy turns out to be a sauna.
  for (const { aDate, bDate } of pairs) if (aDate === localDate || bDate === localDate) dates.add(aDate).add(bDate)
  for (const date of across) dates.add(date).add(localDate)
  return dates
}

export const overlapRatioOf = (db: DbOrTx): number => new SettingsStore(db).get()?.sessionOverlapRatio ?? DEFAULT_OVERLAP_RATIO
