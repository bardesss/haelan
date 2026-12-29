import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, people, sessions, sessionSets, sources } from '../src/db/schema/index.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { readBodyAge, readBodyAgeInput } from '../src/query/bodyAgeRead.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import { BODY_AGE_FACTORS, bodyAgeHistory } from '../src/api/bodyAge.ts'

// Synthetic days only: sixty days of every input, rows as the derive step stores them.
const TODAY = '2026-09-23'
const FIRST = shiftLocalDate(TODAY, -59)
const OFFSET = 120

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  test.db.update(people).set({ birthDate: '1990-06-15', sex: 'male' }).where(eq(people.id, 'p1')).run()
  test.db.insert(sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'watch', kind: 'device', createdAtMs: 0 }).run()
})
afterEach(() => {
  vi.restoreAllMocks()
  test.cleanup()
})

const q = () => new PersonQuery(test.db, 'p1')

function seed(metric: string, agg: 'last' | 'sum', value: (date: string, i: number) => number | null, o: { coverage?: number | null } = {}) {
  const rows = datesIn({ from: FIRST, to: TODAY }).flatMap((localDate, i) => {
    const v = value(localDate, i)
    return v === null ? [] : [{
      personId: 'p1', localDate, metric, agg, source: 'merged', value: v, coverage: o.coverage === undefined ? 1 : o.coverage,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }]
  })
  test.db.insert(daily).values(rows).run()
}

function seedWorkout(localDate: string, exerciseType: string | null, sourceId = 'watch') {
  const id = `${exerciseType}-${localDate}`
  const startMs = Date.parse(`${localDate}T07:00:00Z`) - OFFSET * 60_000
  test.db.insert(sessions).values({
    id, personId: 'p1', sourceId, kind: 'exercise', externalId: id,
    startMs, startOffsetMinutes: OFFSET, endMs: startMs + 40 * 60_000, endOffsetMinutes: OFFSET, localDate, rawPayloadId: null,
    attrs: JSON.stringify({ exerciseType, activeDuration: '1800s', metricsSummary: null }),
  }).run()
}

/** The sets a connected app sent for a session, one per kind given. Null is a work set. */
function seedSets(sessionId: string, ...kinds: ('warmup' | 'drop' | null)[]) {
  test.db.insert(sessionSets).values(kinds.map((kind, i) => ({
    sessionId, ordinal: i, exerciseOrdinal: 0, exerciseName: 'swing', setNumber: i + 1, kind, kg: 24, reps: 10,
  }))).run()
}

function seedEverything(vo2Metric = 'daily_vo2_max') {
  seed(vo2Metric, 'last', () => 45)
  seed('resting_heart_rate', 'last', (_, i) => 58 + (i % 3))
  seed('daily_hrv', 'last', (_, i) => 45 + (i % 4))
  seed('sleep_bedtime_minutes', 'last', (_, i) => -30 + (i % 5) * 10)
  seed('active_minutes_moderate', 'sum', () => 20)
  seed('active_minutes_vigorous', 'sum', () => 5)
}

