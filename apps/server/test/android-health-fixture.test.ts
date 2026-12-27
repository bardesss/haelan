import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import type { HealthDay, HealthPeriod } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Health page parses what /health/day and /health/period send, and its tests read these
// bodies, as android-glance-fixture.test.ts does for the dashboard. After a deliberate change to the
// payload, rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides. The person is made up.
const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/health/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

/** On one line, since a month has a point a day for every vital. */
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

async function started() {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  h.app.haelan.instance.db.insert(schema.sources)
    .values({ id: 'watch', personId: 'p1', externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0 }).run()
  const get = async <T>(path: string): Promise<T> => {
    const url = `/api/v1/p/p1/health/${path}`
    const reply = await h.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })
    expect(reply.statusCode, url).toBe(200)
    return reply.json() as T
  }
  return { h, day: () => get<HealthDay>(`day/${TODAY}`), period: (range: string) => get<HealthPeriod>(`period?range=${range}&anchor=${TODAY}`) }
}

/** The person's level of each vital, how far it swings around it, and what it is today. */
const VITALS: Record<string, readonly [level: number, swing: number, today: number]> = {
  resting_heart_rate: [47, 1.5, 46],
  daily_hrv: [52, 5, 55],
  respiratory_rate: [13.8, 0.4, 13.6],
  daily_spo2: [96, 0.6, 94.1],
  sleep_temperature: [34.4, 0.15, 34.6],
}

function daily(h: Harness, metric: string, daysAgo: number, value: number): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate: dateBefore(daysAgo), metric, agg: 'last', source: 'merged', value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

/** `days` days of these vitals up to today, around a level that was itself moving until two months ago. */
function seedVitals(h: Harness, days: number, metrics: readonly string[]): void {
  h.app.haelan.instance.db.transaction(() => {
    metrics.forEach((metric, nth) => {
      const [level, swing, today] = VITALS[metric]!
      for (let i = 0; i < days; i += 1) {
        const drift = 0.8 * Math.sin(Math.max(0, i - 75) * 0.031)
        const moved = level + swing * (Math.sin(i * (1.7 + nth * 0.3)) + 0.4 * Math.sin(i * 0.31) + drift)
        daily(h, metric, i, i === 0 ? today : Number(moved.toFixed(3)))
      }
    })
  })
}

/** Two ECGs and a rhythm alert over an afternoon, and a reading of each kind taken by hand. */
function seedLatest(h: Harness): void {
  const at = (localDate: string, clock: string) => Date.parse(`${localDate}T${clock}:00Z`) - OFFSET * 60_000
  const event = (id: string, kind: string, localDate: string, startedAtMs: number, endedAtMs: number, value: string | null) => ({
    id, personId: 'p1', sourceId: 'watch', kind, localDate, value, rawPayloadId: null,
    startedAtMs, startedAtOffsetMinutes: OFFSET, endedAtMs, endedAtOffsetMinutes: OFFSET,
  })
  h.app.haelan.instance.observations.writeMany([
    event('ecg-old', 'ecg_classification', '2026-08-20', at('2026-08-20', '09:10'), at('2026-08-20', '09:11'), 'NORMAL_SINUS_RHYTHM'),
    event('ecg-new', 'ecg_classification', '2026-09-04', at('2026-09-04', '19:33'), at('2026-09-04', '19:34'), 'INCONCLUSIVE'),
    event('alert', 'irregular_rhythm', '2026-09-03', at('2026-09-03', '13:16'), at('2026-09-03', '15:40'), null),
  ])
  daily(h, 'blood_glucose', 2, 130)
  daily(h, 'core_body_temperature', 3, 36.3)
}

describe('the Android health fixtures', () => {
  it('a day and three periods of somebody with every vital', async () => {
    const { h, day, period } = await started()
    seedVitals(h, 980, Object.keys(VITALS))
    seedLatest(h)
    const today = await day()
    expect(today.summary).toEqual({ outside: 2, of: 5, reason: null })
    expect(today.vitals.map((f) => f.metric)).toEqual(['daily_spo2', 'sleep_temperature', 'resting_heart_rate', 'daily_hrv', 'respiratory_rate'])
    matchesFixture('day.json', today)
    for (const range of ['7days', '30days', '12months']) matchesFixture(`${range}.json`, await period(range))
  })

  it('a day of somebody with three vitals, none of them outside', async () => {
    const { h, day } = await started()
    seedVitals(h, 60, ['resting_heart_rate', 'daily_hrv', 'respiratory_rate'])
    const today = await day()
    expect(today.summary).toEqual({ outside: 0, of: 3, reason: null })
    matchesFixture('three-vitals-day.json', today)
  })

  it('a day that counts the breathing rate asleep, where the week has the daily one', async () => {
    const { h, day, period } = await started()
    seedVitals(h, 60, ['resting_heart_rate', 'daily_hrv', 'daily_spo2'])
    for (let i = 0; i < 60; i += 1) {
      if (i > 0) daily(h, 'respiratory_rate', i, 13.8 + (i % 2) * 0.4)
      daily(h, 'sleep_respiratory_rate', i, i === 0 ? 17 : 14.6 + (i % 2) * 0.4)
    }
    const [today, week] = [await day(), await period('7days')]
    expect(today.vitals.map((f) => f.metric)).toContain('sleep_respiratory_rate')
    expect(week.vitals.map((f) => f.metric)).toContain('respiratory_rate')
    expect(week.days.at(-1)).toMatchObject({ localDate: TODAY, breathing: { metric: 'sleep_respiratory_rate', value: 17, standing: 'above' } })
    matchesFixture('asleep-day.json', today)
    matchesFixture('asleep-7days.json', week)
  })

  it('somebody in their third month, whose months have no usual yet', async () => {
    const { h, period } = await started()
    seedVitals(h, 70, Object.keys(VITALS))
    const month = await period('30days')
    expect(month.summary.of).toBe(0)
    expect(month.hero.value).not.toBeNull()
    matchesFixture('third-month-30days.json', month)
  })

  it('somebody with two days of data has no usual and no count', async () => {
    const { h, day, period } = await started()
    seedVitals(h, 2, Object.keys(VITALS))
    matchesFixture('two-days-day.json', await day())
    matchesFixture('two-days-12months.json', await period('12months'))
  })

  it('somebody whose first counted days make no week yet', async () => {
    const { h, period } = await started()
    seedVitals(h, 46, ['resting_heart_rate', 'daily_hrv', 'daily_spo2'])
    const year = await period('12months')
    expect(year.hero.weekly!.every((week) => week.value === null)).toBe(true)
    expect(year.days.length).toBeGreaterThan(0)
    expect(year.days.map((day) => day.localDate)).toEqual(year.hero.daily.filter((day) => day.value !== null).map((day) => day.from))
    matchesFixture('first-days-12months.json', year)
  })

  it('somebody without any of it', async () => {
    const { day, period } = await started()
    matchesFixture('nothing-day.json', await day())
    matchesFixture('nothing-30days.json', await period('30days'))
  })
})
