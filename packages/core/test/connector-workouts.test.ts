import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { CONNECTOR_DATA_TYPE, connectorExternalId } from '../src/api/connectorWorkout.ts'
import type { ConnectorSet, ConnectorWorkout } from '../src/api/connectorWorkout.ts'
import { companionDeletions, overrides, rawPayloads, sessionSets, sessions, sources } from '../src/db/schema/index.ts'
import { ConfigError } from '../src/errors.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { replayPerson } from '../src/rebuild/replay.ts'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import { ConnectorWorkouts } from '../src/store/connectorWorkouts.ts'
import { liftedBy } from '../src/store/rawArchive.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { seedOverride, seedRebuildable } from '../src/testing/fixtures.ts'
import type { Rebuildable } from '../src/testing/fixtures.ts'

const NOW = Date.parse('2026-12-29T12:00:00Z')
const HOUR_MS = 3_600_000

const FOUR_SETS: ConnectorSet[] = [
  { set: 1, kg: 24, reps: 15 },
  { set: 2, kg: 24, seconds: 40 },
  { set: 3, kg: 16, reps: 8, side: 'left' },
  { set: 3, kg: 16, reps: 7, side: 'right' },
]

const workout = (sets: ConnectorSet[], over: Partial<ConnectorWorkout> = {}): ConnectorWorkout => ({
  id: 'w1',
  startedAt: '2026-12-28T18:30:00+01:00',
  endedAt: '2026-12-28T19:15:00+01:00',
  type: 'STRENGTH_TRAINING',
  title: 'Kettlebell',
  exercises: [{ name: 'kettlebell swing', externalId: '0549', muscles: ['glutes'], sets }],
  ...over,
})
const A = workout(FOUR_SETS)
const B = workout([{ set: 1, kg: 28, reps: 10 }, { set: 2, kg: 28, reps: 9 }])

