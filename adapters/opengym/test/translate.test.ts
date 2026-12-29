import { describe, expect, it } from 'vitest'
import { parseWorkouts } from '../../../apps/server/src/connect/workoutSchema.ts'
import { timeWithOffset, translate } from '../src/translate.ts'
import type { ConnectSet } from '../src/translate.ts'

const START = Date.parse('2026-12-28T17:30:00Z')
const HOUR = 3_600_000
const BENCH = '0025'

const workout = (entries: unknown[], more: Record<string, unknown> = {}) =>
  ({ id: 'w1', d: '2026-12-28', start: START, end: START + HOUR, tz: 'Europe/Amsterdam', name: 'Push', entries, ...more })
const profile = (workouts: unknown[], more: Record<string, unknown> = {}) => ({ unit: 'kg', workouts, ...more })

/** Translated, and accepted by the schema of the real API. */
function sent(document: Record<string, unknown>, timeZone = 'UTC') {
  const translation = translate(document, timeZone)
  expect(parseWorkouts({ workouts: translation.workouts }, START + 24 * HOUR)).toEqual(translation.workouts)
  return translation
}
const exercise = (entry: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  sent(profile([workout([{ id: BENCH, ...entry }])], more)).workouts[0]?.exercises[0]
const sets = (rows: unknown[], entry: Record<string, unknown> = {}, more: Record<string, unknown> = {}): ConnectSet[] | undefined =>
  exercise({ sets: rows, ...entry }, more)?.sets

describe('a workout of openGym as Haelan takes it', () => {
  it('has its times on the clock where it was done, its title and the name of the exercise', () => {
    expect(sent(profile([workout([{ id: BENCH, sets: [{ w: 80, r: 5, done: true }] }])])).workouts).toEqual([{
      id: 'w1', startedAt: '2026-12-28T18:30:00+01:00', endedAt: '2026-12-28T19:30:00+01:00',
      type: 'STRENGTH_TRAINING', title: 'Push',
      exercises: [{ name: 'barbell bench press', externalId: BENCH, sets: [{ set: 1, kg: 80, reps: 5 }] }],
    }])
  })

  it('uses the given zone for a workout that names none, or one that does not exist', () => {
    for (const tz of [undefined, '', 'Mars/Base']) {
      const [found] = sent(profile([workout([{ id: BENCH, sets: [{ r: 5, done: true }] }], { tz })]), 'America/New_York').workouts
      expect(found?.startedAt).toBe('2026-12-28T12:30:00-05:00')
    }
  })

  it('follows summer time and offsets of half an hour', () => {
    expect(timeWithOffset(Date.parse('2026-07-01T10:00:00Z'), 'Europe/Amsterdam')).toBe('2026-07-01T12:00:00+02:00')
    expect(timeWithOffset(Date.parse('2026-07-01T20:00:00Z'), 'Asia/Kolkata')).toBe('2026-07-02T01:30:00+05:30')
    expect(timeWithOffset(Date.parse('2026-07-01T20:00:00Z'), 'UTC')).toBe('2026-07-01T20:00:00+00:00')
  })

  it('leaves out a title that is null, empty or only spaces', () => {
    for (const name of [null, '', '  ', undefined]) {
      const [found] = sent(profile([workout([{ id: BENCH, sets: [{ r: 5, done: true }] }], { name })])).workouts
      expect(found).not.toHaveProperty('title')
    }
  })

  it('cuts a long title without leaving half an emoji', () => {
    const [found] = sent(profile([workout([{ id: BENCH, sets: [{ r: 5, done: true }] }], { name: `${'a'.repeat(199)}\u{1F4AA}` })])).workouts
    expect(found?.title).toBe('a'.repeat(199))
  })

  it('gives an id that Haelan would refuse another one, the same each time', () => {
    const ids = () => sent(profile([workout([{ id: BENCH, sets: [{ r: 5, done: true }] }], { id: 'a b/c' })])).workouts.map(({ id }) => id)
    expect(ids()[0]).toMatch(/^x-[0-9a-f]{32}$/)
    expect(ids()).toEqual(ids())
  })

  it('sends one id once', () => {
    const twice = workout([{ id: BENCH, sets: [{ r: 5, done: true }] }])
    expect(sent(profile([twice, { ...twice, name: 'Later' }])).workouts.map(({ title }) => title)).toEqual(['Later'])
  })

  it('skips and counts a workout without times, but knows that it is there', () => {
    const entries = [{ id: BENCH, sets: [{ r: 5, done: true }] }]
    const { workouts, withoutTimes, present } = sent(profile([
      workout(entries, { id: 'a', end: undefined }), workout(entries, { id: 'b', start: null }), workout(entries, { id: 'c', end: START }),
    ]))
    expect(workouts).toEqual([])
    expect(withoutTimes).toBe(3)
    expect([...present]).toEqual(['a', 'b', 'c'])
  })

  it('leaves out a time that is no date, and still sends the others', () => {
    const entries = [{ id: BENCH, sets: [{ r: 5, done: true }] }]
    const { workouts, withoutTimes } = sent(profile([workout(entries, { id: 'nano', start: START * 1e6, end: START * 1e6 + 1e12 }), workout(entries)]))
    expect(workouts.map(({ id }) => id)).toEqual(['w1'])
    expect(withoutTimes).toBe(1)
  })

  it('counts a workout without an id', () => {
    expect(sent(profile([workout([], { id: undefined })]))).toMatchObject({ workouts: [], withoutId: 1 })
  })

  it('does not break on rows that are not what they should be', () => {
    expect(sent({ unit: 'kg', workouts: [null, 5, [], {}, workout([null, { id: BENCH }, { id: BENCH, sets: 'x' }])] }).workouts).toEqual([])
  })
})

describe('the sets', () => {
  it('leaves out what was not ticked, and keeps the numbers of the rest', () => {
    expect(sets([{ w: 80, r: 5, done: true }, { w: 80, r: 5 }, { w: 80, r: 4, done: true }]))
      .toEqual([{ set: 1, kg: 80, reps: 5 }, { set: 3, kg: 80, reps: 4 }])
  })

  it('turns lb into kg, also in drops and sides', () => {
    expect(sets([
      { w: 100, r: 5, done: true, type: 'dropset', drops: [{ w: 80, r: 6 }] },
      { sides: { L: { w: 45, r: 8, done: true }, R: { w: 50, r: 8, done: true } } },
    ], {}, { unit: 'lb' })).toEqual([
      { set: 1, kg: 45.36, reps: 5 }, { set: 1, kg: 36.29, reps: 6, kind: 'drop' },
      { set: 2, kg: 20.41, reps: 8, side: 'left' }, { set: 2, kg: 22.68, reps: 8, side: 'right' },
    ])
  })

  it('makes two rows with one number of left and right, and only of the side that was done', () => {
    expect(sets([
      { w: 16, r: 15, done: true, sides: { L: { w: 16, r: 8, done: true, rir: 1 }, R: { w: 16, r: 7, done: true } } },
      { sides: { L: { w: 16, r: 8, done: true }, R: { w: 16, r: 8, done: false } } },
    ])).toEqual([
      { set: 1, kg: 16, reps: 8, side: 'left', rir: 1 }, { set: 1, kg: 16, reps: 7, side: 'right' },
      { set: 2, kg: 16, reps: 8, side: 'left' },
    ])
  })

  it('pairs the rows of a hold per side, and only a left with the right after it', () => {
    const hold = (side: string, sec: number, done = true) => ({ side, sec, done })
    expect(sets([hold('L', 30), hold('R', 28), hold('L', 20), hold('L', 21), hold('R', 22)], { target: { mode: 'time' } })).toEqual([
      { set: 1, seconds: 30, side: 'left' }, { set: 1, seconds: 28, side: 'right' },
      { set: 2, seconds: 20, side: 'left' },
      { set: 3, seconds: 21, side: 'left' }, { set: 3, seconds: 22, side: 'right' },
    ])
  })

  it('reads the drops of each side', () => {
    expect(sets([{ sides: {
      L: { w: 20, r: 8, done: true, type: 'dropset', drops: [{ w: 15, r: 6 }] }, R: { w: 20, r: 8, done: true },
    } }])).toEqual([
      { set: 1, kg: 20, reps: 8, side: 'left' }, { set: 1, kg: 15, reps: 6, side: 'left', kind: 'drop' },
      { set: 1, kg: 20, reps: 8, side: 'right' },
    ])
  })

  it('sends a rest-pause set as one set with its total', () => {
    expect(sets([{ w: 60, r: 12, done: true, type: 'restpause', clusters: [{ r: 6 }, { r: 4 }, { r: 2 }] }]))
      .toEqual([{ set: 1, kg: 60, reps: 12 }])
  })

  it('ignores drops that a set kept after it became an ordinary one', () => {
    expect(sets([{ w: 60, r: 12, done: true, type: 'straight', drops: [{ w: 40, r: 5 }] }])).toHaveLength(1)
  })

  it('knows a warm-up by its phase, and by the older mark only without one', () => {
    expect(sets([
      { w: 40, r: 5, done: true, phase: 'warmup' }, { w: 40, r: 5, done: true, warmup: true },
      { w: 80, r: 5, done: true, phase: 'work', warmup: true },
    ])?.map(({ kind }) => kind)).toEqual(['warmup', 'warmup', undefined])
  })

  it('leaves out a weight of 0, and keeps a lift that failed', () => {
    expect(sets([{ w: 0, r: 12, done: true }, { w: 100, r: 0, done: true }]))
      .toEqual([{ set: 1, reps: 12 }, { set: 2, kg: 100, reps: 0 }])
  })

  it('reads a set to failure as RIR 0, unless it was rated or is a warm-up', () => {
    expect(sets([
      { r: 5, done: true, failure: true }, { r: 5, done: true, failure: true, rpe: 9.5 },
      { r: 5, done: true, failure: true, rir: 1 }, { r: 5, done: true, failure: true, phase: 'warmup' },
    ])).toEqual([{ set: 1, reps: 5, rir: 0 }, { set: 2, reps: 5, rpe: 9.5 }, { set: 3, reps: 5, rir: 1 }, { set: 4, reps: 5, kind: 'warmup' }])
  })

  it('reads the mark for failure of a set with a left and a right', () => {
    expect(sets([{ failure: true, sides: { L: { w: 16, r: 8, done: true }, R: { w: 16, r: 7, done: true, rir: 2 } } }])?.map(({ rir }) => rir))
      .toEqual([0, 2])
  })

  it('counts a set that holds only metres, and does not send it', () => {
    const { workouts, distanceSets, withoutSets } = sent(profile([workout([
      { id: BENCH, target: { mode: 'distance' }, sets: [{ w: 24, m: 40, r: 0, done: true }] },
    ])]))
    expect({ workouts, distanceSets, withoutSets }).toEqual({ workouts: [], distanceSets: 1, withoutSets: 1 })
  })
})

describe('the exercises', () => {
  it('keeps the name a person gave their own exercise', () => {
    expect(exercise({ id: 'c1', sets: [{ r: 5, done: true }] }, { customEx: [{ id: 'c1', n: 'Garage press' }] }))
      .toMatchObject({ name: 'Garage press', externalId: 'c1' })
  })

  it('takes a second drawing of an exercise for the exercise itself', () => {
    expect(exercise({ id: '0004', sets: [{ r: 5, done: true }] })?.externalId).toBe('5266')
  })

  it('names an unknown exercise by its id and reports it', () => {
    const { workouts, unknownExercises } = sent(profile([workout(
      ['99999', 'constructor'].map((id) => ({ id, sets: [{ r: 5, done: true }] })),
    )]))
    expect(workouts[0]?.exercises.map(({ name }) => name)).toEqual(['99999', 'constructor'])
    expect([...unknownExercises]).toEqual(['99999', 'constructor'])
  })

  it('leaves out cardio, and a workout with nothing else', () => {
    const cardio = { id: 'run', target: { mode: 'cardio' }, sets: [{ min: 30, speed: 10, done: true }] }
    expect(sent(profile([workout([cardio])]))).toMatchObject({ workouts: [], withoutSets: 1 })
    expect(sent(profile([workout([cardio, { id: BENCH, sets: [{ r: 5, done: true }] }])])).workouts[0]?.exercises).toHaveLength(1)
  })

  it('knows a copy of an assistance machine by its equipment and name', () => {
    const copy = { id: 'c1', n: 'Assisted pull-up 2', eq: 'leverage machine' }
    const kgOf = (custom: object) => exercise({ id: 'c1', sets: [{ w: 40, r: 8, done: true }] }, { customEx: [custom] })?.sets[0]?.kg
    expect(kgOf(copy)).toBeUndefined()
    expect(kgOf({ ...copy, assisted: false })).toBe(40)
    expect(kgOf({ ...copy, eq: 'band' })).toBe(40)
  })

  it('puts the help of an assistance machine in the note and not in kg', () => {
    expect(exercise({ target: { assisted: true }, note: 'slow', sets: [{ w: 66, r: 8, done: true }, { w: 0, r: 5, done: true }] }, { unit: 'lb' })).toEqual({
      name: 'barbell bench press', externalId: BENCH, note: 'Assistance machine, kg of help per row: 29.94, -\nslow',
      sets: [{ set: 1, reps: 8 }, { set: 2, reps: 5 }],
    })
  })
})
