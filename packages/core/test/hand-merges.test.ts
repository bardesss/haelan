import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq, like } from 'drizzle-orm'
import { dataTypeById } from '../src/api/catalogue.ts'
import type { ConnectorWorkout } from '../src/api/connectorWorkout.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { daily, people, sessions, workoutMerges } from '../src/db/schema/index.ts'
import { MERGED_SOURCE } from '../src/derive/rollup.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { ConfigError } from '../src/errors.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { keptWorkouts } from '../src/query/recordMarks.ts'
import { retargetMerges } from '../src/rebuild/retarget.ts'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { ConnectorWorkouts } from '../src/store/connectorWorkouts.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { WorkoutMergeStore } from '../src/store/workoutMerges.ts'
import { insertSample, seedPerson, seedRebuildable } from '../src/testing/fixtures.ts'
import type { Rebuildable } from '../src/testing/fixtures.ts'

const DATE = '2026-12-28'
const NEXT = '2026-12-29'
const FROM = '2026-12-20'
const TO = '2027-01-10'
const MINUTE = 60_000
const DAY = 24 * 60
const START = Date.parse(`${DATE}T17:30:00Z`)

const WATCH = { platform: 'FITBIT', device: { displayName: 'Pixel Watch' } }
const PHONE = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.phone' } }

