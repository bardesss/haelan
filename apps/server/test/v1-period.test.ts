import { describe, it, expect, afterEach } from 'vitest'
import { DERIVATION_VERSION, highOf, insertSample, lowOf, periodBounds, PersonQuery, schema, shiftLocalDate } from '@haelan/core'
import type {
  ActivityPeriod, BodyFigure, HealthPeriod, PeriodFigure, PeriodStripPoint, RecoveryDay, RecoveryPeriod, SleepPeriod, WeightPeriod,
} from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'
import {
  roundActivityPeriod, roundHealthPeriod, roundPeriodFigure, roundRecoveryPeriod, roundSleepPeriod, roundWeightPeriod,
} from '../src/routes/v1/period.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// 12:00 in Europe/Amsterdam (every harness person's zone), a Thursday, so p1's today is 2026-09-10.
const NOW_MS = Date.parse('2026-09-10T10:00:00Z')
// A finished Monday-to-Sunday week before today, and the first day of the twelve weeks it is judged against.
const WEEK = '2026-08-31'
const HISTORY_FROM = shiftLocalDate(WEEK, -7 * 12)

async function get(h: Harness, token: string, path: string, extraHeaders: Record<string, string> = {}) {
  return h.app.inject({ method: 'GET', url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}`, ...extraHeaders } })
}

function seedDaily(h: Harness, localDate: string, metric: string, value: number): void {
  seedDailyAgg(h, localDate, metric, 'sum', value)
}

function seedDailyAgg(h: Harness, localDate: string, metric: string, agg: string, value: number): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: 'p1', localDate, metric, agg, source: 'merged', value, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }).run()
}

function seedSource(h: Harness, id: string): void {
  h.app.haelan.instance.db.insert(schema.sources).values({
    id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0,
  }).run()
}

/** Twelve weeks of nights at `usual` before WEEK, then WEEK's seven nights at `week`. */
function seedSleep(h: Harness, usual: number, week: number): void {
  for (let d = HISTORY_FROM; d < WEEK; d = shiftLocalDate(d, 1)) seedDaily(h, d, 'sleep_asleep_minutes', usual)
  for (let i = 0; i < 7; i += 1) seedDaily(h, shiftLocalDate(WEEK, i), 'sleep_asleep_minutes', week)
}

async function started(): Promise<{ h: Harness, token: string }> {
  harness = await withServer()
  harness.clock.nowMs = NOW_MS
  return { h: harness, token: await harness.signIn() }
}

describe('GET /sleep/period and /activity/period', () => {
  it('answers each overview for the period periodBounds names', async () => {
    const { h, token } = await started()
    seedSleep(h, 400, 400)
    for (const [path, range] of [['/sleep/period', 'month'], ['/activity/period', '3months']] as const) {
      const response = await get(h, token, `${path}?range=${range}&anchor=2026-08-14`)
      expect(response.statusCode).toBe(200)
      const { from, to } = periodBounds(range, '2026-08-14')
      expect(response.json().period).toMatchObject({ range, from, to })
    }
  })

  it('lists the days resting on the zone formula on the activity overview', async () => {
    const { h, token } = await started()
    const response = await get(h, token, '/activity/period?range=month&anchor=2026-08-14')
    expect(response.statusCode).toBe(200)
    expect(response.json().zoneFormulaDays).toEqual([])
  })

  it('refuses a day range, an unknown range, a missing or malformed anchor and a period not yet started', async () => {
    const { h, token } = await started()
    for (const path of ['/sleep/period', '/activity/period']) {
      for (const query of [
        'range=day&anchor=2026-09-01', 'range=quarter&anchor=2026-09-01', 'anchor=2026-09-01',
        'range=month', 'range=month&anchor=2026-13-01', 'range=week&anchor=2026-09-14',
      ]) {
        const response = await get(h, token, `${path}?${query}`)
        expect(response.statusCode, `${path}?${query}`).toBe(400)
        expect(response.json()).toMatchObject({ error: { kind: 'config' } })
      }
    }
    // The running week is not a future one: it started on Monday.
    expect((await get(h, token, '/sleep/period?range=week&anchor=2026-09-10')).statusCode).toBe(200)
  })

  it('answers 304 to a repeat request carrying the first one\'s ETag', async () => {
    const { h, token } = await started()
    seedSleep(h, 400, 400)
    for (const path of ['/sleep/period', '/activity/period']) {
      const first = await get(h, token, `${path}?range=week&anchor=${WEEK}`)
      expect(first.statusCode).toBe(200)
      const again = await get(h, token, `${path}?range=week&anchor=${WEEK}`, { 'if-none-match': first.headers.etag as string })
      expect(again.statusCode).toBe(304)
    }
  })

  // Twelve weeks at 400 make a usual of exactly 400 (no spread). Core judges the week's 400.4 above
  // it, and so better; on the wire both are 400, so the page must say within and claim no verdict.
  it('re-judges the hero and every day on the rounded numbers, and counts the days as drawn', async () => {
    const { h, token } = await started()
    seedSleep(h, 400, 400.4)
    const body = (await get(h, token, `/sleep/period?range=week&anchor=${WEEK}`)).json()
    expect(body.hero.value).toBe(400)
    expect(body.hero.usual).toMatchObject({ center: 400, low: 400, high: 400, thin: false })
    expect(body.hero.standing).toBe('within')
    expect(body.hero.judged).toBeNull()
    // Each night sits a hair above its own band before rounding and on its edge after.
    expect(body.hero.daily.map((p: PeriodStripPoint) => p.standing)).toEqual(Array(7).fill('within'))
    expect(body.hero.counts).toEqual({ within: 7, above: 0, below: 0, unjudged: 0 })
    expect(body.nights).toHaveLength(7)
    expect(body.nights.every((n: { good: boolean, asleepMinutes: number }) => !n.good && n.asleepMinutes === 400)).toBe(true)
  })

  // The flag the CSV export carries, over the wire of every page that draws HRV: only on the filled
  // day, and through the rounding, which builds each point again.
  it('says which HRV days were filled from the intraday average, and nothing about the others', async () => {
    const { h, token } = await started()
    seedDailyAgg(h, '2026-09-01', 'daily_hrv', 'last', 45.04)
    seedDailyAgg(h, '2026-09-02', 'hrv', 'mean', 41.26)
    for (const [path, section] of [['/health/period', 'vitals'], ['/recovery/period', 'figures'], ['/sleep/period', 'mornings']] as const) {
      const body = (await get(h, token, `${path}?range=week&anchor=${WEEK}`)).json()
      const hrv = body[section].find((f: PeriodFigure) => f.metric === 'daily_hrv') as PeriodFigure
      expect(hrv.daily.flatMap((p) => ('filledDays' in p ? [[p.from, p.filledDays]] : [])), path).toEqual([['2026-09-02', 1]])
    }
  })

  it('treats source=all as no source, and refuses an unknown or derived source as /insights does', async () => {
    const { h, token } = await started()
    seedSource(h, 'watch')
    seedSleep(h, 400, 410)
    for (const path of ['/sleep/period', '/activity/period']) {
      const bare = await get(h, token, `${path}?range=week&anchor=${WEEK}`)
      const all = await get(h, token, `${path}?range=week&anchor=${WEEK}&source=all`)
      expect(all.statusCode).toBe(200)
      expect(all.body).toBe(bare.body)
      expect((await get(h, token, `${path}?range=week&anchor=${WEEK}&source=watch`)).statusCode).toBe(200)
      for (const source of ['nope', 'merged']) {
        const refused = await get(h, token, `${path}?range=week&anchor=${WEEK}&source=${source}`)
        expect(refused.statusCode, `${path} ${source}`).toBe(400)
        expect(refused.json()).toMatchObject({ error: { kind: 'config' } })
      }
    }
    // /insights answers an unknown source the same way.
    expect((await get(h, token, '/insights?metric=steps&agg=sum&from=2026-08-01&to=2026-08-31&source=nope')).statusCode).toBe(400)
  })

  it('passes the person\'s own sleep target and baseline choice to the balance', async () => {
    const { h, token } = await started()
    seedSleep(h, 400, 400)
    const people = h.app.haelan.stores.people
    // With the baseline on and a full twelve weeks behind it, the line is the usual.
    const onBaseline = (await get(h, token, `/sleep/period?range=week&anchor=${WEEK}`)).json()
    expect(onBaseline.balance.zeroLine).toEqual({ minutes: 400, source: 'baseline' })
    people.setSleepUseBaseline('p1', false)
    people.setSleepTargetMinutes('p1', 480)
    const target = (await get(h, token, `/sleep/period?range=week&anchor=${WEEK}`)).json()
    expect(target.balance.zeroLine).toEqual({ minutes: 480, source: 'target' })
    expect(target.balance.total).toBe(7 * (400 - 480))
    people.setSleepTargetMinutes('p1', 450)
    expect((await get(h, token, `/sleep/period?range=week&anchor=${WEEK}`)).json().balance.zeroLine).toEqual({ minutes: 450, source: 'target' })
  })
})

// Every figure in a section, however deep, found the way trimForWire finds them.
interface WireFigure { daily: unknown[], weekly: unknown[] | null, counts: Record<string, number> }
function figuresIn(value: unknown): WireFigure[] {
  if (typeof value !== 'object' || value === null) return []
  if ('daily' in value && 'counts' in value) return [value as unknown as WireFigure]
  return Object.values(value).flatMap(figuresIn)
}

function sections(body: Record<string, unknown>) {
  const { hero, more, ...rest } = body
  return { hero: hero as { daily: unknown[] }, more: figuresIn(more), others: figuresIn(rest) }
}

describe('the wire trims the strips the page never draws', () => {
  it("recovery and health send somebody's first days too", async () => {
    const { h, token } = await started()
    for (const d of ['2025-03-04', '2025-03-06']) {
      for (const metric of ['resting_heart_rate', 'daily_hrv']) seedDailyAgg(h, d, metric, 'last', 60)
    }
    for (const path of ['/recovery/period', '/health/period']) {
      const { others } = sections((await get(h, token, `${path}?range=year&anchor=2025-03-05`)).json())
      const recorded = others.filter((f) => Object.values(f.counts).some((n) => n > 0))
      expect(recorded.length, path).toBeGreaterThan(0)
      for (const f of recorded) expect((f.daily as PeriodStripPoint[]).map((day) => day.from)).toEqual(['2025-03-04', '2025-03-05', '2025-03-06'])
    }
  })

  // Ten days in 2025, so every section shows; the year and quarter asked for are finished ones.
  function seedYear(h: Harness, days = Array.from({ length: 10 }, (_, i) => i)): void {
    for (const i of days) {
      const d = shiftLocalDate('2025-03-01', i)
      for (const metric of ['sleep_asleep_minutes', 'sleep_deep_minutes', 'sleep_light_minutes', 'sleep_in_bed_minutes', 'steps', 'distance', 'active_minutes_light', 'total_calories']) {
        seedDaily(h, d, metric, 100 + i)
      }
      for (const metric of ['sleep_bedtime_minutes', 'sleep_waketime_minutes', 'resting_heart_rate']) seedDailyAgg(h, d, metric, 'last', 60 + i)
    }
  }

  for (const path of ['/sleep/period', '/activity/period']) {
    for (const range of ['year', '3months'] as const) {
      it(`${path} ${range}: the hero keeps its days, the rest keep only weeks, and more keeps neither`, async () => {
        const { h, token } = await started()
        seedYear(h)
        const body = (await get(h, token, `${path}?range=${range}&anchor=2025-03-05`)).json()
        const { hero, more, others } = sections(body)
        expect(hero.daily.length).toBeGreaterThan(range === 'year' ? 300 : 80)
        expect(others.length).toBeGreaterThan(1)
        for (const f of others) {
          expect(f.daily).toHaveLength(0)
          expect(f.weekly).not.toBeNull()
        }
        expect(more.length).toBeGreaterThan(0)
        for (const f of more) expect([f.daily.length, f.weekly]).toEqual([0, null])
        // Counts were taken before the trim, from the days no longer sent.
        expect(others.some((f) => Object.values(f.counts).some((n) => n > 0))).toBe(true)
      })
    }

    it(`${path} year: somebody's first days go along where no week has a value yet`, async () => {
      const { h, token } = await started()
      seedYear(h, [3, 5])
      const { others } = sections((await get(h, token, `${path}?range=year&anchor=2025-03-05`)).json())
      expect(others.length).toBeGreaterThan(1)
      for (const f of others) {
        expect((f.weekly as PeriodStripPoint[]).every((week) => week.value === null)).toBe(true)
        expect((f.daily as PeriodStripPoint[]).map((day) => [day.from, day.value !== null])).toEqual([
          ['2025-03-04', true], ['2025-03-05', false], ['2025-03-06', true],
        ])
      }
    })

    it(`${path} year: days over more than a month are not sent, so one recorded now and then has none`, async () => {
      for (const [last, sent] of [[33, 31], [34, 0]] as const) {
        const { h, token } = await started()
        seedYear(h, [3, last])
        const { others } = sections((await get(h, token, `${path}?range=year&anchor=2025-03-05`)).json())
        expect(others.length).toBeGreaterThan(1)
        for (const f of others) expect(f.daily).toHaveLength(sent)
      }
    })

    it(`${path} month: the other figures keep their days, more still keeps none`, async () => {
      const { h, token } = await started()
      seedYear(h)
      const body = (await get(h, token, `${path}?range=month&anchor=2025-03-05`)).json()
      const { hero, more, others } = sections(body)
      expect(hero.daily.length).toBe(31)
      expect(others.length).toBeGreaterThan(1)
      for (const f of others) expect(f.daily).toHaveLength(31)
      expect(more.length).toBeGreaterThan(0)
      for (const f of more) expect([f.daily.length, f.weekly]).toEqual([0, null])
    })
  }
})

