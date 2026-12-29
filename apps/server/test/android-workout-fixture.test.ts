import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ConnectorWorkouts, DERIVATION_VERSION, insertSample, schema, SourceRegistry } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's page of one activity is parsed from these bodies in its own tests, as its Activity page
// is from android-activity-fixture.test.ts's: written by the real route for a made-up person, and
// compared here as text. After a deliberate change rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides.
const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/workout/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

function matchesFixture(name: string, body: unknown): void {
  const text = `${JSON.stringify(body)}\n`
  const path = `${FIXTURES}${name}`
  if (UPDATE) {
    mkdirSync(FIXTURES, { recursive: true })
    writeFileSync(path, text)
    return
  }
  expect(readFileSync(path, 'utf8') === text, `${name} differs from what the server sends; rerun with UPDATE_ANDROID_FIXTURES=1`).toBe(true)
}

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// 08:58Z is 10:58 on a Sunday in Europe/Amsterdam, every harness person's zone.
const NOW = Date.parse('2026-09-06T08:58:00Z')
const SATURDAY = '2026-09-05'
const OFFSET = 120

function dateBefore(days: number): string {
  return new Date(Date.parse('2026-09-06T00:00:00Z') - days * 86_400_000).toISOString().slice(0, 10)
}

interface Activity {
  id: string, localDate: string, startUtc: string, minutes: number, exerciseType: string
  metres?: number, bpm?: number, kcal?: number, steps?: number
  /** Seconds in the light, moderate, vigorous and peak zone. */
  zones?: [number, number, number, number]
}

function insertActivity(h: Harness, a: Activity): number {
  const startMs = Date.parse(`${a.localDate}T${a.startUtc}:00Z`)
  const seconds = a.minutes * 60
  const zone = (i: number) => `${a.zones![i]}s`
  h.app.haelan.instance.db.insert(schema.sessions).values({
    id: a.id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: a.id,
    startMs, startOffsetMinutes: OFFSET, endMs: startMs + seconds * 1000, endOffsetMinutes: OFFSET,
    localDate: a.localDate, rawPayloadId: null,
    attrs: JSON.stringify({
      exerciseType: a.exerciseType, activeDuration: `${seconds}s`,
      metricsSummary: {
        ...(a.metres !== undefined && { distanceMillimeters: a.metres * 1000, averagePaceSecondsPerMeter: seconds / a.metres }),
        ...(a.bpm !== undefined && { averageHeartRateBeatsPerMinute: a.bpm }),
        ...(a.kcal !== undefined && { caloriesKcal: a.kcal }),
        ...(a.steps !== undefined && { steps: a.steps }),
        ...(a.zones !== undefined && {
          heartRateZoneDurations: { lightTime: zone(0), moderateTime: zone(1), vigorousTime: zone(2), peakTime: zone(3) },
        }),
      },
    }),
  }).run()
  return startMs
}

/** A made-up walk over open sea: up, along, down, along and back up a little, a fix every quarter of a minute. */
const CORNERS: [number, number][] = [[54.1, 4.0], [54.105, 4.001], [54.1056, 4.0125], [54.1012, 4.0135], [54.1014, 4.0205], [54.1052, 4.0225], [54.1, 4.0285]]

function insertRoute(h: Harness, sessionId: string, startMs: number, minutes: number): void {
  const count = minutes * 4 + 1
  h.app.haelan.instance.db.insert(schema.sessionRoutes).values(Array.from({ length: count }, (_, i) => {
    const along = (i / (count - 1)) * (CORNERS.length - 1)
    const leg = Math.min(Math.floor(along), CORNERS.length - 2)
    const part = along - leg
    const [from, to] = [CORNERS[leg]!, CORNERS[leg + 1]!]
    return {
      id: `${sessionId}-${i}`, sessionId, ordinal: i, atMs: startMs + i * 15_000,
      latitude: from[0] + (to[0] - from[0]) * part, longitude: from[1] + (to[1] - from[1]) * part,
      altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
    }
  })).run()
}

function insertHeartRate(h: Harness, startMs: number, minutes: number, of: (minute: number) => number | null): void {
  for (let i = 0; i < minutes; i += 1) {
    const bpm = of(i)
    if (bpm === null) continue
    for (const agg of ['min', 'mean', 'max'] as const) {
      insertSample(h.app.haelan.instance.db, {
        personId: 'p1', sourceId: 'watch', metric: 'heart_rate', utcMs: startMs + i * 60_000, tzOffsetMinutes: OFFSET, agg, value: bpm,
      })
    }
  }
}

