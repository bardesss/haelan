import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { MERGED_SOURCE, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The harness clock is 2026-02-02T02:40:00Z.
const DATE = '2026-02-01'
type Body = Record<string, unknown>

let h: Harness
let secret: string
let rebuilding: boolean

beforeEach(async () => {
  rebuilding = false
  h = await withServer({ rebuildInFlight: () => rebuilding })
  await h.connectPerson()
  secret = mint('a1')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await h.cleanup()
})

const mint = (accountId: string, sourceName = 'openGym') => h.app.haelan.stores.connectorTokens.create({
  id: randomUUID(), accountId, label: 'the home server', sourceName, days: 90, nowMs: h.clock.nowMs,
}).secret

const send = (body: unknown, token = secret) => h.app.inject({
  method: 'POST', url: '/api/connect/v1/workouts', headers: { authorization: `Bearer ${token}` }, payload: body as object,
})
const remove = (id: string, token = secret) => h.app.inject({
  method: 'DELETE', url: `/api/connect/v1/workouts/${id}`, headers: { authorization: `Bearer ${token}` },
})
const set = (over: Body = {}): Body => ({ set: 1, kg: 24, reps: 15, ...over })
const withSet = (over: Body): Body => workout({ exercises: [{ name: 'swing', sets: [set(over)] }] })
const withExercise = (over: Body): Body => workout({ exercises: [{ name: 'swing', sets: [set()], ...over }] })
const workout = (over: Body = {}): Body => ({
  id: 'w_1', startedAt: `${DATE}T18:30:00+01:00`, endedAt: `${DATE}T19:15:00+01:00`, type: 'STRENGTH_TRAINING',
  exercises: [{ name: 'kettlebell swing', sets: [set()] }], ...over,
})
const without = (body: Body, key: string): Body => Object.fromEntries(Object.entries(body).filter(([name]) => name !== key))

const db = () => h.app.haelan.instance.db
const sessions = (personId = 'p1') => db().select().from(schema.sessions).where(eq(schema.sessions.personId, personId)).all()
const sets = () => db().select().from(schema.sessionSets).all()
const count = (personId: string, localDate: string) => db().select().from(schema.daily).where(and(
  eq(schema.daily.personId, personId), eq(schema.daily.localDate, localDate),
  eq(schema.daily.metric, 'workout_count'), eq(schema.daily.source, MERGED_SOURCE),
)).get()?.value ?? null
const nothingStored = () => {
  expect(sessions()).toEqual([])
  expect(sets()).toEqual([])
  expect(db().select().from(schema.rawPayloads).all()).toEqual([])
  expect(db().select().from(schema.sources).all()).toEqual([])
  expect(db().select().from(schema.deriveQueue).all()).toEqual([])
}

describe('POST /api/connect/v1/workouts', () => {
  it('stores a workout for the person of the token', async () => {
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    const response = await send({ workouts: [workout()] })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ received: 1, changed: 1 })
    expect(sessions()).toMatchObject([{ externalId: 'connector:opengym:w_1', kind: 'exercise', localDate: DATE }])
    expect(sessions('p2')).toEqual([])

    await send({ workouts: [workout()] }, mint(wilma.accountId))
    expect(sessions('p2')).toHaveLength(1)
    expect(sessions()).toHaveLength(1)
  })

  it('stores every field as it was sent, and what is absent as not known', async () => {
    const startedAt = `${DATE}T18:30:00.250+01:00`
    const response = await send({ workouts: [workout({
      startedAt, title: 'Kettlebell',
      exercises: [{
        name: 'press', externalId: '0549', muscles: ['shoulders'], note: 'slow',
        sets: [
          { set: 1, kg: 0, reps: 0, side: 'left', kind: 'warmup', rpe: 0, rir: 0 },
          { set: 1000, seconds: 0.5, side: 'right', kind: 'drop' },
        ],
      }],
    })] })
    expect(response.statusCode).toBe(200)
    expect(sessions()).toMatchObject([{ startMs: Date.parse(startedAt), startOffsetMinutes: 60 }])
    expect(sets()).toMatchObject([
      {
        exerciseName: 'press', exerciseExternalId: '0549', muscles: '["shoulders"]', exerciseNote: 'slow',
        setNumber: 1, kg: 0, reps: 0, seconds: null, side: 'left', kind: 'warmup', rpe: 0, rir: 0,
      },
      { setNumber: 1000, kg: null, reps: null, seconds: 0.5, side: 'right', kind: 'drop', rpe: null, rir: null },
    ])
  })

  it('takes a workout with only an id and its times', async () => {
    const bare = { id: 'w_1', startedAt: `${DATE}T18:30:00+01:00`, endedAt: `${DATE}T19:15:00+01:00` }
    expect((await send({ workouts: [bare] })).json()).toEqual({ received: 1, changed: 1 })
  })

  it('counts the workout on its day in the same request, and again on both days of a moved one', async () => {
    await send({ workouts: [workout()] })
    expect(count('p1', DATE)).toBe(1)
    const moved = workout({ startedAt: '2026-01-20T18:30:00+01:00', endedAt: '2026-01-20T19:15:00+01:00' })
    expect((await send({ workouts: [moved] })).json()).toEqual({ received: 1, changed: 1 })
    expect(count('p1', DATE)).toBeNull()
    expect(count('p1', '2026-01-20')).toBe(1)
  })

  it('answers changed 0 when the same request comes again', async () => {
    const body = { workouts: [workout(), workout({ id: 'w_2' })] }
    expect((await send(body)).json()).toEqual({ received: 2, changed: 2 })
    const archived = db().select().from(schema.rawPayloads).all().length
    h.clock.nowMs += 5_000
    expect((await send(body)).json()).toEqual({ received: 2, changed: 0 })
    expect(db().select().from(schema.rawPayloads).all()).toHaveLength(archived)
  })

  it('stores nothing of a batch with one wrong workout', async () => {
    const response = await send({ workouts: [workout(), withSet({ reps: 1.5 })] })
    expect(response.statusCode).toBe(400)
    nothingStored()
  })

  it('names the workout and the field', async () => {
    const wrong = workout({ id: 'w_2', exercises: [{ name: 'swing', sets: [set(), set(), set({ reps: 'ten' })] }] })
    const response = await send({ workouts: [workout(), wrong] })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: {
      kind: 'config', code: 'config',
      message: 'workouts[1] (w_2): exercises[0].sets[2].reps must be a whole number from 0 to 10000',
    } })
  })

  it('stores the workouts after a request of which the last step failed', async () => {
    // The source is made in that transaction, and its id must not outlive it.
    const queue = vi.spyOn(h.app.haelan.instance.deriveQueue, 'markDirty').mockImplementationOnce(() => { throw new Error('the disk is full') })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await send({ workouts: [workout()] })).statusCode).toBe(500)
    expect(JSON.stringify(logged.mock.calls)).not.toContain(secret)
    expect(queue).toHaveBeenCalledOnce()
    nothingStored()
    expect((await send({ workouts: [workout()] })).json()).toEqual({ received: 1, changed: 1 })
    expect(sessions()).toHaveLength(1)
  })

  it('takes a body of several megabytes, and refuses one over eight', async () => {
    const padded = (bytes: number) => {
      const json = JSON.stringify({ workouts: [workout()] })
      return h.app.inject({
        method: 'POST', url: '/api/connect/v1/workouts',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        payload: json + ' '.repeat(bytes - json.length),
      })
    }
    expect((await padded(8 * 1024 * 1024)).statusCode).toBe(200)
    const refused = await padded(8 * 1024 * 1024 + 1)
    expect(refused.statusCode).toBe(413)
    expect(refused.json()).toMatchObject({ error: { kind: 'config', code: 'payload_too_large' } })
  })
})

