import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, insertSample, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Sleep page parses what /night/:date and /sleep/period send, and its tests read these
// bodies, as android-glance-fixture.test.ts does for the dashboard. After a deliberate change to a
// payload, rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The seed is made up.

const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/sleep/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

/** On one line, since a period is a point a day for every figure. */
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

// 10:00Z is 12:00 in Europe/Amsterdam, every harness person's zone.
const NOW = Date.parse('2026-08-20T10:00:00Z')
const TODAY = '2026-08-20'
const OFFSET = 120

function dateBefore(days: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

async function start(): Promise<{ h: Harness, get: (path: string) => Promise<unknown> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  h.app.haelan.instance.db.insert(schema.sources)
    .values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
  return {
    h,
    get: async (path) => {
      const reply = await h.app.inject({ method: 'GET', url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}` } })
      expect(reply.statusCode, path).toBe(200)
      return reply.json()
    },
  }
}

function daily(h: Harness, metric: string, agg: string, localDate: string, value: number): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate, metric, agg, source: 'merged', value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

/** A night of `minutes` that ends at 05:30Z, with its stages unless `stages` is empty. */
function night(h: Harness, localDate: string, minutes: number, stages: readonly (readonly [string, number])[]): number {
  const db = h.app.haelan.instance.db
  const endMs = Date.parse(`${localDate}T05:30:00Z`)
  const startMs = endMs - minutes * 60_000
  const id = `night-${localDate}`
  db.insert(schema.sessions).values({
    id, personId: 'p1', sourceId: 'watch', kind: 'sleep', externalId: id,
    startMs, startOffsetMinutes: OFFSET, endMs, endOffsetMinutes: OFFSET, localDate, attrs: JSON.stringify({}), rawPayloadId: null,
  }).run()
  let at = startMs
  stages.forEach(([stage, length], n) => {
    db.insert(schema.sessionSegments).values({ id: `${id}-${n}`, sessionId: id, stage, startMs: at, endMs: at + length * 60_000 }).run()
    at += length * 60_000
  })
  return startMs
}

/**
 * More than a year of nights, so a month has a usual made of months. Last night is long, warm and
 * short of deep sleep, so a verdict each way is in the answer beside figures inside their usual.
 */
function seedFull(h: Harness): void {
  for (let i = 0; i <= 400; i += 1) {
    const localDate = dateBefore(i)
    const last = i === 0
    // Each month slept a little differently, so the usual of a month has a width.
    const month = Math.floor(i / 30) % 3
    const asleep = last ? 470 : 400 + (i % 4) * 8 + month * 5 + (i < 30 ? 20 : 0)
    const deep = last ? 40 : 70 + (i % 3) * 5
    const rem = last ? 110 : 100 + (i % 4) * 6
    daily(h, 'sleep_asleep_minutes', 'sum', localDate, asleep)
    daily(h, 'sleep_deep_minutes', 'sum', localDate, deep)
    daily(h, 'sleep_light_minutes', 'sum', localDate, asleep - deep - rem)
    daily(h, 'sleep_rem_minutes', 'sum', localDate, rem)
    daily(h, 'sleep_awake_minutes', 'sum', localDate, 18 + (i % 3) * 3)
    daily(h, 'sleep_efficiency', 'last', localDate, last ? 96 : 93 + (i % 3))
    daily(h, 'sleep_bedtime_minutes', 'last', localDate, last ? -38 : -40 + (i % 5) * 10)
    daily(h, 'sleep_waketime_minutes', 'last', localDate, last ? 450 : 440 + (i % 4) * 8)
    daily(h, 'sleep_respiratory_rate', 'last', localDate, 13.4 + (i % 3) * 0.2)
    daily(h, 'sleep_temperature', 'last', localDate, last ? 33.8 : 33.4 + (i % 3) * 0.1)
  }
  for (let i = 0; i < 40; i += 1) {
    const startMs = i === 0
      ? night(h, dateBefore(i), 488, [['LIGHT', 100], ['DEEP', 40], ['LIGHT', 90], ['REM', 60], ['AWAKE', 18], ['LIGHT', 130], ['REM', 50]])
      : night(h, dateBefore(i), 440, [])
    insertSample(h.app.haelan.instance.db, {
      personId: 'p1', sourceId: 'watch', metric: 'heart_rate', utcMs: startMs + 3 * 3_600_000, tzOffsetMinutes: OFFSET, value: 42 + (i % 4),
    })
  }
}

describe('the Android sleep fixtures', () => {
  it('night.json and period-30days.json are what the routes send a seeded person', async () => {
    const { h, get } = await start()
    seedFull(h)
    matchesFixture('night.json', await get(`/night/${TODAY}`))
    matchesFixture('period-30days.json', await get(`/sleep/period?range=30days&anchor=${TODAY}`))
  })

  it('thin-night.json and thin-period-12months.json are a person with two nights, the last one without stages', async () => {
    const { h, get } = await start()
    for (const [i, minutes] of [[0, 405], [1, 380]] as const) {
      night(h, dateBefore(i), 420, [])
      daily(h, 'sleep_asleep_minutes', 'sum', dateBefore(i), minutes)
      daily(h, 'sleep_bedtime_minutes', 'last', dateBefore(i), -20 - i * 15)
      daily(h, 'sleep_waketime_minutes', 'last', dateBefore(i), 450 - i * 10)
    }
    // Only the first of the two was staged.
    for (const [stage, minutes] of [['deep', 60], ['light', 220], ['rem', 100], ['awake', 15]] as const) {
      daily(h, `sleep_${stage}_minutes`, 'sum', dateBefore(1), minutes)
    }
    matchesFixture('thin-night.json', await get(`/night/${TODAY}`))
    matchesFixture('thin-period-12months.json', await get(`/sleep/period?range=12months&anchor=${TODAY}`))
  })
})