// The rounding itself, on synthetic figures, so each rule is pinned by the number it changes.
const band = (center: number, low: number, high: number) => ({ center, low, high, thin: false })
const WINDOW = { unit: 'week' as const, count: 12, from: '2026-06-08', to: '2026-08-30' }

function point(from: string, value: number | null, b: PeriodStripPoint['band'], standing: PeriodStripPoint['standing'], judged: PeriodStripPoint['judged']): PeriodStripPoint {
  return { from, to: from, value, band: b, standing, judged, days: value === null ? 0 : 1 }
}

function figure(over: Partial<PeriodFigure> = {}): PeriodFigure {
  return {
    metric: 'sleep_asleep_minutes', unit: 'minutes', precision: 0, direction: 'up', per: 'day',
    value: 400.4, total: 2802.8, days: 7, usual: { ...band(400.2, 399.8, 400.3), window: WINDOW, periods: 12 },
    usualTotal: null, totalStanding: null, totalJudged: null,
    standing: 'above', judged: 'better', reason: null, counts: { within: 0, above: 1, below: 1, unjudged: 0 },
    daily: [
      point('2026-08-31', 400.4, band(400, 400, 400), 'above', 'better'),
      point('2026-09-01', 380, band(400, 390, 410), 'below', 'worse'),
    ],
    weekly: null,
    ...over,
  }
}

describe('roundPeriodFigure', () => {
  it('rounds the value, total, usual, days and weeks, and re-judges each on its rounded pair', () => {
    const rounded = roundPeriodFigure(figure({
      weekly: [{ ...point('2026-08-31', 400.3, band(400, 400, 400), 'above', 'better'), to: '2026-09-06', days: 7 }],
    }))
    expect(rounded.value).toBe(400)
    expect(rounded.total).toBe(2803)
    expect(rounded.usual).toEqual({ center: 400, low: 400, high: 400, thin: false, window: WINDOW, periods: 12 })
    expect([rounded.standing, rounded.judged]).toEqual(['within', null])
    expect(rounded.daily.map((p) => [p.value, p.standing, p.judged])).toEqual([[400, 'within', null], [380, 'below', 'worse']])
    expect(rounded.weekly!.map((p) => [p.value, p.standing, p.judged])).toEqual([[400, 'within', null]])
    expect(rounded.counts).toEqual({ within: 1, above: 0, below: 1, unjudged: 0 })
  })

  it('rounds the usual of the total and judges the rounded total against it again', () => {
    const rounded = roundPeriodFigure(figure({
      usualTotal: { ...band(2700, 2600.2, 2802.6), window: WINDOW, periods: 12 }, totalStanding: 'above', totalJudged: 'better',
    }))
    // 2802.8 is above 2802.6, but 2803 is not above the 2803 the page prints.
    expect(rounded.usualTotal).toEqual({ center: 2700, low: 2600, high: 2803, thin: false, window: WINDOW, periods: 12 })
    expect([rounded.totalStanding, rounded.totalJudged]).toEqual(['within', null])
  })

  it("keeps a total core left unjudged, for a running period or one under 70% of its days", () => {
    const rounded = roundPeriodFigure(figure({
      usualTotal: { ...band(2000, 1900, 2100), window: WINDOW, periods: 12 }, totalStanding: null, totalJudged: null,
    }))
    expect([rounded.totalStanding, rounded.totalJudged]).toEqual([null, null])
  })

  it('keeps a standing core left null, and the reason with it', () => {
    const rounded = roundPeriodFigure(figure({ standing: null, judged: null, reason: 'too-few-days' }))
    expect([rounded.standing, rounded.judged, rounded.reason]).toEqual([null, null, 'too-few-days'])
  })
})

const HEADER = { range: 'week' as const, from: '2026-08-31', to: '2026-09-06', today: '2026-09-10', periodDays: 7, daysSoFar: 7, partial: false }

describe('roundSleepPeriod', () => {
  it('takes the high, the changes, the balance and the nights list again from the rounded hero', () => {
    const hero = figure({
      daily: [
        point('2026-08-31', 400.4, band(400, 400, 400), 'above', 'better'),
        point('2026-09-01', 400.6, band(401, 401, 401), 'below', 'worse'),
      ],
    })
    // Signed minutes from the wake day's midnight, as stored (derive/sleep.ts): 23:00 is -60.
    const bedtime = figure({
      metric: 'sleep_bedtime_minutes', direction: 'neutral', value: -59.6, total: null, usual: null, standing: null, judged: null,
      daily: [point('2026-08-31', -59.6, null, null, null), point('2026-09-01', -58.4, null, null, null)],
    })
    const period: SleepPeriod = {
      period: HEADER, hero,
      high: { localDate: '2026-09-01', value: 400.6, good: false },
      previous: { from: '2026-08-24', to: '2026-08-30', value: 390.6, delta: 9.8 },
      yearEarlier: { from: '2025-08-31', to: '2025-09-06', value: null, delta: null },
      figures: [bedtime],
      stages: { deep: null, light: null, rem: null, awake: null, shares: { deep: 0.20049, light: 0.5, rem: 0.2, awake: 0.09951 } },
      schedule: {
        bedtime, waketime: null, variability: null,
        sides: { weekday: { bedtimeMinutes: -59.6, waketimeMinutes: 420.6, nights: 5 }, weekend: null },
      },
      balance: {
        zeroLine: { minutes: 400.4, source: 'baseline' }, values: [0, 0.2], total: 0.2,
        weekly: [{ from: '2026-08-31', to: '2026-09-01', value: 0.2 }],
      },
      mornings: [], more: [],
      // The weekend flags are deliberately not these dates' own: the route passes a date's flag through.
      nights: [
        { localDate: '2026-09-01', sourceId: 'watch', asleepMinutes: 400.6, bedtimeMinutes: -58.4, waketimeMinutes: null, standing: 'below', judged: 'worse', good: false, weekend: true },
        { localDate: '2026-08-31', sourceId: 'watch', asleepMinutes: 400.4, bedtimeMinutes: -59.6, waketimeMinutes: null, standing: 'above', judged: 'better', good: true, weekend: false },
      ],
      months: [{ month: '2026-09', nights: 1, asleepMinutes: 400.6 }, { month: '2026-08', nights: 1, asleepMinutes: 400.4 }],
    }
    const rounded = roundSleepPeriod(period)
    expect(rounded.high).toEqual({ localDate: '2026-09-01', value: 401, good: false })
    // 400 against 391 is 9, though the unrounded difference is 9.8.
    expect(rounded.previous).toMatchObject({ value: 391, delta: 9 })
    expect(rounded.yearEarlier).toMatchObject({ value: null, delta: null })
    expect(rounded.stages.shares).toEqual({ deep: 0.2, light: 0.5, rem: 0.2, awake: 0.1 })
    expect(rounded.schedule.sides.weekday).toEqual({ bedtimeMinutes: -60, waketimeMinutes: 421, nights: 5 })
    expect(rounded.balance).toEqual({
      zeroLine: { minutes: 400, source: 'baseline' }, values: [0, 1], total: 1,
      weekly: [{ from: '2026-08-31', to: '2026-09-01', value: 1 }],
    })
    expect(rounded.nights).toEqual([
      { localDate: '2026-09-01', sourceId: 'watch', asleepMinutes: 401, bedtimeMinutes: -58, waketimeMinutes: null, standing: 'within', judged: null, good: false, weekend: true },
      { localDate: '2026-08-31', sourceId: 'watch', asleepMinutes: 400, bedtimeMinutes: -60, waketimeMinutes: null, standing: 'within', judged: null, good: false, weekend: false },
    ])
    expect(rounded.months).toEqual([{ month: '2026-09', nights: 1, asleepMinutes: 401 }, { month: '2026-08', nights: 1, asleepMinutes: 400 }])
    expect(rounded.figures[0]!.value).toBe(-60)
    expect(roundSleepPeriod({ ...period, balance: null }).balance).toBeNull()
  })

  it("rounds a month's mean of the rounded nights to the hero's precision", () => {
    const hero = figure({
      daily: [point('2026-09-01', 400.4, null, null, null), point('2026-09-02', 400.6, null, null, null)],
    })
    const empty = { deep: null, light: null, rem: null, awake: null, shares: null }
    const period: SleepPeriod = {
      period: HEADER, hero, high: null,
      previous: { from: '2026-08-24', to: '2026-08-30', value: null, delta: null },
      yearEarlier: { from: '2025-08-31', to: '2025-09-06', value: null, delta: null },
      figures: [], stages: empty,
      schedule: { bedtime: null, waketime: null, variability: null, sides: { weekday: null, weekend: null } },
      balance: null, mornings: [], more: [], nights: [], months: [],
    }
    // 400 and 401 average 400.5, sent whole.
    expect(roundSleepPeriod(period).months).toEqual([{ month: '2026-09', nights: 2, asleepMinutes: 401 }])
  })
})

