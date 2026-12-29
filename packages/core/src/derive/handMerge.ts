import { excludedConnectorCopies } from './connectorExclusion.ts'
import type { SessionLike } from './overrides.ts'
import type { Priority } from './priority.ts'
import { byRank, groupSessions } from './sessionOverlap.ts'
import { copiesOfExcluded, splitWorkouts } from './workoutSessions.ts'

/** The ids of two exercise sessions whose workouts the person made one. */
export interface HandPair { a: string, b: string }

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
  /** The workouts as they are without a merge by hand, one if there is none, excluded copies and all. */
  parts: SessionLike[][]
  byHand: boolean
}

/**
 * Exercise sessions as workouts: first the ones that are one recording by their times, as ever, and
 * then the ones the person merged. The merged list and the day's figures both group through here.
 * `excluded` is taken as it is given, so mark the copies that follow another one first (excludedFollowers).
 *
 * An excluded copy is a group apart from the kept ones, so it links no two kept workouts and fills none
 * in. What the person merged by hand stays one with a copy of it excluded.
 *
 * A pair joins workouts only. One that names a session that turns out not to be a workout
 * (splitWorkouts), as when a corrected copy says it was a sauna, does nothing for as long as it is so.
 */
export function workoutGroups(sessions: readonly RecordedSession[], rule: GroupRule): WorkoutGroup[] {
  const isOut = excludedAmong(sessions)
  return linkedGroups(sessions, rule).flatMap((group) => {
    const kept = group.members.filter((member) => !isOut(member))
    const out = group.members.filter(isOut)
    if (kept.length === 0 || out.length === 0) return [group]
    return [...(group.byHand ? [{ ...group, members: kept }] : byTime(kept, rule)), ...byTime(out, rule)]
  })
}

/** The same with every copy in the group it would be in if none were excluded. */
function linkedGroups(sessions: readonly RecordedSession[], rule: GroupRule): WorkoutGroup[] {
  const { workouts, others } = splitWorkouts(sessions, rule.overlapRatio)
  return [...joined(byTime(workouts, rule), rule), ...byTime(others, rule)]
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

const alone = (members: SessionLike[]): WorkoutGroup => ({ members, parts: [members], byHand: false })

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
  const pairs = pairsAmong(groups, (id) => byId.has(id))
  return joined(byTime(splitWorkouts(sessions, rule.overlapRatio).workouts, rule), { ...rule, pairs })
    .map(({ members }) => byId.get(members[0]!.id)!)
    .filter((session) => session.localDate === localDate)
}

function joined(groups: WorkoutGroup[], { priority, pairs = [] }: GroupRule): WorkoutGroup[] {
  if (pairs.length === 0) return groups
  const groupOf = new Map(groups.flatMap((group) => group.members.map((member) => [member.id, group] as const)))
  for (const { a, b } of pairs) {
    const into = groupOf.get(a)
    const from = groupOf.get(b)
    if (into === undefined || from === undefined) continue
    into.byHand = true
    if (into === from) continue
    into.members = [...into.members, ...from.members].sort(byRank(priority))
    into.parts.push(...from.parts)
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
  const excluded = new Set(sessions.filter((s) => s.excluded).map((s) => s.id))
  if (excluded.size === 0) return follows
  const isOut = ({ id }: SessionLike) => excluded.has(id) || follows.has(id)
  // The original can be an app's that follows another itself, and then both follow that one.
  for (const { copy, of } of copiesOfExcluded(sessions, isOut, rule.overlapRatio)) {
    follows.set(copy.id, follows.get(of.id) ?? of.id)
  }
  if ((rule.pairs ?? []).length === 0) return follows
  for (const { members, parts, byHand } of linkedGroups(sessions, rule)) {
    const out = byHand ? parts.find((part) => part.every(isOut)) : undefined
    // A copy only follows one that is excluded itself, so a part that is out as a whole has one of those.
    const followed = out?.find(({ id }) => excluded.has(id))
    if (followed === undefined) continue
    for (const member of members) if (!isOut(member)) follows.set(member.id, followed.id)
  }
  return follows
}
