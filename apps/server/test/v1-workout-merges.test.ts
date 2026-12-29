import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

const ORIGIN = { origin: 'http://localhost:4235', host: 'localhost:4235' }
const HOUR = 3_600_000

let h: Harness
let token: string
beforeEach(async () => {
  h = await withServer()
  token = await h.signIn()
})
afterEach(async () => { await h.cleanup() })

const record = (id: string, startedAt: string, personId = 'p1') => {
  const { db } = h.app.haelan.instance
  const sourceId = `${personId}-watch`
  db.insert(schema.sources).values({ id: sourceId, personId, kind: 'device', externalId: sourceId, displayName: 'Watch', createdAtMs: 1 })
    .onConflictDoNothing().run()
  const startMs = Date.parse(startedAt)
  db.insert(schema.sessions).values({
    id, personId, sourceId, kind: 'exercise', externalId: id,
    startMs, startOffsetMinutes: 0, endMs: startMs + HOUR, endOffsetMinutes: 0,
    localDate: startedAt.slice(0, 10), attrs: JSON.stringify({ exerciseType: 'RUNNING' }), rawPayloadId: null,
  }).run()
}
const call = (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  h.app.inject({ method, url: `/api/v1/p/${path}`, headers: { ...headers, ...ORIGIN }, ...(payload ? { payload } : {}) })
const listed = async () => ((await call('GET', 'p1/sessions?kind=exercise&from=2026-01-01&to=2026-01-31')).json() as { items: { id: string }[] })
  .items.map((one) => one.id)
const stored = () => h.app.haelan.instance.db.select().from(schema.workoutMerges).all()
const counted = () => h.app.haelan.instance.db.select().from(schema.daily).all()
  .filter((row) => row.source === 'merged' && row.metric === 'workout_count' && row.personId === 'p1')
  .map((row) => [row.localDate, row.value])

describe('the workout merge routes', () => {
  it('offers, merges and undoes, and answers with the days derived again', async () => {
    record('run', '2026-01-10T09:00:00Z')
    record('later', '2026-01-11T09:00:00Z')
    const offered = await call('GET', 'p1/sessions/run/merge-candidates')
    expect(offered.json()).toMatchObject({ items: [{ id: 'later', exerciseType: 'RUNNING', localDate: '2026-01-11' }] })
    expect((await call('GET', 'p1/sessions/run')).json()).toMatchObject({ mergeId: null })

    const made = await call('POST', 'p1/workout-merges', { sessionId: 'run', withSessionId: 'later' })
    expect(made.statusCode).toBe(200)
    const { id } = made.json() as { id: string }
    expect(made.json()).toEqual({ id, affected: { from: '2026-01-10', to: '2026-01-11' }, applied: true })
    expect(await listed()).toEqual(['run'])
    expect(counted()).toEqual([['2026-01-10', 1]])
    expect((await call('GET', 'p1/sessions/later')).json()).toMatchObject({ id: 'run', alternateIds: ['later'], mergeId: id })

    const undone = await call('DELETE', `p1/workout-merges/${id}`)
    expect(undone.json()).toEqual({ id, affected: { from: '2026-01-10', to: '2026-01-11' }, applied: true })
    expect(await listed()).toEqual(['run', 'later'])
    expect(counted()).toEqual([['2026-01-10', 1], ['2026-01-11', 1]])
    expect((await call('DELETE', `p1/workout-merges/${id}`)).statusCode).toBe(404)
  })

  it('refuses a body without two workouts that can be merged', async () => {
    record('run', '2026-01-10T09:00:00Z')
    record('far', '2026-01-20T09:00:00Z')
    for (const [body, status] of [
      [{}, 400], [{ sessionId: 'run' }, 400], [{ sessionId: 'run', withSessionId: 7 }, 400],
      [{ sessionId: 'run', withSessionId: 'run' }, 400], [{ sessionId: 'run', withSessionId: 'far' }, 400],
      [{ sessionId: 'run', withSessionId: 'nothing' }, 404],
    ] as const) expect((await call('POST', 'p1/workout-merges', body)).statusCode, JSON.stringify(body)).toBe(status)
    expect((await call('GET', 'p1/sessions/nothing/merge-candidates')).statusCode).toBe(404)
    expect(stored()).toEqual([])
  })

  it('derives the other day too when the phone corrects a copy that the merge does not name', async () => {
    const { instance } = h.app.haelan
    const upload = async (startTime: string, endTime: string) => {
      const response = await call('POST', 'p1/ingest/exercise', { dataPoints: [{
        name: 'users/me/dataTypes/exercise/dataPoints/copy',
        dataSource: { platform: 'HEALTH_CONNECT', recordingMethod: 'ACTIVELY_MEASURED' },
        exercise: { interval: { startTime, startUtcOffset: '0s', endTime, endUtcOffset: '0s' }, exerciseType: 'RUNNING' },
      }] })
      expect(response.statusCode).toBe(200)
      return response.json() as { affected: unknown }
    }
    record('run', '2026-01-10T23:05:00Z')
    record('earlier', '2026-01-10T12:00:00Z')
    await call('POST', 'p1/workout-merges', { sessionId: 'run', withSessionId: 'earlier' })
    await upload('2026-01-10T23:05:00Z', '2026-01-11T00:05:00Z')
    const copy = instance.db.select().from(schema.sessions).all().find((row) => row.localDate === '2026-01-11')!
    const sourceIds = [copy.sourceId, 'p1-watch']
    instance.sourcePriority.put({ personId: 'p1', metric: 'exercise', sourceIds, nowMs: 1 })

    const { affected } = await upload('2026-01-11T15:00:00Z', '2026-01-11T16:00:00Z')
    expect(affected).toEqual({ from: '2026-01-10', to: '2026-01-11' })
    expect(await listed()).toEqual(['earlier', copy.id])
    expect(counted()).toEqual([['2026-01-10', 1], ['2026-01-11', 1]])
  })

  describe('of another person', () => {
    let theirs: string
    beforeEach(async () => {
      await h.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
      record('mine', '2026-01-10T09:00:00Z')
      record('their run', '2026-01-10T09:00:00Z', 'p2')
      record('their ride', '2026-01-10T12:00:00Z', 'p2')
      record('their walk', '2026-01-10T15:00:00Z', 'p2')
      theirs = h.app.haelan.instance.workoutMerges
        .put({ personId: 'p2', sessionId: 'their run', withSessionId: 'their ride', nowMs: 1 }).id
    })
    const rest = { sessionId: 'their run', withSessionId: 'their walk' }

    it('answers 403 on their path and changes nothing', async () => {
      const before = stored()
      for (const response of [
        await call('GET', `p2/sessions/${encodeURIComponent('their run')}/merge-candidates`),
        await call('POST', 'p2/workout-merges', rest),
        await call('DELETE', `p2/workout-merges/${theirs}`),
      ]) {
        expect(response.statusCode).toBe(403)
        expect(response.json()).toMatchObject({ error: { code: 'not_your_person' } })
      }
      expect(stored()).toEqual(before)
    })

    it('answers 404 for their ids on one\'s own path and changes nothing', async () => {
      const before = stored()
      for (const response of [
        await call('GET', `p1/sessions/${encodeURIComponent('their run')}/merge-candidates`),
        await call('POST', 'p1/workout-merges', rest),
        await call('POST', 'p1/workout-merges', { sessionId: 'mine', withSessionId: 'their walk' }),
        await call('DELETE', `p1/workout-merges/${theirs}`),
      ]) expect(response.statusCode).toBe(404)
      expect(stored()).toEqual(before)
      expect((await call('GET', 'p1/sessions/mine/merge-candidates')).json()).toEqual({ items: [] })
    })
  })

  it.each(['no token', 'a connector token', 'an MCP token'])('are closed to %s', async (which) => {
    record('run', '2026-01-10T09:00:00Z')
    record('later', '2026-01-10T12:00:00Z')
    const { id } = h.app.haelan.instance.workoutMerges.put({ personId: 'p1', sessionId: 'run', withSessionId: 'later', nowMs: 1 })
    record('third', '2026-01-10T15:00:00Z')
    const before = stored()
    const secret = which === 'a connector token' ? h.app.haelan.stores.connectorTokens.create({
      id: randomUUID(), accountId: 'a1', label: 'app', sourceName: 'openGym', days: 30, nowMs: h.clock.nowMs,
    }).secret : which === 'an MCP token' ? h.mintMcpToken().secret : null
    const headers: Record<string, string> = secret === null ? {} : { authorization: `Bearer ${secret}` }
    for (const response of [
      await call('GET', 'p1/sessions/run/merge-candidates', undefined, headers),
      await call('POST', 'p1/workout-merges', { sessionId: 'run', withSessionId: 'third' }, headers),
      await call('DELETE', `p1/workout-merges/${id}`, undefined, headers),
    ]) expect(response.statusCode).toBe(401)
    expect(stored()).toEqual(before)
  })
})
