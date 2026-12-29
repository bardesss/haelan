import { describe, expect, it } from 'vitest'
import { mapSessions } from '../src/api/mapSessions.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import { sleepPoint, body } from '../src/testing/payloads.ts'

const ctx = { personId: 'p1', resolveSource: () => 's1', rawPayloadId: 'r1' }
const sleep = dataTypeById('sleep')!
const exercise = dataTypeById('exercise')!

const aNight = sleepPoint({
  startTime: '2026-08-17T21:30:00Z',
  endTime: '2026-08-18T05:15:00Z',
  stages: [
    { type: 'LIGHT', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-17T23:00:00Z' },
    { type: 'DEEP', startTime: '2026-08-17T23:00:00Z', endTime: '2026-08-18T00:30:00Z' },
    { type: 'REM', startTime: '2026-08-18T00:30:00Z', endTime: '2026-08-18T02:00:00Z' },
    { type: 'AWAKE', startTime: '2026-08-18T02:00:00Z', endTime: '2026-08-18T02:05:00Z' },
    { type: 'LIGHT', startTime: '2026-08-18T02:05:00Z', endTime: '2026-08-18T05:15:00Z' },
  ],
})

// sleepPoint applies one offset to both ends, so the shortAwakenings array and the asymmetric
// DST case below are built as raw literals in the shape probe/findings/field-map.md records
// rather than stretching the builder to cover shapes the brief never asked it to.
const nightWithAwakenings = {
  name: 'users/me/dataTypes/sleep/dataPoints/extras',
  dataSource: { platform: 'FITBIT', recordingMethod: 'DERIVED' },
  sleep: {
    interval: {
      startTime: '2026-08-17T21:30:00Z', startUtcOffset: '7200s',
      endTime: '2026-08-18T05:15:00Z', endUtcOffset: '7200s',
    },
    type: 'STAGES',
    metadata: { mainSleep: true, processed: true, stagesStatus: 'SUCCEEDED' },
    stages: [],
    shortAwakenings: [
      { type: 'AWAKE', startTime: '2026-08-18T01:00:00Z', endTime: '2026-08-18T01:02:00Z' },
    ],
  },
}

const anExercise = {
  name: 'users/me/dataTypes/exercise/dataPoints/run1',
  dataSource: { platform: 'FITBIT', recordingMethod: 'ACTIVELY_MEASURED' },
  exercise: {
    interval: {
      startTime: '2026-08-18T06:00:00Z', startUtcOffset: '7200s',
      endTime: '2026-08-18T06:30:00Z', endUtcOffset: '7200s',
    },
    exerciseType: 'RUNNING',
  },
}

describe('mapSessions', () => {
  /**
   * The same fallback the samples mapper needs, for the same reason: the companion route archives
   * the request's identity beside the points, and a session replayed from the archive alone would
   * otherwise land under `unknown`.
   */
  it('reads the source a page names for all of its sessions', () => {
    const seen: unknown[] = []
    const rows = mapSessions({
      dataType: sleep, personId: 'p1', rawPayloadId: 'r1',
      resolveSource: (dataSource) => { seen.push(dataSource); return 's1' },
      body: JSON.stringify({
        dataSource: { platform: 'HEALTH_CONNECT', device: { displayName: 'Pixel Watch 3' } },
        // The name and the per-point source are both dropped on purpose: this is the shape the
        // companion app sends, where a point carries nothing but its reading.
        dataPoints: [{ sleep: aNight.sleep }],
      }),
    })

    expect(rows.sessions).toHaveLength(1)
    expect(seen).toEqual([{ platform: 'HEALTH_CONNECT', device: { displayName: 'Pixel Watch 3' } }])
  })

  it('maps one night to one session', () => {
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({
      personId: 'p1', sourceId: 's1', kind: 'sleep',
      startMs: Date.parse('2026-08-17T21:30:00Z'),
      endMs: Date.parse('2026-08-18T05:15:00Z'),
    })
  })

  it('attributes a night that spans midnight to the wake date, not the bed date', () => {
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(sessions[0]?.localDate).toBe('2026-08-18')
  })

  it('carries a distinct offset for each end, because a night can cross a DST change', () => {
    const crossing = {
      name: 'users/me/dataTypes/sleep/dataPoints/dst',
      dataSource: { platform: 'FITBIT', recordingMethod: 'DERIVED' },
      sleep: {
        interval: {
          startTime: '2026-10-24T22:00:00Z', startUtcOffset: '3600s',
          endTime: '2026-10-25T06:00:00Z', endUtcOffset: '7200s',
        },
        type: 'STAGES',
        metadata: { mainSleep: true, processed: true, stagesStatus: 'SUCCEEDED' },
        stages: [],
      },
    }
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([crossing]) })
    // A copy-the-start-offset bug or a zero-default bug would both still satisfy
    // toHaveProperty; only pinned, unequal numbers catch either.
    expect(sessions[0]?.startOffsetMinutes).toBe(60)
    expect(sessions[0]?.endOffsetMinutes).toBe(120)
  })

  it('maps every stage to a segment of the session that owns it', () => {
    const { sessions, segments } = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(segments).toHaveLength(5)
    expect(new Set(segments.map((s) => s.sessionId))).toEqual(new Set([sessions[0]?.id]))
    expect(segments.map((s) => s.stage)).toEqual(['LIGHT', 'DEEP', 'REM', 'AWAKE', 'LIGHT'])
  })

  it('keeps the session id stable across re-fetches, so the trailing window upserts', () => {
    const first = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    const second = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(second.sessions[0]?.id).toBe(first.sessions[0]?.id)
    expect(second.sessions[0]?.externalId).toBe(first.sessions[0]?.externalId)
  })

  it('keeps the raw summary in attrs rather than inventing columns for it', () => {
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(JSON.parse(sessions[0]?.attrs ?? '{}')).toMatchObject({ mainSleep: true, type: 'STAGES' })
  })

  it('preserves shortAwakenings in attrs rather than turning them into overlapping segments', () => {
    const { sessions, segments } = mapSessions({ dataType: sleep, ...ctx, body: body([nightWithAwakenings]) })
    const attrs = JSON.parse(sessions[0]?.attrs ?? '{}')
    expect(attrs.shortAwakenings).toEqual([
      { type: 'AWAKE', startTime: '2026-08-18T01:00:00Z', endTime: '2026-08-18T01:02:00Z' },
    ])
    expect(segments).toHaveLength(0)
  })

  it('resolves shortAwakenings to null in attrs when the payload carries none', () => {
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(JSON.parse(sessions[0]?.attrs ?? '{}').shortAwakenings).toBeNull()
  })

  it('captures exerciseType in attrs for an exercise session', () => {
    const { sessions } = mapSessions({ dataType: exercise, ...ctx, body: body([anExercise]) })
    expect(sessions[0]).toMatchObject({ kind: 'exercise' })
    expect(JSON.parse(sessions[0]?.attrs ?? '{}').exerciseType).toBe('RUNNING')
  })

  it('resolves exerciseType to null in attrs for a sleep session', () => {
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([aNight]) })
    expect(JSON.parse(sessions[0]?.attrs ?? '{}').exerciseType).toBeNull()
  })

  it('skips a session with no readable interval rather than inventing one', () => {
    const { sessions } = mapSessions({
      dataType: sleep, ...ctx, body: body([{ sleep: { type: 'STAGES' } }]),
    })
    expect(sessions).toHaveLength(0)
  })

  it('tolerates a payload it has never seen', () => {
    expect(() => mapSessions({ dataType: sleep, ...ctx, body: '{"unexpected":true}' })).not.toThrow()
  })

  it('tolerates a body that parses to a JSON null rather than an object', () => {
    expect(() => mapSessions({ dataType: sleep, ...ctx, body: 'null' })).not.toThrow()
    expect(mapSessions({ dataType: sleep, ...ctx, body: 'null' })).toEqual({ sessions: [], segments: [], routes: [], sets: [] })
  })

  it('tolerates a body that parses to a bare JSON number rather than an object', () => {
    expect(() => mapSessions({ dataType: sleep, ...ctx, body: '42' })).not.toThrow()
    expect(mapSessions({ dataType: sleep, ...ctx, body: '42' })).toEqual({ sessions: [], segments: [], routes: [], sets: [] })
  })

  it('tolerates dataPoints arriving as something other than an array', () => {
    const result = mapSessions({
      dataType: sleep, ...ctx, body: JSON.stringify({ dataPoints: { cursor1: aNight } }),
    })
    expect(result).toEqual({ sessions: [], segments: [], routes: [], sets: [] })
  })

  it('refuses a sample type, which needs the other mapper', () => {
    const spo2 = dataTypeById('oxygen-saturation')!
    expect(() => mapSessions({ dataType: spo2, ...ctx, body: body([]) })).toThrow(/not a session type/)
  })

  // Task 5's alsoTargets generalisation: a type may write here as an extra target, not only as
  // its primary one, without the guard refusing it as foreign. And unchanged for a type that
  // does not declare it, which is every type in the catalogue today.
  it('accepts a type whose primary target is foreign when alsoTargets names sessions', () => {
    const spo2 = dataTypeById('oxygen-saturation')!
    const hybrid = { ...spo2, target: 'samples' as const, alsoTargets: ['sessions'] as const }
    expect(() => mapSessions({ dataType: hybrid, ...ctx, body: body([]) })).not.toThrow()
  })

  it('still refuses a foreign target with no alsoTargets naming this one, unchanged from before', () => {
    const spo2 = dataTypeById('oxygen-saturation')!
    expect(spo2.alsoTargets).toBeUndefined()
  })

  // Task 5, fix round 1. The `sleepPoint` helper above builds Google's shape, `name` as a sibling
  // of `sleep` at the point level, which is where mapSessions actually reads it
  // (`valueAt(point, 'name')`). That is also where core needs the app to put it, but it is NOT
  // where `SyncEngine.kt` put it in round 1 (inside the `sleep` object, beside `interval`), so a
  // fixture built with `sleepPoint` proved core prefers `name` where core looks for it and said
  // nothing about whether the app's JSON puts it there. This fixture is instead a hand copy of
  // `SyncEngine.kt`'s `toSleepPoints` structure and must move with it if that structure changes:
  // `name` as a sibling of `sleep`, never a field inside it.
  const companionSleepPoint = (o: { name?: string, startTime: string, endTime: string }) => ({
    ...(o.name !== undefined ? { name: o.name } : {}),
    dataSource: { platform: 'HEALTH_CONNECT', device: { displayName: 'Pixel Watch 3' } },
    sleep: {
      interval: {
        startTime: o.startTime, startUtcOffset: '7200s',
        endTime: o.endTime, endUtcOffset: '7200s',
      },
      type: 'STAGES',
      metadata: { mainSleep: true, processed: true, stagesStatus: 'SUCCEEDED' },
      stages: [],
    },
  })

  it('collapses a revised night to one session when both arrivals carry the same non-empty id', () => {
    const recordId = 'health-connect-record-id-abc'
    const original = companionSleepPoint({
      name: recordId, startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-18T05:15:00Z',
    })
    const revised = companionSleepPoint({
      name: recordId,
      // Same record, start moved five minutes once the algorithm settled.
      startTime: '2026-08-17T21:35:00Z', endTime: '2026-08-18T05:15:00Z',
    })
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([original, revised]) })
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.startMs).toBe(Date.parse('2026-08-17T21:35:00Z'))
  })

  it('KNOWN OLD BEHAVIOUR: with no name field at all, the same revised night still doubles', () => {
    // No `name` key at all, not an empty one: this is what a pre-fix app sent.
    const original = companionSleepPoint({ startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-18T05:15:00Z' })
    const revised = companionSleepPoint({ startTime: '2026-08-17T21:35:00Z', endTime: '2026-08-18T05:15:00Z' })
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([original, revised]) })
    expect(sessions).toHaveLength(2)
  })

  // Round 1's blank-name gap: Health Connect's Metadata.id defaults to "" for a record the
  // platform never assigned one to, and `typeof "" === 'string'` is true, so a naive fix would
  // collapse every blank-id session of a source onto one row instead of doubling one night. Two
  // is the documented old behaviour and the safe answer; one would be silent data loss.
  it('treats a blank name the same as a missing one, rather than collapsing onto one row', () => {
    const original = companionSleepPoint({ name: '', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-18T05:15:00Z' })
    const revised = companionSleepPoint({ name: '', startTime: '2026-08-17T21:35:00Z', endTime: '2026-08-18T05:15:00Z' })
    const { sessions } = mapSessions({ dataType: sleep, ...ctx, body: body([original, revised]) })
    expect(sessions).toHaveLength(2)
  })

  it('attributes each session to its own point source rather than one source for the whole body', () => {
    const fitbitNight = sleepPoint({
      name: 'users/me/dataTypes/sleep/dataPoints/fitbit',
      startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-18T05:15:00Z',
      stages: [], dataSource: { platform: 'FITBIT' },
    })
    const healthConnectNight = sleepPoint({
      name: 'users/me/dataTypes/sleep/dataPoints/hc',
      startTime: '2026-08-18T21:30:00Z', endTime: '2026-08-19T05:15:00Z',
      stages: [], dataSource: { platform: 'HEALTH_CONNECT' },
    })
    const { sessions } = mapSessions({
      dataType: sleep, personId: 'p1', rawPayloadId: 'r1',
      resolveSource: (dataSource) => (dataSource as { platform: string }).platform,
      body: body([fitbitNight, healthConnectNight]),
    })
    expect(sessions).toHaveLength(2)
    expect(sessions.map((s) => s.sourceId)).toEqual(['FITBIT', 'HEALTH_CONNECT'])
    expect(sessions[0]?.id).not.toBe(sessions[1]?.id)
  })
})