describe('roundRecoveryPeriod', () => {
  function recovery(over: Partial<RecoveryPeriod> = {}): RecoveryPeriod {
    const hero = figure({
      metric: 'recovery_index', unit: 'score', precision: 0, value: 61, total: null, usual: null,
      daily: [point('2026-08-31', 61, band(50, 40, 60), 'above', 'better'), point('2026-09-01', 58, band(50, 40, 60), 'within', null)],
    })
    return {
      period: HEADER, hero,
      high: { localDate: '2026-08-31', value: 61, good: true },
      low: { localDate: '2026-09-01', value: 58, good: false },
      previous: { from: '2026-08-24', to: '2026-08-30', value: 55.6, delta: 5.4 },
      yearEarlier: { from: '2025-08-31', to: '2025-09-06', value: null, delta: null },
      carriedBy: 'hrv',
      figures: [figure({ metric: 'daily_hrv', unit: 'ms', value: 45.4, total: null })],
      sleep: figure({ metric: 'sleep_week_minutes', unit: 'minutes', precision: 0, value: 431.4, total: null }),
      stretch: {
        days: [
          { localDate: '2026-08-31', measured: true, rolling: 44.46, band: { low: 40.04, high: 49.96 }, side: 'within' },
          { localDate: '2026-09-01', measured: false, reason: 'thin-week' },
        ],
        weeks: [{ from: '2026-08-31', to: '2026-09-06', point: { localDate: '2026-08-31', measured: true, rolling: 44.46, band: { low: 40.04, high: 49.96 }, side: 'within' } }],
        runs: [], run: null,
      },
      days: [{
        localDate: '2026-08-31', score: 61, band: 'usual',
        inputs: [{ key: 'hrv', weight: 0.5, points: 7.46, contribution: 0.123456 }, { key: 'restingHeartRate', weight: 0.5, points: -2.04, contribution: -0.0124 }],
      }],
      method: {
        weights: { hrv: 0.4, restingHeartRate: 0.3, respiratoryRate: 0.15, sleep: 0.15 } as RecoveryPeriod['method']['weights'],
        usualBand: { low: 40, high: 60 }, baselineDays: 60,
        stretch: { weekDays: 7, minReadings: 4, band: 1, minRun: 3, lookbackDays: 90 },
      },
      ...over,
    }
  }

  it('rounds the hero and figures as every period figure, and takes high, low and the changes again from the rounded hero', () => {
    const base = recovery()
    const hero = figure({
      metric: 'recovery_index', unit: 'score', precision: 0, value: 60.6, total: null, usual: null,
      daily: [point('2026-08-31', 60.6, band(50, 40, 60), 'above', 'better'), point('2026-09-01', 57.4, band(50, 40, 60), 'within', null)],
    })
    const rounded = roundRecoveryPeriod({ ...base, hero })
    expect(rounded.hero.value).toBe(61)
    expect(rounded.hero.daily.map((p) => p.value)).toEqual([61, 57])
    expect(rounded.high).toEqual({ localDate: '2026-08-31', value: 61, good: true })
    expect(rounded.low).toEqual({ localDate: '2026-09-01', value: 57, good: false })
    // 61 against 56 is 5, though the unrounded difference is 5.4.
    expect(rounded.previous).toEqual({ from: '2026-08-24', to: '2026-08-30', value: 56, delta: 5 })
    expect(rounded.figures[0]!.value).toBe(45)
    expect(rounded.sleep!.value).toBe(431)
    expect(roundRecoveryPeriod(recovery({ sleep: null })).sleep).toBeNull()
    expect(rounded.carriedBy).toBe('hrv')
  })

  it('names what carried the period again from the rounded hero, whose standing rounding can move to within', () => {
    const days: RecoveryDay[] = [{
      localDate: '2026-08-31', score: 44, band: 'usual',
      inputs: [{ key: 'hrv', weight: 0.5, points: 3, contribution: 1 }, { key: 'restingHeartRate', weight: 0.5, points: -6, contribution: -2 }],
    }]
    // 44.48 is above a usual reaching 44.45, so HRV lifted it; at 44 against 44 it is within, and
    // below 50 the push that counts is the one down.
    const hero = figure({
      metric: 'recovery_index', unit: 'score', precision: 0, value: 44.48, total: null,
      usual: { ...band(40, 35, 44.45), window: WINDOW, periods: 12 }, standing: 'above', judged: 'better',
    })
    const rounded = roundRecoveryPeriod(recovery({ hero, days, carriedBy: 'hrv' }))
    expect(rounded.hero.standing).toBe('within')
    expect(rounded.carriedBy).toBe('restingHeartRate')
  })

  it("sends a tap panel input's points to a tenth and its contribution to a thousandth, leaving the rest of the day", () => {
    const rounded = roundRecoveryPeriod(recovery())
    expect(rounded.days).toEqual([{
      localDate: '2026-08-31', score: 61, band: 'usual',
      inputs: [{ key: 'hrv', weight: 0.5, points: 7.5, contribution: 0.123 }, { key: 'restingHeartRate', weight: 0.5, points: -2, contribution: -0.012 }],
    }])
  })

  it("sends the stretch's rolling mean and band to the HRV metric's precision, and keeps unmeasured days, runs and the run as they are", () => {
    const run = { side: 'below' as const, days: 4, capped: false, since: '2026-08-31', sideNights: 4, weekReadings: 5, filledDays: 0 }
    const rounded = roundRecoveryPeriod(recovery({
      stretch: { ...recovery().stretch!, runs: [{ from: '2026-08-31', to: '2026-09-01', side: 'below' }], run },
    }))
    expect(rounded.stretch!.days).toEqual([
      { localDate: '2026-08-31', measured: true, rolling: 44, band: { low: 40, high: 50 }, side: 'within' },
      { localDate: '2026-09-01', measured: false, reason: 'thin-week' },
    ])
    expect(rounded.stretch!.weeks![0]!.point).toEqual({ localDate: '2026-08-31', measured: true, rolling: 44, band: { low: 40, high: 50 }, side: 'within' })
    expect(rounded.stretch!.runs).toEqual([{ from: '2026-08-31', to: '2026-09-01', side: 'below' }])
    expect(rounded.stretch!.run).toEqual(run)
  })

  it("judges each stretch day and week point again on its rounded band, while the runs and the run stay core's verdict", () => {
    const above = { localDate: '2026-08-31', measured: true as const, rolling: 50.4, band: { low: 40.04, high: 49.96 }, side: 'above' as const }
    const run = { side: 'above' as const, days: 3, capped: false, since: '2026-08-29', sideNights: 3, weekReadings: 6, filledDays: 0 }
    const spans = [{ from: '2026-08-29', to: '2026-08-31', side: 'above' as const }]
    const rounded = roundRecoveryPeriod(recovery({
      stretch: { days: [above], weeks: [{ from: '2026-08-31', to: '2026-09-06', point: above }], runs: spans, run },
    }))
    const drawn = { ...above, rolling: 50, band: { low: 40, high: 50 }, side: 'within' }
    expect(rounded.stretch!.days).toEqual([drawn])
    expect(rounded.stretch!.weeks![0]!.point).toEqual(drawn)
    expect(rounded.stretch!.runs).toEqual(spans)
    expect(rounded.stretch!.run).toEqual(run)
  })

  it('keeps a null stretch, null weeks, a null week point and the method as they are', () => {
    expect(roundRecoveryPeriod(recovery({ stretch: null })).stretch).toBeNull()
    const stretch = recovery().stretch!
    expect(roundRecoveryPeriod(recovery({ stretch: { ...stretch, weeks: null } })).stretch!.weeks).toBeNull()
    expect(roundRecoveryPeriod(recovery({ stretch: { ...stretch, weeks: [{ from: '2026-08-31', to: '2026-09-06', point: null }] } })).stretch!.weeks)
      .toEqual([{ from: '2026-08-31', to: '2026-09-06', point: null }])
    expect(roundRecoveryPeriod(recovery()).method).toEqual(recovery().method)
  })
})

