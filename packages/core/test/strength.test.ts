import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { ConnectorExercise, ConnectorSet, ConnectorWorkout } from '../src/api/connectorWorkout.ts'
import { connectorExternalId } from '../src/api/connectorWorkout.ts'
import { sessions, sources } from '../src/db/schema/index.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { ConfigError } from '../src/errors.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { ConnectorWorkouts } from '../src/store/connectorWorkouts.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { createTestDatabase, seedOverride, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

const PERSON = 'p1'
const DAY = '2026-12-28'
const RANGE = { from: '2026-12-01', to: '2026-12-31' }
const WATCH = { platform: 'FITBIT', device: { displayName: 'Pixel Watch' } }

let t: TestDatabase
let registry: SourceRegistry
beforeEach(() => {
  t = createTestDatabase()
  seedPerson(t.db, PERSON)
  registry = new SourceRegistry(t.db)
})
afterEach(() => {
  vi.restoreAllMocks()
  t.cleanup()
})

const query = (personId = PERSON) => new PersonQuery(t.db, personId)
const exercise = (name: string, sets: ConnectorSet[], over: Partial<ConnectorExercise> = {}): ConnectorExercise => ({ name, sets, ...over })
/** Work sets of one exercise, each `[kg, reps]`. */
const lifts = (...pairs: [number, number][]): ConnectorSet[] => pairs.map(([kg, reps], at) => ({ set: at + 1, kg, reps }))

/** Sends one workout from 18:30 to 19:15 as an app, and answers the id it is stored under. */
function send(exercises: ConnectorExercise[], { app = 'openGym', id, date = DAY, personId = PERSON }: {
  app?: string, id?: string, date?: string, personId?: string
} = {}): string {
  const workout: ConnectorWorkout = {
    id: id ?? date, startedAt: `${date}T18:30:00+01:00`, endedAt: `${date}T19:15:00+01:00`, type: 'STRENGTH_TRAINING', exercises,
  }
  t.db.transaction((tx) => new ConnectorWorkouts(tx, registry).write({ personId, sourceName: app, workouts: [workout], nowMs: 2 }))
  return t.db.select().from(sessions).where(and(
    eq(sessions.personId, personId), eq(sessions.externalId, connectorExternalId(app, workout.id)),
  )).get()!.id
}

/** The copy of the watch, over the same 45 minutes. */
function watch(date = DAY, id = `watch-${date}`): string {
  t.db.insert(sessions).values({
    id, personId: PERSON, sourceId: registry.resolve(PERSON, WATCH, 1), kind: 'exercise', externalId: id,
    startMs: Date.parse(`${date}T17:30:00Z`), startOffsetMinutes: 60, endMs: Date.parse(`${date}T18:15:00Z`), endOffsetMinutes: 60,
    localDate: date, attrs: JSON.stringify({ exerciseType: 'STRENGTH_TRAINING' }), rawPayloadId: null,
  }).run()
  return id
}
const exclude = (sessionId: string) => seedOverride(t.db, { personId: PERSON, scope: 'session', targetKey: sessionTarget(sessionId) })
const sourceNamed = (displayName: string) => t.db.select().from(sources).where(eq(sources.displayName, displayName)).get()!.id
const only = (sessionId: string) => query().workoutSets({ sessionId })!.exercises[0]!

