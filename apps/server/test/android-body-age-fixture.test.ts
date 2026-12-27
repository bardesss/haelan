import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import type { BodyAgeRead } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Body age page parses what /body-age sends, and its tests read these bodies, as
// android-glance-fixture.test.ts does for the dashboard. After a deliberate change to the payload,
// rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The seed is made up.

const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/bodyage/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

/** On one line, as the other pages' are. */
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
const DAY = 86_400_000

const dateBefore = (days: number): string => new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10)

async function start(profile: boolean): Promise<{ h: Harness, bodyAge: () => Promise<BodyAgeRead> }> {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  if (profile) h.app.haelan.instance.db.update(schema.people).set({ birthDate: '1984-04-02', sex: 'male' }).where(eq(schema.people.id, 'p1')).run()
  return {
    h,
    bodyAge: async () => {
      const reply = await h.app.inject({ method: 'GET', url: '/api/v1/p/p1/body-age', headers: { authorization: `Bearer ${token}` } })
      expect(reply.statusCode).toBe(200)
      return reply.json()
    },
  }
}

function daily(h: Harness, metric: string, localDate: string, value: number, agg: 'last' | 'sum' = 'last'): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate, metric, agg, source: 'merged', value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

function strength(h: Harness, localDate: string): void {
  const { db } = h.app.haelan.instance
  db.insert(schema.sources).values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
  const startMs = Date.parse(`${localDate}T16:00:00Z`)
  db.insert(schema.sessions).values({
    id: `s-${localDate}`, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: `s-${localDate}`,
    startMs, startOffsetMinutes: 120, endMs: startMs + 40 * 60_000, endOffsetMinutes: 120, localDate, rawPayloadId: null,
    attrs: JSON.stringify({ exerciseType: 'STRENGTH_TRAINING', activeDuration: '2400s', metricsSummary: null }),
  }).run()
}

/** Fifteen months of a fit person who goes to bed at all hours. Nothing was measured in all of December 2025. */
function seedFull(h: Harness): void {
  for (let i = 0; i <= 455; i += 1) {
    const localDate = dateBefore(i)
    if (localDate.startsWith('2025-12')) continue
    const wave = Math.round(Math.sin(i / 34) * 4)
    daily(h, 'resting_heart_rate', localDate, 53 + wave + (i % 3))
    daily(h, 'active_minutes_moderate', localDate, 9 + (i % 5) * 2, 'sum')
    daily(h, 'active_minutes_vigorous', localDate, i % 4 === 0 ? 4 : 0, 'sum')
    daily(h, 'sleep_bedtime_minutes', localDate, -30 + ((i * 53) % 7 - 3) * 34)
    if (i % 9 === 0) daily(h, 'daily_vo2_max', localDate, 44.2 - wave / 2)
  }
  strength(h, dateBefore(6))
}

describe('the Android body age fixtures', () => {
  it('full.json is what the route sends a seeded person', async () => {
    const { h, bodyAge } = await start(true)
    seedFull(h)
    const body = await bodyAge()
    // What the page's tests lean on: every factor counts, some each way, and one month is missing.
    expect(body.current).toMatchObject({ enough: true, endDate: TODAY })
    const years = body.current!.enough ? body.current!.factors.filter((f) => f.value !== null).map((f) => f.years) : []
    expect(years).toHaveLength(5)
    expect(Math.min(...years)).toBeLessThan(0)
    expect(Math.max(...years)).toBeGreaterThan(0)
    expect(body.months.map((m) => m.month)).not.toContain('2025-12')
    matchesFixture('full.json', body)
  })

  it('two-days.json is a person with two days of data', async () => {
    const { h, bodyAge } = await start(true)
    for (const i of [1, 2]) daily(h, 'resting_heart_rate', dateBefore(i), 55)
    daily(h, 'daily_vo2_max', dateBefore(1), 41.3)
    matchesFixture('two-days.json', await bodyAge())
  })

  it('missing.json is a person without a birth date, a sex and a VO2 max', async () => {
    const { h, bodyAge } = await start(false)
    daily(h, 'resting_heart_rate', dateBefore(0), 55)
    matchesFixture('missing.json', await bodyAge())
  })

  it('nothing.json is a person who was never measured', async () => {
    const { bodyAge } = await start(true)
    matchesFixture('nothing.json', await bodyAge())
  })
})