describe('during a rebuild', () => {
  it('answers 503 and stores nothing', async () => {
    rebuilding = true
    const response = await send({ workouts: [workout()] })
    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({ error: { kind: 'transient' } })
    nothingStored()
    // Waiting for the rebuild's write lock would hold up every other request.
    expect(h.app.haelan.stores.connectorTokens.listForAccount('a1')).toMatchObject([{ lastUsedAtMs: null }])
  })

  it('answers 503 and deletes nothing', async () => {
    await send({ workouts: [workout()] })
    rebuilding = true
    expect((await remove('w_1')).statusCode).toBe(503)
    expect(sessions()).toHaveLength(1)
  })
})

describe('what is refused', () => {
  const LONG = 'x'.repeat(5_000)
  it.each<[string, Body, string[]]>([
    ['a set with only kg', workout({ exercises: [{ name: 'swing', sets: [{ set: 1, kg: 24 }] }] }), ['exercises[0].sets[0] needs reps, seconds or both']],
    ['weight instead of kg', withSet({ weight: 24 }), ['exercises[0].sets[0].weight']],
    ['an unknown field of an exercise', withExercise({ reps: 5 }), ['exercises[0].reps']],
    ['an unknown field of a workout', workout({ notes: 'x' }), ['notes']],
    ['a very long unknown field', workout({ [LONG]: 1 }), ['x'.repeat(40)]],
    ['a start ending in Z', workout({ startedAt: `${DATE}T17:30:00Z` }), ['startedAt', '+01:00', 'not Z']],
    ['an end ending in Z', workout({ endedAt: `${DATE}T18:15:00Z` }), ['endedAt', '+01:00']],
    ['a start without an offset', workout({ startedAt: `${DATE}T18:30:00` }), ['startedAt', '+01:00']],
    ['a start without seconds', workout({ startedAt: `${DATE}T18:30+01:00` }), ['startedAt', 'with seconds', '18:30:00+01:00']],
    ['a day that does not exist', workout({ startedAt: '2026-02-30T18:30:00+01:00' }), ['startedAt has a date that does not exist']],
    ['a month that does not exist', workout({ endedAt: '2026-13-01T18:30:00+01:00' }), ['endedAt has a date that does not exist']],
    ['an hour that does not exist', workout({ startedAt: `${DATE}T24:30:00+01:00` }), ['startedAt has a time or offset that does not exist']],
    ['an offset of 75 minutes', workout({ startedAt: `${DATE}T18:30:00+00:75` }), ['startedAt has a time or offset that does not exist']],
    ['no start', without(workout(), 'startedAt'), ['startedAt is missing']],
    ['an end before the start', workout({ endedAt: `${DATE}T18:29:59+01:00` }), ['endedAt must be after startedAt']],
    ['an end at the start', workout({ endedAt: `${DATE}T18:30:00+01:00` }), ['endedAt must be after startedAt']],
    ['a span of 25 hours', workout({ startedAt: '2026-01-30T18:30:00+01:00', endedAt: '2026-01-31T19:30:00+01:00' }), ['endedAt', '24 hours']],
    ['a start two days ahead', workout({ startedAt: '2026-02-04T03:40:00+01:00', endedAt: '2026-02-04T04:40:00+01:00' }), ['startedAt', 'ahead']],
    ['an offset past -12:00', workout({ startedAt: `${DATE}T06:30:00-12:01` }), ['startedAt', '-12:00 to +14:00']],
    ['an offset past +14:00', workout({ endedAt: '2026-02-02T09:15:00+15:00' }), ['endedAt', '-12:00 to +14:00']],
    ['a start before 1980', workout({ startedAt: '1979-12-31T23:59:59+01:00', endedAt: '1980-01-01T00:30:00+01:00' }), ['startedAt', '1980-01-01']],
    ['an unknown type', workout({ type: 'KETTLEBELL' }), ['type', 'STRENGTH_TRAINING', 'YOGA']],
    ['no id', without(workout(), 'id'), ['id is missing']],
    ['an id with a slash', workout({ id: 'a/b' }), ['id must be']],
    ['an empty id', workout({ id: '' }), ['id must be']],
    ['an id of 101 characters', workout({ id: 'a'.repeat(101) }), ['id must be']],
    ['a very long id', workout({ id: LONG }), ['id must be']],
    ['an id that is a number', workout({ id: 5 }), ['id must be']],
    ['an exercise without a name', workout({ exercises: [{ sets: [set()] }] }), ['exercises[0].name is missing']],
    ['a name of spaces', withExercise({ name: '   ' }), ['exercises[0].name must be']],
    ['a name of 201 characters', withExercise({ name: 'x'.repeat(201) }), ['exercises[0].name must be']],
    ['a title of 201 characters', workout({ title: 'x'.repeat(201) }), ['title must be']],
    ['an external id of 201 characters', withExercise({ externalId: 'x'.repeat(201) }), ['exercises[0].externalId must be']],
    ['a note of 2001 characters', withExercise({ note: 'x'.repeat(2_001) }), ['exercises[0].note must be']],
    ['a name with a NUL character', withExercise({ name: 'swi\0ng' }), ['exercises[0].name', 'NUL']],
    ['a NUL character at the end of a title', workout({ title: 'Kettlebell\0' }), ['title', 'NUL']],
    ['half an emoji in a note', withExercise({ note: 'heavy \ud83d' }), ['exercises[0].note', 'half a character']],
    ['the other half in a muscle', withExercise({ muscles: ['\udcaaglutes'] }), ['exercises[0].muscles[0]', 'half a character']],
    ['a NUL character in an external id', withExercise({ externalId: '05\x0049' }), ['exercises[0].externalId', 'NUL']],
    ['21 muscles', withExercise({ muscles: Array(21).fill('glutes') }), ['exercises[0].muscles']],
    ['a muscle that is no text', withExercise({ muscles: ['glutes', 5] }), ['exercises[0].muscles[1]']],
    ['a muscle of spaces', withExercise({ muscles: [' '] }), ['exercises[0].muscles[0]']],
    ['a muscle of 51 characters', withExercise({ muscles: ['x'.repeat(51)] }), ['exercises[0].muscles[0]']],
    ['an exercise without sets', withExercise({ sets: [] }), ['exercises[0].sets']],
    ['101 sets', withExercise({ sets: Array(101).fill(set()) }), ['exercises[0].sets', '100']],
    ['101 exercises', workout({ exercises: Array(101).fill({ name: 'swing', sets: [set()] }) }), ['exercises', '100']],
    ['null for a figure that is not known', withSet({ kg: null }), ['exercises[0].sets[0].kg', 'leave']],
    ['a figure as text', withSet({ kg: '24' }), ['exercises[0].sets[0].kg']],
    ['more than 2000 kg', withSet({ kg: 2_000.5 }), ['exercises[0].sets[0].kg', '2000']],
    ['less than 0 kg', withSet({ kg: -1 }), ['exercises[0].sets[0].kg']],
    ['half a rep', withSet({ reps: 7.5 }), ['exercises[0].sets[0].reps', 'whole']],
    ['10001 reps', withSet({ reps: 10_001 }), ['exercises[0].sets[0].reps']],
    ['0 seconds', withSet({ seconds: 0 }), ['exercises[0].sets[0].seconds', 'above 0']],
    ['more seconds than a day', withSet({ seconds: 86_401 }), ['exercises[0].sets[0].seconds']],
    ['an rpe of 11', withSet({ rpe: 11 }), ['exercises[0].sets[0].rpe']],
    ['an rir of 21', withSet({ rir: 21 }), ['exercises[0].sets[0].rir']],
    ['set 0', withSet({ set: 0 }), ['exercises[0].sets[0].set']],
    ['set 1001', withSet({ set: 1_001 }), ['exercises[0].sets[0].set']],
    ['a set without a number', workout({ exercises: [{ name: 'swing', sets: [{ reps: 5 }] }] }), ['exercises[0].sets[0].set is missing']],
    ['an unknown side', withSet({ side: 'both' }), ['exercises[0].sets[0].side', 'left', 'right']],
    ['an unknown kind', withSet({ kind: 'work' }), ['exercises[0].sets[0].kind', 'warmup', 'drop']],
  ])('%s', async (_what, wrong, says) => {
    const response = await send({ workouts: [wrong] })
    expect(response.statusCode).toBe(400)
    const { error } = response.json<{ error: { kind: string, message: string } }>()
    expect(error.kind).toBe('config')
    expect(error.message).toMatch(/^workouts\[0\]/)
    for (const words of says) expect(error.message).toContain(words)
    expect(error.message).not.toContain('x'.repeat(41))
    expect(error.message).not.toContain(secret)
    nothingStored()
  })

  it('one id twice in the request', async () => {
    const response = await send({ workouts: [workout(), workout({ id: 'w_2' }), workout({ title: 'again' })] })
    expect(response.statusCode).toBe(400)
    expect(response.json<{ error: { message: string } }>().error.message)
      .toBe('workouts[2] (w_1): id is already used by workouts[0] of this request')
    nothingStored()
  })

  it('201 workouts, and takes 200', async () => {
    const many = Array.from({ length: 201 }, (_, at) => ({ ...without(workout(), 'exercises'), id: `w_${at}` }))
    const refused = await send({ workouts: many })
    expect(refused.statusCode).toBe(400)
    expect(refused.json<{ error: { message: string } }>().error.message).toContain('at most 200')
    nothingStored()
    expect((await send({ workouts: many.slice(1) })).json()).toEqual({ received: 200, changed: 200 })
  })

  it.each([
    ['a list instead of an object', [workout()]], ['no workouts', {}], ['workouts that are no list', { workouts: workout() }],
    ['an unknown field beside them', { workouts: [workout()], person: 'p2' }], ['a workout that is no object', { workouts: ['w_1'] }],
  ])('%s', async (_what, body) => {
    const response = await send(body)
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { kind: 'config' } })
    nothingStored()
  })

  it('takes the edges of what is allowed', async () => {
    const response = await send({ workouts: [
      withSet({ kg: 2_000, reps: 10_000, seconds: 86_400, rpe: 10, rir: 20, set: 1_000 }),
      // Exactly 24 hours long, and from another offset.
      workout({ id: 'A.b_c:d-9', startedAt: '2026-01-30T18:30:00+01:00', endedAt: '2026-01-31T17:30:00+00:00' }),
      // Exactly 24 hours ahead.
      workout({ id: 'a'.repeat(100), startedAt: '2026-02-03T03:40:00+01:00', endedAt: '2026-02-03T04:40:00+01:00' }),
      // The outermost offsets there are, and the first day that is taken.
      workout({ id: 'w_west', startedAt: `${DATE}T06:30:00-12:00`, endedAt: `${DATE}T07:30:00-12:00` }),
      workout({ id: 'w_east', startedAt: '1980-01-01T00:00:00+14:00', endedAt: '1980-01-01T01:00:00+14:00' }),
      workout({ id: 'w_emoji', title: 'Heavy \u{1f4aa}\nday' }),
      workout({ id: 'w_4', exercises: [{ name: 'x'.repeat(200), note: 'x'.repeat(2_000), muscles: Array(20).fill('x'.repeat(50)), sets: Array(100).fill(set()) }] }),
    ] })
    expect(response.json()).toEqual({ received: 7, changed: 7 })
  })
})

