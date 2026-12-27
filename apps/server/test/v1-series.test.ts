import { describe, it, expect, afterEach } from 'vitest'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import { MAX_RANGE_DAYS } from '../src/routes/v1/shared.ts'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// The seed every test in this file builds on. Defaults match what a merged steps row looks like
// day to day; a test overrides only the field it cares about.
function seedDaily(h: Harness, input: {
  localDate: string
  value: number
  metric?: string
  agg?: string
  source?: string
  coverage?: number | null
  personId?: string
  basis?: string | null
}): void {
  h.app.haelan.instance.db.insert(schema.daily).values({
    personId: input.personId ?? 'p1',
    localDate: input.localDate,
    metric: input.metric ?? 'steps',
    agg: input.agg ?? 'sum',
    source: input.source ?? 'merged',
    value: input.value,
    coverage: input.coverage === undefined ? null : input.coverage,
    sourceMix: null,
    derivationVersion: DERIVATION_VERSION,
    basis: input.basis ?? null,
  }).run()
}

async function get(h: Harness, token: string, path: string) {
  return h.app.inject({
    method: 'GET',
    url: `/api/v1/p/p1${path}`,
    headers: { authorization: `Bearer ${token}` },
  })
}

describe('GET /series', () => {
  // series takes a repeated metric so the Dashboard is one request rather than ten.
  it('answers several metrics in one call, keyed by metric', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-08-01', metric: 'steps', value: 900 })
    seedDaily(harness, { localDate: '2026-08-01', metric: 'floors', value: 12 })

    const response = await get(harness, token, '/series?metric=steps&metric=floors&agg=sum&from=2026-08-01&to=2026-08-01')
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.steps.points[0].value).toBe(900)
    expect(body.floors.points[0].value).toBe(12)
  })

  // PersonQuery throws rather than returning an emptiness, deliberately: an empty result is
  // indistinguishable from "this person has no data", which in M4 becomes an agent stating a
  // false thing about a health record.
  it('answers 400 with the real reason for a metric that does not exist', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/series?metric=hart_rate&agg=mean&from=2026-08-01&to=2026-08-02')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('hart_rate')
    // The kind is a field of its own. HaelanError tags its message with the same word for a log
    // line, and echoing the tagged message read back as "[config] ..." next to kind: "config".
    expect(response.json().error.message).not.toContain('[config]')
  })

  it('answers 400 for a range whose end precedes its start', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/series?metric=steps&agg=sum&from=2026-08-31&to=2026-08-01')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  // The envelope is the point: a client handed 200 points where 365 existed, with no way to know,
  // cannot state the basis of what it drew. Ruling R2: the body is keyed by metric even for one
  // metric, so this reads body.steps.reduction and body.steps.points rather than the top level.
  it('reports the reduction when points thinned the series, and null when it did not', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 28; day += 1) {
      seedDaily(harness, { localDate: `2026-08-${String(day).padStart(2, '0')}`, value: day * 100 })
    }
    const thinned = await get(harness, token, '/series?metric=steps&agg=sum&from=2026-08-01&to=2026-08-28&points=10')
    expect(thinned.json().steps.reduction).toMatchObject({ from: 28 })
    expect(thinned.json().steps.points.length).toBeLessThanOrEqual(10)

    const whole = await get(harness, token, '/series?metric=steps&agg=sum&from=2026-08-01&to=2026-08-28')
    expect(whole.json().steps.reduction).toBeNull()
  })

  it('carries coverage and the source mix through, since a headline number states its basis', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-08-01', value: 900, coverage: 0.42 })
    const point = (await get(harness, token, '/series?metric=steps&agg=sum&from=2026-08-01&to=2026-08-01')).json().steps.points[0]
    expect(point.coverage).toBe(0.42)
    expect(point).toHaveProperty('sourceMix')
  })

  it('carries the basis through, so a formula zone minute says it was estimated', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const metric = 'time_in_heart_rate_zone_moderate_minutes'
    seedDaily(harness, { localDate: '2026-08-01', metric, value: 12, basis: 'zone_formula' })
    seedDaily(harness, { localDate: '2026-08-02', metric, value: 30 })
    const points = (await get(harness, token, `/series?metric=${metric}&agg=sum&from=2026-08-01&to=2026-08-02`)).json()[metric].points
    expect(points.map((p: { basis: string | null }) => p.basis)).toEqual(['zone_formula', null])
  })

  it('answers 400 when no metric is given, rather than an empty keyed object', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/series?agg=sum&from=2026-08-01&to=2026-08-01')
    expect(response.statusCode).toBe(400)
  })

  // Refused at the route, before any date arithmetic: a malformed date could otherwise reach
  // shiftLocalDate and surface as a RangeError, and an inverted range as an empty answer.
  it('answers 400 naming the field for a malformed from', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/series?metric=steps&agg=sum&from=2026-8-1&to=2026-08-31')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "from must be a YYYY-MM-DD local date, got '2026-8-1'" },
    })
  })

  it('answers 400 naming both dates for an inverted range', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/series?metric=steps&agg=sum&from=2026-08-31&to=2026-08-01')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "from '2026-08-31' is after to '2026-08-01'" },
    })
  })
})