describe('GET /recovery/period', () => {
  // Mornings from before any range asked for to today, an HRV and a resting heart rate either side of a round level.
  function seedMornings(h: Harness): void {
    let i = 0
    for (let d = '2025-12-01'; d <= '2026-09-10'; d = shiftLocalDate(d, 1)) {
      seedDailyAgg(h, d, 'daily_hrv', 'last', 45 + (i % 2 === 0 ? 3 : -3))
      seedDailyAgg(h, d, 'resting_heart_rate', 'last', 55 + (i % 2 === 0 ? 1 : -1))
      i += 1
    }
  }

  it('answers each range with the hero, the figures, the stretch and the scored days', async () => {
    const { h, token } = await started()
    seedMornings(h)
    for (const range of ['week', 'month', '3months', 'year'] as const) {
      const response = await get(h, token, `/recovery/period?range=${range}&anchor=2026-08-14`)
      expect(response.statusCode, range).toBe(200)
      const body = response.json()
      const { from, to } = periodBounds(range, '2026-08-14')
      expect(body.period).toMatchObject({ range, from, to })
      expect(body.hero.metric).toBe('recovery_index')
      expect(body.hero.days).toBeGreaterThan(0)
      expect(body.figures.map((f: { metric: string }) => f.metric)).toEqual(['resting_heart_rate', 'daily_hrv'])
      // Three months and a year send no days of either; the trim test below pins that.
      const byWeek = range === '3months' || range === 'year'
      expect(body.days.length > 0, range).toBe(!byWeek)
      expect(body.stretch.days.length > 0, range).toBe(!byWeek)
      expect(body.method.baselineDays).toBe(60)
    }
  })

  it('refuses a day range, an unknown range, a missing or malformed anchor, a period not yet started and an unknown source', async () => {
    const { h, token } = await started()
    for (const query of [
      'range=day&anchor=2026-09-01', 'range=quarter&anchor=2026-09-01', 'anchor=2026-09-01',
      'range=month', 'range=month&anchor=2026-13-01', 'range=week&anchor=2026-09-14', 'range=week&anchor=2026-09-01&source=nope',
    ]) {
      const response = await get(h, token, `/recovery/period?${query}`)
      expect(response.statusCode, query).toBe(400)
      expect(response.json()).toMatchObject({ error: { kind: 'config' } })
    }
  })

  it("answers 304 to a repeat request carrying the first one's ETag, and treats source=all as no source", async () => {
    const { h, token } = await started()
    seedMornings(h)
    const first = await get(h, token, `/recovery/period?range=week&anchor=${WEEK}`)
    expect(first.statusCode).toBe(200)
    const again = await get(h, token, `/recovery/period?range=week&anchor=${WEEK}`, { 'if-none-match': first.headers.etag as string })
    expect(again.statusCode).toBe(304)
    expect((await get(h, token, `/recovery/period?range=week&anchor=${WEEK}&source=all`)).body).toBe(first.body)
  })

  it('sends every input of a scored day with points to a tenth and contribution to a thousandth', async () => {
    const { h, token } = await started()
    seedMornings(h)
    const body = (await get(h, token, `/recovery/period?range=week&anchor=${WEEK}`)).json()
    const inputs = body.days.flatMap((d: RecoveryDay) => d.inputs)
    expect(inputs.length).toBeGreaterThan(0)
    for (const x of inputs) {
      expect(x.points).toBe(Number(x.points.toFixed(1)))
      expect(x.contribution).toBe(Number(x.contribution.toFixed(3)))
    }
  })

  it('on three months and a year empties the figures, the stretch and the scored days of their days, keeping the weeks and the runs', async () => {
    const { h, token } = await started()
    seedMornings(h)
    for (const range of ['3months', 'year'] as const) {
      const body = (await get(h, token, `/recovery/period?range=${range}&anchor=2026-08-14`)).json()
      const { from, to } = periodBounds(range, '2026-08-14')
      const lastDay = to < '2026-09-10' ? to : '2026-09-10'
      expect(body.figures.length).toBeGreaterThan(0)
      for (const f of body.figures) {
        expect(f.daily).toEqual([])
        expect(f.weekly).not.toBeNull()
      }
      expect(body.hero.daily.length).toBeGreaterThan(0)
      // Taken from the hero's days before the trim, and sent untouched.
      expect(body.high).not.toBeNull()
      expect([body.high, body.low]).toEqual([highOf(body.hero.daily), lowOf(body.hero.daily)])
      expect(['hrv', 'restingHeartRate', 'sleep', 'respiratoryRate', null]).toContain(body.carriedBy)
      expect(body.stretch.days).toEqual([])
      expect(body.stretch.weeks.at(-1).to).toBe(lastDay)
      expect(body.stretch.weeks[0].from).toBe(from)
      expect(Array.isArray(body.stretch.runs)).toBe(true)
      expect('run' in body.stretch).toBe(true)
      expect(body.days).toEqual([])
      expect(body.method.stretch.minRun).toBeGreaterThan(0)
    }
    const month = (await get(h, token, '/recovery/period?range=month&anchor=2026-08-14')).json()
    expect(month.figures.every((f: { daily: unknown[] }) => f.daily.length === 31)).toBe(true)
    expect(month.stretch.weeks).toBeNull()
    expect(month.stretch.days.at(-1).localDate).toBe('2026-08-31')
    expect(month.days.length).toBeGreaterThan(0)
  })
})

describe('roundHealthPeriod', () => {
  function health(over: Partial<HealthPeriod> = {}): HealthPeriod {
    const hero = figure({
      metric: 'vitals_outside', unit: 'count', precision: 1, direction: 'neutral', value: 1.26, total: null, usual: null, standing: null, judged: null,
      daily: [point('2026-08-31', 0, band(0.52, 0.04, 1.04), 'below', null), point('2026-09-01', 3, band(0.52, 0.04, 1.04), 'above', null)],
    })
    return {
      period: HEADER, hero,
      summary: { outside: 1, of: 2, reason: null },
      high: { localDate: '2026-09-01', value: 3, good: false, of: 4 },
      previous: { from: '2026-08-24', to: '2026-08-30', value: 0.84, delta: 0.42 },
      yearEarlier: { from: '2025-08-31', to: '2025-09-06', value: null, delta: null },
      vitals: [
        // 45.4 is above a usual reaching 45.3; at 45 against 45 it is within.
        figure({ metric: 'daily_hrv', unit: 'ms', value: 45.4, total: null, usual: { ...band(44, 43, 45.3), window: WINDOW, periods: 12 } }),
        figure({ metric: 'resting_heart_rate', unit: 'bpm', direction: 'down', value: 55, total: null, usual: { ...band(55, 54, 56), window: WINDOW, periods: 12 }, standing: 'within', judged: null }),
      ],
      skinTemperatureDeviation: null,
      days: [{ localDate: '2026-08-31', outside: 0, of: 5 }, { localDate: '2026-09-01', outside: 3, of: 4 }],
      other: [{ metric: 'core_body_temperature', unit: 'celsius', precision: 1, latest: { localDate: '2026-09-01', value: 36.8421 }, days: 1 }],
      events: [],
      method: { baselineDays: 60, minVitals: 3 },
      ...over,
    }
  }

  it('takes the summary and the high again from rounded figures', () => {
    // A high the hero no longer supports, so only one taken again can be right.
    const rounded = roundHealthPeriod(health({ high: { localDate: '2026-08-31', value: 9, good: true, of: 1 } }))
    expect(rounded.vitals.map((f) => f.standing)).toEqual(['within', 'within'])
    expect(rounded.summary).toEqual({ outside: 0, of: 2, reason: null })
    expect(rounded.high).toEqual({ localDate: '2026-09-01', value: 3, good: false, of: 4 })
  })

  it('takes the skin temperature against its usual again from the two rounded numbers', () => {
    const skin = figure({
      metric: 'sleep_temperature', unit: 'celsius', precision: 1, direction: 'neutral', value: 34.26, total: null,
      usual: { ...band(34.04, 33.8, 34.4), window: WINDOW, periods: 12 }, standing: 'within', judged: null,
    })
    // 34.3 against 34.0, though the unrounded difference is 0.22.
    expect(roundHealthPeriod(health({ vitals: [skin], skinTemperatureDeviation: 0.2 })).skinTemperatureDeviation).toBe(0.3)
  })

  it('rounds the count to a tenth with its change taken again, and an other reading to its own precision, leaving the days', () => {
    const rounded = roundHealthPeriod(health())
    expect(rounded.hero.value).toBe(1.3)
    // 1.3 against 0.8 is 0.5, though the unrounded difference is 0.42.
    expect(rounded.previous).toEqual({ from: '2026-08-24', to: '2026-08-30', value: 0.8, delta: 0.5 })
    expect(rounded.other[0]!.latest).toEqual({ localDate: '2026-09-01', value: 36.8 })
    expect(rounded.days).toEqual(health().days)
    expect(rounded.method).toEqual(health().method)
  })

  it("rounds an ECG's rate to a whole number and leaves the rest of an event, a missing rate included", () => {
    const event = {
      id: 'e1', kind: 'ecg' as const, localDate: '2026-09-01', startedAtMs: 1_788_250_000_000, startedAtOffsetMinutes: 120,
      endedAtMs: 1_788_250_030_000, endedAtOffsetMinutes: 120, result: 'NORMAL_SINUS_RHYTHM', heartRateBpm: 71.6,
    }
    const alert = { ...event, id: 'r1', kind: 'irregular_rhythm' as const, result: null, heartRateBpm: null }
    expect(roundHealthPeriod(health({ events: [event, alert] })).events).toEqual([{ ...event, heartRateBpm: 72 }, alert])
  })
})

