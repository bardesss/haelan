import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { sessions, sessionSegments, overrides as overridesTable } from '../db/schema/index.ts'
import { assembleNights, filingDates, mainSleepOf, sessionsFiledOn, DEFAULT_NIGHT_GAP_MINUTES } from '../derive/sleep.ts'
import type { DatedSleepSession } from '../derive/sleep.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { applyToSessions } from '../derive/overrides.ts'
import type { OverrideLike } from '../derive/overrides.ts'
import { SettingsStore } from '../store/settings.ts'
import { offsetChangeAt, personZones } from './offsetChange.ts'
import { ofSource } from './sourceFilter.ts'
import type { SourceFilter } from './sourceFilter.ts'

export interface NightSegment {
  stage: string
  startMs: number
  endMs: number
}

export interface Night {
  localDate: string
  sourceId: string
  sessionIds: string[]
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
  /**
   * The instant the clocks changed during the night: times before it are read at
   * `startOffsetMinutes`, times from it on at `endOffsetMinutes`. Null when the two are the same,
   * and when they differ with no known instant between them, a night slept while travelling
   * (offsetChange.ts).
   */
  offsetChangeAtMs: number | null
  /**
   * The start of every sleep session on this date that was not part of the night, in order. An
   * empty array is a measurement (we looked and there were none), which is why it is always
   * present rather than omitted for a night without any.
   */
  naps: number[]
  segments: NightSegment[]
  /**
   * The ids of this date's sleep sessions the person excluded. Empty is a measurement, the same
   * rule `naps` follows. Reported rather than merely acted on: the night below is assembled
   * without these, so a night that quietly got shorter would otherwise look like a night the
   * device recorded badly.
   */
  excludedSessions: string[]
  /**
   * Every session in `sessionIds` then `excludedSessions`, in that order, with its own span, so a
   * page listing the recordings can name each one by its clock times rather than by a sync id.
   */
  sessionSpans: SessionSpan[]
}

export interface SessionSpan {
  id: string
  startMs: number
  endMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
}

function datedSleepOf(row: typeof sessions.$inferSelect): DatedSleepSession {
  return {
    id: row.id,
    sourceId: row.sourceId,
    startMs: row.startMs,
    startOffsetMinutes: row.startOffsetMinutes,
    endMs: row.endMs,
    endOffsetMinutes: row.endOffsetMinutes,
    mainSleep: mainSleepOf(row.attrs),
    localDate: row.localDate,
  }
}

/**
 * The sleep sessions in a local date range, one entry per night per source rather than one per
 * session.
 *
 * Which sessions belong to the same night is settled by `derive/sleep.ts`: pieces of one source
 * within the gap of each other are one chain, filed on the date its last piece ends
 * (`filingDates`), so a night split at midnight is one night on the morning it ends. The rows are
 * read from a day either side of the range to find the chains that reach into it. The night's
 * span is a second question, and the group does not answer it. An afternoon nap carries the
 * local date of the night before it, so a span taken from the
 * group's earliest start to its latest end runs from bedtime to the end of the nap: eight dates
 * in the reporting household's database came out that way, four of them 15 hours or longer.
 *
 * So the group goes through `assembleNights`, the same split the derivation pushes
 * sleep_bedtime_minutes and sleep_waketime_minutes from, and `startMs`, `endMs`, `sessionIds`
 * and `segments` describe the night alone while `naps` carries what did not join it. Shared
 * rather than reimplemented here, so a night on this route and a night in `daily` cannot come to
 * disagree; the gap it splits on is this instance's own `nightGapMinutes` for the same reason.
 *
 * A group whose sessions the source all marked as not the main sleep has no night, and reports
 * no entry rather than one manufactured from its naps. That matches the derivation, which writes
 * such a day a nap count and no bedtime at all.
 *
 * Grouped by source as well as date. Two devices can each report a full night for the same local
 * date, and concatenating both into one Night would duplicate segments and attribute a blended
 * night to no device in particular. Choosing between sources is the derive layer's job, applied
 * once through its priority list when it writes the merged daily rows; this reader keeps every
 * source's night separate and lets a caller ask for one with `sourceId` if that is what it wants.
 */