function insertCeilings(h: Harness, localDate: string): void {
  for (const [zone, value] of [['light', 113], ['moderate', 137], ['vigorous', 162], ['peak', 187]] as const) {
    h.app.haelan.instance.db.insert(schema.daily).values({
      personId: 'p1', localDate, metric: `heart_rate_zone_${zone}_max_bpm`, agg: 'last', source: 'merged', value, coverage: 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
  }
}

async function person(): Promise<{ h: Harness, get: (id: string) => Promise<unknown> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  h.app.haelan.instance.db.insert(schema.sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
  const get = async (id: string) => {
    const reply = await h.app.inject({ method: 'GET', url: `/api/v1/p/p1/workout/${id}`, headers: { authorization: `Bearer ${token}` } })
    expect(reply.statusCode, id).toBe(200)
    return reply.json()
  }
  return { h, get }
}

describe('the Android workout fixtures', () => {
  it('a walk and a swim with a history, and a sauna', async () => {
    const { h, get } = await person()
    // Seven earlier walks, each a little different, all faster than the Saturday's.
    const earlier: [number, number][] = [[4300, 47], [5100, 58], [3900, 43], [4600, 49], [5400, 61], [4100, 46], [4800, 53]]
    earlier.forEach(([metres, minutes], i) => insertActivity(h, {
      id: `walk-${i}`, localDate: dateBefore(4 * (7 - i) + 1), startUtc: '08:00', minutes, exerciseType: 'WALKING',
      metres, bpm: 104 + (i % 3) * 3, kcal: 210 + i * 8, steps: Math.round(metres * 1.35), zones: [minutes * 60 - 600, 600 + i * 20, 0, 0],
    }))
    const walk = insertActivity(h, {
      id: 'walk', localDate: SATURDAY, startUtc: '14:20', minutes: 36, exerciseType: 'WALKING',
      metres: 3020, bpm: 114, kcal: 160, steps: 4080, zones: [900, 1260, 0, 0],
    })
    insertRoute(h, 'walk', walk, 36)
    // Two minutes without a reading, as when the watch sits loose.
    insertHeartRate(h, walk, 36, (i) => (i === 20 || i === 21 ? null : Math.round(96 + 22 * (1 - Math.exp(-i / 6)) + 3 * Math.sin(i / 3))))
    insertCeilings(h, SATURDAY)

    for (let i = 0; i < 6; i += 1) {
      insertActivity(h, { id: `swim-${i}`, localDate: dateBefore(7 * (6 - i) + 2), startUtc: '17:05', minutes: 40 + (i % 3), exerciseType: 'SWIMMING_POOL', metres: 1500 + (i % 2) * 100, kcal: 380 })
    }
    insertActivity(h, { id: 'swim', localDate: SATURDAY, startUtc: '17:05', minutes: 36, exerciseType: 'SWIMMING_POOL', metres: 1500, kcal: 390 })

    const sauna = insertActivity(h, { id: 'sauna', localDate: SATURDAY, startUtc: '19:00', minutes: 20, exerciseType: 'SAUNA', bpm: 98 })
    insertHeartRate(h, sauna, 20, (i) => 84 + i)

    matchesFixture('walk.json', await get('walk'))
    matchesFixture('swim.json', await get('swim'))
    matchesFixture('sauna.json', await get('sauna'))
  })

  it('a first run, so nothing is usual and nothing was drawn', async () => {
    const { h, get } = await person()
    insertActivity(h, { id: 'first', localDate: SATURDAY, startUtc: '07:00', minutes: 28, exerciseType: 'RUNNING', metres: 4600, kcal: 301 })
    matchesFixture('first.json', await get('first'))
  })

  // Every kind of exercise the card has to word, and two more than it lists.
  it('a strength workout with the sets of a gym app', async () => {
    const { h, get } = await person()
    const gym = insertActivity(h, {
      id: 'strength', localDate: SATURDAY, startUtc: '09:00', minutes: 48, exerciseType: 'STRENGTH_TRAINING', bpm: 112, kcal: 310, zones: [1500, 1080, 300, 0],
    })
    insertHeartRate(h, gym, 48, (i) => Math.round(108 + 16 * Math.sin(i / 2)))
    insertCeilings(h, SATURDAY)
    h.app.haelan.instance.db.transaction((tx) => new ConnectorWorkouts(tx, new SourceRegistry(tx)).write({
      personId: 'p1', sourceName: 'openGym', nowMs: NOW, workouts: [{
        id: 'gym-1', startedAt: `${SATURDAY}T11:00:00+02:00`, endedAt: `${SATURDAY}T11:48:00+02:00`, type: 'STRENGTH_TRAINING',
        exercises: [
          { name: 'Kettlebell swing', sets: [
            { set: 1, kind: 'warmup', kg: 12, reps: 15 }, { set: 2, kg: 24, reps: 15 }, { set: 3, kg: 24, reps: 12 }, { set: 4, kind: 'drop', kg: 16, reps: 20 },
          ] },
          { name: 'Kettlebell press', sets: [
            { set: 1, side: 'left', kg: 16, reps: 8 }, { set: 1, side: 'right', kg: 16, reps: 7 },
            { set: 2, side: 'left', kg: 16, reps: 6 }, { set: 2, side: 'right', kg: 16, reps: 6 },
          ] },
          { name: 'Plank', sets: [{ set: 1, seconds: 60 }, { set: 2, seconds: 45 }] },
          { name: 'Single-leg Romanian deadlift with a slow lowering phase', sets: [{ set: 1, kg: 22.5, reps: 10 }] },
          { name: 'Goblet squat', sets: [{ set: 1, kind: 'warmup', kg: 8, reps: 10 }] },
          { name: 'Pull-up', sets: [{ set: 1, reps: 0 }, { set: 2, reps: 0 }] },
          { name: 'Push-up', sets: [{ set: 1, reps: 12 }] },
          { name: 'Carry', sets: [{ set: 1, kg: 24, seconds: 40 }] },
        ],
      }],
    }))
    matchesFixture('strength.json', await get('strength'))
  })
})