describe('the workouts of a connected app', () => {
  let h: Rebuildable
  let registry: SourceRegistry
  let clock: number
  beforeEach(() => {
    h = seedRebuildable()
    registry = new SourceRegistry(h.db)
    clock = NOW
  })
  afterEach(() => { h.cleanup() })

  const write = (workouts: ConnectorWorkout[], sourceName = 'openGym') => h.db.transaction((tx) =>
    new ConnectorWorkouts(tx, registry).write({ personId: h.personId, sourceName, workouts, nowMs: clock++ }))
  const remove = (workoutId = 'w1', sourceName = 'openGym') => h.db.transaction((tx) =>
    new ConnectorWorkouts(tx, registry).remove({ personId: h.personId, sourceName, workoutId, nowMs: clock++ }))

  /** What tier 2 holds of connected apps. The archived row differs by nothing a person can see. */
  const stored = (sourceName?: string) => {
    const all = h.db.select().from(sessions).all()
      .filter((s) => s.kind === 'exercise' && s.externalId.startsWith(sourceName ? connectorExternalId(sourceName, '') : ''))
      .map(({ rawPayloadId: _, ...session }) => session)
      .sort((a, b) => a.externalId.localeCompare(b.externalId))
    const ids = new Set(all.map((s) => s.id))
    const sets = h.db.select().from(sessionSets).all().filter((s) => sourceName === undefined || ids.has(s.sessionId))
      .sort((a, b) => a.sessionId.localeCompare(b.sessionId) || a.ordinal - b.ordinal)
    return { sessions: all, sets }
  }
  const archived = () => h.db.select().from(rawPayloads).where(eq(rawPayloads.dataType, CONNECTOR_DATA_TYPE)).all()
  const tombstones = () => h.db.select().from(companionDeletions).all()

  const rebuild = () => {
    const report = runRebuild({ ...h.deps, nowMs: clock + 24 * HOUR_MS, force: true })
    expect(report.failures).toEqual([])
    expect(report.people[0]).toMatchObject({ droppedPages: 0, unmappablePayloads: 0 })
    return report.people[0]!
  }
  /** Rebuilds, and checks that it ends with exactly what was written live. */
  const expectSameAfterRebuild = () => {
    const live = stored()
    rebuild()
    expect(stored()).toEqual(live)
  }

  it('stores a workout with its sets, the same live as after a rebuild', () => {
    expect(write([A])).toEqual({ changed: 1, localDates: ['2026-12-28'] })
    expect(stored().sessions).toMatchObject([{
      externalId: 'connector:opengym:w1', startMs: Date.parse(A.startedAt), endMs: Date.parse(A.endedAt), localDate: '2026-12-28',
    }])
    expect(stored().sets.map((s) => [s.ordinal, s.exerciseName, s.setNumber, s.side, s.kg, s.reps, s.seconds])).toEqual([
      [0, 'kettlebell swing', 1, null, 24, 15, null],
      [1, 'kettlebell swing', 2, null, 24, null, 40],
      [2, 'kettlebell swing', 3, 'left', 16, 8, null],
      [3, 'kettlebell swing', 3, 'right', 16, 7, null],
    ])
    const [row] = archived()
    expect(row).toMatchObject({ windowStartMs: Date.parse(A.startedAt), windowEndMs: Date.parse(A.endedAt) })
    expect(JSON.parse(row!.requestParams)).toEqual({
      source: 'connector', dataType: CONNECTOR_DATA_TYPE, dataSource: 'connector:opengym:w1',
    })
    expect(h.db.select().from(sessions).where(eq(sessions.externalId, 'connector:opengym:w1')).get()!.rawPayloadId).toBe(row!.id)
    expectSameAfterRebuild()
  })

  it('stores nothing new when the same workout is sent twice', () => {
    write([A])
    const before = stored()
    expect(write([A])).toEqual({ changed: 0, localDates: [] })
    expect(archived()).toHaveLength(1)
    expect(stored()).toEqual(before)
    expectSameAfterRebuild()
    expect(write([A])).toEqual({ changed: 0, localDates: [] })
  })

  it('counts only the workouts of a batch that changed', () => {
    const other = workout(FOUR_SETS, {
      id: 'w2', startedAt: '2026-12-26T18:30:00+01:00', endedAt: '2026-12-26T19:15:00+01:00',
    })
    write([A])
    expect(write([other, A])).toEqual({ changed: 1, localDates: ['2026-12-26'] })
    expect(stored().sessions).toHaveLength(2)
    expect(stored().sets).toHaveLength(8)
    expectSameAfterRebuild()
  })

  it('replaces the sets on a correction', () => {
    write([A])
    expect(stored().sets).toHaveLength(4)
    expect(write([B])).toEqual({ changed: 1, localDates: ['2026-12-28'] })
    expect(stored().sessions).toHaveLength(1)
    expect(stored().sets.map((s) => [s.kg, s.reps])).toEqual([[28, 10], [28, 9]])
    expectSameAfterRebuild()
  })

  it('is A after A, B and A, live and after a rebuild', () => {
    write([A])
    const first = stored()
    write([B])
    expect(write([A])).toEqual({ changed: 1, localDates: ['2026-12-28'] })
    expect(archived()).toHaveLength(3)
    expect(stored()).toEqual(first)
    expectSameAfterRebuild()
  })

  it('ends on the last copy when one batch names a workout twice', () => {
    expect(write([A, B])).toEqual({ changed: 2, localDates: ['2026-12-28'] })
    expect(stored().sets).toHaveLength(2)
    expectSameAfterRebuild()
  })

  it('names both days when a correction moves the workout', () => {
    write([A])
    const moved = workout(FOUR_SETS, { startedAt: '2026-12-29T08:00:00+01:00', endedAt: '2026-12-29T08:45:00+01:00' })
    expect(write([moved])).toEqual({ changed: 1, localDates: ['2026-12-28', '2026-12-29'] })
    expect(stored().sessions.map((s) => s.localDate)).toEqual(['2026-12-29'])
    expectSameAfterRebuild()
  })

  it('keeps a deletion through a rebuild', () => {
    write([A])
    expect(remove()).toEqual({ deleted: true, localDates: ['2026-12-28'] })
    expect(stored()).toEqual({ sessions: [], sets: [] })
    rebuild()
    expect(stored()).toEqual({ sessions: [], sets: [] })
    expect(tombstones()).toHaveLength(1)
  })

  it('writes nothing when there is no such workout to delete', () => {
    const notes = () => h.db.select({ params: rawPayloads.requestParams }).from(rawPayloads).all()
    const before = notes()
    expect(remove()).toEqual({ deleted: false, localDates: [] })
    expect(tombstones()).toEqual([])
    expect(notes()).toEqual(before)
    expect(h.db.select().from(sources).all()).toEqual([])

    write([A])
    remove()
    const [deleted, noted] = [tombstones(), notes()]
    expect(remove()).toEqual({ deleted: false, localDates: [] })
    expect(tombstones()).toEqual(deleted)
    expect(notes()).toEqual(noted)
  })

  it('brings a deleted workout back when it is sent again', () => {
    write([A])
    const first = stored()
    remove()
    expect(write([A])).toEqual({ changed: 1, localDates: ['2026-12-28'] })
    expect(tombstones()).toEqual([])
    // The return has a row of its own that names the deletion it ended, though the body is the same.
    expect(archived().map((row) => liftedBy(row.requestParams).map((d) => d.recordId))).toEqual([[], ['connector:opengym:w1']])
    expect(stored()).toEqual(first)
    expectSameAfterRebuild()
  })

  it('lifts only the deletion of the workout that came back', () => {
    const other = { ...B, id: 'w2' }
    write([A, other])
    remove('w1')
    remove('w2')
    expect(write([A])).toEqual({ changed: 1, localDates: ['2026-12-28'] })
    expect(stored().sessions.map((s) => s.externalId)).toEqual(['connector:opengym:w1'])
    expect(tombstones().map((t) => t.recordId)).toEqual(['connector:opengym:w2'])
    expectSameAfterRebuild()
  })

  // Every step at a time that says little about the order: the clock stands still, or goes back.
  it.each([['stands still', 0], ['goes back', -HOUR_MS]])('ends the same after a rebuild when the clock %s', (_, step) => {
    const at = (act: () => unknown) => { act(); clock += step - 1; expectSameAfterRebuild() }
    at(() => write([A, { ...A, id: 'w2' }]))
    at(() => remove())
    at(() => write([B, { ...B, id: 'w2' }]))
    at(() => write([A]))
    at(() => remove('w2'))
    at(() => remove())
    at(() => write([A, { ...A, id: 'w2' }]))
    expect(stored().sets).toHaveLength(8)
  })

  it('leaves the workout of another app with the same id alone', () => {
    write([A], 'LiftLog')
    write([A], 'openGym')
    const liftLog = stored('LiftLog')
    expect(liftLog.sets).toHaveLength(4)
    write([B], 'openGym')
    expect(stored('LiftLog')).toEqual(liftLog)
    remove('w1', 'openGym')
    expect(stored('openGym').sessions).toEqual([])
    expect(stored('LiftLog')).toEqual(liftLog)
    expect(write([A], 'LiftLog')).toEqual({ changed: 0, localDates: [] })
    expectSameAfterRebuild()
  })

  it('leaves a Google workout without a name alone, whatever the app is called', () => {
    // mapSessions names such a workout after its type and start.
    const startMs = Date.parse('2026-12-28T07:00:00Z')
    const google = `exercise:${startMs}`
    h.deps.archive.put({
      personId: h.personId, dataType: 'exercise', requestParams: { filter: 'x', pageToken: null },
      windowStartMs: startMs, windowEndMs: startMs + HOUR_MS, fetchedAtMs: clock++, httpStatus: 200,
      body: JSON.stringify({ dataPoints: [{
        dataSource: { platform: 'FITBIT' },
        exercise: {
          interval: {
            startTime: '2026-12-28T07:00:00Z', startUtcOffset: '3600s',
            endTime: '2026-12-28T08:00:00Z', endUtcOffset: '3600s',
          },
          exerciseType: 'RUNNING',
        },
      }] }),
    })
    rebuild()
    const ids = () => stored().sessions.map((s) => s.externalId)
    expect(ids()).toEqual([google])

    expect(remove(String(startMs), 'exercise')).toEqual({ deleted: false, localDates: [] })
    expect(ids()).toEqual([google])
    write([{ ...A, id: String(startMs) }], 'exercise')
    expect(ids()).toHaveLength(2)
    expect(remove(String(startMs), 'exercise').deleted).toBe(true)
    expect(ids()).toEqual([google])
    rebuild()
    expect(ids()).toEqual([google])
  })

  it.each(['open:gym', ':', '', '   '])('refuses the source name %j and stores nothing', (sourceName) => {
    const everything = () => [rawPayloads, sessions, sessionSets, sources, companionDeletions].map((t) => h.db.select().from(t).all())
    const before = everything()
    expect(() => write([A], sourceName)).toThrow(ConfigError)
    expect(() => remove('w1', sourceName)).toThrow(ConfigError)
    expect(everything()).toEqual(before)
  })

  it('leaves the workout of another person alone', () => {
    h.seedSecondPerson()
    const forOther = <T>(act: (store: ConnectorWorkouts) => T) => h.db.transaction((tx) => act(new ConnectorWorkouts(tx, registry)))
    write([A])
    forOther((s) => s.write({ personId: 'p2', sourceName: 'openGym', workouts: [A], nowMs: clock }))
    forOther((s) => s.remove({ personId: 'p2', sourceName: 'openGym', workoutId: 'w1', nowMs: clock }))
    expect(stored().sessions.map((s) => s.personId)).toEqual([h.personId])
    expect(stored().sets).toHaveLength(4)
  })

  it('keeps an exclusion on the workout through a rebuild', () => {
    write([A])
    const targetKey = sessionTarget(stored().sessions[0]!.id)
    seedOverride(h.db, { personId: h.personId, scope: 'session', targetKey })
    write([B])
    expect(rebuild().overridesOrphaned).toEqual([])
    expect(h.db.select().from(overrides).all().map((o) => o.targetKey)).toEqual([targetKey])
    expect(sessionTarget(stored().sessions[0]!.id)).toBe(targetKey)
  })

  it('refuses a batch with a workout it cannot read, and can write the rest of it afterwards', () => {
    const unreadable = workout(FOUR_SETS, { id: 'w2', startedAt: '2026-12-28T18:30:00' })
    expect(() => write([A, unreadable])).toThrow(/w2/)
    expect(archived()).toEqual([])
    expect(stored()).toEqual({ sessions: [], sets: [] })
    // The source the first workout created was rolled back too, and may not be remembered.
    expect(write([A])).toEqual({ changed: 1, localDates: ['2026-12-28'] })
    expect(stored().sets).toHaveLength(4)
  })

  it('counts the sets a replay left in the table', () => {
    write([A])
    write([B])
    h.db.delete(sessions).run()
    const counts = h.db.transaction((tx) => replayPerson(tx, {
      personId: h.personId, payloads: h.deps.archive.listFor(h.personId), archive: h.deps.archive,
      sources: new SourceRegistry(h.db), nowMs: clock, client: h.db.$client,
    }))
    expect(counts.sets).toBe(2)
  })
})
