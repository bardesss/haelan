import { groupSessions } from './sessionOverlap.ts'
import { splitWorkouts } from './workoutSessions.ts'
import type { Priority } from './priority.ts'

/**
 * The copies of connected apps that are excluded because another copy of the same workout is: the
 * session id of each, to the id of the excluded copy it follows, the best ranked one if there are more.
 *
 * A kept copy stands when another is excluded, so without this an app that sends its history would bring
 * back every workout the person threw out. Only for connected apps: a copy from any other source
 * still stands when one copy is excluded.
 *
 * `sessions` are exercise sessions with the excluded ones among them. The merged list and the day's
 * count both ask here, so they agree on what is excluded.
 */
export function excludedConnectorCopies(
  sessions: readonly {
    id: string, sourceId: string, startMs: number, endMs: number, exerciseType: string | null, excluded: boolean
  }[],
  rule: { priority: Priority, overlapRatio: number },
): Map<string, string> {
  const follows = new Map<string, string>()
  const canFollow = (s: { sourceId: string, excluded: boolean }) =>
    !s.excluded && rule.priority.isConnector?.(s.sourceId) === true
  // Before any grouping, so a person without an exclusion or a connected app pays nothing for this.
  if (!sessions.some((s) => s.excluded) || !sessions.some(canFollow)) return follows

  const byId = new Map(sessions.map((s) => [s.id, s]))
  const { workouts, others } = splitWorkouts(sessions, rule.overlapRatio)
  for (const part of [workouts, others]) {
    const groups = groupSessions({
      sessions: part.map((s) => ({ id: s.id, sourceId: s.sourceId, kind: 'exercise', startMs: s.startMs, endMs: s.endMs })),
      priority: rule.priority, overlapRatio: rule.overlapRatio,
    })
    for (const { primary, alternates } of groups) {
      const members = [primary, ...alternates].map((member) => byId.get(member.id)!)
      const excluded = members.find((member) => member.excluded)
      if (excluded === undefined) continue
      for (const member of members) if (canFollow(member)) follows.set(member.id, excluded.id)
    }
  }
  return follows
}
