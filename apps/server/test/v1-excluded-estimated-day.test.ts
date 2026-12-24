import { describe, it, expect, afterEach } from 'vitest'
import { dayMetricTarget, insertSample, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The exclude action of the Health and Recovery rows on a day whose HRV and oxygen are estimated
// (readings, no daily summary), over the routes the web uses: the write, then every read that shows it.
let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

const ORIGIN = { origin: 'http://localhost:4235', host: 'localhost:4235' }
const DAY = '2026-08-12'
const OTHER = '2026-08-13'

async function setup() {
  harness = await withServer()
  const h = harness
  h.clock.nowMs = Date.parse('2026-09-20T10:00:00Z')
  const token = await h.signIn()
  const { instance } = h.app.haelan
  instance.db.insert(schema.sources).values({ id: 'phone', personId: 'p1', externalId: 'phone', displayName: 'phone', kind: 'device', createdAtMs: 0 }).run()
  for (const localDate of [DAY, OTHER]) {
    for (const [metric, value] of [['hrv', 40], ['spo2', 95]] as const) {
      insertSample(instance.db, { personId: 'p1', sourceId: 'phone', metric, utcMs: Date.parse(`${localDate}T02:00:00Z`), tzOffsetMinutes: 120, value })
    }
    const [weight, bodyFat] = localDate === DAY ? [80_000, 25] : [80_600, 26]
    for (const [metric, value] of [['weight', weight], ['body_fat', bodyFat]] as const) {
      insertSample(instance.db, { personId: 'p1', sourceId: 'phone', metric, utcMs: Date.parse(`${localDate}T06:00:00Z`), tzOffsetMinutes: 120, value })
    }
    instance.deriveQueue.markDirty({ personId: 'p1', localDate, nowMs: h.clock.nowMs })
  }
  const send = async (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object, headers: Record<string, string> = {}) => h.app.inject({
    method, url: `/api/v1/p/p1${path}`, payload, headers: { authorization: `Bearer ${token}`, ...ORIGIN, ...headers },
  })
  const exclude = async (metric: string) => {
    const response = await send('POST', '/overrides', { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: DAY, metric }), action: 'exclude', reason: 'strap was loose' })
    expect(response.json()).toMatchObject({ applied: true })
    return response.json().id as string
  }
  // Any override write drains the queue, which derives the readings seeded above.
  await send('POST', '/overrides', { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: DAY, metric: 'steps' }), action: 'exclude', reason: 'drain' })
  return { send, exclude }
}

interface Figure { metric: string, daily: { from: string, value: number | null }[] }
const on = (figures: Figure[], metric: string, date: string) =>
  figures.find((f) => f.metric === metric)!.daily.find((p) => p.from === date)!.value

describe('excluding an estimated day', () => {
  it('empties the row on Health and Recovery, and undoing it brings the value back', async () => {
    const { send, exclude } = await setup()
    const rows = async () => {
      const health = (await send('GET', `/health/period?range=week&anchor=${DAY}`)).json().vitals as Figure[]
      const recovery = (await send('GET', `/recovery/period?range=week&anchor=${DAY}`)).json().figures as Figure[]
      return [on(health, 'daily_hrv', DAY), on(recovery, 'daily_hrv', DAY), on(health, 'daily_spo2', DAY), on(health, 'daily_hrv', OTHER)]
    }
    expect(await rows()).toEqual([40, 40, 95, 40])
    const ids = [await exclude('daily_hrv'), await exclude('daily_spo2')]
    expect(await rows()).toEqual([null, null, null, 40])
    for (const id of ids) expect((await send('DELETE', `/overrides/${id}`)).statusCode).toBe(200)
    expect(await rows()).toEqual([40, 40, 95, 40])
  })

  it('leaves the day out of the series and the export, and a cached series is not confirmed', async () => {
    const { send, exclude } = await setup()
    const query = `metric=daily_hrv&agg=last&from=${DAY}&to=${OTHER}`
    const before = await send('GET', `/series?${query}`)
    expect(before.json().daily_hrv.points).toHaveLength(2)
    await exclude('daily_hrv')
    const after = await send('GET', `/series?${query}`, undefined, { 'if-none-match': before.headers.etag as string })
    expect(after.statusCode).toBe(200)
    expect(after.json().daily_hrv.points.map((p: { localDate: string }) => p.localDate)).toEqual([OTHER])
    const csv = (await send('GET', `/export?format=csv&${query}`)).body
    expect(csv).toContain(OTHER)
    expect(csv).not.toContain(DAY)
  })
})

describe('excluding a weigh-in', () => {
  it('loses an excluded weigh-in on the next read and gets it back', async () => {
    const { send, exclude } = await setup()
    const read = async () => (await send('GET', `/weight/period?range=week&anchor=${DAY}`)).json()
    const before = await read()
    expect(before.readings).toEqual([
      { localDate: OTHER, weight: 80_600, bodyFat: 26, excludedBy: null, bodyFatExcludedBy: null },
      { localDate: DAY, weight: 80_000, bodyFat: 25, excludedBy: null, bodyFatExcludedBy: null },
    ])
    const id = await exclude('weight')
    const after = await read()
    // The day stays listed with the override that emptied it; its body fat goes with the weigh-in.
    expect(after.readings).toEqual([
      { localDate: OTHER, weight: 80_600, bodyFat: 26, excludedBy: null, bodyFatExcludedBy: null },
      { localDate: DAY, weight: null, bodyFat: null, excludedBy: id, bodyFatExcludedBy: null },
    ])
    expect(after.weight.points.map((p: { localDate: string }) => p.localDate)).toEqual([OTHER])
    expect(after.parts[0].points.map((p: { localDate: string }) => p.localDate)).toEqual([OTHER])
    expect((await send('DELETE', `/overrides/${id}`)).statusCode).toBe(200)
    expect(await read()).toEqual(before)
  })
})
