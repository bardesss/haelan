import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { and, eq, sql } from 'drizzle-orm'
import { countsAsWorkout } from '../src/api/exerciseCategory.ts'
import { workoutSummary } from '../src/api/workoutSummary.ts'
import { daily, deriveQueue, sessions, workoutMerges } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { MERGED_SOURCE } from '../src/derive/rollup.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { DEFAULT_OVERLAP_RATIO, groupSessions } from '../src/derive/sessionOverlap.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { ConfigError } from '../src/errors.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { keptWorkouts } from '../src/query/recordMarks.ts'
import type { WorkoutSession } from '../src/query/sessions.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { WorkoutMergeStore } from '../src/store/workoutMerges.ts'
import { seedRebuildable } from '../src/testing/fixtures.ts'
import type { Rebuildable } from '../src/testing/fixtures.ts'

const DATE = '2026-12-28'
const MINUTE = 60_000
const NOW = Date.parse('2026-12-30T12:00:00Z')

const WATCH = { platform: 'FITBIT', device: { displayName: 'Pixel Watch' } }
const PHONE = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.phone' } }
const GYM = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.gym' } }
const APP = { platform: 'CONNECTOR', application: { packageName: 'openGym' } }

const typeOf = (w: WorkoutSession) => workoutSummary(w.attrs).exerciseType