export function readSleepNights(db: DbOrTx, input: {
  personId: string
  from: string
  to: string
  sourceId?: SourceFilter
}): Night[] {
  const sessionRows = db.select().from(sessions).where(and(
    eq(sessions.personId, input.personId),
    eq(sessions.kind, 'sleep'),
    gte(sessions.localDate, shiftLocalDate(input.from, -1)),
    lte(sessions.localDate, shiftLocalDate(input.to, 1)),
    ofSource(sessions.sourceId, input.sourceId),
  // The same (startMs, id) key assembleNights sorts on below, id breaking a tie between two
  // sessions sharing a startMs that startMs alone leaves to sqlite's own unspecified order. That
  // sort, not this clause, is now what gives sessionIds and naps their total order; ordering here
  // as well keeps the rows of one night arriving in one order rather than an unspecified one, so
  // the grouping below cannot flap a snapshot or an ETag over a night that did not change.
  )).orderBy(asc(sessions.startMs), asc(sessions.id)).all()

  if (sessionRows.length === 0) return []

  // Read here rather than taken as a parameter, the same call readSessions makes for the same
  // reason: every caller of this reader wants the same answer, and one that forgot to pass
  // overrides through would silently draw a night the person had already corrected out from
  // under the daily figures, the exact bug this function exists to close. Overrides are
  // hand-entered and few, so this is one small indexed read scoped by person and scope.
  const overrideRows = db.select().from(overridesTable).where(and(
    eq(overridesTable.personId, input.personId),
    eq(overridesTable.scope, 'session'),
  )).all()
  const overrideLikes: OverrideLike[] = overrideRows.map((row) => ({
    scope: row.scope, targetKey: row.targetKey, action: row.action, correctedValue: row.correctedValue ?? null,
  }))

  // The same function deriveSleepDay runs its sessions through before assembling a night, so a
  // session the person excluded cannot be in this reader's night while it is already gone from
  // the daily figures. What it drops is kept separately below, not thrown away: a night that got
  // shorter because of a correction is reported as such rather than looking like a device fault.
  const kept = applyToSessions(
    sessionRows.map((row) => ({ id: row.id, sourceId: row.sourceId, kind: row.kind, startMs: row.startMs, endMs: row.endMs })),
    overrideLikes,
  )
  const keptIds = new Set(kept.map((s) => s.id))
  // The instance's own gap, read here rather than taken from the default, because a night
  // assembled at one gap and read back at another is two different nights. runDerive.ts and
  // runRebuild.ts read it the same way; the default stands in only for an instance that has not
  // been set up yet.
  const gapMinutes = new SettingsStore(db).get()?.nightGapMinutes ?? DEFAULT_NIGHT_GAP_MINUTES

  // Filed after the exclusions, as derivation does, and filed again with them put back for the
  // excluded sessions below: an excluded piece belongs to the night its chain would have made.
  const keptFiled = filingDates(
    sessionRows.filter((row) => keptIds.has(row.id)).map(datedSleepOf), gapMinutes,
  )
  const allFiled = filingDates(sessionRows.map(datedSleepOf), gapMinutes)
  const inRange = (date: string | undefined): date is string => date !== undefined && date >= input.from && date <= input.to
  const filteredRows = sessionRows.filter((row) => keptIds.has(row.id) && inRange(keptFiled.get(row.id)))

  if (filteredRows.length === 0) return []

  // Grouped by date then by source, the same shape the night groups below use, so each excluded
  // session can be handed to the one night it would have joined rather than to every night on
  // its date: two devices reporting the same date must not see each other's corrections.
  const excludedByDate = new Map<string, Map<string, string[]>>()
  for (const row of sessionRows) {
    if (keptIds.has(row.id)) continue
    const filedOn = allFiled.get(row.id)!
    const bySource = excludedByDate.get(filedOn) ?? new Map<string, string[]>()
    excludedByDate.set(filedOn, bySource)
    const list = bySource.get(row.sourceId)
    if (list) list.push(row.id)
    else bySource.set(row.sourceId, [row.id])
  }

  // session_segments_session covers the IN lookup on session_id, but it is ordered
  // (session_id, start_ms), which sorts each session's own segments, not the merged list across
  // however many sessions make up a night. The order by below is what actually produces start
  // order across the group; sqlite still runs a sort step to get it. Scoped to the filtered rows,
  // so an excluded session's own segments never reach a hypnogram it no longer belongs to.
  const segmentRows = db.select().from(sessionSegments)
    .where(inArray(sessionSegments.sessionId, filteredRows.map((row) => row.id)))
    .orderBy(asc(sessionSegments.startMs))
    .all()

  // Nested by date then by source, rather than one map keyed by a string built from both, so two
  // different local dates or sources can never collide on the same key.
  const byDate = new Map<string, Map<string, typeof filteredRows>>()
  for (const row of filteredRows) {
    const filedOn = keptFiled.get(row.id)!
    const bySource = byDate.get(filedOn) ?? new Map<string, typeof filteredRows>()
    byDate.set(filedOn, bySource)
    const group = bySource.get(row.sourceId)
    if (group) group.push(row)
    else bySource.set(row.sourceId, [row])
  }

  const spanOf = new Map(sessionRows.map((row) => [row.id, {
    id: row.id, startMs: row.startMs, endMs: row.endMs,
    startOffsetMinutes: row.startOffsetMinutes, endOffsetMinutes: row.endOffsetMinutes,
  }]))

  // Each session id maps to its night's segment list so segmentRows, already in start order, is
  // walked once rather than filtered whole for every night.
  const segmentsOf = new Map<string, Night['segments']>()
  // Read once, and only for a night whose offsets differ: nearly every range has none.
  let zones: string[] | null = null
  const nights: Night[] = []
  for (const [filedOn, bySource] of byDate) {
    for (const group of bySource.values()) {
      const { night, naps } = assembleNights({
        sessions: group.map((row) => ({
          id: row.id,
          sourceId: row.sourceId,
          startMs: row.startMs,
          startOffsetMinutes: row.startOffsetMinutes,
          endMs: row.endMs,
          endOffsetMinutes: row.endOffsetMinutes,
          mainSleep: mainSleepOf(row.attrs),
        })),
        gapMinutes,
      })
      if (night.length === 0) continue

      // The same four lines deriveSleepDay reads its bedtime and waketime from, over the same
      // group: the ends of a night are its earliest start and its latest end, which a piece
      // nested inside a longer one makes different from its first and last pieces.
      const start = Math.min(...night.map((s) => s.startMs))
      const end = Math.max(...night.map((s) => s.endMs))
      const first = night.find((s) => s.startMs === start)!
      const last = night.find((s) => s.endMs === end)!
      const excludedSessions = excludedByDate.get(filedOn)?.get(group[0]!.sourceId) ?? []

      const segments: Night['segments'] = []
      for (const id of night.map((s) => s.id)) segmentsOf.set(id, segments)

      const span = {
        startMs: start, endMs: end, startOffsetMinutes: first.startOffsetMinutes, endOffsetMinutes: last.endOffsetMinutes,
      }
      if (span.startOffsetMinutes !== span.endOffsetMinutes) zones ??= personZones(db, input.personId)

      nights.push({
        localDate: filedOn,
        sourceId: group[0]!.sourceId,
        sessionIds: night.map((s) => s.id),
        ...span,
        offsetChangeAtMs: offsetChangeAt(span, zones ?? []),
        naps: naps.map((s) => s.startMs),
        segments,
        excludedSessions,
        sessionSpans: [...night.map((s) => s.id), ...excludedSessions].map((id) => spanOf.get(id)!),
      })
    }
  }

  for (const segment of segmentRows) {
    segmentsOf.get(segment.sessionId)?.push({ stage: segment.stage, startMs: segment.startMs, endMs: segment.endMs })
  }

  return nights.sort((a, b) => a.localDate.localeCompare(b.localDate) || a.sourceId.localeCompare(b.sourceId))
}

