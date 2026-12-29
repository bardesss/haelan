import { afterEach, describe, expect, it } from 'vitest'
import { samplePoint } from '@haelan/core'
import { rebuildIfNeeded } from '../src/rebuild.ts'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

const DATE = '2026-12-28'
const ORIGIN = { origin: 'http://localhost:4235', host: 'localhost:4235' }
const WATCH = { platform: 'FITBIT', device: { displayName: 'Pixel Watch' }, recordingMethod: 'ACTIVELY_MEASURED' }

/** A workout as Google and the phone both write it, in the time of Amsterdam. */
const recorded = (name: string, dataSource: unknown, from: string, to: string, more: Record<string, unknown> = {}) => ({
  name, dataSource, exercise: {
    interval: {
      startTime: new Date(`${DATE}T${from}+01:00`).toISOString(), startUtcOffset: '3600s',
      endTime: new Date(`${DATE}T${to}+01:00`).toISOString(), endUtcOffset: '3600s',
    },
    ...more,
  },
})

/** What the watch has at Google: a workout it could not name, and the heart rate during it. */
const AT_GOOGLE = {
  exercise: [recorded('users/me/dataTypes/exercise/dataPoints/watch-1', WATCH, '18:33:00', '19:12:00', {
    exerciseType: 'WORKOUT', metricsSummary: { averageHeartRateBeatsPerMinute: '131' },
  })],
  'heart-rate': [['17:40', '120'], ['17:50', '140']].map(([time, value]) => samplePoint({
    payloadKey: 'heartRate', valuePath: 'beatsPerMinute', value: value!,
    physicalTime: `${DATE}T${time}:00Z`, utcOffset: '3600s', dataSource: WATCH,
  })),
}

const PHONE = { platform: 'HEALTH_CONNECT', application: { packageName: 'org.opengym' } }

/** What the app sends: a set by reps, one by time, and a left and a right. */
const KETTLEBELL = {
  id: 'w_1729967000000', startedAt: `${DATE}T18:30:00+01:00`, endedAt: `${DATE}T19:15:00+01:00`,
  type: 'STRENGTH_TRAINING', title: 'Kettlebell',
  exercises: [{
    name: 'kettlebell swing', externalId: '0549',
    sets: [
      { set: 1, kg: 24, reps: 15 },
      { set: 2, kg: 24, seconds: 40 },
      { set: 3, kg: 16, reps: 8, side: 'left' },
      { set: 3, kg: 16, reps: 7, side: 'right' },
    ],
  }],
}

let h: Harness
afterEach(async () => { await h.cleanup() })

describe('a workout of a connected app, from its request to what the coach is answered', () => {
  it('is one workout with the copies of the watch and the phone, also after a rebuild', async () => {
    h = await withServer({ google: 'ok', googlePoints: AT_GOOGLE, dataTypes: ['exercise', 'heart-rate'] })
    h.clock.nowMs = Date.parse(`${DATE}T21:00:00+01:00`)
    const session = await h.signIn()
    const request = async (method: 'GET' | 'POST', url: string, token: string, payload?: object) => {
      const response = await h.app.inject({
        method, url, payload,
        headers: { ...ORIGIN, authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
      })
      expect(response.statusCode, `${method} ${url}: ${response.body}`).toBeLessThan(300)
      return response.json()
    }
    const forApp = await request('POST', '/api/profile/connector-tokens', session, { label: 'the home server', sourceName: 'openGym' })
    const forCoach = await request('POST', '/api/profile/mcp-tokens', session, { label: 'the coach' })
    const ask = async (name: string, args: object) => {
      const { result } = await request('POST', '/mcp', forCoach.secret, {
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
      })
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
      return result.structuredContent
    }
    const period = { from: DATE, to: DATE }

    await request('POST', '/api/sync/run', session)
    await h.app.haelan.runner.settle()
    await request('POST', '/api/v1/p/p1/ingest/exercise', session, {
      dataSource: PHONE, dataPoints: [recorded('hc-1', PHONE, '18:31:00', '19:14:00', { exerciseType: 'STRENGTH_TRAINING' })],
    })
    expect(await request('POST', '/api/connect/v1/workouts', forApp.secret, { workouts: [KETTLEBELL] }))
      .toEqual({ received: 1, changed: 1 })

    const askAll = async () => {
      const list = await ask('get_workouts', { kind: 'exercise', ...period })
      return {
        list,
        workout: await ask('get_workout', { sessionId: list.workouts[0].sessionId }),
        history: await ask('get_exercise_history', { exercise: 'swing', ...period }),
      }
    }
    const { list, workout, history } = await askAll()

    expect(list.total).toBe(1)
    // The watch says when it was, and the others what it was.
    expect(list.workouts).toMatchObject([{
      exerciseType: 'STRENGTH_TRAINING', startMs: Date.parse(`${DATE}T18:33:00+01:00`), endMs: Date.parse(`${DATE}T19:12:00+01:00`),
    }])
    expect(list.workouts[0].sources.map((source: { name: { untrustedText: string } }) => source.name.untrustedText))
      .toEqual(['Pixel Watch', 'org.opengym', 'openGym'])

    expect(workout).toMatchObject({
      averageHeartRateBpm: 131,
      trace: [{ metric: 'heart_rate', traceSource: 'pinnedSource', summary: { n: 2, mean: 130 } }],
      setsFrom: { name: { untrustedText: 'openGym' } },
    })
    expect(workout.exercises).toHaveLength(1)
    expect(workout.exercises[0].name.untrustedText).toBe('kettlebell swing')
    expect(workout.exercises[0].sets).toEqual(KETTLEBELL.exercises[0]!.sets)

    expect(history.matches).toHaveLength(1)
    expect(history.best).toEqual({ sessionId: workout.sessionId, localDate: DATE, set: { set: 1, kg: 24, reps: 15 } })
    expect(history.history).toMatchObject([{ best: { set: 1, kg: 24, reps: 15 } }])

    const { instance, stores } = h.app.haelan
    stores.people.stampBuiltVersions({ id: 'p1', mappingVersion: 0, derivationVersion: 0 })
    const rebuilt = await rebuildIfNeeded({ instance, nowMs: () => h.clock.nowMs, log: () => {} })
    expect(rebuilt).toMatchObject({ failures: [], people: [{ personId: 'p1', sessions: 3, droppedPages: 0 }] })
    expect(await askAll()).toEqual({ list, workout, history })
  })
})