// A sauna the person excluded, and the phone's copy of it: Health Connect has no sauna, so the phone
// files the same hour as a bare WORKOUT.
describe('the copy of an excluded session that is not a workout', () => {
  let h: Rebuildable
  let registry: SourceRegistry
  let queue: DeriveQueue
  let merges: WorkoutMergeStore
  let clock: number
  beforeEach(() => {
    h = seedRebuildable()
    registry = new SourceRegistry(h.db)
    queue = new DeriveQueue(h.db)
    merges = new WorkoutMergeStore(h.db, queue)
    clock = NOW
  })
  afterEach(() => { h.cleanup() })

  const drain = () => { while (queue.size() > 0) expect(runDerive({ ...h.deps, queue, nowMs: clock }).daysFailed).toBe(0) }
  /** A session `from` minutes after noon and `minutes` long. */
  const record = (id: string, dataSource: unknown, from: number, minutes: number, exerciseType: string | null, date = DATE) => {
    const startMs = Date.parse(`${date}T12:00:00Z`) + from * MINUTE
    const endMs = startMs + minutes * MINUTE
    const localDate = new Date(endMs).toISOString().slice(0, 10)
    h.db.insert(sessions).values({
      id, personId: h.personId, sourceId: registry.resolve(h.personId, dataSource, 1), kind: 'exercise', externalId: id,
      startMs, startOffsetMinutes: 0, endMs, endOffsetMinutes: 0, localDate,
      attrs: JSON.stringify({ exerciseType }), rawPayloadId: null,
    }).run()
    queue.markDirty({ personId: h.personId, localDate, nowMs: clock })
    drain()
  }
  const exclude = (id: string) => {
    const override = h.deps.overrides.put({
      personId: h.personId, scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: `no ${id}`, nowMs: clock++,
    })
    drain()
    return override
  }
  const include = (override: string) => {
    h.deps.overrides.remove({ personId: h.personId, id: override, nowMs: clock++ })
    drain()
  }
  const sourceOf = (id: string) => h.db.select().from(sessions).where(eq(sessions.id, id)).get()!.sourceId
  const query = () => new PersonQuery(h.db, h.personId)
  const listed = (date = DATE, sourceId?: string) => query().sessions({ kind: 'exercise', from: date, to: date, sourceId })
  const kept = (date = DATE, sourceId?: string) => listed(date, sourceId).filter((w) => !w.excluded && countsAsWorkout(typeOf(w)))
  /** Workout count and minutes of a day as stored. */
  const day = (date = DATE, source = MERGED_SOURCE): [number, number] => {
    const value = (metric: string) => h.db.select().from(daily).where(and(
      eq(daily.personId, h.personId), eq(daily.localDate, date), eq(daily.source, source), eq(daily.metric, metric),
    )).get()?.value ?? 0
    return [value('workout_count'), value('workout_minutes')]
  }
  const figures = (workouts: readonly WorkoutSession[]): [number, number] =>
    [workouts.length, workouts.reduce((sum, w) => sum + (w.endMs - w.startMs) / MINUTE, 0)]

  it('is out with it, so a workout in the same time is the one that counts, with its own minutes', () => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    record('copy', PHONE, 0, 60, 'WORKOUT')
    record('gym', GYM, 10, 40, 'STRENGTH_TRAINING')
    expect(day()).toEqual([1, 40])
    exclude('sauna')
    expect(listed().map((w) => [w.id, w.alternateIds, typeOf(w), w.excluded, w.excludeReason])).toEqual([
      ['sauna', ['copy'], 'SAUNA', true, 'no sauna'],
      ['gym', [], 'STRENGTH_TRAINING', false, null],
    ])
    expect(day()).toEqual([1, 40])
    expect(keptWorkouts(h.db, h.personId).map((w) => w.id)).toEqual(['gym'])
  })

  it('does not come back when it arrives after the exclusion, until that is removed', () => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    const override = exclude('sauna')
    record('copy', PHONE, 1, 60, null)
    expect(kept()).toEqual([])
    expect(day()).toEqual([0, 0])
    expect(query().sessionById({ sessionId: 'copy' })).toMatchObject({ id: 'sauna', excluded: true })
    include(override)
    expect(listed()).toMatchObject([{ id: 'sauna', alternateIds: ['copy'], excluded: false }])
    expect(day()).toEqual([0, 0])
  })

  it('is out in the reads and figures of its own source too', () => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    record('copy', PHONE, 0, 60, 'WORKOUT')
    exclude('sauna')
    const phone = sourceOf('copy')
    expect(listed(DATE, phone)).toMatchObject([{ id: 'copy', excluded: true, excludeReason: 'no sauna' }])
    expect(day(DATE, phone)).toEqual([0, 0])
  })

  it.each([['followed', false], ['was excluded itself', true]])('joins and fills no workout in the reads of its device, when it %s', (_, itself) => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    record('copy', PHONE, 0, 60, 'WORKOUT')
    h.db.update(sessions).set({ attrs: JSON.stringify({ exerciseType: 'WORKOUT', metricsSummary: { caloriesKcal: 555 } }) })
      .where(eq(sessions.id, 'copy')).run()
    record('gym1', GYM, 0, 25, 'STRENGTH_TRAINING')
    record('gym2', GYM, 32, 25, 'STRENGTH_TRAINING')
    exclude('sauna')
    if (itself) exclude('copy')
    new SourceGroupStore(h.db).join({ personId: h.personId, sourceId: sourceOf('copy'), joinedId: sourceOf('gym1'), nowMs: clock })
    const workouts = kept(DATE, `device:${sourceOf('copy')}`)
    expect(workouts.map((w) => [w.id, w.alternateIds, workoutSummary(w.attrs).caloriesKcal])).toEqual([['gym1', [], null], ['gym2', [], null]])
    expect(figures(workouts)).toEqual(day(DATE, sourceOf('gym1')))
  })

  it('stands with another session of that kind that was kept', () => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    record('second', GYM, 0, 58, 'SAUNA')
    record('copy', PHONE, 0, 60, 'WORKOUT')
    exclude('sauna')
    expect(listed()).toMatchObject([{ id: 'second', excluded: false }])
    expect(query().sessions({ kind: 'exercise', from: DATE, to: DATE, sourceId: sourceOf('copy') })).toMatchObject([{ excluded: false }])
    expect(day()).toEqual([0, 0])
  })

  it('leaves a workout that names its activity, or that took another time, alone', () => {
    record('drive', WATCH, 0, 180, 'DRIVING')
    record('walk', PHONE, 0, 170, 'WALKING')
    record('unnamed', GYM, 60, 40, 'WORKOUT')
    exclude('drive')
    // The unnamed one lies inside the walk, so those two are one, as they were before the exclusion.
    expect(kept().flatMap((w) => [w.id, ...w.alternateIds]).sort()).toEqual(['unnamed', 'walk'])
    expect(day()).toEqual(figures(kept()))
  })

  it('cannot be merged by hand, and the other workout still can', () => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    record('copy', PHONE, 0, 60, 'WORKOUT')
    record('gym', GYM, 10, 40, 'STRENGTH_TRAINING')
    record('run', WATCH, 200, 30, 'RUNNING')
    exclude('sauna')
    expect(merges.candidates(h.personId, 'copy')).toEqual([])
    expect(merges.candidates(h.personId, 'run').map((w) => w.id)).toEqual(['gym'])
    expect(() => merges.put({ personId: h.personId, sessionId: 'run', withSessionId: 'copy', nowMs: clock })).toThrow(ConfigError)
    expect(h.db.select().from(workoutMerges).all()).toEqual([])
    merges.put({ personId: h.personId, sessionId: 'run', withSessionId: 'gym', nowMs: clock })
    drain()
    expect(kept()).toHaveLength(1)
    expect(day()).toEqual(figures(kept()))
  })

  it('is out on the list but counted by its day when the two end on different sides of midnight', () => {
    // An accepted limit, as for the copies of a connected app: a day is derived from its own sessions alone.
    record('sauna', WATCH, 655, 60, 'SAUNA')
    record('copy', PHONE, 665, 60, 'WORKOUT')
    exclude('sauna')
    const next = shiftLocalDate(DATE, 1)
    expect([...kept(), ...kept(next)]).toEqual([])
    expect(day(next)).toEqual([1, 60])
  })

  it('has its day worked out again by the upgrade, and no day without an excluded workout or sauna', () => {
    record('sauna', WATCH, 0, 60, 'SAUNA')
    record('second', GYM, 100, 60, 'SAUNA')
    record('other day', WATCH, 0, 60, 'SAUNA', '2026-12-20')
    exclude('sauna')
    exclude('second')
    // A key as an API client may have spelled it, one of a session that is gone, and one that is no JSON.
    record('spelled', WATCH, 0, 60, 'SAUNA', '2026-12-24')
    for (const [id, targetKey] of [['a', '{ "session" : "spelled" }'], ['b', '{"session":"gone"}'], ['c', 'broken']]) {
      h.db.run(sql`INSERT INTO overrides (id, person_id, scope, target_key, action, reason, created_at_ms)
        VALUES (${id}, ${h.personId}, 'session', ${targetKey}, 'exclude', 'x', 1)`)
    }
    expect(queue.size()).toBe(0)
    queue.markDirty({ personId: h.personId, localDate: DATE, nowMs: 1 })
    h.db.run(sql.raw(readFileSync(new URL('../drizzle/0044_mark_excluded_sessions.sql', import.meta.url), 'utf8')))
    expect(h.db.select().from(deriveQueue).all().map((row) => row.localDate).sort()).toEqual(['2026-12-24', DATE])
  })

  it('has the list and the day agree after any sequence of sessions, exclusions and merges', () => {
    let seed = 875
    const random = (below: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed / 2 ** 32 * below)
    }
    const pick = <T>(from: readonly T[]) => from[random(from.length)]!
    let compared = 0
    let copiesOut = 0
    for (let round = 0; round < 100; round += 1) {
      // A week apart, so no round reaches another one.
      const date = shiftLocalDate('2020-01-01', round * 7)
      const ids: string[] = []
      const steps: string[] = []
      const excluded = new Map<string, string>()
      for (let step = 0; step < 9; step += 1) {
        const kind = ids.length < 3 ? 0 : random(4)
        if (kind === 0) {
          const id = `${round}-${step}`
          const session = [
            pick([WATCH, PHONE, GYM, APP]), random(4) * 15, pick([30, 45, 60, 60, 90]),
            pick(['SAUNA', 'DRIVING', 'WORKOUT', 'WORKOUT', null, 'STRENGTH_TRAINING', 'RUNNING']),
          ] as const
          record(id, ...session, date)
          ids.push(id)
          steps.push(`${id} ${JSON.stringify(session)}`)
        } else if (kind === 1) {
          const id = pick(ids)
          if (excluded.has(id)) continue
          excluded.set(id, exclude(id))
          steps.push(`exclude ${id}`)
        } else if (kind === 2 && excluded.size > 0) {
          const id = pick([...excluded.keys()])
          include(excluded.get(id)!)
          excluded.delete(id)
          steps.push(`include ${id}`)
        } else {
          const workouts = kept(date)
          if (workouts.length < 2) continue
          // What is listed as a workout that counts can be merged, whichever two they are.
          expect(merges.candidates(h.personId, workouts[0]!.id).map((w) => w.id).sort(), steps.join('\n'))
            .toEqual(workouts.slice(1).map((w) => w.id).sort())
          merges.put({ personId: h.personId, sessionId: workouts[0]!.id, withSessionId: workouts[1]!.id, nowMs: clock++ })
          drain()
          steps.push(`merge ${workouts[0]!.id} ${workouts[1]!.id}`)
        }
        // The known limit in mergedWorkouts.ts: an excluded workout that alone holds two others together.
        if (kept(date).some((w) => isHeldByExcluded([w.id, ...w.alternateIds], excluded))) continue
        compared += 1
        const out = listed(date).filter((w) => w.excluded).flatMap((w) => [w.id, ...w.alternateIds])
        if (out.some((id) => !excluded.has(id) && sourceOf(id) !== appSource())) copiesOut += 1
        expect(day(date), steps.join('\n')).toEqual(figures(kept(date)))
      }
    }
    expect(compared).toBeGreaterThan(400)
    expect(copiesOut).toBeGreaterThan(10)
  }, 60_000)

  const appSource = () => registry.resolve(h.personId, APP, 1)
  const isHeldByExcluded = (ids: readonly string[], excluded: ReadonlyMap<string, string>) => {
    if (!ids.some((id) => excluded.has(id))) return false
    const rows = h.db.select().from(sessions).where(eq(sessions.personId, h.personId)).all().filter((s) => ids.includes(s.id))
    const partsOf = (members: typeof rows) =>
      groupSessions({ sessions: members, priority: { rank: () => 0 }, overlapRatio: DEFAULT_OVERLAP_RATIO }).length
    // A connected app's copy is out with the excluded one.
    return partsOf(rows.filter((s) => !excluded.has(s.id) && s.sourceId !== appSource())) > partsOf(rows)
  }
})