describe('GET /health/period', () => {
  /** A repeatable -1 to 1 for each day, so the noise is the same on every run. */
  const noise = (i: number): number => {
    const x = Math.sin((i + 1) * 12.9898) * 43758.5453
    return (x - Math.floor(x)) * 2 - 1
  }
  // Level, swing and jump of each vital. SpO2 does not jump.
  const VITALS = [
    ['resting_heart_rate', 55, 1, 15], ['daily_hrv', 45, 3, 25], ['respiratory_rate', 14, 0.2, 4],
    ['daily_spo2', 96, 0.5, 0], ['sleep_temperature', 34, 0.2, 3],
  ] as const
  const JUMPS: Record<string, number> = { '2026-08-10': 1, '2026-08-11': 1, '2026-08-20': -1, '2026-08-21': -1 }

  function seedVitals(h: Harness): void {
    h.app.haelan.instance.db.transaction(() => {
      let i = 0
      for (let d = '2024-01-01'; d <= '2026-09-10'; d = shiftLocalDate(d, 1)) {
        for (const [metric, level, swing, jump] of VITALS) {
          const jumped = jump === 0 ? undefined : JUMPS[d]
          let value = jumped === undefined ? level + (i % 2 === 0 ? swing : -swing) : level + jumped * jump
          // Uneven HRV, so rounding moves some of its days across a band edge.
          if (metric === 'daily_hrv') value = Number((value + noise(i)).toFixed(3))
          seedDailyAgg(h, d, metric, 'last', value)
        }
        i += 1
      }
    })
  }

  it('answers each range with the count, the summary and the five vitals', async () => {
    const { h, token } = await started()
    seedVitals(h)
    for (const range of ['week', 'month', '3months', 'year'] as const) {
      const response = await get(h, token, `/health/period?range=${range}&anchor=2026-08-14`)
      expect(response.statusCode, range).toBe(200)
      const body = response.json()
      const { from, to } = periodBounds(range, '2026-08-14')
      expect(body.period).toMatchObject({ range, from, to })
      expect(body.hero.metric).toBe('vitals_outside')
      expect(body.summary.of).toBe(5)
      expect(body.vitals.map((f: PeriodFigure) => f.metric)).toEqual(VITALS.map(([metric]) => metric))
      expect(body.method).toEqual({ baselineDays: 60, minVitals: 3 })
    }
  })

  it('refuses a day range, an unknown range, a missing or malformed anchor, a period not yet started and an unknown source', async () => {
    const { h, token } = await started()
    for (const query of [
      'range=day&anchor=2026-09-01', 'range=quarter&anchor=2026-09-01', 'anchor=2026-09-01',
      'range=month', 'range=month&anchor=2026-13-01', 'range=week&anchor=2026-09-14', 'range=week&anchor=2026-09-01&source=nope',
    ]) {
      const response = await get(h, token, `/health/period?${query}`)
      expect(response.statusCode, query).toBe(400)
      expect(response.json()).toMatchObject({ error: { kind: 'config' } })
    }
  })

  it("sends the breathing rate a day counts only where it is not the row's, and no days on a year", async () => {
    const { h, token } = await started()
    const missing = '2026-08-14'
    h.app.haelan.instance.db.transaction(() => {
      for (let d = '2026-05-01', i = 0; d <= '2026-09-10'; d = shiftLocalDate(d, 1), i += 1) {
        for (const [metric, level, swing] of [...VITALS, ['sleep_respiratory_rate', 15, 0.2] as const]) {
          if (metric === 'respiratory_rate' && d === missing) continue
          seedDailyAgg(h, d, metric, 'last', metric === 'sleep_respiratory_rate' && d === missing ? 19.04 : level + (i % 2 === 0 ? swing : -swing))
        }
      }
    })
    const days = async (range: string) => (await get(h, token, `/health/period?range=${range}&anchor=${missing}`)).json().days as HealthPeriod['days']
    const month = await days('month')
    expect(month).toHaveLength(31)
    expect(month.filter((d) => 'breathing' in d)).toEqual([{
      localDate: missing, outside: 1, of: 5, breathing: { metric: 'sleep_respiratory_rate', value: 19, standing: 'above', judged: null },
    }])
    expect(await days('year')).toEqual([])
  })

  it('sends the breathing rate a day counts with somebody\'s first days, on a year too', async () => {
    const { h, token } = await started()
    // Months of the other vitals and the rate asleep, and a daily rate for the last three days only.
    h.app.haelan.instance.db.transaction(() => {
      for (let d = '2026-05-01', i = 0; d <= '2026-09-10'; d = shiftLocalDate(d, 1), i += 1) {
        for (const [metric, level, swing] of [...VITALS, ['sleep_respiratory_rate', 15, 0.2] as const]) {
          if (metric === 'respiratory_rate' && d < '2026-09-08') continue
          seedDailyAgg(h, d, metric, 'last', level + (i % 2 === 0 ? swing : -swing))
        }
      }
    })
    const read = async (range: string): Promise<HealthPeriod> => (await get(h, token, `/health/period?range=${range}&anchor=2026-09-10`)).json()
    const year = await read('12months')
    expect(year.vitals.filter((f) => f.daily.length > 0).map((f) => [f.metric, f.daily.map((d) => d.from)])).toEqual([
      ['respiratory_rate', ['2026-09-08', '2026-09-09', '2026-09-10']],
    ])
    // The daily rate has no usual yet, so each of them counts the rate asleep.
    expect(year.days.map((d) => [d.localDate, d.breathing?.metric])).toEqual([
      ['2026-09-08', 'sleep_respiratory_rate'], ['2026-09-09', 'sleep_respiratory_rate'], ['2026-09-10', 'sleep_respiratory_rate'],
    ])
    // As the shorter range has them.
    expect((await read('7days')).days.slice(-3)).toEqual(year.days)
  })

  it("answers 304 to a repeat request carrying the first one's ETag, and treats source=all as no source", async () => {
    const { h, token } = await started()
    seedVitals(h)
    const first = await get(h, token, `/health/period?range=week&anchor=${WEEK}`)
    expect(first.statusCode).toBe(200)
    const again = await get(h, token, `/health/period?range=week&anchor=${WEEK}`, { 'if-none-match': first.headers.etag as string })
    expect(again.statusCode).toBe(304)
    expect((await get(h, token, `/health/period?range=week&anchor=${WEEK}&source=all`)).body).toBe(first.body)
  })

  it('names the first day of a short spell the averages do not show', async () => {
    const { h, token } = await started()
    seedVitals(h)
    // Four vitals jump up on 10 and 11 August and down by as much on 20 and 21 August: the month's averages do not move.
    const body = (await get(h, token, '/health/period?range=month&anchor=2026-08-14')).json()
    expect(body.summary).toEqual({ outside: 0, of: 5, reason: null })
    expect(body.high).toMatchObject({ localDate: '2026-08-10', value: 4, of: 5 })
  })

  it('counts for each day exactly the dots the rows draw outside', async () => {
    const { h, token } = await started()
    seedVitals(h)
    const agrees = (p: HealthPeriod) => {
      for (const day of p.days) {
        const points = p.vitals.map((f) => f.daily.find((d) => d.from === day.localDate)).filter((d) => d?.standing != null)
        expect([points.length, points.filter((d) => d!.standing !== 'within').length]).toEqual([day.of, day.outside])
        expect(p.hero.daily.find((d) => d.from === day.localDate)!.value).toBe(day.outside)
      }
    }
    // The running week: Monday up to today.
    const week: HealthPeriod = (await get(h, token, '/health/period?range=week&anchor=2026-09-10')).json()
    expect(week.days.map((d) => d.localDate)).toEqual(['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10'])
    agrees(week)
    const body: HealthPeriod = (await get(h, token, '/health/period?range=month&anchor=2026-08-14')).json()
    expect(body.days.length).toBeGreaterThan(20)
    agrees(body)
    // Rounding has to have moved a dot, or the counts would agree without it.
    const unrounded = new PersonQuery(h.app.haelan.instance.db, 'p1').healthPeriod({ range: 'month', anchor: '2026-08-14', today: '2026-09-10' })
    const standings = (p: HealthPeriod) => p.vitals.map((f) => f.daily.map((d) => d.standing))
    expect(standings(body)).not.toEqual(standings(unrounded))
  })

  it("on three months and a year sends the hero's days, no other days, and every weekly strip", async () => {
    const { h, token } = await started()
    seedVitals(h)
    for (const range of ['3months', 'year'] as const) {
      const body: HealthPeriod = (await get(h, token, `/health/period?range=${range}&anchor=2026-08-14`)).json()
      expect(body.hero.daily.length).toBeGreaterThan(range === 'year' ? 200 : 60)
      expect(body.hero.weekly!.length).toBeGreaterThan(0)
      expect(body.days).toEqual([])
      expect(body.vitals).toHaveLength(5)
      for (const f of body.vitals) {
        expect(f.daily).toEqual([])
        expect(f.weekly!.length).toBe(body.hero.weekly!.length)
      }
      // Taken from the days before the trim.
      expect(body.high).toMatchObject({ localDate: '2026-08-10', value: 4, of: 5 })
    }
  })

  it('sends the events on every range, narrowed by a chosen source', async () => {
    const { h, token } = await started()
    for (const id of ['watch', 'phone']) seedSource(h, id)
    const startedAtMs = Date.parse('2026-08-14T07:00:00Z')
    const shared = {
      localDate: '2026-08-14', startedAtMs, startedAtOffsetMinutes: 120, endedAtMs: startedAtMs + 30_000, endedAtOffsetMinutes: 120,
    }
    const row = { ...shared, personId: 'p1', rawPayloadId: null }
    h.app.haelan.instance.observations.writeMany([
      { ...row, id: 'e1', sourceId: 'watch', kind: 'ecg_classification', value: 'NORMAL_SINUS_RHYTHM' },
      { ...row, id: 'e2', sourceId: 'phone', kind: 'ecg_classification', value: null },
      { ...row, id: 'r1', sourceId: 'phone', kind: 'irregular_rhythm', value: null },
      { ...row, id: 'm1', sourceId: 'phone', kind: 'mood', value: 'HAPPY' },
    ])
    insertSample(h.app.haelan.instance.db, { personId: 'p1', sourceId: 'watch', metric: 'ecg_heart_rate', utcMs: startedAtMs, value: 71.6 })
    const ecg = { ...shared, id: 'e1', kind: 'ecg', result: 'NORMAL_SINUS_RHYTHM', heartRateBpm: 72 }
    const unclassified = { ...shared, id: 'e2', kind: 'ecg', result: null, heartRateBpm: null }
    const alert = { ...shared, id: 'r1', kind: 'irregular_rhythm', result: null, heartRateBpm: null }
    for (const range of ['week', 'month', '3months', 'year'] as const) {
      expect((await get(h, token, `/health/period?range=${range}&anchor=2026-08-14`)).json().events, range).toEqual([ecg, unclassified, alert])
    }
    expect((await get(h, token, '/health/period?range=month&anchor=2026-08-14&source=phone')).json().events).toEqual([unclassified, alert])
  })
})