/**
 * The excluded sleep sessions that would have been part of the night filed on one local date, sorted.
 *
 * `Night.excludedSessions` answers every excluded session on the date, an excluded nap included,
 * so it cannot say whether an exclusion is why a date has no night. This reads a day either side
 * of the date, since a night filed here can hold a piece from the evening before, and files the
 * sessions with the exclusions put back, through the same `sessionsFiledOn` and the same gap. It
 * keeps only the excluded ones that land in the night. An excluded nap on a date whose night was
 * simply never recorded is then not an account of the missing night.
 */
export function readExcludedNightSessions(db: DbOrTx, input: {
  personId: string
  localDate: string
  sourceId?: SourceFilter
}): string[] {
  const loaded = db.select().from(sessions).where(and(
    eq(sessions.personId, input.personId),
    eq(sessions.kind, 'sleep'),
    gte(sessions.localDate, shiftLocalDate(input.localDate, -1)),
    lte(sessions.localDate, shiftLocalDate(input.localDate, 1)),
    ofSource(sessions.sourceId, input.sourceId),
  )).orderBy(asc(sessions.startMs), asc(sessions.id)).all()
  if (loaded.length === 0) return []

  // Only the pieces of chains filed on this date, with the exclusions still in: the night an
  // excluded piece belonged to is the one its chain makes.
  const gapMinutes = new SettingsStore(db).get()?.nightGapMinutes ?? DEFAULT_NIGHT_GAP_MINUTES
  const filedIds = new Set(sessionsFiledOn({
    sessions: loaded.map(datedSleepOf), localDate: input.localDate, gapMinutes,
  }).map((s) => s.id))
  const sessionRows = loaded.filter((row) => filedIds.has(row.id))
  if (sessionRows.length === 0) return []

  const overrideLikes: OverrideLike[] = db.select().from(overridesTable).where(and(
    eq(overridesTable.personId, input.personId),
    eq(overridesTable.scope, 'session'),
  )).all().map((row) => ({
    scope: row.scope, targetKey: row.targetKey, action: row.action, correctedValue: row.correctedValue ?? null,
  }))
  const keptIds = new Set(applyToSessions(
    sessionRows.map((row) => ({ id: row.id, sourceId: row.sourceId, kind: row.kind, startMs: row.startMs, endMs: row.endMs })),
    overrideLikes,
  ).map((s) => s.id))
  if (keptIds.size === sessionRows.length) return []

  const bySource = new Map<string, typeof sessionRows>()
  for (const row of sessionRows) {
    const group = bySource.get(row.sourceId)
    if (group) group.push(row)
    else bySource.set(row.sourceId, [row])
  }

  const out: string[] = []
  for (const group of bySource.values()) {
    const { night } = assembleNights({
      sessions: group.map((row) => ({
        id: row.id,
        sourceId: row.sourceId,
        startMs: row.startMs,
        startOffsetMinutes: row.startOffsetMinutes,
        endMs: row.endMs,
        endOffsetMinutes: row.endOffsetMinutes,
        mainSleep: mainSleepOf(row.attrs),
      })),
      gapMinutes,
    })
    for (const session of night) if (!keptIds.has(session.id)) out.push(session.id)
  }
  return out.sort()
}
