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

export interface RecordedSession extends SessionLike { exerciseType: string | null }

export interface WorkoutGroup {
  /** Every copy of the workout, best ranked first. */
  members: SessionLike[]
  /** The workouts as they are without a merge by hand, one if there is none. */
  parts: SessionLike[][]
  byHand: boolean
}

/**
 * Exercise sessions as workouts: first the ones that are one recording by their times, as ever, and
 * then the ones the person merged. The merged list and the day's figures both group through here.
 *
 * A pair joins workouts only. One that names a session that turns out not to be a workout
 * (splitWorkouts), as when a corrected copy says it was a sauna, does nothing for as long as it is so.
 */
export function workoutGroups(sessions: readonly RecordedSession[], rule: GroupRule): WorkoutGroup[] {
  const { workouts, others } = splitWorkouts(sessions, rule.overlapRatio)
  const byTime = (part: readonly RecordedSession[]) => groupSessions({ sessions: part, ...rule })
    .map(({ primary, alternates }) => alone([primary, ...alternates]))
  return [...joined(byTime(workouts), rule), ...byTime(others)]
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
 * The sessions a day's figures count, out of the day's own and those of the workouts merged by hand
 * that reach into it: of each such workout only the best ranked session given, and only on its own day.
 */
export function countedOn<T extends { id: string, localDate: string }>(
  sessions: readonly T[], groups: readonly WorkoutGroup[], localDate: string,
): T[] {
  const given = new Set(sessions.map(({ id }) => id))
  const dropped = new Set(groups.filter(({ byHand }) => byHand)
    .flatMap(({ members }) => members.filter(({ id }) => given.has(id)).slice(1).map(({ id }) => id)))
  return sessions.filter((session) => session.localDate === localDate && !dropped.has(session.id))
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
  sessions: readonly (RecordedSession & { excluded: boolean })[], rule: GroupRule,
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
  for (const { members, parts, byHand } of workoutGroups(sessions, rule)) {
    const out = byHand ? parts.find((part) => part.every(isOut)) : undefined
    // A copy only follows one that is excluded itself, so a part that is out as a whole has one of those.
    const followed = out?.find(({ id }) => excluded.has(id))
    if (followed === undefined) continue
    for (const member of members) if (!isOut(member)) follows.set(member.id, followed.id)
  }
  return follows
}