describe('roundActivityPeriod', () => {
  function activity(over: Partial<ActivityPeriod> = {}): ActivityPeriod {
    const steps = figure({ metric: 'steps', unit: 'count' })
    const none = { light: null, moderate: null, vigorous: null }
    return {
      period: HEADER, hero: steps, high: null,
      previous: { from: '2026-08-24', to: '2026-08-30', value: null, delta: null },
      yearEarlier: { from: '2025-08-31', to: '2025-09-06', value: null, delta: null },
      workoutCount: 2, figures: [], intensity: none, zoneMinutes: { fatBurn: null, cardio: null, peak: null },
      heartRateZones: { ...none, peak: null, hard: null }, maxHeartRate: null, workouts: [], workoutMonths: [], types: [],
      cardioLoad: null, zoneFormulaDays: [], vo2max: null, more: [],
      ...over,
    }
  }

  it('sends workouts whole, a type\'s usual count to a tenth and its standing from that tenth', () => {
    const rounded = roundActivityPeriod(activity({
      workouts: [{
        id: 'w', sourceId: 'watch', localDate: '2026-09-01', startMs: 0, endMs: 1_800_000, type: 'RUNNING',
        durationSeconds: 1800.4, distanceMeters: 5012.6, caloriesKcal: 300.4, averageHeartRateBpm: 141.6,
        paceSecondsPerKm: 318.6, elevationGainMeters: 57.5, excluded: false, rate: { key: 'pace', unit: 'seconds_per_km', value: 319 }, filled: false,
      }],
      types: [{
        type: 'RUNNING', count: 2, seconds: 3600.4, distanceMeters: 10000.6,
        usualCount: { ...band(1.8, 1.66, 1.96), window: WINDOW, periods: 12 }, standing: 'above', judged: 'better',
      }],
    }))
    expect(rounded.workouts[0]).toMatchObject({
      durationSeconds: 1800, distanceMeters: 5013, caloriesKcal: 300, averageHeartRateBpm: 142, paceSecondsPerKm: 319, elevationGainMeters: 58,
      rate: { key: 'pace', unit: 'seconds_per_km', value: 319 },
    })
    // 2 is above 1.96 but not above the 2.0 the page prints.
    expect(rounded.types[0]).toMatchObject({
      seconds: 3600, distanceMeters: 10001, usualCount: { center: 1.8, low: 1.7, high: 2, window: WINDOW, periods: 12 }, standing: 'within', judged: null,
    })
    expect(rounded.high).toEqual({ localDate: '2026-08-31', value: 400, good: false })
  })

  it('leaves a running period\'s type counts unjudged', () => {
    const rounded = roundActivityPeriod(activity({
      period: { ...HEADER, partial: true },
      types: [{ type: 'RUNNING', count: 5, seconds: 0, distanceMeters: null, usualCount: { ...band(1, 1, 1), window: WINDOW, periods: 12 }, standing: null, judged: null }],
    }))
    expect(rounded.types[0]!.standing).toBeNull()
  })

  it("judges a type's count with more as the better side", () => {
    const rounded = roundActivityPeriod(activity({
      types: [
        { type: 'RUNNING', count: 5, seconds: 0, distanceMeters: null, usualCount: { ...band(3, 2.5, 3.5), window: WINDOW, periods: 12 }, standing: 'above', judged: 'better' },
        { type: 'WALKING', count: 1, seconds: 0, distanceMeters: null, usualCount: { ...band(3, 2.5, 3.5), window: WINDOW, periods: 12 }, standing: 'below', judged: 'worse' },
      ],
    }))
    expect(rounded.types.map((t) => [t.standing, t.judged])).toEqual([['above', 'better'], ['below', 'worse']])
  })

  it('rounds the hard zones and the highest heart rate as figures', () => {
    const rounded = roundActivityPeriod(activity({
      heartRateZones: { light: null, moderate: null, vigorous: null, peak: null, hard: figure({ metric: 'hard_zone_minutes' }) },
      maxHeartRate: figure({ metric: 'max_heart_rate', unit: 'bpm', total: null }),
    }))
    expect(rounded.heartRateZones.hard).toMatchObject({ value: 400, total: 2803, standing: 'within' })
    expect(rounded.maxHeartRate).toMatchObject({ value: 400, standing: 'within' })
  })

  it("sums each month's header again from the rounded rows, leaving an excluded workout out", () => {
    const row = (id: string, localDate: string, durationSeconds: number, excluded = false) => ({
      id, sourceId: 'watch', localDate, startMs: 0, endMs: 0, type: 'RUNNING', durationSeconds, distanceMeters: null,
      caloriesKcal: null, averageHeartRateBpm: null, paceSecondsPerKm: null, elevationGainMeters: null, excluded, rate: null, filled: false,
    })
    const rounded = roundActivityPeriod(activity({
      workouts: [row('c', '2026-09-02', 600.4), row('b', '2026-09-01', 600.4), row('x', '2026-09-01', 900, true), row('a', '2026-08-31', 1200.6)],
      workoutMonths: [{ month: '2026-09', count: 3, seconds: 2101.8 }, { month: '2026-08', count: 1, seconds: 1200.6 }],
    }))
    // 600 and 600 printed are 1200, though 600.4 twice is 1200.8.
    expect(rounded.workoutMonths).toEqual([{ month: '2026-09', count: 2, seconds: 1200 }, { month: '2026-08', count: 1, seconds: 1201 }])
  })

  it('sends VO2 max to a tenth and takes its trend again from the two tenths sent', () => {
    const rounded = roundActivityPeriod(activity({
      vo2max: { metric: 'daily_vo2_max', latest: 42.24, latestDate: '2026-09-06', earlier: 41.26, earlierDate: '2026-06-01', trend: 'rising' },
    }))
    // 42.2 against 41.3 is a rise of 0.9, short of a whole point.
    expect(rounded.vo2max).toMatchObject({ latest: 42.2, earlier: 41.3, trend: 'steady' })
  })
})

/** A weight period with only what a test names; the rest is the empty answer. */
function weightPeriod(over: Partial<WeightPeriod> = {}): WeightPeriod {
  return {
    period: { range: 'month', from: '2026-08-01', to: '2026-08-31', today: '2026-09-10', periodDays: 31, daysSoFar: 31, partial: false },
    measured: true, weight: null, usual: null, usualReason: null, yearAgo: { line: null, change: null, points: [] }, last: null,
    parts: [], months: [], highest: null, lowest: null, readings: [],
    method: { smoothingDays: 10, gapDays: 30, swingDays: 90, minSurprises: 8, minMonthReadings: 3 },
    ...over,
  }
}

function bodyFigure(over: Partial<BodyFigure> = {}): BodyFigure {
  return {
    metric: 'weight', unit: 'grams', value: 80_000, lastDate: '2026-08-31', change: -400, since: null, direction: 'down',
    reason: null, stale: false, points: [], ...over,
  }
}

const usualOfChange = (low: number, high: number) => (
  { low, high, window: { unit: 'month' as const, count: 6, from: '2026-02-01', to: '2026-07-31' }, periods: 6, standing: 'more' as const }
)

describe('roundWeightPeriod', () => {
  it('takes the standing from the rounded numbers', () => {
    const sent = roundWeightPeriod(weightPeriod({ weight: bodyFigure({ change: -349 }), usual: usualOfChange(-304, 120) }))
    expect([sent.weight!.change, sent.usual!.low, sent.usual!.high]).toEqual([-300, -300, 100])
    expect(sent.usual!.standing).toBe('within')
  })

  it.each([-1000, 1000])('calls a change of %i more than a usual that prints as 0.0 to 0.0', (change) => {
    const sent = roundWeightPeriod(weightPeriod({
      weight: bodyFigure({ change, direction: change < 0 ? 'down' : 'up' }), usual: usualOfChange(-40, 30),
    }))
    expect(sent.usual).toMatchObject({ low: 0, high: 0, standing: 'more' })
  })

  it('keeps a standing core left null, and the direction decided on exact values', () => {
    const sent = roundWeightPeriod(weightPeriod({
      weight: bodyFigure({ change: -349, direction: 'steady' }), usual: { ...usualOfChange(-304, 120), standing: null },
    }))
    expect(sent.usual!.standing).toBeNull()
    expect(sent.weight!.direction).toBe('steady')
  })

  it('makes fat and the rest add up to the weight as printed', () => {
    // Each rounded on its own, the rest would be 60000 and the two parts 100 g short of 80100.
    const sent = roundWeightPeriod(weightPeriod({
      weight: bodyFigure({ value: 80_060 }),
      parts: [
        bodyFigure({ metric: 'body_fat', unit: 'percent', value: 25.04 }),
        bodyFigure({ metric: 'fat_mass', value: 20_040 }),
        bodyFigure({ metric: 'rest_mass', value: 60_020, change: -151 }),
      ],
    }))
    expect([sent.weight!.value, sent.parts[1]!.value, sent.parts[2]!.value]).toEqual([80_100, 20_000, 60_100])
    expect(sent.parts[2]!.change).toBe(-200)
  })

  it("rounds the scale's own parts to 100 g, each by itself", () => {
    const sent = roundWeightPeriod(weightPeriod({
      weight: bodyFigure({ value: 80_060 }),
      parts: [
        bodyFigure({ metric: 'fat_mass', value: 20_040 }), bodyFigure({ metric: 'lean_mass', value: 57_260 }),
        bodyFigure({ metric: 'body_water', value: 43_849 }), bodyFigure({ metric: 'bone_mass', value: 3_151 }),
      ],
    }))
    expect(sent.parts.map((p) => p.value)).toEqual([20_000, 57_300, 43_800, 3_200])
  })

  it('never sends a negative zero', () => {
    const sent = roundWeightPeriod(weightPeriod({
      weight: bodyFigure({ change: -30 }),
      parts: [bodyFigure({ metric: 'body_fat', unit: 'percent', value: 25, change: -0.01 })],
      yearAgo: { line: null, change: -49, points: [] },
    }))
    for (const value of [sent.weight!.change, sent.parts[0]!.change, sent.yearAgo.change]) expect(Object.is(value, 0)).toBe(true)
  })
})

