import { describe, expect, it } from 'vitest'
import { dataTypeById } from '../src/api/catalogue.ts'
import { readEnvelope } from '../src/api/envelope.ts'
import {
  CONNECTOR_DATA_TYPE, connectorBody, connectorDataSource, connectorExternalId,
} from '../src/api/connectorWorkout.ts'
import type { ConnectorWorkout } from '../src/api/connectorWorkout.ts'
import { ConfigError } from '../src/errors.ts'
import { mapSessions } from '../src/api/mapSessions.ts'
import { workoutDetail, workoutSummary } from '../src/api/workoutSummary.ts'
import { body as googleBody } from '../src/testing/payloads.ts'

const kettlebell: ConnectorWorkout = {
  id: 'w_1729967000000',
  startedAt: '2026-12-28T18:30:00+01:00',
  endedAt: '2026-12-28T19:15:00+01:00',
  type: 'STRENGTH_TRAINING',
  title: 'Kettlebell',
  exercises: [{
    name: 'kettlebell swing',
    externalId: '0549',
    sets: [
      { set: 1, kg: 24, reps: 15 },
      { set: 2, kg: 24, seconds: 40 },
      { set: 3, kg: 16, reps: 8, side: 'left' },
      { set: 3, kg: 16, reps: 7, side: 'right' },
    ],
  }],
}

const mapBody = (body: string, resolveSource: (dataSource: unknown) => string = () => 's1') => mapSessions({
  dataType: dataTypeById(CONNECTOR_DATA_TYPE)!, personId: 'p1', resolveSource, rawPayloadId: 'r1', body,
})
const map = (workout: ConnectorWorkout) => mapBody(connectorBody('openGym', workout))
const attrsOf = (workout: ConnectorWorkout) => JSON.parse(map(workout).sessions[0]!.attrs) as Record<string, unknown>

describe('the archived body of a connected app\'s workout', () => {
  it('names the source in lower case in the id, and is the envelope every other body is', () => {
    expect(connectorExternalId(' OpenGym ', 'W_1')).toBe('connector:opengym:W_1')
    const body = connectorBody('openGym', kettlebell)
    expect(JSON.parse(body)).toEqual({
      dataSource: { platform: 'CONNECTOR', application: { packageName: 'openGym' } },
      dataPoints: [{ name: 'connector:opengym:w_1729967000000', connectorWorkout: kettlebell }],
    })
    expect(readEnvelope(body, 'dataPoints')).toMatchObject({ readable: true, points: [{}] })
  })
})

describe('the id of a connected app\'s workout', () => {
  it('is never shared by two apps, since only the workout id may hold a colon', () => {
    expect(connectorExternalId('a', 'b:c')).toBe('connector:a:b:c')
    for (const name of ['a:b', ':', '', '  ']) {
      expect(() => connectorExternalId(name, 'c'), JSON.stringify(name)).toThrow(ConfigError)
    }
  })
})

