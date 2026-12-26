import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// What the app's dashboard reads beside /glance, whose own bodies android-glance-fixture.test.ts
// writes: /body-age, and the glance of somebody who has worn a watch for two days. After a
// deliberate change to a payload, rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The
// seed is made up.

const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/dashboard/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

/** Compared as text: any changed byte in the committed file is a drift. */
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
  const { db } = h.app.haelan.instance
  db.insert(schema.sources)
    .values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
  db.update(schema.people).set({ birthDate: '1984-04-01', sex: 'female' }).where(eq(schema.people.id, 'p1')).run()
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

describe('the Android dashboard fixtures', () => {
  it('body-age.json is what the route sends somebody with four months of readings', async () => {
    const { h, get } = await start()
    for (let i = 0; i < 120; i += 1) {
      const localDate = dateBefore(i)
      if (i % 30 === 5) daily(h, 'daily_vo2_max', 'last', localDate, 44)
      daily(h, 'resting_heart_rate', 'last', localDate, 52 + (i % 3))
      daily(h, 'active_minutes_moderate', 'sum', localDate, 30 + (i % 4) * 5)
      daily(h, 'sleep_bedtime_minutes', 'last', localDate, -40 + (i % 5) * 10)
    }
    matchesFixture('body-age.json', await get('/body-age'))
  })

  it('two-days.json and two-days-body-age.json are what the routes send after two days', async () => {
    const { h, get } = await start()
    const { db } = h.app.haelan.instance
    for (let i = 0; i < 2; i += 1) {
      const localDate = dateBefore(i)
      daily(h, 'sleep_asleep_minutes', 'sum', localDate, 400 + i * 15)
      daily(h, 'sleep_bedtime_minutes', 'last', localDate, -20)
      daily(h, 'sleep_waketime_minutes', 'last', localDate, 430)
      daily(h, 'resting_heart_rate', 'last', localDate, 56)
      daily(h, 'steps', 'sum', localDate, i === 0 ? 2_300 : 7_400)
      // A night the watch did not stage.
      const endMs = Date.parse(`${localDate}T05:10:00Z`)
      db.insert(schema.sessions).values({
        id: `night-${localDate}`, personId: 'p1', sourceId: 'watch', kind: 'sleep', externalId: `night-${localDate}`,
        startMs: endMs - 450 * 60_000, startOffsetMinutes: OFFSET, endMs, endOffsetMinutes: OFFSET,
        localDate, attrs: JSON.stringify({}), rawPayloadId: null,
      }).run()
    }
    matchesFixture('two-days.json', await get('/glance'))
    matchesFixture('two-days-body-age.json', await get('/body-age'))
  })
})