describe('the sets of a workout', () => {
  it('gives the sets of the app on the workout of the watch', () => {
    const watched = watch()
    const app = send([exercise('kettlebell swing', lifts([24, 15]), { externalId: '0549', muscles: ['glutes', 'back'], note: 'slow' })])
    const sets = query().workoutSets({ sessionId: watched })
    expect(sets).toEqual({
      sourceId: sourceNamed('openGym'),
      exercises: [{
        exerciseId: expect.stringMatching(/^[0-9a-f]{16}$/), name: 'kettlebell swing', muscles: ['glutes', 'back'], note: 'slow',
        sets: [{ set: 1, kg: 24, reps: 15 }],
        totals: { sets: 1, reps: 15, kg: 360, seconds: null },
        best: { set: 1, kg: 24, reps: 15 },
      }],
      totals: { sets: 1, reps: 15, kg: 360, seconds: null },
    })
    // Whichever copy the id names.
    expect(query().workoutSets({ sessionId: app })).toEqual(sets)
  })

  it('never mixes the sets of two apps', () => {
    const watched = watch()
    const first = send([exercise('swing', lifts([24, 15]))], { app: 'openGym' })
    const second = send([exercise('press', lifts([16, 8])), exercise('row', lifts([20, 8]))], { app: 'LiftLog' })
    const [ranked] = query().sessionById({ sessionId: watched })!.alternateIds
    expect([first, second]).toContain(ranked)
    for (const sessionId of [watched, first, second]) {
      expect(query().workoutSets({ sessionId })).toMatchObject(ranked === first
        ? { sourceId: sourceNamed('openGym'), exercises: [{ name: 'swing' }], totals: { sets: 1 } }
        : { sourceId: sourceNamed('LiftLog'), exercises: [{ name: 'press' }, { name: 'row' }], totals: { sets: 2 } })
    }
  })

  it('takes the sets of the next app when the best ranked one sent none', () => {
    const ids = [send([], { app: 'openGym' }), send([], { app: 'LiftLog' })]
    const { id } = query().sessionById({ sessionId: ids[0]! })!
    const lower = id === ids[0] ? 'LiftLog' : 'openGym'
    send([exercise('swing', lifts([24, 15]))], { app: lower })
    expect(query().workoutSets({ sessionId: id })).toMatchObject({ sourceId: sourceNamed(lower), totals: { sets: 1 } })
  })

  it('gives a kept workout no sets of a copy that is excluded, which keeps them itself', () => {
    const watched = watch()
    const app = send([exercise('swing', lifts([24, 15]))])
    exclude(app)
    expect(query().sessionById({ sessionId: watched })).toMatchObject({ excluded: false })
    expect(query().workoutSets({ sessionId: watched })).toBeNull()
    expect(query().workoutSets({ sessionId: app })).toMatchObject({ totals: { sets: 1 } })
    expect(query().strengthCount(RANGE)).toBe(0)
    expect(query().exerciseHistory({ exercise: 'swing', ...RANGE }).history).toHaveLength(0)
  })

  it('is null for a workout without sets, and for one of somebody else', () => {
    seedPerson(t.db, 'p2')
    const other = send([exercise('swing', lifts([24, 15]))], { personId: 'p2' })
    expect(query().workoutSets({ sessionId: watch() })).toBeNull()
    expect(query().workoutSets({ sessionId: other })).toBeNull()
    expect(query().workoutSets({ sessionId: 'none' })).toBeNull()
    expect(query('p2').workoutSets({ sessionId: other })).not.toBeNull()
  })

  it('adds up left and right, and leaves the warm-up out', () => {
    const press = only(send([exercise('press', [
      { set: 1, kg: 8, reps: 10, kind: 'warmup' },
      { set: 2, kg: 16, reps: 8, side: 'left' },
      { set: 2, kg: 16, reps: 7, side: 'right' },
    ])]))
    // Left and right of one number are one set.
    expect(press.totals).toEqual({ sets: 1, reps: 15, kg: 240, seconds: null })
    expect(press.sets).toEqual([
      { set: 1, kg: 8, reps: 10, kind: 'warmup' },
      { set: 2, kg: 16, reps: 8, side: 'left' },
      { set: 2, kg: 16, reps: 7, side: 'right' },
    ])
  })

  it('counts a drop, one side alone and a repeated number each as a set', () => {
    const { totals } = only(send([exercise('press', [
      { set: 1, kg: 20, reps: 8 }, { set: 1, kg: 16, reps: 8 }, { set: 1, kg: 12, reps: 8, kind: 'drop' },
      { set: 2, reps: 5, side: 'right' },
    ])]))
    expect(totals).toEqual({ sets: 4, reps: 29, kg: 384, seconds: null })
  })

  it('counts a work set of the left and a drop of the right under one number as two sets', () => {
    const { totals } = only(send([exercise('press', [
      { set: 1, kg: 16, reps: 8, side: 'left' }, { set: 1, kg: 12, reps: 8, side: 'right', kind: 'drop' },
      { set: 2, kg: 12, reps: 8, side: 'left', kind: 'drop' }, { set: 2, kg: 12, reps: 8, side: 'right', kind: 'drop' },
    ])]))
    expect(totals.sets).toBe(3)
  })

  it('gives totals without a tail of decimals', () => {
    // 2.3 * 3 is 6.8999999999999995, and 0.1 + 0.2 is 0.30000000000000004.
    const sets = query().workoutSets({ sessionId: send([
      exercise('raise', [{ set: 1, kg: 2.3, reps: 3 }]), exercise('hold', [{ set: 1, seconds: 0.1 }, { set: 2, seconds: 0.2 }]),
    ]) })!
    expect(sets.exercises.map(({ totals }) => [totals.kg, totals.seconds])).toEqual([[6.9, null], [null, 0.3]])
    expect(sets.totals).toMatchObject({ kg: 6.9, seconds: 0.3 })
  })

  it('takes the heaviest set as best, then the most reps', () => {
    const swing = only(send([exercise('swing', lifts([24, 12], [24, 15], [16, 20]))]))
    expect(swing.best).toEqual({ set: 2, kg: 24, reps: 15 })
  })

  it('does not call a failed lift the best set', () => {
    const squat = only(send([exercise('squat', lifts([100, 0], [80, 5]))]))
    expect(squat.best).toEqual({ set: 2, kg: 80, reps: 5 })
    expect(only(send([exercise('squat', lifts([100, 0]))])).best).toBeNull()
  })

  it('does not call a warm-up the best set', () => {
    const squat = only(send([exercise('squat', [{ set: 1, kg: 90, reps: 5, kind: 'warmup' }, { set: 2, kg: 80, reps: 5 }])]))
    expect(squat.best).toEqual({ set: 2, kg: 80, reps: 5 })
    const warmup = only(send([exercise('squat', [{ set: 1, kg: 90, reps: 5, kind: 'warmup' }])]))
    expect(warmup).toMatchObject({ best: null, totals: { sets: 0, reps: null, kg: null, seconds: null } })
  })

  it('takes the longest set as best where only time was logged', () => {
    const plank = only(send([exercise('plank', [{ set: 1, seconds: 40 }, { set: 2, seconds: 65.5 }, { set: 3, seconds: 50 }])]))
    expect(plank.best).toEqual({ set: 2, seconds: 65.5 })
    expect(plank.totals).toEqual({ sets: 3, reps: null, kg: null, seconds: 155.5 })
  })

  it('gives null and not zero for kg that nobody logged', () => {
    const [pullUp, logged] = query().workoutSets({ sessionId: send([
      exercise('pull-up', [{ set: 1, reps: 8 }, { set: 2, reps: 6 }]),
      exercise('dip', [{ set: 1, kg: 0, reps: 8 }]),
    ]) })!.exercises
    expect(pullUp!.totals).toEqual({ sets: 2, reps: 14, kg: null, seconds: null })
    expect(pullUp!.sets[0]).toEqual({ set: 1, reps: 8 })
    // A zero somebody did log is one.
    expect(logged!.totals.kg).toBe(0)
  })

  it('keeps one exercise done twice apart, and both in the totals of the workout', () => {
    const sets = query().workoutSets({ sessionId: send([
      exercise('swing', lifts([24, 10])), exercise('press', lifts([16, 5])), exercise('swing', lifts([20, 10])),
    ]) })!
    expect(sets.exercises.map((one) => one.name)).toEqual(['swing', 'press', 'swing'])
    expect(sets.exercises[0]!.exerciseId).toBe(sets.exercises[2]!.exerciseId)
    expect(sets.totals).toEqual({ sets: 3, reps: 25, kg: 520, seconds: null })
  })
})