describe('GET /baselines', () => {
  it('answers 400 naming the limit for a window wider than the range maximum', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/baselines?metric=steps&agg=sum&on=2026-01-01&windowDays=999999999999')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toBe(`windowDays must be at most ${MAX_RANGE_DAYS} days, got 999999999999`)
  })

  it('accepts a window of exactly the maximum', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, `/baselines?metric=steps&agg=sum&on=2026-01-01&windowDays=${MAX_RANGE_DAYS}`)
    expect(response.statusCode).toBe(200)
  })

  it("answers the person's own baseline for a metric as of a date", async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 5; day += 1) {
      seedDaily(harness, { localDate: `2026-08-0${day}`, value: 10 })
    }
    const response = await get(harness, token, '/baselines?metric=steps&agg=sum&on=2026-08-06&windowDays=5')
    expect(response.statusCode).toBe(200)
    expect(response.json().baseline.center).toBeCloseTo(10, 10)
    expect(response.json().baseline.n).toBe(5)
  })

  // Answering null with no history is right; answering it as a bare top level null was a second
  // top level shape for one route, which every client would have to branch on. The key is always
  // present, and only its value moves.
  it('answers a null baseline when there is no history at all, still under the same key', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/baselines?metric=steps&agg=sum&on=2026-08-06')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ baseline: null, filledDays: { filled: 0, of: 0 } })
  })

  it('answers 400 for a metric the catalogue does not declare', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/baselines?metric=hart_rate&agg=mean&on=2026-08-06')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('hart_rate')
  })

  // The fallback filledDays exists to count, exercised through the real fallback (daily_hrv has
  // no row at all on 2026-08-01, only the intraday rolled up hrv/mean name,
  // DEVICE_ROLLED_EQUIVALENT in packages/core/src/query/personQuery.ts) rather than a hardcoded
  // count. A baseline blends many days into one number, so the per day `filled` boolean this
  // route already carries on /series cannot ride along here - a count can, and does.
  it('counts how many of the days behind a baseline were filled in, out of how many', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-08-01', metric: 'hrv', agg: 'mean', value: 42 })
    seedDaily(harness, { localDate: '2026-08-02', metric: 'daily_hrv', agg: 'last', value: 55 })
    const response = await get(
      harness, token,
      '/baselines?metric=daily_hrv&agg=last&on=2026-08-03&windowDays=5',
    )
    expect(response.statusCode).toBe(200)
    expect(response.json().filledDays).toEqual({ filled: 1, of: 2 })
  })

  it('counts nothing filled for a metric that can never be filled', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 5; day += 1) {
      seedDaily(harness, { localDate: `2026-08-0${day}`, value: 10 })
    }
    const response = await get(harness, token, '/baselines?metric=steps&agg=sum&on=2026-08-06&windowDays=5')
    expect(response.json().filledDays).toEqual({ filled: 0, of: 5 })
  })

  // The scoped re-review's own defect, reproduced: steps is coverage judged
  // (coverageIsMeaningful, since it is an intraday tier metric), so baseline() drops a barely
  // observed day before averaging. filledDays.of has to drop the same two days rather than
  // counting all six fetched, or it overstates against baseline.n - a wording that says how many
  // days a baseline is behind should mean the same thing baseline.n already means.
  it('excludes a coverage gated day from filledDays.of the same way baseline.n excludes it', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 4; day += 1) {
      seedDaily(harness, { localDate: `2026-08-0${day}`, value: 1000, coverage: 0.9 })
    }
    seedDaily(harness, { localDate: '2026-08-05', value: 1000, coverage: 0.1 })
    seedDaily(harness, { localDate: '2026-08-06', value: 1000, coverage: 0.1 })
    const response = await get(harness, token, '/baselines?metric=steps&agg=sum&on=2026-08-07&windowDays=6')
    expect(response.statusCode).toBe(200)
    expect(response.json().baseline.n).toBe(4)
    expect(response.json().filledDays).toEqual({ filled: 0, of: 4 })
  })

  // Refused at the route, before any date arithmetic sees it.
  it('answers 400 naming the field for a date that is not on the calendar', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/baselines?metric=steps&agg=sum&on=2026-02-30')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "on is not a date on the calendar, got '2026-02-30'" },
    })
  })
})

