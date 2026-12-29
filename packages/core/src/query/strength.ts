import { and, asc, eq, getTableColumns, inArray, isNull, ne, or } from 'drizzle-orm'
import { countsAsWorkout, exerciseCategory, isEndurance } from '../api/exerciseCategory.ts'
import { stableId } from '../api/sessionParts.ts'
import type { DbOrTx } from '../db/open.ts'
import { sessionSets, sessions } from '../db/schema/index.ts'
import type { WorkoutSession } from './sessions.ts'
import { exerciseTypeOf } from './workoutDerived.ts'

/**
 * The sets that connected apps sent, read on the merged workouts they belong to.
 *
 * Every function here takes workouts that PersonQuery read, merged and for one person, since
 * `session_sets` names a session only. Kg and seconds. A field that is absent, or a total that is
 * null, is not known, which is never the same as zero.
 */

/** One set as it was sent. Left and right are two of these with one number. */
export interface StrengthSet {
  set: number
  side?: 'left' | 'right'
  /** Absent for a work set. */
  kind?: 'warmup' | 'drop'
  kg?: number
  reps?: number
  seconds?: number
  rpe?: number
  rir?: number
}

/** Without the warm-ups. Each figure adds up the sets that have it, and is null when none has. */
export interface StrengthTotals {
  /** Left and right of one number and kind are one set. */
  sets: number
  reps: number | null
  /** Kg times reps, over the sets that have both. */
  kg: number | null
  seconds: number | null
}

export interface StrengthExercise {
  exerciseId: string
  name: string
  muscles: string[]
  note: string | null
  sets: StrengthSet[]
  totals: StrengthTotals
  best: StrengthSet | null
}

export interface WorkoutSets {
  /** The app the sets are from, which is mostly not the source of the workout. */
  sourceId: string
  exercises: StrengthExercise[]
  totals: StrengthTotals
}

export interface StrengthSessions { total: number, sessions: { session: WorkoutSession, sets: WorkoutSets }[] }

export interface ExerciseMatch { exerciseId: string, sourceId: string, name: string, sessions: number, lastDate: string }

export interface ExerciseHistory {
  matches: ExerciseMatch[]
  /** How many more have the asked name as a part of theirs, where the one called exactly that went first. */
  otherMatches: number
  /** Over every workout of the period, also those `last` leaves out of the history. */
  best: { sessionId: string, localDate: string, set: StrengthSet } | null
  history: { sessionId: string, localDate: string, sets: StrengthSet[], totals: StrengthTotals, best: StrengthSet | null }[]
}

type SetRow = typeof sessionSets.$inferSelect & { sourceId: string }

function groupedBy<K, T>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [item])
    else group.push(item)
  }
  return groups
}

/** This many sessions to a query, so a long history is a few queries of a bounded size. */
const CHUNK_SESSIONS = 500

function inChunks<T>(ids: readonly string[], read: (chunk: string[]) => T[]): T[] {
  const found: T[] = []
  for (let from = 0; from < ids.length; from += CHUNK_SESSIONS) {
    for (const row of read(ids.slice(from, from + CHUNK_SESSIONS))) found.push(row)
  }
  return found
}

/**
 * By workout id, the session whose sets it takes: the first of its copies that has any. Whole, since
 * two apps that logged one workout would otherwise count every set twice. A workout without sets is
 * left out. The copies of one workout are all kept or all excluded, so a kept one takes no excluded sets.
 */
function setOwnersOf(db: DbOrTx, workouts: readonly WorkoutSession[]): Map<string, string> {
  const copiesOf = (workout: WorkoutSession) => [workout.id, ...workout.alternateIds]
  const withSets = new Set(inChunks(workouts.flatMap(copiesOf), (ids) => db.selectDistinct({ id: sessionSets.sessionId })
    .from(sessionSets).where(inArray(sessionSets.sessionId, ids)).all()).map((row) => row.id))
  const owners = new Map<string, string>()
  for (const workout of workouts) {
    const owner = copiesOf(workout).find((id) => withSets.has(id))
    if (owner !== undefined) owners.set(workout.id, owner)
  }
  return owners
}

/** Every set of these sessions by session id, in the order they were done. */
function setRowsOf(db: DbOrTx, sessionIds: readonly string[]): Map<string, SetRow[]> {
  const rows = inChunks(sessionIds, (ids) => db.select({ ...getTableColumns(sessionSets), sourceId: sessions.sourceId })
    .from(sessionSets).innerJoin(sessions, eq(sessions.id, sessionSets.sessionId))
    .where(inArray(sessionSets.sessionId, ids))
    .orderBy(asc(sessionSets.sessionId), asc(sessionSets.ordinal)).all())
  return groupedBy(rows, (row) => row.sessionId)
}

