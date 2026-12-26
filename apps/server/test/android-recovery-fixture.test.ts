import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Recovery page is parsed from these bodies in its own tests, as the dashboard's are from
// android-glance-fixture.test.ts's: written by the real routes for a made-up person, and compared
// here as text. After a deliberate change rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides.
const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/recovery/', import.meta.url))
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

// 08:58Z is 10:58 in Europe/Amsterdam, every harness person's zone.
const NOW = Date.parse('2026-09-06T08:58:00Z')
const TODAY = '2026-09-06'

function dateBefore(days: number): string {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

interface Morning { hrv: number, restingHeartRate: number, asleep: number, breathing: number }

/**
 * Readings that swing from day to day over a slower tide, so one month differs from another and the
 * latest is a poor one. The same on every run.
 */
function morning(daysAgo: number): Morning {
  const swing = (step: number) => Math.sin(daysAgo * step)
  const tide = Math.cos(daysAgo / 50)
  return {
    hrv: 45 + Math.round(swing(1.7) * 7 - tide * 4),
    restingHeartRate: 49 + Math.round(swing(2.3) * 2 + tide),
    asleep: 425 + Math.round(swing(0.9) * 35 - tide * 12),
    breathing: 13.6 + Math.round(swing(1.1) * 5 + tide) / 10,
  }
}

function seed(h: Harness, days: number, of: (daysAgo: number) => Partial<Morning> = morning): void {
  const db = h.app.haelan.instance.db
  const daily = (metric: string, agg: string, localDate: string, value: number | undefined) => {
    if (value === undefined) return
    db.insert(schema.daily).values({
      personId: 'p1', localDate, metric, agg, source: 'merged', value, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
  }
  for (let i = 0; i < days; i += 1) {
    const localDate = dateBefore(i)
    const { hrv, restingHeartRate, asleep, breathing } = of(i)
    daily('daily_hrv', 'last', localDate, hrv)
    daily('resting_heart_rate', 'last', localDate, restingHeartRate)
    daily('sleep_asleep_minutes', 'sum', localDate, asleep)
    daily('respiratory_rate', 'last', localDate, breathing)
  }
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

const period = (range: string) => `recovery/period?range=${range}&anchor=${TODAY}`

describe('the Android recovery fixtures', () => {
  it('a person with years of mornings, today a good one', async () => {
    const { h, get } = await person()
    seed(h, 760, (i) => (i === 0 ? { ...morning(0), hrv: 52, restingHeartRate: 47 } : morning(i)))
    matchesFixture('today.json', await get('glance'))
    matchesFixture('past-day.json', await get(`glance?day=${dateBefore(3)}`))
    matchesFixture('7days.json', await get(period('7days')))
    matchesFixture('30days.json', await get(period('30days')))
    matchesFixture('12months.json', await get(period('12months')))
  })

  it('a morning before the watch has sent the night, so the score is yesterday\'s', async () => {
    const { h, get } = await person()
    seed(h, 100, (i) => (i === 0 ? {} : morning(i)))
    matchesFixture('yesterday.json', await get('glance'))
    matchesFixture('yesterday-7days.json', await get(period('7days')))
  })

  it('somebody with two days of data has no score, no usual and no verdict', async () => {
    const { h, get } = await person()
    seed(h, 2)
    matchesFixture('two-days.json', await get('glance'))
    matchesFixture('two-days-7days.json', await get(period('7days')))
    matchesFixture('two-days-12months.json', await get(period('12months')))
  })
})
