import { excludedConnectorCopies } from './connectorExclusion.ts'
import type { SessionLike } from './overrides.ts'
import type { Priority } from './priority.ts'
import { byRank, groupSessions } from './sessionOverlap.ts'
import { copiesOfExcluded, splitWorkouts } from './workoutSessions.ts'

/** The ids of two exercise sessions whose workouts the person made one, with the id of the merge itself. */
export interface HandPair { id?: string, a: string, b: string }

export interface GroupRule {
  priority: Priority
  overlapRatio: number
  /** What the person merged by hand. A pair with a session that is not among those given does nothing. */
  pairs?: readonly HandPair[]
}

export interface RecordedSession extends SessionLike { exerciseType: string | null, excluded: boolean }

export interface WorkoutGroup {
  /** Every copy of the workout, best ranked first: all of them kept, or all of them excluded. */
  members: SessionLike[]
  byHand: boolean
  /** The merges by hand that hold it together: without them it is more than one workout. */
  heldBy: HandPair[]
}

/**
 * Exercise sessions as workouts: first the ones that are one recording by their times, as ever, and
 * then the ones the person merged. The merged list and the day's figures both group through here.
 * `excluded` is taken as it is given, so mark the copies that follow another one first (excludedFollowers).
 *
 * An excluded copy is a group apart from the kept ones, so it links no two kept workouts and fills none
 * in. A merge by hand that names it stands for the kept copy of the same workout (standIns).
 *
 * A pair joins workouts only. One that names a session that turns out not to be a workout
 * (splitWorkouts), as when a corrected copy says it was a sauna, does nothing for as long as it is so.
 */
export function workoutGroups(sessions: readonly RecordedSession[], rule: GroupRule): WorkoutGroup[] {
  return regrouped(sessions, { ...rule, pairs: standIns(sessions, excludedAmong(sessions), rule) })
}

/** The same for a part of the sessions, with the pairs that hold among those (pairsAmong) taken as they are. */
export function regrouped(sessions: readonly RecordedSession[], rule: GroupRule): WorkoutGroup[] {
  const isOut = excludedAmong(sessions)
  const { workouts, others } = splitWorkouts(sessions, rule.overlapRatio)
  const apart = (some: readonly RecordedSession[]) =>
    [...byTime(some.filter((s) => !isOut(s)), rule), ...byTime(some.filter(isOut), rule)]
  // A kept workout is never joined to an excluded one, or it would be listed as neither.
  const pairs = (rule.pairs ?? []).filter(({ a, b }) => isOut({ id: a }) === isOut({ id: b }))
  return [...joined(apart(workouts), { ...rule, pairs }), ...apart(others)]
}

/**
 * The merges by hand of which both workouts are among these sessions, each naming the copies that stand
 * for them. An excluded copy hands its place to the best ranked kept copy of the same recording, and
 * keeps it when there is none: then that workout is thrown out as a whole.
 */
function standIns(
  sessions: readonly RecordedSession[], isOut: (session: { id: string }) => boolean, rule: GroupRule,
): HandPair[] {
  if ((rule.pairs ?? []).length === 0) return []
  const { workouts } = splitWorkouts(sessions, rule.overlapRatio)
  const byId = new Map(workouts.map((s) => [s.id, s]))
  const standIn = (id: string): string | undefined => {
    const end = byId.get(id)
    if (end === undefined || !isOut(end)) return end?.id
    const near = workouts.filter((s) => !isOut(s) && s.startMs < end.endMs && end.startMs < s.endMs)
    const own = byTime([end, ...near], rule).find(({ members }) => members.some((member) => member.id === id))!
    return own.members.find((member) => member.id !== id)?.id ?? id
  }
  return rule.pairs!.flatMap((pair) => {
    const a = standIn(pair.a)
    const b = standIn(pair.b)
    return a === undefined || b === undefined ? [] : [{ ...pair, a, b }]
  })
}

const byTime = (sessions: readonly SessionLike[], rule: GroupRule): WorkoutGroup[] =>
  groupSessions({ sessions, ...rule }).map(({ primary, alternates }) => alone([primary, ...alternates]))

function excludedAmong(sessions: readonly RecordedSession[]): (session: { id: string }) => boolean {
  const excluded = new Set(sessions.filter((s) => s.excluded).map((s) => s.id))
  return ({ id }) => excluded.has(id)
}

/** Sessions joined only where the person merged them, for a read of one source, which lists its own rows. */
export const handGroups = (sessions: readonly SessionLike[], rule: GroupRule): WorkoutGroup[] =>
  joined(sessions.map((session) => alone([session])), rule)

const alone = (members: SessionLike[]): WorkoutGroup => ({ members, byHand: false, heldBy: [] })