describe('GET /insights', () => {
  it('compares a period against the one before it', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 7; day += 1) {
      seedDaily(harness, { localDate: `2026-08-0${day}`, value: 80, coverage: 0.9 })
    }
    for (let day = 8; day <= 14; day += 1) {
      seedDaily(harness, { localDate: `2026-08-${day}`, value: 100, coverage: 0.9 })
    }
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=2026-08-08&to=2026-08-14')
    expect(response.statusCode).toBe(200)
    expect(response.json().current).toBeCloseTo(100, 10)
    expect(response.json().previous).toBeCloseTo(80, 10)
    expect(response.json().suppressed).toBe(false)
    // These days name no source.
    expect(response.json().device).toBe('unknown')
  })

  it('says what the difference means, with its size to one decimal', async () => {
    harness = await withServer(); const token = await harness.signIn()
    // 80 a day with little between the weeks, over the 26 weeks up to 14 August, and 100 in the last one.
    for (const [month, days] of [[2, 28], [3, 31], [4, 30], [5, 31], [6, 30], [7, 31], [8, 14]] as const) {
      for (let day = 1; day <= days; day += 1) {
        const localDate = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        seedDaily(harness, { localDate, value: (localDate >= '2026-08-08' ? 100 : 80) + (day % 7) - 3, coverage: 0.9 })
      }
    }
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=2026-08-08&to=2026-08-14')
    // 20 over the spread of -3 to 3, which is sqrt(56 / 12).
    expect(response.json()).toMatchObject({ outcome: 'improved', size: 9.3, basis: 'daily-mean', since: null, delta: 20, suppressed: false, reason: null })
  })

  it('answers for weight on its trend line', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 14; day += 1) {
      seedDaily(harness, { localDate: `2026-08-${String(day).padStart(2, '0')}`, metric: 'weight', agg: 'last', value: 80_000 - 300 * day })
    }
    const response = await get(harness, token, '/insights?metric=weight&agg=last&from=2026-08-08&to=2026-08-14')
    const body = response.json()
    expect(body).toMatchObject({ outcome: 'changed', size: null, basis: 'trend-line', suppressed: false, currentDays: 7 })
    expect(body.delta).toBeCloseTo(body.current - body.previous, 5)
  })

  it('answers 400 for a reversed range', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=2026-08-14&to=2026-08-08')
    expect(response.statusCode).toBe(400)
  })

  // This was assumed to be refused already, as a side effect of deriving the comparison window.
  // It was not: a two century range answered 200. The bound is stated here rather than left for
  // arithmetic to imply, so it cannot be removed by a change that never meant to touch it.
  it('answers 400 naming the limit for a range wider than the maximum', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=1900-01-01&to=2100-01-01')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain(String(MAX_RANGE_DAYS))
  })

  // Two periods, two counts, named to match the currentDays/previousDays already on this body:
  // the current period's one daily_hrv row is genuine, the previous period's is a fallback from
  // the intraday hrv/mean row, so the two sides must disagree.
  it('counts filled days per period, since a comparison has two of them', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 7; day += 1) {
      seedDaily(harness, { localDate: `2026-08-0${day}`, metric: 'hrv', agg: 'mean', value: 40 })
    }
    for (let day = 8; day <= 14; day += 1) {
      seedDaily(harness, { localDate: `2026-08-${String(day).padStart(2, '0')}`, metric: 'daily_hrv', agg: 'last', value: 50 })
    }
    const response = await get(harness, token, '/insights?metric=daily_hrv&agg=last&from=2026-08-08&to=2026-08-14')
    expect(response.statusCode).toBe(200)
    expect(response.json().currentFilledDays).toEqual({ filled: 0, of: 7 })
    expect(response.json().previousFilledDays).toEqual({ filled: 7, of: 7 })
  })

  it('counts the same days in every figure, without a barely observed one', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 14; day += 1) {
      seedDaily(harness, { localDate: `2026-08-${String(day).padStart(2, '0')}`, value: 1000, coverage: day === 9 ? 0.1 : 0.9 })
    }
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=2026-08-08&to=2026-08-14')
    expect(response.json()).toMatchObject({
      currentDays: 6, currentFilledDays: { filled: 0, of: 6 }, previousDays: 7, previousFilledDays: { filled: 0, of: 7 },
    })
  })

  // Refused at the route, before any date arithmetic: a malformed date could otherwise reach
  // shiftLocalDate and surface as a RangeError, and an inverted range as an empty answer.
  it('answers 400 naming the field for a malformed from', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=2026-8-1&to=2026-08-31')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "from must be a YYYY-MM-DD local date, got '2026-8-1'" },
    })
  })

  it('answers 400 naming both dates for an inverted range', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/insights?metric=steps&agg=sum&from=2026-08-31&to=2026-08-01')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "from '2026-08-31' is after to '2026-08-01'" },
    })
  })
})