// Task 2. The wire shape lives as a comment inside mapSessions.ts, at the exact point the mapper
// reads it, because that comment is what Task 3 builds the Android side against and nothing else
// describes it. These fixtures are hand built at the level that comment names - `route` inside
// the `exercise` payload object - rather than reimplementing the mapper's own logic, which is the
// shape that already shipped a no-op on this branch once today.
describe('mapSessions, a route riding inside an exercise point', () => {
  const exerciseRoute = (route: unknown[]) => ({
    name: 'users/me/dataTypes/exercise/dataPoints/route1',
    dataSource: { platform: 'HEALTH_CONNECT', device: { displayName: 'Pixel Watch 3' } },
    exercise: {
      interval: {
        startTime: '2026-08-18T06:00:00Z', startUtcOffset: '7200s',
        endTime: '2026-08-18T06:30:00Z', endUtcOffset: '7200s',
      },
      exerciseType: 'RUNNING',
      route,
    },
  })

  it('maps a route to points in order, attached to the session that carried it', () => {
    const { sessions, routes } = mapSessions({
      dataType: exercise, ...ctx, body: body([exerciseRoute([
        { time: '2026-08-18T06:00:00Z', latitude: 10.1, longitude: 20.3, altitudeMetres: 5 },
        { time: '2026-08-18T06:00:10Z', latitude: 10.2, longitude: 20.4 },
      ])]),
    })
    expect(routes).toHaveLength(2)
    expect(routes.map((r) => r.latitude)).toEqual([10.1, 10.2])
    expect(routes.map((r) => r.ordinal)).toEqual([0, 1])
    expect(routes.every((r) => r.sessionId === sessions[0]?.id)).toBe(true)
    expect(routes[0]).toMatchObject({ altitudeMetres: 5, horizontalAccuracyMetres: null, verticalAccuracyMetres: null })
  })

  it('maps an exercise with no route to no route rows, which is not an error', () => {
    expect(() => mapSessions({ dataType: exercise, ...ctx, body: body([anExercise]) })).not.toThrow()
    const { routes } = mapSessions({ dataType: exercise, ...ctx, body: body([anExercise]) })
    expect(routes).toEqual([])
  })

  it('drops a point missing a coordinate while its neighbours still map', () => {
    const { routes } = mapSessions({
      dataType: exercise, ...ctx, body: body([exerciseRoute([
        { time: '2026-08-18T06:00:00Z', latitude: 10.1, longitude: 20.3 },
        { time: '2026-08-18T06:00:10Z', longitude: 20.4 },
        { time: '2026-08-18T06:00:20Z', latitude: 10.3, longitude: 20.5 },
      ])]),
    })
    // The surviving ordinals are 0 and 2, not renumbered to 0 and 1: ordinal is the point's place
    // in the route as recorded (session_routes' own schema comment), and a dropped entry must not
    // shift its neighbours' positions.
    expect(routes.map((r) => r.longitude)).toEqual([20.3, 20.5])
    expect(routes.map((r) => r.ordinal)).toEqual([0, 2])
  })

  it('drops a point missing a readable time the same way', () => {
    const { routes } = mapSessions({
      dataType: exercise, ...ctx, body: body([exerciseRoute([
        { latitude: 10.1, longitude: 20.3 },
        { time: '2026-08-18T06:00:10Z', latitude: 10.2, longitude: 20.4 },
      ])]),
    })
    expect(routes).toHaveLength(1)
    expect(routes[0]?.latitude).toBe(10.2)
  })
})