describe('the workouts with sets of a period', () => {
  it('lists them oldest first, with the excluded ones marked and those without sets left out', () => {
    send([exercise('swing', lifts([24, 10]))], { date: '2026-12-10' })
    exclude(send([exercise('swing', lifts([24, 11]))], { date: '2026-12-12' }))
    watch('2026-12-14')
    const watched = watch('2026-12-16')
    send([exercise('swing', lifts([24, 12]))], { date: '2026-12-16' })
    send([exercise('swing', lifts([24, 13]))], { date: '2026-11-30' })

    const { total, sessions: listed } = query().strengthSessions(RANGE)
    expect(total).toBe(3)
    expect(listed.map(({ session, sets }) => [session.localDate, session.excluded, sets.totals.reps])).toEqual([
      ['2026-12-10', false, 10], ['2026-12-12', true, 11], ['2026-12-16', false, 12],
    ])
    expect(listed[2]!.session.id).toBe(watched)
    expect(query().strengthCount(RANGE)).toBe(2)
  })

  it('keeps the total when only the last ones are asked for', () => {
    for (const date of ['2026-12-10', '2026-12-12', '2026-12-14']) send([exercise('swing', lifts([24, 10]))], { date })
    watch('2026-12-20')
    const { total, sessions: listed } = query().strengthSessions({ ...RANGE, last: 2 })
    expect(total).toBe(3)
    expect(listed.map(({ session }) => session.localDate)).toEqual(['2026-12-12', '2026-12-14'])
  })

  // A workout is on the date it ends. The watch ranks first in both, and the period ends or starts
  // between the dates of the two copies.
  it.each([
    { date: '2026-12-27', watchEnds: '2026-12-27T23:55:00+01:00', sentOn: '2026-12-28', appEnds: '2026-12-28T00:05:00+01:00' },
    { date: '2026-12-28', watchEnds: '2026-12-28T00:05:00+01:00', sentOn: '2026-12-27', appEnds: '2026-12-27T23:55:00+01:00' },
  ])('lists a workout with copies on two sides of midnight once, on $date', ({ date, watchEnds, sentOn, appEnds }) => {
    const startedAt = '2026-12-27T23:00:00+01:00'
    const id = watch(date, 'night')
    t.db.update(sessions).set({ startMs: Date.parse(startedAt), endMs: Date.parse(watchEnds) }).where(eq(sessions.id, id)).run()
    t.db.transaction((tx) => new ConnectorWorkouts(tx, registry).write({
      personId: PERSON, sourceName: 'openGym', nowMs: 2,
      workouts: [{ id: 'late', startedAt, endedAt: appEnds, exercises: [exercise('swing', lifts([24, 10]))] }],
    }))
    // Without this the two would be on one date and prove nothing.
    expect(t.db.select().from(sessions).all().map((row) => row.localDate).sort()).toEqual([date, sentOn].sort())

    const listed = (range: { from: string, to: string }) => query().strengthSessions(range)
      .sessions.map(({ session, sets }) => [session.id, session.localDate, sets.totals.sets])
    const before = { from: '2026-12-01', to: '2026-12-27' }
    const after = { from: '2026-12-28', to: '2026-12-31' }
    const inside = date === before.to ? before : after
    const outside = date === before.to ? after : before
    expect(listed(inside)).toEqual([[id, date, 1]])
    expect(listed(outside)).toEqual([])
    expect(listed(RANGE)).toEqual([[id, date, 1]])
    expect(query().strengthCount(inside)).toBe(1)
    expect(query().exerciseHistory({ exercise: 'swing', ...inside }).history).toMatchObject([{ sessionId: id, localDate: date }])
    expect(query().exerciseHistory({ exercise: 'swing', ...outside }).matches).toEqual([])
  })

  it('answers nothing for somebody without sets', () => {
    watch()
    expect(query().strengthSessions(RANGE)).toEqual({ total: 0, sessions: [] })
    expect(query().strengthCount(RANGE)).toBe(0)
    expect(query().exerciseHistory({ exercise: 'swing', ...RANGE })).toEqual({ matches: [], history: [], best: null, otherMatches: 0 })
  })
})