describe('readBodyAge', () => {
  it('equals bodyAgeHistory over the same arrays built by hand', () => {
    seedEverything()
    const dates = datesIn({ from: FIRST, to: TODAY })
    seedWorkout(dates[10]!, 'STRENGTH_TRAINING')
    const byHand = bodyAgeHistory({
      birthDate: '1990-06-15',
      sex: 'male',
      vo2Max: dates.map((localDate) => ({ localDate, value: 45 })),
      restingHeartRate: dates.map((localDate, i) => ({ localDate, value: 58 + (i % 3) })),
      hrv: dates.map((localDate, i) => ({ localDate, value: 45 + (i % 4) })),
      activityMinutes: dates.map((localDate) => ({ localDate, value: 20 + 2 * 5 })),
      bedtimeMinutes: dates.map((localDate, i) => ({ localDate, value: -30 + (i % 5) * 10 })),
      strengthSessionDates: [dates[10]!],
    }, TODAY)

    const read = readBodyAge(test.db, 'p1', { today: TODAY })
    const { method, generalWorkouts, ...history } = read
    expect(method).toBeDefined()
    expect(generalWorkouts).toBe(0)
    expect(history).toEqual(byHand)
    expect(read.current?.enough).toBe(true)
  })

  it('starts the span at the earliest daily row and counts vigorous minutes double', () => {
    seedEverything()
    const { input, from } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(from).toBe(FIRST)
    expect(input.activityMinutes[0]).toEqual({ localDate: FIRST, value: 30 })
    expect(input.activityMinutes).toHaveLength(60)
  })

  it('counts a day with only one of the two activity levels', () => {
    seed('active_minutes_vigorous', 'sum', (d) => (d === TODAY ? 4 : null))
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.activityMinutes).toEqual([{ localDate: TODAY, value: 8 }])
  })

  it('counts a worn day with only light minutes as zero, not as a missing day', () => {
    // The source writes no moderate or vigorous row for a level with no minutes, so a light row is
    // the only sign the day was worn. Dropping it would average over the active days alone.
    seed('active_minutes_light', 'sum', (d) => (d === TODAY || d === FIRST ? 90 : null))
    seed('active_minutes_moderate', 'sum', (d) => (d === TODAY ? 30 : null))
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.activityMinutes).toEqual([{ localDate: FIRST, value: 0 }, { localDate: TODAY, value: 30 }])
  })

  it('falls back to run_vo2_max when the other two VO2 metrics have no rows', () => {
    seedEverything('run_vo2_max')
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.vo2Max).toHaveLength(60)
    expect(readBodyAge(test.db, 'p1', { today: TODAY }).current?.enough).toBe(true)
  })

  it('prefers daily_vo2_max over the others', () => {
    seed('run_vo2_max', 'last', () => 30)
    seed('daily_vo2_max', 'last', () => 50)
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.vo2Max.every((d) => d.value === 50)).toBe(true)
  })

  it('merges the VO2 metrics, so a device switch does not withhold today', () => {
    // An old watch wrote daily_vo2_max until a year ago; the new one writes only run_vo2_max.
    const old = shiftLocalDate(TODAY, -400)
    test.db.insert(daily).values({
      personId: 'p1', localDate: old, metric: 'daily_vo2_max', agg: 'last', source: 'merged', value: 50, coverage: 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
    seed('run_vo2_max', 'last', (d) => (d === shiftLocalDate(TODAY, -3) ? 41 : null))
    seed('resting_heart_rate', 'last', () => 60)
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.vo2Max).toEqual([{ localDate: old, value: 50 }, { localDate: shiftLocalDate(TODAY, -3), value: 41 }])
    const current = readBodyAge(test.db, 'p1', { today: TODAY }).current
    expect(current?.enough).toBe(true)
    expect(current?.enough && current.vo2MaxDate).toBe(shiftLocalDate(TODAY, -3))
    expect(current?.enough && current.factors.find((f) => f.key === 'vo2Max')?.value).toBe(41)
  })

  it('keeps the preferred VO2 metric on a day both have, and the other on days only it has', () => {
    seed('daily_vo2_max', 'last', (_, i) => (i % 2 === 0 ? 50 : null))
    seed('run_vo2_max', 'last', () => 30)
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.vo2Max).toHaveLength(60)
    expect(input.vo2Max.every((d, i) => d.value === (i % 2 === 0 ? 50 : 30))).toBe(true)
  })

  it('does not count a session that is not strength training', () => {
    seedEverything()
    seedWorkout(shiftLocalDate(TODAY, -5), 'RUNNING')
    seedWorkout(shiftLocalDate(TODAY, -3), 'WEIGHTLIFTING')
    const { input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(input.strengthSessionDates).toEqual([shiftLocalDate(TODAY, -3)])
  })

  describe('workouts whose type does not say strength', () => {
    const day = shiftLocalDate(TODAY, -3)
    const overrides = () => new OverrideStore(test.db, new DeriveQueue(test.db))
    const write = (scope: 'session' | 'session_strength', sessionId: string) => overrides().put({
      personId: 'p1', scope, targetKey: sessionTarget(sessionId), action: scope === 'session' ? 'exclude' : 'confirm', reason: 'r', nowMs: 1,
    })
    const strengthDates = () => readBodyAgeInput(test.db, 'p1', { today: TODAY }).input.strengthSessionDates

    it('counts a workout marked as strength, until the mark is removed', () => {
      seedEverything()
      seedWorkout(day, 'WORKOUT')
      expect(strengthDates()).toEqual([])
      const id = write('session_strength', `WORKOUT-${day}`)
      expect(strengthDates()).toEqual([day])
      overrides().remove({ personId: 'p1', id, nowMs: 2 })
      expect(strengthDates()).toEqual([])
    })

    it('counts one session when the mark names either copy of a merged workout', () => {
      test.db.insert(sources).values({ id: 'phone', personId: 'p1', externalId: 'phone', displayName: 'phone', kind: 'app', createdAtMs: 0 }).run()
      seedEverything()
      seedWorkout(day, 'WORKOUT')
      seedWorkout(day, 'CARDIO_WORKOUT', 'phone')
      write('session_strength', `WORKOUT-${day}`)
      expect(strengthDates()).toEqual([day])
      write('session_strength', `CARDIO_WORKOUT-${day}`)
      expect(strengthDates()).toEqual([day])
    })

    it('leaves out an excluded session, strength by its type or by a mark', () => {
      seedEverything()
      seedWorkout(day, 'WEIGHTLIFTING')
      seedWorkout(shiftLocalDate(day, -1), 'WORKOUT')
      write('session_strength', `WORKOUT-${shiftLocalDate(day, -1)}`)
      write('session', `WEIGHTLIFTING-${day}`)
      write('session', `WORKOUT-${shiftLocalDate(day, -1)}`)
      expect(strengthDates()).toEqual([])
    })

    it("counts the window's kept workouts of a general type that carry no mark", () => {
      seedEverything()
      for (const back of [1, 2, 3, 40]) seedWorkout(shiftLocalDate(TODAY, -back), 'WORKOUT')
      seedWorkout(shiftLocalDate(TODAY, -5), 'CARDIO_WORKOUT')
      seedWorkout(shiftLocalDate(TODAY, -4), 'RUNNING')
      write('session_strength', `WORKOUT-${shiftLocalDate(TODAY, -1)}`)
      write('session', `WORKOUT-${shiftLocalDate(TODAY, -2)}`)
      const read = readBodyAge(test.db, 'p1', { today: TODAY })
      expect(read.generalWorkouts).toBe(2)
      expect(read.generalWorkoutId).toBe(`WORKOUT-${shiftLocalDate(TODAY, -3)}`)
    })

    const deny = (sessionId: string, nowMs = 1) => overrides().put({
      personId: 'p1', scope: 'session_strength', targetKey: sessionTarget(sessionId), action: 'exclude', reason: 'r', nowMs,
    })

    it.each(['WORKOUT', 'HIIT', 'STRENGTH_TRAINING'])('leaves out a workout with sets recorded as %s once somebody said it is not strength, until that is undone', (type) => {
      seedEverything()
      seedWorkout(day, type)
      seedSets(`${type}-${day}`, null)
      expect(strengthDates()).toEqual([day])
      const id = deny(`${type}-${day}`)
      expect(strengthDates()).toEqual([])
      overrides().remove({ personId: 'p1', id, nowMs: 2 })
      expect(strengthDates()).toEqual([day])
    })

    it('does not ask about a general workout that somebody said is not strength', () => {
      seedEverything()
      seedWorkout(day, 'WORKOUT')
      expect(readBodyAge(test.db, 'p1', { today: TODAY }).generalWorkouts).toBe(1)
      deny(`WORKOUT-${day}`)
      const read = readBodyAge(test.db, 'p1', { today: TODAY })
      expect(read.generalWorkouts).toBe(0)
      expect(read).not.toHaveProperty('generalWorkoutId')
    })

    it.each([null, 'WORKOUT', 'CARDIO_WORKOUT', 'HIIT', 'YOGA'])('counts a workout with a work set, recorded as %s', (type) => {
      seedEverything()
      seedWorkout(day, type)
      expect(strengthDates()).toEqual([])
      seedSets(`${type}-${day}`, 'warmup', null)
      expect(strengthDates()).toEqual([day])
    })

    it('counts a drop set as a set, and warm-ups alone as none', () => {
      seedEverything()
      seedWorkout(day, 'WORKOUT')
      seedWorkout(shiftLocalDate(day, -1), 'WORKOUT')
      seedSets(`WORKOUT-${day}`, 'drop')
      seedSets(`WORKOUT-${shiftLocalDate(day, -1)}`, 'warmup', 'warmup')
      expect(strengthDates()).toEqual([day])
    })

    it.each(['RUNNING', 'HIKING', 'BIKING', 'SWIMMING_POOL', 'ROWING', 'ROWING_MACHINE', 'SAUNA'])('leaves a session recorded as %s out whatever its sets, unless it is marked', (type) => {
      seedEverything()
      seedWorkout(day, type)
      seedSets(`${type}-${day}`, null)
      expect(strengthDates()).toEqual([])
      write('session_strength', `${type}-${day}`)
      expect(strengthDates()).toEqual([day])
    })

    it('leaves out an excluded workout with sets', () => {
      seedEverything()
      seedWorkout(day, 'WORKOUT')
      seedSets(`WORKOUT-${day}`, null)
      write('session', `WORKOUT-${day}`)
      expect(strengthDates()).toEqual([])
    })

    describe('merged with the copy of an app', () => {
      beforeEach(() => {
        test.db.insert(sources).values({ id: 'app', personId: 'p1', externalId: 'app', displayName: 'app', kind: 'app', createdAtMs: 0 }).run()
        seedEverything()
        seedWorkout(day, 'HIIT')
        seedWorkout(day, 'WORKOUT', 'app')
      })

      it.each(['HIIT', 'WORKOUT'])('counts once by the sets of the %s copy', (type) => {
        seedSets(`${type}-${day}`, null)
        expect(strengthDates()).toEqual([day])
      })

      it('leaves a walk of the watch out by the sets of the app, and lets a mark by hand decide', () => {
        const date = shiftLocalDate(day, -1)
        seedWorkout(date, 'WALKING')
        seedWorkout(date, 'WORKOUT', 'app')
        seedSets(`WORKOUT-${date}`, null)
        const [walk] = q().sessions({ kind: 'exercise', from: date, to: date })
        expect(walk).toMatchObject({ id: `WALKING-${date}`, alternateIds: [`WORKOUT-${date}`] })
        expect([q().hasWorkSets(walk!), q().strengthBySets(walk!)]).toEqual([true, false])
        expect(strengthDates()).toEqual([])
        const id = write('session_strength', walk!.id)
        expect(strengthDates()).toEqual([date])
        overrides().remove({ personId: 'p1', id, nowMs: 2 })
        expect(strengthDates()).toEqual([])
      })

      it('takes the answer given on any copy, and of two answers the one on the best ranked copy', () => {
        const [workout] = q().sessions({ kind: 'exercise', from: day, to: day })
        const [other] = workout!.alternateIds
        seedSets(workout!.id, null)
        deny(other!)
        expect(strengthDates()).toEqual([])
        const id = write('session_strength', workout!.id)
        expect(strengthDates()).toEqual([day])
        overrides().remove({ personId: 'p1', id, nowMs: 2 })
        expect(strengthDates()).toEqual([])
      })

      it('takes the sets of the copy the strength tools read, so both agree', () => {
        const [workout] = q().sessions({ kind: 'exercise', from: day, to: day })
        seedSets(workout!.id, 'warmup')
        seedSets(workout!.alternateIds[0]!, null)
        expect(q().workoutSets({ sessionId: workout!.id })?.totals.sets).toBe(0)
        expect(strengthDates()).toEqual([])
      })
    })

    it('counts a strength type with sets once', () => {
      seedEverything()
      seedWorkout(day, 'WEIGHTLIFTING')
      seedSets(`WEIGHTLIFTING-${day}`, null)
      expect(strengthDates()).toEqual([day])
      // By its type: the page must not give the sets as the reason.
      expect(q().strengthBySets(q().sessions({ kind: 'exercise', from: day, to: day })[0]!)).toBe(false)
    })

    it('asks about a general workout no longer once its sets count it', () => {
      seedEverything()
      seedWorkout(day, 'WORKOUT')
      seedWorkout(shiftLocalDate(day, -1), 'WORKOUT')
      const general = () => readBodyAge(test.db, 'p1', { today: TODAY }).generalWorkouts
      expect(general()).toBe(2)
      seedSets(`WORKOUT-${day}`, null)
      expect(general()).toBe(1)
      seedSets(`WORKOUT-${shiftLocalDate(day, -1)}`, 'warmup')
      expect(general()).toBe(1)
    })
  })

  it('withholds the body age of a person with no birth date', () => {
    seedEverything()
    test.db.update(people).set({ birthDate: null }).where(eq(people.id, 'p1')).run()
    const read = readBodyAge(test.db, 'p1', { today: TODAY })
    expect(read.current?.enough).toBe(false)
    expect(read.current?.enough === false && read.current.missing).toContain('birthDate')
  })

  it('reads sleep regularity from rows whose coverage is null', () => {
    seedEverything()
    test.db.delete(daily).where(eq(daily.metric, 'sleep_bedtime_minutes')).run()
    seed('sleep_bedtime_minutes', 'last', (_, i) => -30 + (i % 5) * 10, { coverage: null })
    const current = readBodyAge(test.db, 'p1', { today: TODAY }).current
    expect(current?.enough).toBe(true)
    const factor = current?.enough ? current.factors.find((f) => f.key === 'sleepRegularity') : undefined
    expect(factor?.missing).toBeNull()
    expect(factor?.days).toBeGreaterThan(0)
  })

  it('answers an empty history for a person with no daily rows, from today', () => {
    const { from, input } = readBodyAgeInput(test.db, 'p1', { today: TODAY })
    expect(from).toBe(TODAY)
    expect(input.vo2Max).toEqual([])
    const read = readBodyAge(test.db, 'p1', { today: TODAY })
    expect(read.current).toBeNull()
    expect(read.months).toEqual([])
  })

  it('never passes points to series', () => {
    seedEverything()
    const spy = vi.spyOn(PersonQuery.prototype, 'series')
    readBodyAge(test.db, 'p1', { today: TODAY })
    expect(spy).toHaveBeenCalled()
    for (const [args] of spy.mock.calls) expect(args).not.toHaveProperty('points')
  })

  it('lists every factor with its cap and citation as the method', () => {
    const { method } = readBodyAge(test.db, 'p1', { today: TODAY })
    expect(method.factors).toEqual(BODY_AGE_FACTORS.map(({ key, unit, cap, capBasis, citation }) => ({ key, unit, cap, capBasis, citation })))
  })

  it('says which rule set each cap, and the weekly rule sleep regularity counts by', () => {
    const { method } = readBodyAge(test.db, 'p1', { today: TODAY })
    // The probe widened the two caps its household ran past; the rest kept their evidence caps.
    expect(Object.fromEntries(method.factors.map((f) => [f.key, f.capBasis]))).toEqual({
      vo2Max: 'evidence', restingHeartRate: 'evidence', activity: 'probe', sleepRegularity: 'probe', strength: 'evidence',
    })
    expect(method.totalCapBasis).toBe('evidence')
    expect(method.sleep).toEqual({ blockDays: 7, minBlocks: 2, minNightsPerBlock: 4 })
  })

  it('is reachable through PersonQuery, and rejects a bad date', () => {
    seedEverything()
    expect(q().bodyAge({ today: TODAY })).toEqual(readBodyAge(test.db, 'p1', { today: TODAY }))
    expect(() => q().bodyAge({ today: 'nope' })).toThrow()
  })
})