// Issue #274: a rebuild died on `UNIQUE constraint failed: session_segments.id`, quarantining the
// only person on the instance. Segment ids are stableId(sessionId, stage, stageStartMs), so a body
// that yields the same triple twice yields the same primary key twice, and both writers -
// replay.ts and runJob.ts's writeSessions - insert a page's segments after deleting per session,
// which makes a duplicate *within one body* the one case the delete cannot absorb.
//
// Fixed here rather than at the two inserts because both of them call this mapper, and because
// the invariant both writers state ("replaced wholesale ... merging both versions would interleave
// them") is a statement about a body's stage timeline. Upserting at the insert would union two
// timelines instead of replacing one.
describe('mapSessions, a body that repeats itself', () => {
  it('keeps one segment per stage and start, the later entry winning', () => {
    const repeated = sleepPoint({
      startTime: '2026-08-17T21:30:00Z',
      endTime: '2026-08-18T05:15:00Z',
      stages: [
        { type: 'LIGHT', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-17T23:00:00Z' },
        // Same type, same start, revised end: one id, and the correction is what survives.
        { type: 'LIGHT', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-17T23:30:00Z' },
      ],
    })
    const { segments } = mapSessions({ dataType: sleep, ...ctx, body: body([repeated]) })
    expect(new Set(segments.map((s) => s.id)).size).toBe(segments.length)
    expect(segments).toHaveLength(1)
    expect(segments[0]?.endMs).toBe(Date.parse('2026-08-17T23:30:00Z'))
  })

  it('replaces a repeated session wholesale rather than interleaving its two timelines', () => {
    // Same `name`, so the same externalId, so the same sessionId: one night listed twice in one
    // page, the second carrying the revised stage list.
    const first = sleepPoint({
      name: 'users/me/dataTypes/sleep/dataPoints/twice',
      startTime: '2026-08-17T21:30:00Z',
      endTime: '2026-08-18T05:15:00Z',
      stages: [
        { type: 'LIGHT', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-17T23:00:00Z' },
        { type: 'DEEP', startTime: '2026-08-17T23:00:00Z', endTime: '2026-08-18T05:15:00Z' },
      ],
    })
    const second = sleepPoint({
      name: 'users/me/dataTypes/sleep/dataPoints/twice',
      startTime: '2026-08-17T21:30:00Z',
      endTime: '2026-08-18T05:15:00Z',
      stages: [
        { type: 'LIGHT', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-17T23:00:00Z' },
        { type: 'REM', startTime: '2026-08-17T23:00:00Z', endTime: '2026-08-18T05:15:00Z' },
      ],
    })
    const { sessions, segments } = mapSessions({ dataType: sleep, ...ctx, body: body([first, second]) })
    expect(sessions).toHaveLength(1)
    expect(new Set(segments.map((s) => s.id)).size).toBe(segments.length)
    // The DEEP segment of the superseded copy must not survive alongside the REM that replaced it.
    expect(segments.map((s) => s.stage).sort()).toEqual(['LIGHT', 'REM'])
  })
})