describe('the history of an exercise', () => {
  const history = (exerciseName: string, over: { last?: number } = {}) => query().exerciseHistory({ exercise: exerciseName, ...RANGE, ...over })

  it('gives each workout with its sets, totals and best, oldest first', () => {
    send([exercise('Kettlebell Swing', lifts([24, 10], [24, 12])), exercise('press', lifts([16, 5]))], { date: '2026-12-12' })
    const first = send([exercise('Kettlebell Swing', lifts([20, 10]))], { date: '2026-12-10' })
    const found = history('  SWING ')
    expect(found.matches).toEqual([{
      exerciseId: only(first).exerciseId, sourceId: sourceNamed('openGym'), name: 'Kettlebell Swing', sessions: 2, lastDate: '2026-12-12',
    }])
    expect(found.history).toMatchObject([
      { sessionId: first, localDate: '2026-12-10', totals: { reps: 10 } },
      {
        localDate: '2026-12-12', sets: [{ kg: 24, reps: 10 }, { kg: 24, reps: 12 }],
        totals: { sets: 2, reps: 22, kg: 528, seconds: null }, best: { set: 2, kg: 24, reps: 12 },
      },
    ])
    expect(history('swing', { last: 1 })).toMatchObject({ matches: [{ sessions: 2 }], history: [{ localDate: '2026-12-12' }] })
  })

  it('gives the best set of the whole period, also when `last` leaves its workout out', () => {
    send([exercise('swing', [{ set: 1, kg: 120, reps: 5, kind: 'warmup' }, { set: 2, kg: 90, reps: 5 }])], { date: '2026-12-08' })
    const watched = watch('2026-12-10')
    send([exercise('swing', lifts([99, 3], [99, 5]))], { date: '2026-12-10' })
    // As heavy with as many reps, but later.
    send([exercise('swing', lifts([99, 5]))], { date: '2026-12-12' })
    send([exercise('swing', lifts([20, 10]))], { date: '2026-12-14' })
    exclude(send([exercise('swing', lifts([140, 5]))], { date: '2026-12-16' }))
    const record = { sessionId: watched, localDate: '2026-12-10', set: { set: 2, kg: 99, reps: 5 } }
    expect(history('swing').best).toEqual(record)
    expect(history('swing', { last: 1 })).toMatchObject({ history: [{ localDate: '2026-12-14', best: { kg: 20 } }], best: record })
  })

  it('has no best set over a period with only warm-ups', () => {
    send([exercise('swing', [{ set: 1, kg: 16, reps: 5, kind: 'warmup' }])])
    expect(history('swing')).toMatchObject({ history: [{ best: null }], best: null })
  })

  it('takes an exercise done twice in a workout as one', () => {
    send([exercise('swing', lifts([24, 10])), exercise('press', lifts([16, 5])), exercise('swing', lifts([20, 10]))])
    expect(history('swing')).toMatchObject({
      matches: [{ sessions: 1 }], history: [{ sets: [{ kg: 24 }, { kg: 20 }], totals: { sets: 2, reps: 20, kg: 440 } }],
    })
  })

  it('names the workout of the watch', () => {
    const watched = watch()
    send([exercise('swing', lifts([24, 10]))])
    expect(history('swing').history).toMatchObject([{ sessionId: watched, localDate: DAY }])
  })

  it('keeps the history of a renamed exercise together under the newest name', () => {
    send([exercise('Overhead press', lifts([18, 5]), { externalId: 'e1' })], { date: '2026-12-12' })
    send([exercise('KB press', lifts([16, 5]), { externalId: 'e1' })], { date: '2026-12-10' })
    // By the old name as well, since that is what somebody may still call it.
    for (const name of ['overhead', 'KB press']) {
      const found = history(name)
      expect(found.matches).toMatchObject([{ name: 'Overhead press', sessions: 2 }])
      expect(found.history.map((one) => one.localDate)).toEqual(['2026-12-10', '2026-12-12'])
    }
  })

  it('takes the same name in other capitals as the same exercise', () => {
    send([exercise('Swing', lifts([18, 5]))], { date: '2026-12-10' })
    send([exercise('swing', lifts([18, 5]))], { date: '2026-12-12' })
    expect(history('swing')).toMatchObject({ matches: [{ name: 'swing', sessions: 2 }], history: [{}, {}] })
  })

  it('finds a name whichever way its accented letters are written', () => {
    send([exercise('de\u0301veloppe\u0301', lifts([18, 5]))], { date: '2026-12-10' })
    send([exercise('d\u00e9velopp\u00e9', lifts([18, 5]))], { date: '2026-12-12' })
    expect(history('d\u00e9v')).toMatchObject({ matches: [{ sessions: 2 }], history: [{}, {}] })
  })

  it('finds a name whose lower case is written in two ways', () => {
    // Capital J with a caron has no character of its own, and its lower case has one.
    send([exercise('J\u030c-curl', lifts([18, 5]))], { date: '2026-12-10' })
    send([exercise('\u01f0-curl', lifts([18, 5]))], { date: '2026-12-12' })
    expect(history('\u01f0-c')).toMatchObject({ matches: [{ sessions: 2 }], history: [{}, {}] })
  })

  it('takes a run of white space inside a name as one space', () => {
    send([exercise('bench  press', lifts([60, 5]))], { date: '2026-12-10' })
    send([exercise('bench\u00a0press', lifts([60, 5]))], { date: '2026-12-11' })
    send([exercise('bench press', lifts([60, 5]))], { date: '2026-12-12' })
    expect(history('bench \t press')).toMatchObject({ matches: [{ sessions: 3 }], history: [{}, {}, {}] })
  })

  it('tells an external id from a name that reads the same', () => {
    send([exercise('curl', lifts([10, 5]), { externalId: 'curl' }), exercise('curl', lifts([12, 5]))])
    expect(history('curl').matches).toHaveLength(2)
  })

  it('keeps two apps apart, and offers both as matches', () => {
    send([exercise('swing', lifts([24, 10]), { externalId: 'e1' })], { app: 'openGym', date: '2026-12-10' })
    send([exercise('swing', lifts([20, 10]), { externalId: 'e1' })], { app: 'LiftLog', date: '2026-12-12' })
    const found = history('swing')
    expect(found.matches.map((match) => match.sourceId)).toEqual([sourceNamed('LiftLog'), sourceNamed('openGym')])
    expect(found.history).toEqual([])
    const [, older] = found.matches
    expect(query().exerciseHistory({ exerciseId: older!.exerciseId, ...RANGE })).toMatchObject({
      matches: [older], history: [{ localDate: '2026-12-10', totals: { reps: 10, kg: 240 } }],
    })
  })

  it('prefers a full name over a partial one', () => {
    send([exercise('press', lifts([40, 5])), exercise('kettlebell press', lifts([16, 8]))])
    expect(history('Press')).toMatchObject({ matches: [{ name: 'press' }], history: [{ totals: { kg: 200 } }], otherMatches: 1 })
    expect(history('pres')).toMatchObject({
      matches: [{ name: 'kettlebell press' }, { name: 'press' }], history: [], best: null, otherMatches: 0,
    })
    expect(history('kettle')).toMatchObject({ history: [{}], otherMatches: 0 })
  })

  it('leaves an excluded workout out of the history', () => {
    send([exercise('swing', lifts([24, 10]))], { date: '2026-12-10' })
    exclude(send([exercise('swing', lifts([32, 10])), exercise('row', lifts([32, 10]))], { date: '2026-12-12' }))
    expect(history('swing')).toMatchObject({ matches: [{ sessions: 1, lastDate: '2026-12-10' }], history: [{ localDate: '2026-12-10' }] })
    expect(history('row')).toEqual({ matches: [], history: [], best: null, otherMatches: 0 })
  })

  it('answers empty lists for an id that names nothing', () => {
    send([exercise('swing', lifts([24, 10]))])
    expect(query().exerciseHistory({ exerciseId: '0123456789abcdef', ...RANGE })).toEqual({ matches: [], history: [], best: null, otherMatches: 0 })
  })

  it('refuses both, neither and a blank name', () => {
    for (const which of [{}, { exercise: 'swing', exerciseId: 'x' }, { exercise: '' }, { exercise: '  ' }, { exerciseId: ' ' }]) {
      expect(() => query().exerciseHistory({ ...which, ...RANGE })).toThrow(ConfigError)
    }
  })
})