describe('mapping a connected app\'s workout', () => {
  it('makes one exercise session with its sets in the order they were done', () => {
    const { sessions, segments, routes, sets } = map(kettlebell)
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({
      personId: 'p1', sourceId: 's1', rawPayloadId: 'r1',
      kind: 'exercise', externalId: 'connector:opengym:w_1729967000000', localDate: '2026-12-28',
      startMs: Date.parse('2026-12-28T17:30:00Z'), startOffsetMinutes: 60,
      endMs: Date.parse('2026-12-28T18:15:00Z'), endOffsetMinutes: 60,
    })
    expect(workoutSummary(JSON.parse(sessions[0]!.attrs)).exerciseType).toBe('STRENGTH_TRAINING')
    expect(workoutDetail(JSON.parse(sessions[0]!.attrs)).displayName).toBe('Kettlebell')
    expect(sets.map((s) => [s.ordinal, s.setNumber, s.side, s.kg, s.reps, s.seconds])).toEqual([
      [0, 1, null, 24, 15, null], [1, 2, null, 24, null, 40], [2, 3, 'left', 16, 8, null], [3, 3, 'right', 16, 7, null],
    ])
    expect(new Set(sets.map((s) => s.sessionId))).toEqual(new Set([sessions[0]!.id]))
    expect([segments, routes]).toEqual([[], []])
  })

  it('reads the source from the envelope', () => {
    const seen: unknown[] = []
    mapBody(connectorBody('openGym', kettlebell), (dataSource) => { seen.push(dataSource); return 's1' })
    expect(seen).toEqual([connectorDataSource('openGym')])
  })

  it('gives a workout sent again the same session id, and another source or workout another one', () => {
    const idOf = (body: string, sourceId = 's1') => mapBody(body, () => sourceId).sessions[0]!.id
    const first = idOf(connectorBody('openGym', kettlebell))
    expect(idOf(connectorBody('openGym', { ...kettlebell, title: 'Corrected' }))).toBe(first)
    expect(idOf(connectorBody('openGym', kettlebell), 's2')).not.toBe(first)
    expect(idOf(connectorBody('openGym', { ...kettlebell, id: 'w_2' }))).not.toBe(first)
  })

  it('files a workout past midnight under the local day it ended on', () => {
    const late = { ...kettlebell, startedAt: '2026-12-28T23:30:00+01:00', endedAt: '2026-12-29T00:10:00+01:00' }
    expect(map(late).sessions[0]!.localDate).toBe('2026-12-29')
  })

  it.each([
    ['Z', 0], ['-03:30', -210], ['+05:45', 345],
  ])('reads the offset %s', (offset, minutes) => {
    const { sessions } = map({ ...kettlebell, startedAt: `2026-12-28T18:30:00${offset}`, endedAt: `2026-12-28T19:15:00${offset}` })
    expect(sessions[0]).toMatchObject({ startOffsetMinutes: minutes, endOffsetMinutes: minutes })
  })

  it('has no sets for a workout without exercises', () => {
    const { exercises: _, ...bare } = kettlebell
    const { sessions, sets } = map(bare)
    expect(sessions).toHaveLength(1)
    expect(sets).toEqual([])
  })

  it('leaves the type and the title unknown when the app sent none', () => {
    const { type: _type, title: _title, ...bare } = kettlebell
    expect(attrsOf(bare)).toMatchObject({ exerciseType: null, displayName: null })
  })

  it('stores what a set and its exercise say, and null for what they leave out', () => {
    const { sets } = map({
      ...kettlebell,
      exercises: [
        {
          name: 'squat', externalId: '1', muscles: ['quads', 'glutes'], note: 'belt on',
          sets: [{ set: 1, kg: 0, reps: 5, seconds: 30, side: 'left', kind: 'warmup', rpe: 7.5, rir: 2 }],
        },
        { name: 'plank', sets: [{ set: 1, seconds: 60 }] },
      ],
    })
    const [{ sessionId: _, ...squat }, { sessionId: __, ...plank }] = sets as [typeof sets[0], typeof sets[0]]
    expect(squat).toEqual({
      ordinal: 0, exerciseOrdinal: 0, exerciseName: 'squat', exerciseExternalId: '1',
      muscles: '["quads","glutes"]', exerciseNote: 'belt on', setNumber: 1,
      side: 'left', kind: 'warmup', kg: 0, reps: 5, seconds: 30, rpe: 7.5, rir: 2,
    })
    expect(plank).toEqual({
      ordinal: 1, exerciseOrdinal: 1, exerciseName: 'plank', exerciseExternalId: null,
      muscles: null, exerciseNote: null, setNumber: 1,
      side: null, kind: null, kg: null, reps: null, seconds: 60, rpe: null, rir: null,
    })
  })

  it('keeps apart one exercise done twice', () => {
    const swing = { name: 'swing', sets: [{ set: 1, reps: 10 }] }
    const { sets } = map({ ...kettlebell, exercises: [swing, { name: 'press', sets: [{ set: 1, reps: 5 }] }, swing] })
    expect(sets.map((s) => [s.ordinal, s.exerciseOrdinal, s.exerciseName])).toEqual([
      [0, 0, 'swing'], [1, 1, 'press'], [2, 2, 'swing'],
    ])
  })

  it('stores the same attributes as an exercise from Google', () => {
    const google = mapSessions({
      dataType: dataTypeById('exercise')!, personId: 'p1', resolveSource: () => 's1', rawPayloadId: 'r1',
      body: googleBody([{ exercise: { interval: { startTime: '2026-12-28T17:30:00Z', endTime: '2026-12-28T18:15:00Z' } } }]),
    })
    expect(google.sets).toEqual([])
    expect(Object.keys(attrsOf(kettlebell))).toEqual(Object.keys(JSON.parse(google.sessions[0]!.attrs)))
  })

  it('takes the last of two copies of one workout in a body, sets included', () => {
    const { dataPoints: [first], ...envelope } = JSON.parse(connectorBody('openGym', kettlebell))
    const second = { ...first, connectorWorkout: { ...kettlebell, exercises: [{ name: 'press', sets: [{ set: 1, reps: 3 }] }] } }
    const { sessions, sets } = mapBody(JSON.stringify({ ...envelope, dataPoints: [first, second] }))
    expect(sessions).toHaveLength(1)
    expect(sets.map((s) => [s.ordinal, s.exerciseName])).toEqual([[0, 'press']])
  })

  it.each(['not json', 'null', '42', '{}', '{"dataPoints":7}', '{"dataPoints":[null,{"name":"a:b"}]}'])(
    'makes nothing of %s, and does not throw', (body) => {
      expect(mapBody(body)).toEqual({ sessions: [], segments: [], routes: [], sets: [] })
    })

  it('makes nothing of a workout without a readable start and end, and registers no source for it', () => {
    const resolve = () => { throw new Error('resolved a source for a workout with no row') }
    for (const broken of [{ startedAt: '2026-12-28T18:30:00' }, { endedAt: 'later' }]) {
      const mapped = mapBody(connectorBody('openGym', { ...kettlebell, ...broken }), resolve)
      expect(mapped.sessions).toEqual([])
    }
  })
})