describe('workouts merged by hand', () => {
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
    clock = Date.parse('2026-12-30T12:00:00Z')
  })
  afterEach(() => { h.cleanup() })

  const drain = () => { while (queue.size() > 0) expect(runDerive({ ...h.deps, queue, nowMs: clock }).daysFailed).toBe(0) }
  const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  /** A copy from another source, `from` minutes after the start and `minutes` long, filed on the day it ends in UTC. */
  const record = (id: string, dataSource: unknown, from: number, minutes: number, attrs: Record<string, unknown> = {}) => {
    const startMs = START + from * MINUTE
    const endMs = startMs + minutes * MINUTE
    h.db.insert(sessions).values({
      id, personId: h.personId, sourceId: registry.resolve(h.personId, dataSource, 1), kind: 'exercise', externalId: id,
      startMs, startOffsetMinutes: 0, endMs, endOffsetMinutes: 0, localDate: dateOf(endMs),
      attrs: JSON.stringify({ exerciseType: 'STRENGTH_TRAINING', ...attrs }), rawPayloadId: null,
    }).run()
    queue.markDirty({ personId: h.personId, localDate: dateOf(endMs), nowMs: clock })
    drain()
  }
  const idOf = (workoutId: string, app: string) => h.db.select().from(sessions)
    .where(like(sessions.externalId, `connector:${app.toLowerCase()}:${workoutId}`)).get()!.id
  /** Sends a workout as a connected app and derives its days, as the route does. */
  const send = (workoutId: string, from: number, minutes: number, over: Partial<ConnectorWorkout> = {}, app = 'openGym') => {
    const at = (minute: number) => new Date(START + minute * MINUTE).toISOString()
    const workout: ConnectorWorkout = { id: workoutId, startedAt: at(from), endedAt: at(from + minutes), type: 'STRENGTH_TRAINING', ...over }
    const { localDates } = h.db.transaction((tx) => new ConnectorWorkouts(tx, registry)
      .write({ personId: h.personId, sourceName: app, workouts: [workout], nowMs: clock++ }))
    for (const localDate of localDates) queue.markDirty({ personId: h.personId, localDate, nowMs: clock })
    drain()
    return idOf(workoutId, app)
  }
  const unsend = (workoutId: string, app = 'openGym') => {
    const { localDates } = h.db.transaction((tx) => new ConnectorWorkouts(tx, registry)
      .remove({ personId: h.personId, sourceName: app, workoutId, nowMs: clock++ }))
    for (const localDate of localDates) queue.markDirty({ personId: h.personId, localDate, nowMs: clock })
    drain()
  }
  const merge = (a: string, b: string) => {
    const made = merges.put({ personId: h.personId, sessionId: a, withSessionId: b, nowMs: clock++ })
    drain()
    return made
  }
  const undo = (id: string) => {
    const undone = merges.remove({ personId: h.personId, id, nowMs: clock++ })
    drain()
    return undone
  }
  const exclude = (id: string) => {
    const override = h.deps.overrides.put({
      personId: h.personId, scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: 'not mine', nowMs: clock++,
    })
    drain()
    return override
  }
  const sourceOf = (id: string) => h.db.select().from(sessions).where(eq(sessions.id, id)).get()!.sourceId
  const query = () => new PersonQuery(h.db, h.personId)
  const listed = (over: { from?: string, to?: string, sourceId?: string, last?: number, type?: string } = {}) =>
    query().sessions({ kind: 'exercise', from: FROM, to: TO, ...over })
  const ids = (over: Parameters<typeof listed>[0] = {}) => listed(over).map((w) => w.id)
  /** Workout count and minutes by day, as derived. */
  const days = (source = MERGED_SOURCE) => {
    const out: Record<string, [number | null, number | null]> = {}
    for (const row of h.db.select().from(daily).where(and(eq(daily.personId, h.personId), eq(daily.source, source))).all()) {
      if (row.metric === 'workout_count') out[row.localDate] = [row.value, out[row.localDate]?.[1] ?? null]
      if (row.metric === 'workout_minutes') out[row.localDate] = [out[row.localDate]?.[0] ?? null, row.value]
    }
    return out
  }
  /** Everything a person sees of their workouts. */
  const seen = () => ({ list: listed(), days: days(), watch: days(registry.resolve(h.personId, WATCH, 1)), kept: keptWorkouts(h.db, h.personId) })

  it('makes two workouts of a day one, with the times of the best ranked copy, and undoes it', () => {
    record('watch', WATCH, 0, 45, { metricsSummary: { averageHeartRateBeatsPerMinute: '120' } })
    const app = send('w1', 90, 60)
    const before = seen()
    expect(before.days).toEqual({ [DATE]: [2, 105] })

    const made = merge(app, 'watch')
    expect(made.localDates).toEqual([DATE])
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: [app], startMs: START, endMs: START + 45 * MINUTE }])
    expect(days()).toEqual({ [DATE]: [1, 45] })
    expect(keptWorkouts(h.db, h.personId)).toHaveLength(1)
    // By either id.
    expect(query().sessionById({ sessionId: app })).toMatchObject({ id: 'watch', alternateIds: [app] })

    expect(undo(made.id)).toEqual(made)
    expect(seen()).toEqual(before)
    expect(undo(made.id)).toBeNull()
  })

  it('fills what the best ranked copy has not from the other', () => {
    record('phone', PHONE, 0, 45, { metricsSummary: { caloriesKcal: null } })
    send('w1', 90, 60)
    record('watch', WATCH, 200, 30, { metricsSummary: { caloriesKcal: 321 } })
    h.deps.priority.put({
      personId: h.personId, metric: 'exercise', sourceIds: [sourceOf('phone'), sourceOf('watch')], nowMs: clock,
    })
    merge('phone', 'watch')
    expect(listed()[0]).toMatchObject({ id: 'phone', attrs: { metricsSummary: { caloriesKcal: 321 } } })
  })

  it('counts on the day of its best ranked copy alone when the two are on two days', () => {
    record('watch', WATCH, 5 * 60, 45) // 22:30 to 23:15
    const app = send('w1', 7 * 60, 60) // 00:30 to 01:30
    const before = seen()
    expect(before.days).toEqual({ [DATE]: [1, 45], [NEXT]: [1, 60] })

    const made = merge('watch', app)
    expect(made.localDates).toEqual([DATE, NEXT])
    expect(days()).toEqual({ [DATE]: [1, 45] })
    expect(ids()).toEqual(['watch'])
    expect(ids({ from: DATE, to: DATE })).toEqual(['watch'])
    expect(ids({ from: NEXT, to: NEXT })).toEqual([])

    undo(made.id)
    expect(seen()).toEqual(before)
  })

  it('moves to the other day when the ranking changes', () => {
    record('watch', WATCH, 0, 45)
    record('phone', PHONE, DAY, 60)
    merge('watch', 'phone')
    const rank = (...sourceIds: string[]) => {
      h.deps.priority.put({ personId: h.personId, metric: 'exercise', sourceIds: sourceIds.map(sourceOf), nowMs: clock })
      drain()
    }
    rank('phone', 'watch')
    expect(days()).toEqual({ [NEXT]: [1, 60] })
    expect(ids()).toEqual(['phone'])
    rank('watch', 'phone')
    expect(days()).toEqual({ [DATE]: [1, 45] })
  })

  it('stays merged after a rebuild, with the same figures', () => {
    const a = send('w1', 0, 45)
    const b = send('x1', 7 * 60, 30, {}, 'otherApp')
    merge(a, b)
    const before = seen()
    expect(before.list).toHaveLength(1)
    expect(Object.values(before.days)).toHaveLength(1)
    const report = runRebuild({ ...h.deps, nowMs: clock, force: true })
    expect(report.failures).toEqual([])
    expect(seen()).toEqual(before)
  })

  it('stays merged when one is sent again corrected, also many days away', () => {
    record('watch', WATCH, 0, 45)
    const app = send('w1', 90, 60)
    const made = merge('watch', app)
    send('w1', 100, 70)
    expect(days()).toEqual({ [DATE]: [1, 45] })

    send('w1', 6 * DAY, 70)
    expect(ids()).toEqual(['watch'])
    expect(days()).toEqual({ [DATE]: [1, 45] })
    // Read from the far side alone, it is not there, and its id opens the merged workout.
    expect(ids({ from: '2027-01-02', to: TO })).toEqual([])
    expect(query().sessionById({ sessionId: app })?.id).toBe('watch')

    undo(made.id)
    expect(days()).toEqual({ [DATE]: [1, 45], '2027-01-03': [1, 70] })
  })

  it('leaves the other alone when one is deleted, and merges again when it is back', () => {
    record('watch', WATCH, 0, 45)
    const app = send('w1', DAY, 60)
    merge('watch', app)
    unsend('w1')
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: [] }])
    expect(days()).toEqual({ [DATE]: [1, 45] })
    expect(merges.latestOf(h.personId, listed()[0]!)).toBeNull()
    send('w1', DAY, 60)
    expect(ids()).toEqual(['watch'])
    expect(days()).toEqual({ [DATE]: [1, 45] })
  })

  it('counts the other on its own day when the best ranked one is deleted', () => {
    record('watch', WATCH, 0, 45)
    const app = send('w1', DAY, 60)
    merge('watch', app)
    expect(days()).toEqual({ [DATE]: [1, 45] })
    const { localDates } = h.db.transaction((tx) => new CompanionRecords(tx).deleteRecords({
      personId: h.personId, dataType: dataTypeById('exercise')!, recordIds: ['watch'], nowMs: clock,
    }, new SampleKeys(tx)))
    for (const localDate of localDates) queue.markDirty({ personId: h.personId, localDate, nowMs: clock })
    drain()
    expect(ids()).toEqual([app])
    expect(days()).toEqual({ [NEXT]: [1, 60] })
  })

  it('merges a workout that several sources recorded, as a whole', () => {
    record('watch', WATCH, 0, 45)
    record('phone', PHONE, 1, 45)
    const app = send('w1', 90, 60)
    expect(ids()).toEqual(['watch', app])
    // Named by the lower ranked copy.
    const made = merge(app, 'phone')
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: ['phone', app] }])
    expect(days()).toEqual({ [DATE]: [1, 45] })
    undo(made.id)
    expect(ids()).toEqual(['watch', app])
  })

  it('merges a third workout, and undoes the newest merge first', () => {
    record('watch', WATCH, 0, 45)
    const a = send('w1', 90, 60)
    const b = send('w2', 200, 30)
    const first = merge('watch', a)
    const second = merge(b, a)
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: [a, b] }])
    expect(days()).toEqual({ [DATE]: [1, 45] })
    const latest = () => merges.latestOf(h.personId, listed()[0]!)
    expect(latest()).toBe(second.id)
    undo(second.id)
    expect(ids()).toEqual(['watch', b])
    expect(latest()).toBe(first.id)
    undo(first.id)
    expect(ids()).toEqual(['watch', a, b])
    expect(latest()).toBeNull()
  })

  it('has nothing to undo once the two are one recording by their times', () => {
    record('watch', WATCH, 0, 45)
    merge('watch', send('w1', 90, 60))
    send('w1', 0, 44)
    expect(ids()).toEqual(['watch'])
    expect(merges.latestOf(h.personId, listed()[0]!)).toBeNull()
  })

  it('takes the sets of one copy whole', () => {
    const sets = (kg: number, n: number): Partial<ConnectorWorkout> => ({
      exercises: [{ name: 'Squat', sets: Array.from({ length: n }, (_, i) => ({ set: i + 1, kg, reps: 5 })) }],
    })
    const a = send('w1', 0, 45, sets(50, 2))
    const b = send('x1', 90, 45, sets(80, 3), 'otherApp')
    merge(a, b)
    const { total, sessions: read } = query().strengthSessions({ from: FROM, to: TO })
    expect(total).toBe(1)
    const primary = listed()[0]!.id
    expect(read[0]!.session.id).toBe(primary)
    expect(read[0]!.sets.totals.sets).toBe(primary === a ? 2 : 3)
  })

  it('sorts the heart rate of the best ranked copy into zones, once', () => {
    h.db.update(people).set({ birthDate: '1986-01-01' }).run()
    const watch = registry.resolve(h.personId, WATCH, 1)
    for (const [utcMs, metric, value] of [
      [START - 60 * MINUTE, 'resting_heart_rate', 60], [START + MINUTE, 'heart_rate', 140], [START + 91 * MINUTE, 'heart_rate', 140],
    ] as const) insertSample(h.db, { personId: h.personId, sourceId: watch, metric, utcMs, value })
    record('watch', WATCH, 0, 45)
    record('later', WATCH, 90, 45)
    const zone = () => h.db.select().from(daily).where(and(
      eq(daily.source, MERGED_SOURCE), eq(daily.localDate, DATE), eq(daily.metric, 'time_in_heart_rate_zone_vigorous_minutes'),
    )).get()?.value
    expect(zone()).toBe(2)
    merge('watch', 'later')
    expect(zone()).toBe(1)
  })

  describe('with an exclusion', () => {
    it('is not offered an excluded workout and refuses it', () => {
      record('watch', WATCH, 0, 45)
      const app = send('w1', 90, 60)
      exclude('watch')
      expect(merges.candidates(h.personId, app)).toEqual([])
      expect(merges.candidates(h.personId, 'watch')).toEqual([])
      expect(() => merge(app, 'watch')).toThrow(ConfigError)
      expect(h.db.select().from(workoutMerges).all()).toEqual([])
    })

    it('is excluded as a whole when one of the two is, and counts again without the exclusion', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, DAY, 60)
      merge('watch', 'phone')
      const override = exclude('watch')
      expect(listed()).toMatchObject([{ id: 'watch', alternateIds: ['phone'], excluded: true, excludeReason: 'not mine' }])
      expect(days()).toEqual({})
      expect(days(sourceOf('phone'))).toEqual({})
      expect(listed({ sourceId: sourceOf('phone') })).toMatchObject([{ id: 'phone', excluded: true, excludeReason: 'not mine' }])
      expect(keptWorkouts(h.db, h.personId)).toEqual([])
      h.deps.overrides.remove({ personId: h.personId, id: override, nowMs: clock })
      drain()
      expect(days()).toEqual({ [DATE]: [1, 45] })
    })

    it('still counts when one copy of a part is kept, on the day of the best copy that is', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, 1, 40)
      const app = send('w1', DAY, 60)
      merge('watch', app)
      exclude('watch')
      expect(listed()).toMatchObject([{ id: 'watch', alternateIds: [], excluded: true }, { id: 'phone', alternateIds: [app], excluded: false }])
      expect(days()).toEqual({ [DATE]: [1, 40] })
      // Read by its own source, the app's copy stands as it does in the whole.
      expect(listed({ sourceId: sourceOf(app) })).toMatchObject([{ id: app, excluded: false }])
    })

    it('says which days an exclusion changes', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, DAY, 60)
      merge('watch', 'phone')
      expect(h.deps.overrides.affectedLocalDates({ personId: h.personId, scope: 'session', targetKey: sessionTarget('phone') }))
        .toEqual([DATE, NEXT])
    })
  })

  describe('read by source', () => {
    it('is one in the list and the figures of a source that recorded both', () => {
      record('first', WATCH, 0, 45)
      record('second', WATCH, DAY, 60)
      const source = sourceOf('first')
      merge('first', 'second')
      expect(listed({ sourceId: source })).toMatchObject([{ id: 'first', alternateIds: ['second'] }])
      expect(listed({ sourceId: `device:${source}` })).toMatchObject([{ id: 'first', alternateIds: ['second'] }])
      expect(ids({ sourceId: source, from: NEXT, to: NEXT })).toEqual([])
      expect(days(source)).toEqual({ [DATE]: [1, 45] })
    })

    it('is one there too when the merge names the copies of another source', () => {
      record('watch 1', WATCH, 0, 45)
      record('watch 2', WATCH, DAY, 60)
      record('phone 1', PHONE, 1, 45)
      record('phone 2', PHONE, DAY + 1, 60)
      merge('watch 1', 'watch 2')
      const phone = sourceOf('phone 1')
      expect(listed()).toMatchObject([{ id: 'watch 1' }])
      expect(listed({ sourceId: phone })).toMatchObject([{ id: 'phone 1', alternateIds: ['phone 2'] }])
      expect(days(phone)).toEqual({ [DATE]: [1, 45] })
    })

    it('keeps the copy of a source that has one of the two, on its own day', () => {
      record('watch', WATCH, 0, 45)
      const app = send('w1', DAY, 60)
      merge('watch', app)
      expect(listed({ sourceId: sourceOf(app) })).toMatchObject([{ id: app, alternateIds: [] }])
      expect(days(sourceOf(app))).toEqual({ [NEXT]: [1, 60] })
    })

    it('answers one source its own rows apart where only their times overlap', () => {
      record('first', WATCH, 0, 45)
      record('again', WATCH, 1, 45)
      record('far', WATCH, 300, 45)
      record('farther', WATCH, 400, 45)
      merge('far', 'farther')
      expect(ids({ sourceId: sourceOf('first') })).toEqual(['first', 'again', 'far'])
      expect(ids({ sourceId: sourceOf('first'), last: 1 })).toEqual(['far'])
    })

    it('is one on a device that joins the two sources', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, 200, 45)
      new SourceGroupStore(h.db).join({ personId: h.personId, sourceId: sourceOf('watch'), joinedId: sourceOf('phone'), nowMs: clock })
      merge('watch', 'phone')
      expect(listed({ sourceId: `device:${sourceOf('watch')}` })).toHaveLength(1)
    })
  })

  describe('candidates', () => {
    it('are the other workouts from the day before to the day after, the nearest first', () => {
      record('two days before', WATCH, -2 * DAY, 45)
      record('day before', WATCH, -DAY, 45)
      record('same day', WATCH, -200, 45)
      record('this', WATCH, 0, 45)
      record('its copy', PHONE, 1, 45)
      record('sauna', WATCH, 60, 20, { exerciseType: 'SAUNA' })
      record('day after', WATCH, DAY, 45, { exerciseType: 'RUNNING', displayName: 'Evening run' })
      record('two days after', WATCH, 2 * DAY, 45)
      const found = merges.candidates(h.personId, 'its copy')
      expect(found.map((one) => one.id)).toEqual(['same day', 'day before', 'day after'])
      expect(found[2]).toMatchObject({ exerciseType: 'RUNNING', name: 'Evening run', localDate: NEXT, sources: [sourceOf('this')] })
      expect(merges.candidates(h.personId, 'sauna')).toEqual([])
      expect(merges.candidates(h.personId, 'nothing')).toEqual([])
    })

    it('leave out what cannot be merged, which is refused as well', () => {
      record('this', WATCH, 0, 45)
      record('sauna', WATCH, 60, 20, { exerciseType: 'SAUNA' })
      record('far', WATCH, 3 * DAY, 45)
      record('near', WATCH, 100, 45)
      merge('this', 'near')
      expect(merges.candidates(h.personId, 'near')).toEqual([])
      for (const other of ['sauna', 'far', 'near', 'this', 'nothing']) {
        expect(() => merge('this', other), other).toThrow(ConfigError)
      }
      expect(h.db.select().from(workoutMerges).all()).toHaveLength(1)
    })
  })

  it('does nothing while a corrected copy says it was a sauna', () => {
    record('watch', WATCH, 0, 45)
    merge('watch', send('w1', 90, 60))
    h.db.update(sessions).set({ attrs: JSON.stringify({ exerciseType: 'SAUNA' }) }).where(eq(sessions.id, 'watch')).run()
    expect(ids()).toEqual(['watch', idOf('w1', 'openGym')])
  })

  it('neither offers nor stores a merge with the copy of an excluded sauna, which is excluded with it', () => {
    record('run', WATCH, 300, 30)
    record('sauna', WATCH, 0, 60, { exerciseType: 'SAUNA' })
    record('copy', PHONE, 0, 60, { exerciseType: 'WORKOUT' })
    exclude('sauna')
    expect(listed().map((w) => [w.id, w.excluded])).toEqual([['sauna', true], ['run', false]])
    expect(merges.candidates(h.personId, 'run')).toEqual([])
    expect(merges.candidates(h.personId, 'copy')).toEqual([])
    for (const [a, b] of [['run', 'copy'], ['copy', 'run']] as const) expect(() => merge(a, b)).toThrow(ConfigError)
    expect(h.db.select().from(workoutMerges).all()).toEqual([])
  })

  describe('with a copy that the merge does not name, on the day before', () => {
    let app: string
    /** The figures as they are when every day is worked out again. */
    const afresh = () => {
      queue.markRange({ personId: h.personId, fromLocalDate: FROM, toLocalDate: TO, nowMs: clock })
      drain()
      return days()
    }
    beforeEach(() => {
      record('phone', PHONE, 330, 65, { exerciseType: 'WORKOUT' }) // 23:00 to 00:05
      record('later', WATCH, 16 * 60, 30)
      app = send('w1', 330, 50) // 23:00 to 23:50
      h.deps.priority.put({
        personId: h.personId, metric: 'exercise', sourceIds: [app, 'phone', 'later'].map(sourceOf), nowMs: clock,
      })
      drain()
    })

    it.each<[string, () => unknown]>([
      ['no longer overlaps after a correction', () => send('w1', 120, 30)],
      ['turns out to be a sauna', () => send('w1', 330, 50, { type: 'SAUNA' })],
      ['is deleted', () => unsend('w1')],
    ])('has the right figures on both days when that copy %s', (_, change) => {
      unsend('w1')
      merge('phone', 'later')
      send('w1', 330, 50)
      expect(days()).toEqual({ [DATE]: [1, 50] })
      change()
      const left = days()
      expect(left[NEXT]).toBeDefined()
      expect(left).toEqual(afresh())
    })

    it('has the right figures on both days when a sauna comes and goes there', () => {
      unsend('w1')
      merge('phone', 'later')
      const before = days()
      send('w1', 330, 50, { type: 'SAUNA' })
      const during = days()
      expect(during).not.toEqual(before)
      expect(during).toEqual(afresh())
      unsend('w1')
      expect(days()).toEqual(before)
    })
  })

  it('is one person\'s own', () => {
    record('watch', WATCH, 0, 45)
    const app = send('w1', 90, 60)
    seedPerson(h.db, 'p2')
    expect(merges.candidates('p2', 'watch')).toEqual([])
    expect(() => merges.put({ personId: 'p2', sessionId: 'watch', withSessionId: app, nowMs: clock })).toThrow(ConfigError)
    const made = merge('watch', app)
    expect(merges.remove({ personId: 'p2', id: made.id, nowMs: clock })).toBeNull()
    expect(merges.latestOf('p2', listed()[0]!)).toBeNull()
    expect(ids()).toEqual(['watch'])
  })

  it('moves with a source that a rebuild gave another id, and only then', () => {
    record('watch', WATCH, 0, 45)
    const app = send('w1', 90, 60)
    merge('watch', app)
    const row = () => h.db.select().from(workoutMerges).get()!
    const before = row()
    retargetMerges(h.db, h.personId)
    expect(row()).toEqual(before)
    h.db.update(workoutMerges).set({ firstSourceId: before.firstSourceId === sourceOf('watch') ? 'gone' : before.firstSourceId,
      secondSourceId: before.secondSourceId === sourceOf('watch') ? 'gone' : before.secondSourceId }).run()
    expect(ids()).toEqual(['watch', app])
    retargetMerges(h.db, h.personId)
    expect(row()).toEqual(before)
    expect(ids()).toEqual(['watch'])
  })
})