it('refuses a range or a last that cannot be', () => {
  const wrong = { from: '2026-12-31', to: '2026-12-01' }
  expect(() => query().strengthSessions(wrong)).toThrow(ConfigError)
  expect(() => query().strengthCount(wrong)).toThrow(ConfigError)
  expect(() => query().exerciseHistory({ exercise: 'swing', ...wrong })).toThrow(ConfigError)
  expect(() => query().strengthSessions({ ...RANGE, last: 0 })).toThrow(ConfigError)
  expect(() => query().exerciseHistory({ exercise: 'swing', ...RANGE, last: 1.5 })).toThrow(ConfigError)
})

it('asks the database no more often for many workouts than for a few', () => {
  const asked = () => {
    const prepared = vi.spyOn(t.db.$client, 'prepare')
    query().strengthSessions(RANGE)
    query().strengthCount(RANGE)
    query().exerciseHistory({ exercise: 'swing', ...RANGE })
    const { length } = prepared.mock.calls
    prepared.mockRestore()
    return length
  }
  send([exercise('swing', lifts([24, 10]))], { date: '2026-12-01' })
  const few = asked()
  for (let day = 2; day <= 28; day += 1) send([exercise('swing', lifts([24, 10]))], { date: `2026-12-${String(day).padStart(2, '0')}` })
  expect(query().strengthCount(RANGE)).toBe(28)
  expect(asked()).toBe(few)
})

it('says which source is a connected app', () => {
  watch()
  send([])
  expect(query().describe().sources.map(({ id, connectedApp }) => [id, connectedApp])).toEqual([
    [sourceNamed('Pixel Watch'), false], [sourceNamed('openGym'), true],
  ])
})