describe('DELETE /api/connect/v1/workouts/:id', () => {
  it('deletes, and answers deleted false the second time', async () => {
    await send({ workouts: [workout()] })
    const first = await remove('w_1')
    expect(first.statusCode).toBe(200)
    expect(first.json()).toEqual({ deleted: true })
    expect(sessions()).toEqual([])
    expect(sets()).toEqual([])
    expect(count('p1', DATE)).toBeNull()

    const second = await remove('w_1')
    expect(second.statusCode).toBe(200)
    expect(second.json()).toEqual({ deleted: false })
  })

  it('brings a deleted workout back when it is sent again', async () => {
    await send({ workouts: [workout()] })
    await remove('w_1')
    expect((await send({ workouts: [workout()] })).json()).toEqual({ received: 1, changed: 1 })
    expect(count('p1', DATE)).toBe(1)
  })

  it('leaves the same id of another app and of another member alone', async () => {
    const wilma = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    await send({ workouts: [workout()] })
    for (const other of [mint('a1', 'another app'), mint(wilma.accountId)]) {
      expect((await remove('w_1', other)).json()).toEqual({ deleted: false })
    }
    expect(sessions()).toHaveLength(1)
  })

  it.each(['a%2Fb', 'a%20b'])('refuses the id %s', async (id) => {
    const response = await remove(id)
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { kind: 'config', message: expect.stringContaining('id must be') } })
  })
})
