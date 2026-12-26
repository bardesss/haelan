import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, dayMetricTarget, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Weight page parses what /weight/period sends, and its tests read these bodies, as
// android-glance-fixture.test.ts does for the dashboard. After a deliberate change to the payload,
// rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The seed is made up.

const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/weight/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

/** On one line, since a period has a point a weigh-in for every part. */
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

function dateBefore(days: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

async function start(): Promise<{ h: Harness, period: (range: string) => Promise<unknown> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  return {
    h,
    period: async (range) => {
      const url = `/api/v1/p/p1/weight/period?range=${range}&anchor=${TODAY}`
      const reply = await h.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })
      expect(reply.statusCode, url).toBe(200)
      return reply.json()
    },
  }
}

function daily(h: Harness, metric: string, localDate: string, value: number): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate, metric, agg: 'last', source: 'merged', value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

/**
 * Two years of weigh-ins, every second day, slowly going down, on a scale that also sends what the
 * weight is made of. There were none for ten weeks last winter, and one of this month is excluded.
 */
function seedFull(h: Harness): void {
  for (let i = 0; i <= 730; i += 2) {
    if (i >= 200 && i <= 270) continue
    const localDate = dateBefore(i)
    const weight = 84_000 + i * 12 + ((i / 2) * 7 % 5 - 2) * 180
    daily(h, 'weight', localDate, weight)
    daily(h, 'body_fat', localDate, 20.7 + ((i / 2) % 3 - 1) * 0.3)
    daily(h, 'lean_mass', localDate, 65_800 + i * 9 + ((i / 2) * 3 % 5 - 2) * 90)
    daily(h, 'body_water', localDate, 45_400 + i * 6 + ((i / 2) % 4) * 60)
    daily(h, 'bone_mass', localDate, 3_400 + ((i / 2) % 2) * 20)
  }
  h.app.haelan.instance.db.insert(schema.overrides).values({
    id: 'o1', personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: dateBefore(10), metric: 'weight' }), action: 'exclude', reason: 'made up', createdAtMs: 0,
  }).run()
}

describe('the Android weight fixtures', () => {
  it('30days.json and 12months.json are what the route sends a seeded person', async () => {
    const { h, period } = await start()
    seedFull(h)
    matchesFixture('30days.json', await period('30days'))
    matchesFixture('12months.json', await period('12months'))
  })

  it('two-days-12months.json is a person with two weigh-ins', async () => {
    const { h, period } = await start()
    daily(h, 'weight', dateBefore(1), 84_300)
    daily(h, 'weight', dateBefore(0), 84_100)
    matchesFixture('two-days-12months.json', await period('12months'))
  })

  it('nothing.json is a person without a scale', async () => {
    const { period } = await start()
    matchesFixture('nothing.json', await period('30days'))
  })
})