/**
 * The same exercise is the same id of the same app, or the same name where the app sends no id. A
 * hash, so that no text of an app stands in a field an agent reads as trusted.
 */
const exerciseIdOf = (row: SetRow): string => stableId(
  row.sourceId, row.exerciseExternalId === null ? `name:${plain(row.exerciseName)}` : `id:${row.exerciseExternalId}`,
).slice(0, 16)

/**
 * A name whatever its capitals and white space. Normalised, since an accented letter can be written in
 * two ways that look the same, and again after lower-casing, since some letters have one character only
 * in lower case.
 */
const plain = (name: string): string => name.normalize('NFC').toLowerCase().normalize('NFC').trim().replace(/\s+/g, ' ')

function setOf(row: SetRow): StrengthSet {
  const { side, kind, kg, reps, seconds, rpe, rir } = row
  return {
    set: row.setNumber,
    ...(side !== null && { side }),
    ...(kind !== null && { kind }),
    ...(kg !== null && { kg }),
    ...(reps !== null && { reps }),
    ...(seconds !== null && { seconds }),
    ...(rpe !== null && { rpe }),
    ...(rir !== null && { rir }),
  }
}

/**
 * Null without a value to add, so that nothing logged never reads as zero. To two decimals, since
 * adding up kg or seconds can leave a tail such as 6.8999999999999995.
 */
function sumOf(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null)
  return known.length === 0 ? null : Number(known.reduce((sum, value) => sum + value, 0).toFixed(2))
}

function totalsOf(rows: readonly SetRow[]): StrengthTotals {
  const counted = rows.filter((row) => row.kind !== 'warmup')
  // Under one number there can also be a drop, or two sets of an app that numbers them all 1. So only
  // a right with a left of its own and of its own kind is not counted.
  const lefts = new Map<string, number>()
  const numberOf = (row: SetRow) => `${row.exerciseOrdinal} ${row.setNumber} ${row.kind}`
  for (const row of counted) if (row.side === 'left') lefts.set(numberOf(row), (lefts.get(numberOf(row)) ?? 0) + 1)
  let paired = 0
  for (const row of counted) {
    const left = lefts.get(numberOf(row)) ?? 0
    if (row.side !== 'right' || left === 0) continue
    lefts.set(numberOf(row), left - 1)
    paired += 1
  }
  return {
    sets: counted.length - paired,
    reps: sumOf(counted.map((row) => row.reps)),
    kg: sumOf(counted.map((row) => (row.kg === null || row.reps === null ? null : row.kg * row.reps))),
    seconds: sumOf(counted.map((row) => row.seconds)),
  }
}

/** The heaviest, then the most reps, then the longest. Of equal ones the first. A failed lift is none. */
function bestOf(rows: readonly SetRow[]): SetRow | null {
  let best: SetRow | null = null
  for (const row of rows) {
    if (row.kind === 'warmup' || row.reps === 0) continue
    const ahead = best === null ? 1
      : (row.kg ?? 0) - (best.kg ?? 0) || (row.reps ?? 0) - (best.reps ?? 0) || (row.seconds ?? 0) - (best.seconds ?? 0)
    if (ahead > 0) best = row
  }
  return best
}

function figuresOf(rows: readonly SetRow[]) {
  const best = bestOf(rows)
  return { sets: rows.map(setOf), totals: totalsOf(rows), best: best === null ? null : setOf(best) }
}

/** The best set of all these workouts, which come oldest first, so of equal ones the earliest. */
function recordOf(done: FoundExercise['done']): ExerciseHistory['best'] {
  const row = bestOf(done.flatMap(({ rows }) => rows))
  if (row === null) return null
  const { workout } = done.find(({ rows }) => rows.includes(row))!
  return { sessionId: workout.id, localDate: workout.localDate, set: setOf(row) }
}

/** `rows` are all the sets of one session, so there is at least one. */
function workoutSetsOf(rows: readonly SetRow[]): WorkoutSets {
  return {
    sourceId: rows[0]!.sourceId,
    exercises: [...groupedBy(rows, (row) => row.exerciseOrdinal).values()].map((own) => {
      const { exerciseName, muscles, exerciseNote } = own[0]!
      return {
        exerciseId: exerciseIdOf(own[0]!),
        name: exerciseName,
        muscles: muscles === null ? [] : JSON.parse(muscles) as string[],
        note: exerciseNote,
        ...figuresOf(own),
      }
    }),
    totals: totalsOf(rows),
  }
}

