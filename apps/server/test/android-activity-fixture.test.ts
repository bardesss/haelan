import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, insertSample, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Activity page is parsed from these bodies in its own tests, as the dashboard's are from
// android-glance-fixture.test.ts's: written by the real routes for a made-up person, and compared
// here as text. After a deliberate change rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides.
const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/activity/', import.meta.url))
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
const SATURDAY = '2026-09-05'
const OFFSET = 120

function dateBefore(days: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

type Day = Partial<Record<string, number>>

/** A day that swings around its middle without ever repeating a week, the same on every run. */
function movedOn(daysAgo: number): Day {
  const swing = (step: number) => Math.sin(daysAgo * step)
  const steps = 8200 + Math.round(swing(1.7) * 2100 + swing(0.31) * 900)
  return {
    steps,
    distance: steps * 720,
    active_energy: 380 + Math.round(swing(1.7) * 60),
    active_minutes_light: 32 + Math.round(swing(1.3) * 9),
    active_minutes_moderate: 24 + Math.round(swing(0.9) * 7),
    active_zone_minutes_fat_burn: 18 + Math.round(swing(1.1) * 6),
    // Not every day has a hard minute in it.
    ...(daysAgo % 2 === 0 && { active_zone_minutes_cardio: 12 + Math.round(swing(0.7) * 4) }),
    ...(daysAgo % 7 === 1 && { active_zone_minutes_peak: 2 }),
  }
}

function insertDays(h: Harness, days: number, of: (daysAgo: number) => Day): void {
  const db = h.app.haelan.instance.db
  db.insert(schema.sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
  for (let i = 0; i < days; i += 1) {
    const localDate = dateBefore(i)
    for (const [metric, value] of Object.entries(of(i))) {
      db.insert(schema.daily).values({
        personId: 'p1', localDate, metric, agg: 'sum', source: 'merged', value: value!, coverage: 1, sourceMix: null,
        derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }
  }
}

function insertVo2(h: Harness, daysAgo: number, value: number): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate: dateBefore(daysAgo), metric: 'daily_vo2_max', agg: 'last', source: 'merged', value, coverage: 1,
    sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

function insertWorkout(
  h: Harness, id: string, localDate: string, startUtc: string, minutes: number, exerciseType: string,
  metricsSummary: Record<string, unknown>,
): void {
  const startMs = Date.parse(`${localDate}T${startUtc}:00Z`)
  h.app.haelan.instance.db.insert(schema.sessions).values({
    id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: id,
    startMs, startOffsetMinutes: OFFSET, endMs: startMs + minutes * 60_000, endOffsetMinutes: OFFSET,
    localDate, attrs: JSON.stringify({ exerciseType, metricsSummary }), rawPayloadId: null,
  }).run()
}

async function person(): Promise<{ h: Harness, get: (path: string) => Promise<unknown> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  const get = async (path: string) => {
    const reply = await h.app.inject({ method: 'GET', url: `/api/v1/p/p1/${path}`, headers: { authorization: `Bearer ${token}` } })
    expect(reply.statusCode, path).toBe(200)
    return reply.json()
  }
  return { h, get }
}

const period = (range: string) => `activity/period?range=${range}&anchor=${TODAY}`

describe('the Android activity fixtures', () => {
  it('a person with years of days, a full Saturday and a Sunday still running', async () => {
    const { h, get } = await person()
    insertDays(h, 760, (i) => {
      if (i === 0) {
        return { steps: 1881, distance: 1_354_000, active_energy: 74, active_minutes_light: 22 }
      }
      if (i === 1) {
        return {
          steps: 10_320, distance: 7_430_000, active_energy: 412, active_minutes_light: 21, active_minutes_moderate: 26,
          active_zone_minutes_fat_burn: 20, active_zone_minutes_cardio: 18, active_zone_minutes_peak: 4,
        }
      }
      return i === 16 ? { ...movedOn(i), steps: 13_415 } : movedOn(i)
    })
    // Every one of these mornings has steps before eleven, which today's pace is judged by.
    for (let i = 0; i < 60; i += 1) {
      insertSample(h.app.haelan.instance.db, {
        personId: 'p1', sourceId: 'watch', metric: 'steps', utcMs: Date.parse(`${dateBefore(i)}T06:00:00Z`), tzOffsetMinutes: OFFSET,
        value: i === 0 ? 1881 : 1800 + (i % 5) * 120,
      })
    }
    insertVo2(h, 100, 44)
    insertVo2(h, 2, 44.2)
    insertWorkout(h, 'walk-1', SATURDAY, '14:20', 36, 'WALKING',
      { distanceMillimeters: 3_020_000, averageHeartRateBeatsPerMinute: '114', caloriesKcal: 160 })
    insertWorkout(h, 'swim-1', SATURDAY, '17:05', 41, 'SWIMMING_POOL', { distanceMillimeters: 1_500_000 })
    insertWorkout(h, 'walk-2', dateBefore(12), '08:00', 50, 'WALKING', { distanceMillimeters: 4_280_000 })
    insertWorkout(h, 'strength-1', dateBefore(9), '18:00', 54, 'STRENGTH_TRAINING', { averageHeartRateBeatsPerMinute: 101 })

    matchesFixture('glance-saturday.json', await get(`glance?day=${SATURDAY}`))
    matchesFixture('day-saturday.json', await get(`activity/day/${SATURDAY}`))
    matchesFixture('glance-today.json', await get('glance'))
    matchesFixture('day-today.json', await get(`activity/day/${TODAY}`))
    matchesFixture('7days.json', await get(period('7days')))
    matchesFixture('30days.json', await get(period('30days')))
    matchesFixture('12months.json', await get(period('12months')))
  })

  it('somebody with two days of data has no usual and no verdict', async () => {
    const { h, get } = await person()
    insertDays(h, 2, (i) => ({ steps: i === 0 ? 2100 : 6400, distance: i === 0 ? 1_500_000 : 4_600_000 }))
    matchesFixture('two-days-glance.json', await get('glance'))
    matchesFixture('two-days-yesterday.json', await get(`glance?day=${SATURDAY}`))
    matchesFixture('two-days-day.json', await get(`activity/day/${SATURDAY}`))
    matchesFixture('two-days-30days.json', await get(period('30days')))
    matchesFixture('two-days-12months.json', await get(period('12months')))
  })
})