/**
 * The pairs that hold among some of the sessions of these groups. The two sessions a person's own pair
 * names can be missing from a read of one source, while other copies of the same workouts are in it.
 */
export function pairsAmong(groups: readonly WorkoutGroup[], isRead: (id: string) => boolean): HandPair[] {
  return groups.filter(({ byHand }) => byHand).flatMap(({ members }) => {
    const [first, ...rest] = members.filter(({ id }) => isRead(id))
    return rest.map(({ id }) => ({ a: first!.id, b: id }))
  })
}

/**
 * The sessions of one source that its own figures count on a day: those filed on it, and of each workout
 * merged by hand only the best ranked one, on its own day.
 */
export function countedOfSource<T extends { id: string, localDate: string }>(
  sessions: readonly T[], groups: readonly WorkoutGroup[], localDate: string,
): T[] {
  const given = new Set(sessions.map(({ id }) => id))
  const dropped = new Set(groups.filter(({ byHand }) => byHand)
    .flatMap(({ members }) => members.filter(({ id }) => given.has(id)).slice(1).map(({ id }) => id)))
  return sessions.filter((session) => session.localDate === localDate && !dropped.has(session.id))
}

/**
 * The workouts a day counts, each as its best ranked copy, out of kept sessions of that day and the days
 * around it: like the list, a workout is on the day of that copy alone, whichever day the others are on.
 */
export function countedWorkouts<T extends RecordedSession & { localDate: string }>(
  sessions: readonly T[], groups: readonly WorkoutGroup[], rule: GroupRule, localDate: string,
): T[] {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const { workouts } = splitWorkouts(sessions, rule.overlapRatio)
  return joined(byTime(workouts, rule), { ...rule, pairs: pairsAmong(groups, (id) => byId.has(id)) })
    .map(({ members }) => byId.get(members[0]!.id)!)
    .filter((session) => session.localDate === localDate)
}

function joined(groups: WorkoutGroup[], { priority, pairs = [] }: GroupRule): WorkoutGroup[] {
  if (pairs.length === 0) return groups
  const groupOf = new Map(groups.flatMap((group) => group.members.map((member) => [member.id, group] as const)))
  const byTimeAlone = new Map(groupOf)
  for (const pair of pairs) {
    const into = groupOf.get(pair.a)
    const from = groupOf.get(pair.b)
    if (into === undefined || from === undefined) continue
    into.byHand = true
    if (byTimeAlone.get(pair.a) !== byTimeAlone.get(pair.b)) into.heldBy.push(pair)
    if (into === from) continue
    into.members = [...into.members, ...from.members].sort(byRank(priority))
    into.heldBy.push(...from.heldBy)
    for (const member of from.members) groupOf.set(member.id, into)
  }
  return [...new Set(groupOf.values())]
}

/**
 * The copies that are excluded because another one is, each to the id of the excluded copy it follows:
 * those of connected apps (excludedConnectorCopies), the unnamed ones of a session that is not a workout
 * (copiesOfExcluded), and every copy of a workout merged by hand of which one part is thrown out as a
 * whole. A kept part would otherwise bring back what the person threw out. A part that still stands,
 * because only one of its own copies is excluded, throws out nothing.
 */
export function excludedFollowers(
  sessions: readonly RecordedSession[], rule: GroupRule,
): Map<string, string> {
  const follows = excludedConnectorCopies(sessions, rule)
  const out = new Set([...sessions.filter((s) => s.excluded).map((s) => s.id), ...follows.keys()])
  if (out.size === 0) return follows
  const isOut = ({ id }: { id: string }) => out.has(id)
  // The original can be an app's that follows another itself, and then both follow that one.
  for (const { copy, of } of copiesOfExcluded(sessions, isOut, rule.overlapRatio)) {
    follows.set(copy.id, follows.get(of.id) ?? of.id)
  }
  for (const id of follows.keys()) out.add(id)

  const pairs = standIns(sessions, isOut, rule)
  const thrownOut = pairs.filter(({ a, b }) => isOut({ id: a }) !== isOut({ id: b }))
  if (thrownOut.length === 0) return follows
  const { workouts } = splitWorkouts(sessions, rule.overlapRatio)
  const kept = joined(byTime(workouts.filter((s) => !isOut(s)), rule), { ...rule, pairs })
  for (const { a, b } of thrownOut) {
    const [gone, left] = isOut({ id: a }) ? [a, b] : [b, a]
    const followed = follows.get(gone) ?? gone
    const group = kept.find(({ members }) => members.some(({ id }) => id === left))!
    for (const { id } of group.members) if (!follows.has(id)) follows.set(id, followed)
  }
  return follows
}
