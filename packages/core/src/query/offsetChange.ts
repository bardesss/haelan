import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { people } from '../db/schema/index.ts'
import { effectiveTimezone } from '../store/people.ts'
import { zoneOffsetMinutes } from '../sync/localDate.ts'

export interface OffsetSpan {
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
}

/**
 * The instant the clocks changed during a recorded span, or null when none did or none is known.
 *
 * A recording carries the offset at each end and nothing in between. The zones are tried in order,
 * the rule the dashboard's finished day reads its clock by (recordedDayClock in the web's
 * glanceText.ts): the first whose own offsets at both ends are the recorded ones explains the
 * change, and its transition is the instant.
 *
 * Offsets no zone explains are a journey, and when the clock was changed on it is not recorded.
 * That answers null rather than a guess, so a caller cannot show one as a fact.
 */
export function offsetChangeAt(span: OffsetSpan, zones: readonly string[]): number | null {
  if (span.startOffsetMinutes === span.endOffsetMinutes) return null
  const zone = zones.find((candidate) => zoneOffsetMinutes(span.startMs, candidate) === span.startOffsetMinutes
    && zoneOffsetMinutes(span.endMs, candidate) === span.endOffsetMinutes)
  if (zone === undefined) return null
  // Bisected to the millisecond: `before` always has the start's offset, `at` never does.
  let before = span.startMs
  let at = span.endMs
  while (at - before > 1) {
    const middle = Math.floor((before + at) / 2)
    if (zoneOffsetMinutes(middle, zone) === span.startOffsetMinutes) before = middle
    else at = middle
  }
  return at
}

/** The zones that might explain a person's recorded offsets, in order: the one they are in now, then home. */
export function personZones(db: DbOrTx, personId: string): string[] {
  const person = db.select({
    timezone: people.timezone, currentTimezone: people.currentTimezone, followPhoneZone: people.followPhoneZone,
  }).from(people).where(eq(people.id, personId)).get()
  return person === undefined ? [] : [effectiveTimezone(person), person.timezone]
}