/** The workouts that have sets, in the order given, the last ones alone with `last`. */
export function readStrengthSessions(db: DbOrTx, workouts: readonly WorkoutSession[], last?: number): StrengthSessions {
  const owners = setOwnersOf(db, workouts)
  const withSets = workouts.filter((workout) => owners.has(workout.id))
  const answered = last === undefined ? withSets : withSets.slice(-last)
  const rows = setRowsOf(db, answered.map((workout) => owners.get(workout.id)!))
  return {
    total: withSets.length,
    sessions: answered.map((session) => ({ session, sets: workoutSetsOf(rows.get(owners.get(session.id)!)!) })),
  }
}

/** How many of the workouts count and have sets. */
export function countWithSets(db: DbOrTx, workouts: readonly WorkoutSession[]): number {
  return setOwnersOf(db, workouts.filter((workout) => !workout.excluded)).size
}

/** The ids of the workouts with a set that is not a warm-up, whatever their type and excluded or not. */
export function withWorkSets(db: DbOrTx, workouts: readonly WorkoutSession[]): Set<string> {
  const owners = setOwnersOf(db, workouts)
  const worked = new Set(inChunks([...owners.values()], (ids) => db.selectDistinct({ id: sessionSets.sessionId }).from(sessionSets)
    .where(and(inArray(sessionSets.sessionId, ids), or(isNull(sessionSets.kind), ne(sessionSets.kind, 'warmup')))).all()).map((row) => row.id))
  return new Set([...owners].filter(([, owner]) => worked.has(owner)).map(([id]) => id))
}

/**
 * The ids of the workouts that their sets alone make strength training: not excluded, a set that is
 * not a warm-up, and a type that says neither strength, which counts by itself, nor endurance.
 */
export function strengthBySets(db: DbOrTx, workouts: readonly WorkoutSession[]): Set<string> {
  return withWorkSets(db, workouts.filter((workout) => {
    const type = exerciseTypeOf(workout)
    return !workout.excluded && countsAsWorkout(type) && exerciseCategory(type) !== 'strength' && !isEndurance(type)
  }))
}

interface FoundExercise {
  match: ExerciseMatch
  /** Every name it has had in these workouts, as `plain` writes them. */
  names: Set<string>
  done: { workout: WorkoutSession, rows: SetRow[] }[]
}

/** Each exercise of the workouts that count, with the name it had last. */
function exercisesIn(db: DbOrTx, workouts: readonly WorkoutSession[]): FoundExercise[] {
  const counted = workouts.filter((workout) => !workout.excluded)
  const owners = setOwnersOf(db, counted)
  const rowsBySession = setRowsOf(db, [...owners.values()])
  const found = new Map<string, FoundExercise>()
  for (const workout of counted) {
    const rows = rowsBySession.get(owners.get(workout.id) ?? '') ?? []
    for (const [exerciseId, own] of groupedBy(rows, exerciseIdOf)) {
      const exercise = found.get(exerciseId)
        ?? { match: { exerciseId, sourceId: own[0]!.sourceId, name: '', sessions: 0, lastDate: '' }, names: new Set(), done: [] }
      found.set(exerciseId, exercise)
      exercise.done.push({ workout, rows: own })
      for (const row of own) exercise.names.add(plain(row.exerciseName))
      // The workouts come oldest first, so what is written last stays.
      exercise.match.name = own.at(-1)!.exerciseName
      exercise.match.lastDate = workout.localDate
      exercise.match.sessions += 1
    }
  }
  return [...found.values()]
}

/**
 * The exercises a name or an id fits, the most recent first, and the history when that is one.
 *
 * A name fits as part of any name the exercise has had. One exercise that is now called exactly that
 * goes before all of those, and `otherMatches` counts them. `workouts` come oldest first, and so does
 * the history, of which `last` keeps the newest.
 */
export function readExerciseHistory(
  db: DbOrTx, workouts: readonly WorkoutSession[],
  which: { exercise: string } | { exerciseId: string }, last?: number,
): ExerciseHistory {
  const all = exercisesIn(db, workouts)
  let matched: FoundExercise[]
  let otherMatches = 0
  if ('exerciseId' in which) {
    matched = all.filter(({ match }) => match.exerciseId === which.exerciseId)
  } else {
    const asked = plain(which.exercise)
    const full = all.filter(({ match }) => plain(match.name) === asked)
    const partly = all.filter(({ names }) => [...names].some((name) => name.includes(asked)))
    matched = full.length === 1 ? full : partly
    otherMatches = partly.length - matched.length
  }
  const done = matched.length === 1 ? matched[0]!.done : []
  return {
    matches: matched.map(({ match }) => match).sort((a, b) => (
      b.lastDate.localeCompare(a.lastDate) || a.name.localeCompare(b.name) || a.exerciseId.localeCompare(b.exerciseId)
    )),
    otherMatches,
    best: recordOf(done),
    history: (last === undefined ? done : done.slice(-last)).map(({ workout, rows }) => ({
      sessionId: workout.id, localDate: workout.localDate, ...figuresOf(rows),
    })),
  }
}
