import { afterEach, describe, expect, it } from 'vitest'
import { DERIVATION_VERSION, schema, shiftLocalDate } from '@haelan/core'
import type { ActivityDay, ActivityPeriod, AllTime, BodyAgeRead, Glance, HealthDay, HealthPeriod, MoreOverview, NutritionDay, NutritionPeriod, RecoveryPeriod, WeightPeriod } from '@haelan/core'
import { eq } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The day reads and the overview the app draws its small screens from. Each figure has to be the one
// the website prints, so most of these compare a route with the route behind that page.

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// 12:00 in Europe/Amsterdam, so p1's today is 2026-09-10.
const NOW_MS = Date.parse('2026-09-10T10:00:00Z')
const TODAY = '2026-09-10'
const YESTERDAY = '2026-09-09'

async function started(): Promise<{ h: Harness, read: <T>(path: string) => Promise<T>, get: (path: string, headers?: Record<string, string>) => Promise<LightMyRequestResponse> }> {
  harness = await withServer()
  harness.clock.nowMs = NOW_MS
  // Signing in is what creates p1.
  const token = await harness.signIn()
  const h = harness
  h.app.haelan.instance.db.insert(schema.sources).values({
    id: 'a', personId: 'p1', externalId: 'a', displayName: 'a', kind: 'device', createdAtMs: 0,
  }).run()
  const get = (path: string, headers: Record<string, string> = {}) =>
    h.app.inject({ method: 'GET', url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}`, ...headers } })
  return {
    h, get,
    read: async <T>(path: string) => {
      const response = await get(path)
      expect(response.statusCode, path).toBe(200)
      return response.json() as T
    },
  }
}

/** One value a day over the hundred days up to today, none where it answers null. */
function seed(h: Harness, metric: string, agg: 'last' | 'sum', value: (date: string, i: number) => number | null): void {
  const rows = Array.from({ length: 100 }, (_, i) => shiftLocalDate(TODAY, i - 99)).flatMap((localDate, i) => {
    const v = value(localDate, i)
    return v === null ? [] : [{
      personId: 'p1', localDate, metric, agg, source: 'merged', value: v, coverage: 1, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }]
  })
  h.app.haelan.instance.db.insert(schema.daily).values(rows).run()
}
const around = (level: number, by: number) => (_: string, i: number) => level + (i % 2 === 0 ? by : -by)

/** Everything the three routes read, at more digits than any of them sends. */
function seedPerson(h: Harness): void {
  h.app.haelan.instance.db.update(schema.people).set({ birthDate: '1990-06-15', sex: 'male' }).where(eq(schema.people.id, 'p1')).run()
  seed(h, 'daily_vo2_max', 'last', () => 45.04)
  seed(h, 'resting_heart_rate', 'last', (d, i) => around(55.04, 1)(d, i))
  seed(h, 'daily_hrv', 'last', (d, i) => around(45.04, 3)(d, i))
  seed(h, 'daily_spo2', 'last', (d, i) => (d === TODAY ? 92.04 : around(96.04, 0.5)(d, i)))
  seed(h, 'sleep_temperature', 'last', (d, i) => (d === TODAY ? 34.91 : around(34.04, 0.2)(d, i)))
  seed(h, 'blood_glucose', 'last', (d) => (d === YESTERDAY ? 101.4 : null))
  seed(h, 'sleep_asleep_minutes', 'sum', (_, i) => 420.3 + (i % 5))
  seed(h, 'sleep_bedtime_minutes', 'last', (_, i) => -30 + (i % 5) * 10)
  seed(h, 'distance', 'sum', (d, i) => (d === TODAY ? 4_200_000.4 : around(7_000_000.4, 100_000)(d, i)))
  seed(h, 'active_energy', 'sum', (d, i) => around(500.4, 10)(d, i))
  seed(h, 'active_zone_minutes_cardio', 'sum', () => 5.4)
  seed(h, 'steps', 'sum', (d, i) => (d === '2026-08-20' ? 25_000 : 8000 + i))
  seed(h, 'weight', 'last', (_, i) => (i % 3 === 0 ? 84_000 + (i % 2) * 700 : null))
  seed(h, 'nutrition', 'sum', (d, i) => (d === TODAY ? null : 2000.4 + (i % 3) * 100))
  for (const [metric, grams] of [['protein', 100.4], ['carbohydrates', 210.6], ['total_fat', 70.2]] as const) seed(h, metric, 'sum', () => grams)
  const startMs = Date.parse(`${YESTERDAY}T08:00:00Z`)
  h.app.haelan.instance.db.insert(schema.sessions).values({
    id: 'food', personId: 'p1', sourceId: 'a', kind: 'food', externalId: 'food', startMs, startOffsetMinutes: 120,
    endMs: startMs + 60_000, endOffsetMinutes: 120, localDate: YESTERDAY, rawPayloadId: null,
    attrs: JSON.stringify({ name: 'Soup', mealType: 'LUNCH', kcal: 2000, nutrients: {} }),
  }).run()
}

describe('GET /health/day/:localDate', () => {
  it('counts the day as the period counts it, at the precision the page prints', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const day = await read<HealthDay>(`/health/day/${TODAY}`)
    const { days } = await read<HealthPeriod>(`/health/period?range=week&anchor=${TODAY}`)
    expect(day.summary).toEqual({ outside: 2, of: 4, reason: null })
    expect(days.at(-1)).toEqual({ localDate: TODAY, outside: 2, of: 4 })
    expect(day.vitals.map((f) => f.metric)).toEqual(['daily_spo2', 'sleep_temperature', 'resting_heart_rate', 'daily_hrv'])
    expect(day.vitals.map((f) => f.value)).toEqual([92, 34.9, 54, 42])
    expect(day.skinTemperatureDeviation).toBe(0.9)
    expect(day.latest).toEqual({
      ecg: null, rhythm: null, bodyTemperature: null, bloodGlucose: { localDate: YESTERDAY, value: 101, unit: 'mg_dl', precision: 0 },
    })
  })
})

describe('GET /activity/day/:localDate', () => {
  it('sends today, which the period leaves out, without judging it', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const day = await read<ActivityDay>(`/activity/day/${TODAY}`)
    expect(day).toMatchObject({
      localDate: TODAY, today: TODAY, distance: { value: 4_200_000, standing: null }, activeEnergy: { standing: null },
      zoneMinutes: { fatBurn: 0, cardio: 5, peak: 0 },
    })
    expect(day.stepsDays).toEqual(Array.from({ length: 7 }, (_, i) => shiftLocalDate(TODAY, i - 6)))
  })

  it('agrees with the period on a finished day', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const { figures } = await read<ActivityPeriod>(`/activity/period?range=week&anchor=${YESTERDAY}`)
    const day = await read<ActivityDay>(`/activity/day/${YESTERDAY}`)
    for (const [figure, metric] of [[day.distance, 'distance'], [day.activeEnergy, 'active_energy']] as const) {
      const { value, band, standing, judged } = figures.find((f) => f.metric === metric)!.daily.find((p) => p.from === YESTERDAY)!
      expect(standing, metric).not.toBeNull()
      expect(figure).toMatchObject({ value, baseline: band, standing, judged })
    }
  })

  it('sends the days before it, each at the precision and with the verdict the period gives it', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const { figures } = await read<ActivityPeriod>(`/activity/period?range=7days&anchor=${YESTERDAY}`)
    const day = await read<ActivityDay>(`/activity/day/${YESTERDAY}`)
    for (const [figure, metric] of [[day.distance, 'distance'], [day.activeEnergy, 'active_energy']] as const) {
      const drawn = figures.find((f) => f.metric === metric)!.daily
      expect(figure.strip, metric).toHaveLength(7)
      expect(figure.strip).toMatchObject(drawn.map(({ from, value, standing, judged }) => ({ localDate: from, value, standing, judged })))
    }
  })
})

describe('GET /more', () => {
  it('sends for each page the number that page prints', async () => {
    const { h, read } = await started()
    seedPerson(h)
    h.app.haelan.instance.moods.put({ personId: 'p1', localDate: TODAY, score: 4, nowMs: NOW_MS })
    const more = await read<MoreOverview>('/more')
    const { current } = await read<BodyAgeRead>('/body-age')
    const { weight } = await read<WeightPeriod>(`/weight/period?range=month&anchor=${TODAY}`)
    const { newest, records } = await read<AllTime>('/all-time')
    const { log } = await read<NutritionPeriod>(`/nutrition/period?range=week&anchor=${TODAY}`)
    expect(current?.enough).toBe(true)
    expect(newest).toEqual({ of: 'day', metric: 'steps' })
    expect(log[0]).toMatchObject({ localDate: YESTERDAY })
    expect(more).toEqual({
      bodyAge: { years: current?.enough ? current.bodyAge : null },
      health: { outside: 2, of: 4, localDate: TODAY },
      weight: { grams: weight!.value, localDate: weight!.lastDate },
      nutrition: { kcal: log[0]!.kcal, localDate: YESTERDAY },
      logbook: { today: 1 },
      records: { newest, value: records.find((r) => r.metric === 'steps')!.value },
    })
  })

  it('hides Nutrition once both of its types are switched off', async () => {
    const { h, read } = await started()
    seedPerson(h)
    expect((await read<MoreOverview>('/more')).nutrition).not.toBeNull()
    h.app.haelan.instance.excludedDataTypes.setFor({ personId: 'p1', dataTypeIds: ['nutrition-log', 'hydration-log'], nowMs: NOW_MS })
    expect((await read<MoreOverview>('/more')).nutrition).toBeNull()
  })
})

describe('what the older reads gained', () => {
  it('judges the index on the glance as the Recovery page judges that day', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const { recovery } = await read<Glance>('/glance')
    const { hero, sleep } = await read<RecoveryPeriod>(`/recovery/period?range=week&anchor=${TODAY}`)
    const point = hero.daily.find((p) => p.from === TODAY)!
    expect(recovery.indexStanding).not.toBeNull()
    expect([recovery.indexStanding, recovery.indexJudged]).toEqual([point.standing, point.judged])
    expect(Number.isInteger(sleep!.value)).toBe(true)
    expect(sleep!.daily.every((p) => p.value === null || Number.isInteger(p.value))).toBe(true)
  })

  it('drops the days of the sleep figure where the page draws weeks', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const { sleep } = await read<RecoveryPeriod>(`/recovery/period?range=3months&anchor=${TODAY}`)
    expect(sleep).toMatchObject({ daily: [] })
    expect(sleep!.weekly).not.toBeNull()
  })

  it('sends a day of food with whole grams, its shares from those, and its verdict from the calories printed', async () => {
    const { h, read } = await started()
    seedPerson(h)
    const day = await read<NutritionDay>(`/nutrition/day/${YESTERDAY}`)
    expect(day.macros).toMatchObject({ protein: 100, carbs: 211, fat: 70 })
    const { protein, carbs, fat } = day.macros!.shares
    expect(protein + carbs + fat).toBe(100)
    const { calories } = await read<NutritionPeriod>(`/nutrition/period?range=week&anchor=${YESTERDAY}`)
    const point = calories!.figure.daily.find((p) => p.from === YESTERDAY)!
    expect(point.standing).not.toBeNull()
    expect([day.kcal, day.usual, day.standing]).toEqual([point.value, point.band, point.standing])
  })
})

describe('the rules the three routes share', () => {
  it('answers 304 to its own ETag, and 200 once a figure moved', async () => {
    const { h, get } = await started()
    seedPerson(h)
    const paths = [`/health/day/${TODAY}`, `/activity/day/${TODAY}`, '/more']
    const tags = new Map<string, string>()
    for (const path of paths) {
      const first = await get(path)
      expect(first.statusCode, path).toBe(200)
      tags.set(path, first.headers.etag as string)
      const second = await get(path, { 'if-none-match': tags.get(path)! })
      expect([second.statusCode, second.body], path).toEqual([304, ''])
    }
    const { db } = h.app.haelan.instance
    for (const metric of ['daily_spo2', 'distance']) db.update(schema.daily).set({ value: 96 }).where(eq(schema.daily.metric, metric)).run()
    for (const path of paths) expect((await get(path, { 'if-none-match': tags.get(path)! })).statusCode, path).toBe(200)
  })

  it('refuses another person', async () => {
    const { h } = await started()
    const token = await h.signIn()
    const { personId } = await h.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    for (const path of [`health/day/${TODAY}`, `activity/day/${TODAY}`, 'more']) {
      const response = await h.app.inject({ method: 'GET', url: `/api/v1/p/${personId}/${path}`, headers: { authorization: `Bearer ${token}` } })
      expect(response.statusCode, path).toBe(403)
    }
  })

  it('answers 400 for a malformed day and for one after today, and an empty day for one without data', async () => {
    const { get, read } = await started()
    for (const page of ['health', 'activity']) {
      for (const date of ['2026-09-11', '2026-02-30', 'yesterday']) {
        const response = await get(`/${page}/day/${date}`)
        expect(response.statusCode, `${page} ${date}`).toBe(400)
        expect(response.json()).toMatchObject({ error: { kind: 'config' } })
      }
    }
    expect(await read(`/health/day/${TODAY}`)).toMatchObject({ summary: { outside: 0, of: 0, reason: 'no-data' }, vitals: [], skinTemperatureDeviation: null })
    expect(await read(`/activity/day/${TODAY}`)).toMatchObject({ distance: { value: null }, stepsDays: [], zoneMinutes: null })
    expect(await read('/more')).toEqual({ bodyAge: null, health: null, weight: null, nutrition: null, logbook: { today: 0 }, records: null })
  })
})