describe('GET /weight/period', () => {
  /** A weigh-in and a body fat reading every day, none of them a round number. */
  function seedBody(h: Harness, from: string, to: string): void {
    h.app.haelan.instance.db.transaction(() => {
      let i = 0
      for (let d = from; d <= to; d = shiftLocalDate(d, 1)) {
        seedDailyAgg(h, d, 'weight', 'last', 80_037 - i * 3 + (i % 3) * 173)
        seedDailyAgg(h, d, 'body_fat', 'last', 24.137 + (i % 5) * 0.219)
        i += 1
      }
    })
  }

  it('answers the weight period rounded to 100 g and 0.1 percent', async () => {
    const { h, token } = await started()
    seedBody(h, '2025-01-01', '2026-09-10')
    const response = await get(h, token, '/weight/period?range=month&anchor=2026-08-14')
    expect(response.statusCode).toBe(200)
    const body: WeightPeriod = response.json()
    expect(body.period).toMatchObject({ range: 'month', from: '2026-08-01', to: '2026-08-31' })
    expect(body.measured).toBe(true)
    expect(body.parts.map((p) => p.metric)).toEqual(['body_fat', 'fat_mass', 'rest_mass'])
    const figures = [body.weight!, ...body.parts]
    const inUnit = (unit: BodyFigure['unit']) => figures.filter((f) => f.unit === unit)
      .flatMap((f) => [f.value, f.change!, ...f.points.flatMap((p) => [p.reading, p.line])])
    const grams = [
      ...inUnit('grams'), body.usual!.low, body.usual!.high, body.yearAgo.line!, body.yearAgo.change!,
      ...body.yearAgo.points.flatMap((p) => [p.reading, p.line]), body.last!.value,
      ...body.months.map((m) => m.mean), body.highest!.mean, body.lowest!.mean, ...body.readings.map((r) => r.weight!),
    ]
    const percents = [...inUnit('percent'), ...body.readings.map((r) => r.bodyFat!)]
    expect(body.yearAgo.points.length).toBeGreaterThan(20)
    expect(grams.length).toBeGreaterThan(200)
    expect(grams.filter((v) => v === null || v % 100 !== 0)).toEqual([])
    expect(percents.length).toBeGreaterThan(60)
    expect(percents.filter((v) => v === null || v !== Number(v.toFixed(1)))).toEqual([])
    expect(body.weight!.value).toBe(body.parts[1]!.value + body.parts[2]!.value)
  })

  it('gives the same printed line as /trend on irregular weigh-ins', async () => {
    const { h, token } = await started()
    // A few days, then a week or more, between weigh-ins, and values that fall on no round number.
    let i = 0
    for (let d = '2026-03-02'; d <= '2026-09-10'; d = shiftLocalDate(d, [1, 6, 2, 9, 1, 12][i % 6]!)) {
      seedDailyAgg(h, d, 'weight', 'last', 80_037 - i * 61 + (i % 3) * 773)
      seedDailyAgg(h, d, 'body_fat', 'last', 24.137 + (i % 5) * 0.419)
      i += 1
    }
    const body: WeightPeriod = (await get(h, token, '/weight/period?range=month&anchor=2026-08-14')).json()
    const lineOf = (f: BodyFigure) => f.points.map((p) => ({ localDate: p.localDate, value: p.line }))
    const trend = async (metric: string) =>
      (await get(h, token, `/trend?metric=${metric}&agg=last&from=2026-08-01&to=2026-08-31`)).json().points
    expect(body.weight!.points.length).toBeGreaterThan(4)
    expect(await trend('weight')).toEqual(lineOf(body.weight!))
    expect(await trend('body_fat')).toEqual(lineOf(body.parts[0]!))
  })

  it('answers 304 to a matching ETag', async () => {
    const { h, token } = await started()
    seedBody(h, '2026-08-01', '2026-09-10')
    const first = await get(h, token, `/weight/period?range=week&anchor=${WEEK}`)
    expect(first.statusCode).toBe(200)
    const again = await get(h, token, `/weight/period?range=week&anchor=${WEEK}`, { 'if-none-match': first.headers.etag as string })
    expect(again.statusCode).toBe(304)
  })

  it('treats source=all as no source', async () => {
    const { h, token } = await started()
    seedBody(h, '2026-08-01', '2026-09-10')
    const bare = await get(h, token, `/weight/period?range=week&anchor=${WEEK}`)
    expect(bare.statusCode).toBe(200)
    expect((await get(h, token, `/weight/period?range=week&anchor=${WEEK}&source=all`)).body).toBe(bare.body)
  })

  it('refuses range=day with 400', async () => {
    const { h, token } = await started()
    const response = await get(h, token, '/weight/period?range=day&anchor=2026-09-01')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { kind: 'config' } })
  })

  it('keeps a year under 250 kB', async () => {
    const { h, token } = await started()
    seedBody(h, '2021-01-01', '2025-12-31')
    h.app.haelan.instance.db.transaction(() => {
      let i = 0
      for (let d = '2021-01-01'; d <= '2025-12-31'; d = shiftLocalDate(d, 1)) {
        seedDailyAgg(h, d, 'lean_mass', 'last', 59_137 - i * 2 + (i % 3) * 173)
        seedDailyAgg(h, d, 'body_water', 'last', 41_213 - i + (i % 5) * 119)
        seedDailyAgg(h, d, 'bone_mass', 'last', 3_337 + (i % 2) * 61)
        i += 1
      }
    })
    const response = await get(h, token, '/weight/period?range=year&anchor=2025-06-01')
    expect(response.statusCode).toBe(200)
    const body: WeightPeriod = response.json()
    expect([body.readings.length, body.months.length, body.parts.length]).toEqual([365, 60, 5])
    expect(body.parts.map((part) => part.points.length)).toEqual([365, 365, 365, 365, 365])
    expect(Buffer.byteLength(response.body)).toBeLessThan(250_000)
  })
})

const PERIOD_ROUTES = ['sleep', 'activity', 'recovery', 'health', 'weight', 'nutrition'] as const

/** Every day from 2024 up to today in every metric a period page leads with, each on a wave of its own so no two weeks are alike. */
function seedEverything(h: Harness): void {
  const metrics: [metric: string, agg: string, base: number, swing: number][] = [
    ['sleep_asleep_minutes', 'sum', 420, 40], ['sleep_deep_minutes', 'sum', 80, 12], ['sleep_light_minutes', 'sum', 230, 25],
    ['sleep_rem_minutes', 'sum', 100, 15], ['sleep_awake_minutes', 'sum', 40, 9], ['sleep_bedtime_minutes', 'last', -45, 30],
    ['sleep_waketime_minutes', 'last', 430, 25], ['steps', 'sum', 8000, 2500], ['distance', 'sum', 5600, 1800],
    ['active_minutes_moderate', 'sum', 30, 14], ['heart_rate', 'max', 150, 15], ['total_calories', 'sum', 2400, 200],
    ['resting_heart_rate', 'last', 58, 4], ['daily_hrv', 'last', 45, 9], ['respiratory_rate', 'last', 14, 1], ['daily_spo2', 'last', 96, 1],
    ['sleep_temperature', 'last', 34, 0.4], ['weight', 'last', 80_000, 900], ['body_fat', 'last', 22, 0.8],
    ['nutrition', 'sum', 2100, 300], ['nutrition_lunch', 'sum', 700, 120], ['protein', 'sum', 95, 20], ['carbohydrates', 'sum', 230, 40],
    ['total_fat', 'sum', 80, 15], ['hydration', 'sum', 1800, 400],
  ]
  const rows = metrics.flatMap(([metric, agg, base, swing], m) => datesBetween('2024-01-01', '2026-09-10').map((localDate, i) => ({
    personId: 'p1', localDate, metric, agg, source: 'merged',
    value: base + swing * Math.sin(i / (3 + m)) + swing * Math.cos(i / 40) / 2, coverage: 1, sourceMix: null,
    derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  })))
  const { db } = h.app.haelan.instance
  for (let i = 0; i < rows.length; i += 500) db.insert(schema.daily).values(rows.slice(i, i + 500)).run()
  seedSource(h, 'watch')
  db.insert(schema.sessions).values(datesBetween('2024-01-01', '2026-09-10').filter((_, i) => i % 3 === 0).map((localDate, i) => {
    const startMs = Date.parse(`${localDate}T16:00:00Z`)
    return {
      id: `run-${i}`, personId: 'p1', sourceId: 'watch', kind: 'exercise' as const, externalId: `run-${i}`, startMs, startOffsetMinutes: 120,
      endMs: startMs + 1_800_000, endOffsetMinutes: 120, localDate, rawPayloadId: null,
      attrs: JSON.stringify({ exerciseType: i % 2 === 0 ? 'RUNNING' : 'WALKING' }),
    }
  })).run()
}

const datesBetween = (from: string, to: string): string[] => {
  const dates: string[] = []
  for (let d = from; d <= to; d = shiftLocalDate(d, 1)) dates.push(d)
  return dates
}

/** What a page leads with, on one line: its days, the figure, the usual it is judged by, the verdict, and the weeks it draws. */
function outline(route: typeof PERIOD_ROUTES[number], body: Record<string, any>): string {
  const { from, to, daysSoFar } = body.period
  const days = `${from} ${to} ${daysSoFar}d`
  if (route === 'weight') {
    const { weight, usual, usualReason, yearAgo } = body
    return `${days} | ${weight.value} ${weight.change} | ${usual === null ? usualReason : `${usual.low} ${usual.high} ${usual.window.unit} ${usual.window.from} ${usual.standing}`} | ${yearAgo.line} ${yearAgo.points.length}p`
  }
  const f = route === 'nutrition' ? body.calories.figure : body.hero
  const change = route === 'nutrition' ? body.calories.yearEarlier : body.previous
  const weeks = f.weekly === null ? 'no weeks' : `${f.weekly.length} weeks ${f.weekly[0].from} ${f.weekly.at(-1).from}`
  const { within, above, below } = f.counts
  return `${days} | ${f.value} in ${f.days} | ${f.usual.low} ${f.usual.high} ${f.usual.window.unit} ${f.usual.window.from} ${f.standing} | ${within} ${above} ${below} | ${change.from} ${change.delta} | ${weeks}`
}