describe('GET /trend', () => {
  it("smooths the person's own series", async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 10; day += 1) {
      seedDaily(harness, { localDate: `2026-08-${String(day).padStart(2, '0')}`, value: 80 })
    }
    const response = await get(harness, token, '/trend?metric=steps&agg=sum&from=2026-08-01&to=2026-08-10')
    expect(response.statusCode).toBe(200)
    // Under a key, not a bare top level array: a client reads body.points here the same way it
    // reads body[metric].points on /series, rather than branching on the body being an array.
    const { points } = response.json()
    expect(Array.isArray(points)).toBe(true)
    expect(points.every((p: { value: number }) => p.value === 80)).toBe(true)
  })

  it('answers 400 for an unknown metric', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/trend?metric=hart_rate&agg=mean&from=2026-08-01&to=2026-08-10')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('hart_rate')
  })

  // trend builds one entry per day in the range whether or not any data exists, so the range
  // itself is the cost. Unbounded, this was one authenticated GET with no body that held the
  // event loop for about twelve seconds against an empty database. The message has to name the
  // limit, so a caller learns what to ask for instead of guessing.
  it('answers 400 rather than materialising a range wider than the maximum', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/trend?metric=steps&agg=sum&from=1900-01-01&to=2100-01-01')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain(String(MAX_RANGE_DAYS))
  })

  // A trend line smooths many days into one shape, so the per day `filled` boolean /series
  // carries cannot ride along - this counts instead, over the same window the smoothed points
  // were read from.
  it('counts how many of the days behind the trend were filled in, out of how many', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedDaily(harness, { localDate: '2026-08-01', metric: 'hrv', agg: 'mean', value: 40 })
    seedDaily(harness, { localDate: '2026-08-02', metric: 'hrv', agg: 'mean', value: 41 })
    seedDaily(harness, { localDate: '2026-08-03', metric: 'daily_hrv', agg: 'last', value: 50 })
    const response = await get(harness, token, '/trend?metric=daily_hrv&agg=last&from=2026-08-01&to=2026-08-03')
    expect(response.statusCode).toBe(200)
    expect(response.json().filledDays).toEqual({ filled: 2, of: 3 })
  })

  // The ceiling is meant to be generous, not to get in the way: a decade wide "all time" view is
  // still an ordinary request and has to answer normally.
  it('still answers a range exactly at the maximum', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const from = '2020-01-01'
    const to = new Date(Date.parse(`${from}T00:00:00Z`) + (MAX_RANGE_DAYS - 1) * 86_400_000)
      .toISOString().slice(0, 10)
    const response = await get(harness, token, `/trend?metric=steps&agg=sum&from=${from}&to=${to}`)
    expect(response.statusCode).toBe(200)
  })

  // Refused at the route, before any date arithmetic: a malformed date could otherwise reach
  // shiftLocalDate and surface as a RangeError, and an inverted range as an empty answer.
  it('answers 400 naming the field for a malformed from', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/trend?metric=steps&agg=sum&from=2026-8-1&to=2026-08-31')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "from must be a YYYY-MM-DD local date, got '2026-8-1'" },
    })
  })

  it('answers 400 naming both dates for an inverted range', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/trend?metric=steps&agg=sum&from=2026-08-31&to=2026-08-01')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'config', message: "from '2026-08-31' is after to '2026-08-01'" },
    })
  })
})

