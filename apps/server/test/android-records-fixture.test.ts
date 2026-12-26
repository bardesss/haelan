import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Records page parses what /all-time sends, and its tests read these bodies, as
// android-glance-fixture.test.ts does for the dashboard. After a deliberate change to the payload,
// rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The seed is made up.

const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/records/', import.meta.url))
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
const TODAY = '2026-09-06'
const OFFSET = 120

function dateBefore(days: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

async function person(): Promise<{ h: Harness, records: () => Promise<unknown> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  h.app.haelan.instance.db.insert(schema.sources).values({
    id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0,
  }).run()
  return {
    h,
    records: async () => {
      const reply = await h.app.inject({ method: 'GET', url: '/api/v1/p/p1/all-time', headers: { authorization: `Bearer ${token}` } })
      expect(reply.statusCode).toBe(200)
      return reply.json()
    },
  }
}

function daily(h: Harness, localDate: string, metric: string, value: number): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate, metric, agg: 'sum', source: 'merged', value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

interface Workout { type: string, date: string, minutes: number, km?: number, climb?: number }

function workout(h: Harness, id: string, { type, date, minutes, km, climb }: Workout): number {
  const startMs = Date.parse(`${date}T16:00:00Z`)
  h.app.haelan.instance.db.insert(schema.sessions).values({
    id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: id,
    startMs, startOffsetMinutes: OFFSET, endMs: startMs + minutes * 60_000, endOffsetMinutes: OFFSET, localDate: date, rawPayloadId: null,
    attrs: JSON.stringify({
      exerciseType: type,
      metricsSummary: {
        ...(km !== undefined && { distanceMillimeters: km * 1_000_000 }),
        ...(climb !== undefined && { elevationGainMillimeters: climb * 1000 }),
      },
    }),
  }).run()
  return startMs
}

const METRES_PER_DEGREE = (6_371_000 * Math.PI) / 180

/** A route due north at one speed, a fix every ten seconds, so the fastest distances follow from it. */
function route(h: Harness, sessionId: string, startMs: number, metresPerSecond: number, km: number): void {
  const fixes = Math.ceil((km * 1000) / (metresPerSecond * 10)) + 1
  const rows = Array.from({ length: fixes }, (_, i) => ({
    id: `${sessionId}-${i}`, sessionId, ordinal: i, atMs: startMs + i * 10_000,
    latitude: 52 + (i * 10 * metresPerSecond) / METRES_PER_DEGREE, longitude: 5,
    altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
  }))
  for (let from = 0; from < rows.length; from += 100) h.app.haelan.instance.db.insert(schema.sessionRoutes).values(rows.slice(from, from + 100)).run()
}

/** 500 days that swing around their middle, the busiest one in May. */
function seedDays(h: Harness): void {
  for (let i = 0; i < 500; i += 1) {
    const localDate = dateBefore(i)
    const steps = i === 118 ? 28_412 : 8200 + Math.round(Math.sin(i * 1.7) * 2100 + Math.sin(i * 0.31) * 900)
    daily(h, localDate, 'steps', steps)
    daily(h, localDate, 'distance', steps * 720)
    daily(h, localDate, 'floors', 9 + (i * 7) % 13)
    daily(h, localDate, 'active_energy', 380 + Math.round(Math.sin(i * 1.7) * 60))
    daily(h, localDate, 'total_calories', 2210 + Math.round(Math.sin(i * 1.7) * 160))
  }
}

describe('the Android records fixtures', () => {
  it('records.json is a person who runs, rides, walks, swims and lifts', async () => {
    const { h, records } = await person()
    seedDays(h)
    const runs = [
      { date: '2025-08-10', km: 10.4, speed: 2.9, climb: 61, minutes: 61 },
      { date: '2025-09-14', km: 6.2, speed: 3.1, climb: 84, minutes: 34 },
      { date: '2025-10-19', km: 11.1, speed: 3.2, climb: 96, minutes: 59 },
      { date: '2026-05-21', km: 12.6, speed: 3.24, climb: 90, minutes: 66 },
      // Twelve days back and far past the climb before it: the one new record.
      { date: '2026-08-25', km: 7.3, speed: 2.4, climb: 309, minutes: 52 },
      { date: '2026-08-31', km: 10.2, speed: 3.25, climb: 44, minutes: 54 },
    ]
    runs.forEach(({ date, km, speed, climb, minutes }, index) => {
      const id = `run-${index + 1}`
      route(h, id, workout(h, id, { type: 'RUNNING', date, minutes, km, climb }), speed, km)
    })
    route(h, 'ride-1', workout(h, 'ride-1', { type: 'BIKING', date: '2026-04-12', minutes: 105, km: 42.3, climb: 210 }), 6.8, 42.3)
    workout(h, 'walk-1', { type: 'WALKING', date: '2026-03-08', minutes: 74, km: 6.4, climb: 35 })
    workout(h, 'swim-1', { type: 'SWIMMING_POOL', date: '2026-02-03', minutes: 41, km: 1.5 })
    workout(h, 'strength-1', { type: 'STRENGTH_TRAINING', date: '2026-01-15', minutes: 48 })
    matchesFixture('records.json', await records())
  })

  it('two-days.json is a person with two days and one walk', async () => {
    const { h, records } = await person()
    daily(h, dateBefore(1), 'steps', 6400)
    daily(h, dateBefore(0), 'steps', 2100)
    workout(h, 'walk-1', { type: 'WALKING', date: dateBefore(1), minutes: 36, km: 0.8 })
    matchesFixture('two-days.json', await records())
  })

  it('nothing.json is a person without a day', async () => {
    const { records } = await person()
    matchesFixture('nothing.json', await records())
  })
})