describe('the calendar ranges the website reads', () => {
  it('answer as they did before there were rolling ones', async () => {
    const { h, token } = await started()
    seedEverything(h)
    const lines: string[] = []
    for (const route of PERIOD_ROUTES) {
      for (const range of ['week', 'month', '3months', 'year'] as const) {
        const response = await get(h, token, `/${route}/period?range=${range}&anchor=2026-09-06`)
        expect(response.statusCode, `${route} ${range}`).toBe(200)
        lines.push(`${route} ${range}: ${outline(route, response.json())}`)
      }
    }
    expect(lines).toEqual([
      'sleep week: 2026-08-31 2026-09-06 7d | 404 in 7 | 391 443 week 2026-06-08 within | 7 0 0 | 2026-08-24 -46 | no weeks',
      'sleep month: 2026-09-01 2026-09-30 10d | 423 in 10 | 402 433 month 2025-09-01 within | 8 2 0 | 2026-08-01 -11 | no weeks',
      'sleep 3months: 2026-07-01 2026-09-30 72d | 420 in 72 | 404 430 quarter 2025-07-01 within | 48 22 2 | 2026-04-01 16 | 11 weeks 2026-07-01 2026-09-07',
      'sleep year: 2026-01-01 2026-12-31 253d | 420 in 253 | 405 430 year 2025-01-01 within | 159 49 45 | 2025-01-01 2 | 37 weeks 2026-01-01 2026-09-07',
      'activity week: 2026-08-31 2026-09-06 7d | 8416 in 7 | 6153 10204 week 2026-06-08 within | 7 0 0 | 2026-08-24 -1504 | no weeks',
      'activity month: 2026-09-01 2026-09-30 9d | 8003 in 9 | 6148 9644 month 2025-09-01 within | 9 0 0 | 2026-08-01 -2071 | no weeks',
      'activity 3months: 2026-07-01 2026-09-30 71d | 8001 in 71 | 7261 8397 quarter 2025-07-01 within | 36 23 12 | 2026-04-01 410 | 11 weeks 2026-07-01 2026-09-07',
      'activity year: 2026-01-01 2026-12-31 252d | 7998 in 252 | 7098 8825 year 2025-01-01 within | 131 59 62 | 2025-01-01 37 | 37 weeks 2026-01-01 2026-09-07',
      'recovery week: 2026-08-31 2026-09-06 7d | 15 in 7 | 32 83 week 2026-06-08 below | 0 0 7 | 2026-08-24 2 | no weeks',
      'recovery month: 2026-09-01 2026-09-30 10d | 18 in 10 | 25 75 month 2025-09-01 below | 0 0 10 | 2026-08-01 -14 | no weeks',
      'recovery 3months: 2026-07-01 2026-09-30 72d | 50 in 72 | 43 48 quarter 2025-07-01 above | 14 30 28 | 2026-04-01 7 | 11 weeks 2026-07-01 2026-09-07',
      'recovery year: 2026-01-01 2026-12-31 253d | 46 in 253 | 46 55 year 2025-01-01 within | 53 91 109 | 2025-01-01 -4 | 37 weeks 2026-01-01 2026-09-07',
      'health week: 2026-08-31 2026-09-06 7d | 4.6 in 7 | 1.8 4.6 week 2026-06-08 within | 3 4 0 | 2026-08-24 -0.4 | no weeks',
      'health month: 2026-09-01 2026-09-30 10d | 4.3 in 10 | 2.6 3.8 month 2025-09-01 above | 7 3 0 | 2026-08-01 1.1 | no weeks',
      'health 3months: 2026-07-01 2026-09-30 72d | 3.6 in 72 | 3 3.3 quarter 2025-07-01 above | 51 18 3 | 2026-04-01 0.7 | 11 weeks 2026-07-01 2026-09-07',
      'health year: 2026-01-01 2026-12-31 253d | 3.2 in 253 | 3.1 3.3 year 2025-01-01 within | 176 39 38 | 2025-01-01 0 | 37 weeks 2026-01-01 2026-09-07',
      'weight week: 2026-08-31 2026-09-06 7d | 79500 0 | -200 200 week 2026-06-08 null | 78900 7p',
      'weight month: 2026-09-01 2026-09-30 10d | 79500 0 | -300 300 month 2025-09-01 null | 79000 30p',
      'weight 3months: 2026-07-01 2026-09-30 72d | 79500 -900 | -1800 1200 quarter 2025-07-01 within | 79000 0p',
      'weight year: 2026-01-01 2026-12-31 253d | 79500 0 | year | 79000 0p',
      'nutrition week: 2026-08-31 2026-09-06 7d | 2320 in 7 | 1770 2060 week 2026-06-08 above | 0 7 0 | 2025-08-31 210 | no weeks',
      'nutrition month: 2026-09-01 2026-09-30 9d | 2350 in 9 | 1830 2270 month 2025-09-01 above | 0 9 0 | 2025-09-01 410 | no weeks',
      'nutrition 3months: 2026-07-01 2026-09-30 71d | 1970 in 71 | 2060 2150 quarter 2025-07-01 below | 17 31 23 | 2025-07-01 -180 | 11 weeks 2026-07-01 2026-09-07',
      'nutrition year: 2026-01-01 2026-12-31 252d | 2070 in 252 | 2010 2150 year 2025-01-01 within | 74 77 101 | 2025-01-01 -10 | 37 weeks 2026-01-01 2026-09-07',
    ])
  })
})

describe('the ranges that count back from a day', () => {
  it('answer on every page, with the days before the anchor and the windows before those as the usual', async () => {
    const { h, token } = await started()
    seedEverything(h)
    for (const route of PERIOD_ROUTES) {
      const response = await get(h, token, `/${route}/period?range=30days&anchor=2026-09-06`)
      expect(response.statusCode, route).toBe(200)
      const body = response.json()
      expect(body.period, route).toMatchObject({ range: '30days', from: '2026-08-08', to: '2026-09-06', periodDays: 30, daysSoFar: 30, partial: false })
      const usual = route === 'weight' ? body.usual : route === 'nutrition' ? body.calories.figure.usual : body.hero.usual
      expect(usual, route).toMatchObject({ periods: 12, window: { unit: '30days', count: 12, to: '2026-08-07' } })
      expect((await get(h, token, `/${route}/period?range=14days&anchor=2026-09-06`)).statusCode, route).toBe(400)
    }
  })

  it('count today for a night and a morning, and yesterday as the last day for steps and food', async () => {
    const { h, token } = await started()
    seedEverything(h)
    const days: Record<string, number> = {}
    for (const route of PERIOD_ROUTES) days[route] = (await get(h, token, `/${route}/period?range=30days&anchor=2026-09-10`)).json().period.daysSoFar
    expect(days).toEqual({ sleep: 30, activity: 29, recovery: 30, health: 30, weight: 30, nutrition: 29 })
  })

  it('send weeks and no days for all but the main figure on 90 days and 12 months, the same weeks in every part of a page', async () => {
    const { h, token } = await started()
    seedEverything(h)
    // A year back to today is 52 weeks and a day; steps and food stop at yesterday, which leaves that day off.
    for (const [range, count, toYesterday] of [['90days', 13, 13], ['12months', 53, 52]] as const) {
      for (const [route, lastWeek] of [['sleep', '2026-09-04'], ['activity', '2026-09-03'], ['recovery', '2026-09-04'], ['health', '2026-09-04']] as const) {
        const body = (await get(h, token, `/${route}/period?range=${range}&anchor=2026-09-10`)).json()
        const { hero, others } = sections(body)
        const weeksOf = (points: { from: string }[]) => points.map((w) => w.from)
        const weeks = weeksOf((hero as unknown as PeriodFigure).weekly!)
        expect([weeks.length, weeks.at(-1)], `${route} ${range}`).toEqual([route === 'activity' ? toYesterday : count, lastWeek])
        expect(hero.daily.length).toBeGreaterThan(80)
        expect(others.length).toBeGreaterThan(1)
        for (const f of others) {
          expect(f.daily).toEqual([])
          expect(weeksOf(f.weekly as PeriodStripPoint[])).toEqual(weeks)
        }
        if (route === 'sleep') expect(weeksOf(body.balance.weekly)).toEqual(weeks)
        if (route === 'recovery') expect(weeksOf(body.stretch.weeks)).toEqual(weeks)
      }
      const { calories, drinks } = (await get(h, token, `/nutrition/period?range=${range}&anchor=2026-09-10`)).json()
      const weeks = calories.weeks.map((w: { from: string }) => w.from)
      expect([weeks.length, weeks.at(-1)]).toEqual([toYesterday, '2026-09-03'])
      expect(drinks.weeks.map((w: { from: string }) => w.from)).toEqual(weeks)
      // Drawn on this year's weeks, so it has to name the same first days, today's own date aside.
      expect(calories.lastYear.map((w: { localDate: string }) => w.localDate)).toEqual(weeks)
    }
  })

  it('answer a new account without a usual or a verdict', async () => {
    const { h, token } = await started()
    for (const d of ['2026-09-08', '2026-09-09']) {
      for (const metric of ['steps', 'sleep_asleep_minutes', 'nutrition']) seedDaily(h, d, metric, 500)
      seedDailyAgg(h, d, 'resting_heart_rate', 'last', 58)
      seedDailyAgg(h, d, 'weight', 'last', 80_000)
    }
    for (const route of PERIOD_ROUTES) {
      const response = await get(h, token, `/${route}/period?range=12months&anchor=2026-09-10`)
      expect(response.statusCode, route).toBe(200)
      const body = response.json()
      if (route === 'weight') { expect(body.usual).toBeNull(); continue }
      const f = route === 'nutrition' ? body.calories.figure : body.hero
      expect(f, route).toMatchObject({ usual: null, standing: null, judged: null })
      if (route === 'sleep' || route === 'activity' || route === 'nutrition') expect(f).toMatchObject({ days: 2, reason: 'too-few-days' })
    }
  })
})