// Seven days of dip ending on the asked-for day, over a baseline of alternating 40 and 60. Dates are
// built from offsets so the arithmetic that places them is not repeated as literals.
const HRV_DAY = '2026-09-30'
function hrvDate(offset: number): string {
  const d = new Date(`${HRV_DAY}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
function seedHrvDip(h: Harness, personId = 'p1'): void {
  for (let offset = -80; offset <= 0; offset += 1) {
    const value = offset >= -6 ? 20 : offset % 2 === 0 ? 40 : 60
    seedDaily(h, { localDate: hrvDate(offset), metric: 'daily_hrv', agg: 'last', value, personId })
  }
}

describe('GET /hrv-deviation', () => {
  it('answers the rolling week against its band, and the run it belongs to', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedHrvDip(harness)
    const response = await get(harness, token, `/hrv-deviation?from=${HRV_DAY}&to=${HRV_DAY}`)
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.run).toEqual({ side: 'below', days: 7, capped: false, since: '2026-09-24', sideNights: 7, weekReadings: 7, filledDays: 0 })
    expect(body.days).toHaveLength(1)
    expect(body.days[0]).toEqual({
      localDate: HRV_DAY, measured: true, rolling: 20, band: { low: 44, high: 54 }, side: 'below',
    })
  })

  it('answers 400 for a range wider than the maximum', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/hrv-deviation?from=1900-01-01&to=2100-01-01')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain(String(MAX_RANGE_DAYS))
  })

  it('answers 400 for a malformed from, not 500', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, `/hrv-deviation?from=garbage&to=${HRV_DAY}`)
    expect(response.statusCode).toBe(400)
  })

  it('answers 400 for an inverted range, not an empty 200', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, `/hrv-deviation?from=${HRV_DAY}&to=2026-09-01`)
    expect(response.statusCode).toBe(400)
  })

  it('answers 400 for a missing from', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, `/hrv-deviation?to=${HRV_DAY}`)
    expect(response.statusCode).toBe(400)
  })

  it('answers 304 to a repeat request carrying its ETag', async () => {
    harness = await withServer(); const token = await harness.signIn()
    seedHrvDip(harness)
    const first = await get(harness, token, `/hrv-deviation?from=${HRV_DAY}&to=${HRV_DAY}`)
    const etag = first.headers.etag as string
    expect(etag).toBeTruthy()
    const second = await harness.app.inject({
      method: 'GET', url: `/api/v1/p/p1/hrv-deviation?from=${HRV_DAY}&to=${HRV_DAY}`,
      headers: { authorization: `Bearer ${token}`, 'if-none-match': etag },
    })
    expect(second.statusCode).toBe(304)
  })
})
