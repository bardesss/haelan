import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { daily, overrides, sessions, sources } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { metricSpec } from '../src/derive/metrics.ts'
import { ZONE_FORMULA_BASIS } from '../src/derive/rollup.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import { HARD_ZONE_MINUTES } from '../src/query/activityPeriod.ts'
import { REVIEW_AREAS } from '../src/query/healthReview.ts'
import type { HealthReview, ReviewFigure, ReviewGap } from '../src/query/healthReview.ts'
import { datesIn, daysIn } from '../src/query/periodBounds.ts'
import type { PeriodRange } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

// Synthetic days only.
const TODAY = '2026-06-30'
const FIRST = '2023-12-01'

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  for (const id of ['watch', 'other']) {
    test.db.insert(sources).values({ id, personId: 'p1', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
})
afterEach(() => test.cleanup())

const q = () => new PersonQuery(test.db, 'p1')
type ReviewInput = Parameters<PersonQuery['healthReview']>[0]
const review = (from: string, to: string, o: Partial<ReviewInput> = {}): HealthReview => q().healthReview({ from, to, today: TODAY, ...o })

const LISTS = ['improved', 'worsened', 'changed', 'unclear', 'same'] as const
const figuresOf = (r: HealthReview): ReviewFigure[] => LISTS.flatMap((list) => r[list])
const everyMetric = (r: HealthReview): string[] => [...figuresOf(r), ...r.notEnough].map((f) => f.metric)
const figure = (r: HealthReview, metric: string): ReviewFigure => {
  const found = figuresOf(r).find((f) => f.metric === metric)
  if (found === undefined) throw new Error(`${metric} is in none of the lists`)
  return found
}
const gap = (r: HealthReview, metric: string): ReviewGap | undefined => r.notEnough.find((f) => f.metric === metric)

/** Between -1 and 1, different for each day and `salt`, and the same on every run. */
function wobble(date: string, salt: number): number {
  const x = Math.sin(Date.parse(`${date}T00:00:00Z`) / 86_400_000 * 12.9898 + salt * 78.233) * 43758.5453
  return 2 * (x - Math.floor(x)) - 1
}

type ValueAt = (date: string) => number | null
interface SeedOptions { from?: string, to?: string, coverage?: number, mix?: (date: string) => string | null, basis?: (date: string) => string | null }

function seed(metric: string, value: ValueAt, o: SeedOptions = {}): void {
  const rows = datesIn({ from: o.from ?? FIRST, to: o.to ?? TODAY }).flatMap((localDate) => {
    const v = value(localDate)
    if (v === null) return []
    const winner = o.mix === undefined ? 'watch' : o.mix(localDate)
    return [{
      personId: 'p1', localDate, metric, agg: metricSpec(metric)!.aggs[0]!, source: 'merged', value: v, coverage: o.coverage ?? 1,
      sourceMix: winner === null ? null : JSON.stringify([{ source: winner, hours: 20 }]),
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null, basis: o.basis?.(localDate) ?? null,
    }]
  })
  for (let i = 0; i < rows.length; i += 200) test.db.insert(daily).values(rows.slice(i, i + 200)).run()
}

function seedWorkout(localDate: string, type = 'RUNNING', o: { excluded?: boolean, hour?: string } = {}): void {
  const id = `${type}-${localDate}-${o.hour ?? '07'}`
  const startMs = Date.parse(`${localDate}T${o.hour ?? '07'}:00:00Z`)
  test.db.insert(sessions).values({
    id, personId: 'p1', sourceId: 'watch', kind: 'exercise', externalId: id,
    startMs, startOffsetMinutes: 0, endMs: startMs + 30 * 60_000, endOffsetMinutes: 0, localDate, rawPayloadId: null,
    attrs: JSON.stringify({ exerciseType: type, activeDuration: '1800s' }),
  }).run()
  if (o.excluded === true) {
    test.db.insert(overrides).values({
      id: `o-${id}`, personId: 'p1', scope: 'session', targetKey: sessionTarget(id),
      action: 'exclude', reason: 'test', correctedValue: null, createdAtMs: 0,
    }).run()
  }
}

const every = (date: string, days: number): boolean => Date.parse(`${date}T00:00:00Z`) / 86_400_000 % days === 0

/** Every figure of the review, on nearly every day since FIRST. Some of them move in October 2025. */
function seedEverything(o: { weighed?: (date: string) => boolean } = {}): void {
  const later = (date: string): number => (date >= '2025-10-01' ? 1 : 0)
  const most = (salt: number, value: (date: string) => number): ValueAt => (d) => (wobble(d, 100 + salt) > 0.9 ? null : value(d))
  seed('sleep_asleep_minutes', most(1, (d) => 420 + 40 * wobble(d, 1) + 25 * later(d)))
  seed('sleep_deep_minutes', most(1, (d) => 80 + 15 * wobble(d, 2)))
  seed('sleep_rem_minutes', most(1, (d) => 95 + 20 * wobble(d, 3)))
  seed('sleep_efficiency', most(1, (d) => 90 + 4 * wobble(d, 4)))
  seed('sleep_bedtime_minutes', most(1, (d) => -30 + 50 * wobble(d, 5)))
  seed('resting_heart_rate', most(2, (d) => 56 + 3 * wobble(d, 6) - 2 * later(d)))
  seed('daily_hrv', most(3, (d) => 45 + 9 * wobble(d, 7)))
  seed('steps', (d) => 8_000 + 3_000 * wobble(d, 8))
  seed('active_minutes_light', (d) => 20 + 10 * wobble(d, 9))
  seed('active_minutes_moderate', most(4, (d) => 10 + 8 * wobble(d, 10)))
  seed('active_minutes_vigorous', most(5, (d) => 6 + 6 * wobble(d, 11)))
  seed('time_in_heart_rate_zone_vigorous_minutes', most(6, (d) => 9 + 8 * wobble(d, 12)))
  seed('time_in_heart_rate_zone_peak_minutes', most(7, (d) => 3 + 3 * wobble(d, 13)))
  seed('daily_vo2_max', (d) => (every(d, 9) ? 43 + wobble(d, 14) : null))
  const weighed = o.weighed ?? (() => true)
  const at = (d: string): number => daysIn({ from: FIRST, to: d }) / daysIn({ from: FIRST, to: TODAY })
  seed('weight', (d) => (weighed(d) && !every(d, 3) ? 86_000 - 6_000 * at(d) + 500 * wobble(d, 15) : null))
  seed('body_fat', (d) => (weighed(d) && every(d, 2) ? 22 - 2 * at(d) + 0.6 * wobble(d, 16) : null))
  seed('respiratory_rate', most(8, (d) => 14 + wobble(d, 17)))
  seed('daily_spo2', most(9, (d) => 96 + wobble(d, 18)))
  seed('sleep_temperature', most(1, (d) => 34 + 0.4 * wobble(d, 19)))
  for (const d of datesIn({ from: FIRST, to: TODAY })) if (every(d, 3) && d !== TODAY) seedWorkout(d)
}

/** The figures as the pages show them for a period, by the review's names. */
function pageFigures(range: PeriodRange, anchor: string, today: string): Record<string, number | null> {
  const person = q()
  const o = { range, anchor, today }
  const sleep = person.sleepPeriod({ ...o, sleepTargetMinutes: 480, sleepUseBaseline: true })
  const activity = person.activityPeriod(o)
  const health = person.healthPeriod(o)
  const weight = person.weightPeriod(o)
  const shown = [sleep.hero, ...sleep.figures, sleep.schedule.variability, ...health.vitals, activity.hero, ...activity.figures, activity.heartRateZones.hard]
  const rounded = (value: number | null, precision: number) => (value === null ? null : Number(value.toFixed(precision)))
  return {
    ...Object.fromEntries(shown.flatMap((f) => (f === null ? [] : [[f.metric, rounded(f.value, f.precision)]]))),
    active_minutes_per_week: rounded(activity.figures.find((f) => f.metric === 'active_minutes')!.value, 0),
    workouts_per_week: rounded(activity.workoutCount / activity.period.daysSoFar * 7, 1),
    daily_vo2_max: rounded(activity.vo2max!.latest, 1),
    weight: rounded(weight.weight!.value, 0),
    body_fat: rounded(weight.parts.find((p) => p.metric === 'body_fat')!.value, 1),
  }
}

const PERIODS = [
  { name: 'November 2025', from: '2025-11-01', to: '2025-11-30', today: TODAY, range: 'month', anchor: '2025-11-15', earlier: '2025-10-15' },
  { name: 'the year 2025', from: '2025-01-01', to: '2025-12-31', today: TODAY, range: 'year', anchor: '2025-06-01', earlier: '2024-06-01' },
  { name: 'June 2026, up to today', from: '2026-06-01', to: TODAY, today: TODAY, range: 'month', anchor: TODAY, earlier: '2026-05-15' },
  // A day earlier: 1 to 30 June is a whole month, which goes against the whole of May and not 30 days.
  { name: '30 days up to today', from: '2026-05-31', to: '2026-06-29', today: '2026-06-29', range: '30days', anchor: '2026-06-29', earlier: '2026-05-30' },
] as const

const ALL = [
  'sleep_asleep_minutes', 'sleep_deep_minutes', 'sleep_rem_minutes', 'sleep_efficiency', 'sleep_bedtime_variability',
  'resting_heart_rate', 'daily_hrv', 'steps', 'active_minutes_per_week', 'hard_zone_minutes', 'workouts_per_week', 'daily_vo2_max',
  'weight', 'body_fat', 'respiratory_rate', 'daily_spo2', 'sleep_temperature',
]

describe('healthReview against the pages', () => {
  it("each figure's now and before are the values its page shows for the two periods", () => {
    seedEverything()
    for (const { name, from, to, today, range, anchor, earlier } of PERIODS) {
      const result = review(from, to, { today })
      expect(result.notEnough, name).toEqual([])
      expect(everyMetric(result).sort(), name).toEqual([...ALL].sort())
      const now = pageFigures(range, anchor, today)
      const before = pageFigures(range, earlier, today)
      for (const f of figuresOf(result)) {
        const page = { now: now[f.metric]!, before: before[f.metric]! }
        // Where the page's rounding would misstate the difference, a decimal more of the same number.
        const finer = Math.abs(page.now - page.before - f.delta) > 1e-9
        const half = f.metric === 'weight' ? 0.5 : 0.5 / 10 ** (metricSpec(f.metric)?.precision ?? (f.metric === 'workouts_per_week' ? 1 : 0))
        const own = finer && Math.abs(f.now - page.now) <= half + 1e-9 && Math.abs(f.before - page.before) <= half + 1e-9
          ? page : { now: f.now, before: f.before }
        expect({ metric: f.metric, ...own }, name).toEqual({ metric: f.metric, ...page })
        expect(Math.abs(f.now - f.before - f.delta), `${name} ${f.metric}`).toBeLessThan(1e-9)
      }
    }
  })

  it('time asleep and steps: delta is the change the page shows against the period before', () => {
    seedEverything()
    for (const { from, to, today, range, anchor } of PERIODS) {
      const result = review(from, to, { today })
      const sleep = q().sleepPeriod({ range, anchor, today, sleepTargetMinutes: 480, sleepUseBaseline: true })
      const activity = q().activityPeriod({ range, anchor, today })
      for (const page of [sleep, activity]) {
        expect(figure(result, page.hero.metric).delta).toBe(Math.round(page.hero.value!) - Math.round(page.previous.value!))
      }
    }
  })

  it("weight: now, delta and since are the Weight page's, also after a gap of 40 days", () => {
    seedEverything({ weighed: (d) => d < '2025-10-06' || d >= '2025-11-15' })
    for (const { from, to, today, range, anchor } of PERIODS) {
      const page = q().weightPeriod({ range, anchor, today }).weight!
      const own = figure(review(from, to, { today, areas: ['body'] }), 'weight')
      expect(own.now).toBe(Math.round(page.value))
      expect(Math.abs(own.delta - page.change!)).toBeLessThanOrEqual(1)
      expect(own.since ?? null).toBe(page.since)
      expect(own.basis).toBe('trend-line')
      expect(own.size).toBeNull()
    }
    expect(figure(review('2025-11-01', '2025-11-30'), 'weight').since).toBe('2025-11-15')
    expect(figure(review('2026-06-01', TODAY), 'weight')).not.toHaveProperty('since')
  })

  it('leaves today out of what is still adding up, and keeps its night and its readings', () => {
    seedEverything()
    seedWorkout(TODAY, 'YOGA')
    const result = review('2026-06-01', TODAY)
    for (const metric of ['steps', 'active_minutes_per_week', 'workouts_per_week']) expect(figure(result, metric).days, metric).toEqual([29, 31])
    const heldToday = q().series({ metric: 'daily_hrv', agg: 'last', from: '2026-06-01', to: TODAY }).points
    expect(heldToday.at(-1)!.localDate).toBe(TODAY)
    expect(figure(result, 'daily_hrv').days[0]).toBe(heldToday.length)
  })
})

describe('healthReview', () => {
  const PERIOD = ['2026-06-01', TODAY] as const
  const MAY = '2026-06-01'
  /** One value up to June 2026 and another from then on, a little off either way each day. */
  const step = (before: number, now: number, spread = 1): ValueAt => (d) => (d < MAY ? before : now) + spread * wobble(d, 1)

  it('sorts by the direction of the figure, and answers its fields', () => {
    seed('sleep_asleep_minutes', step(400, 440))
    seed('resting_heart_rate', step(55, 60))
    seed('sleep_temperature', step(34, 36, 0.2))
    seed('daily_hrv', step(45, 45))
    const result = review(...PERIOD)
    expect(result.period).toEqual({ from: '2026-06-01', to: TODAY })
    expect(result.against).toEqual({ from: '2026-05-01', to: '2026-05-31' })
    expect(LISTS.map((list) => result[list].map((f) => f.metric))).toEqual([
      ['sleep_asleep_minutes'], ['resting_heart_rate'], ['sleep_temperature'], [], ['daily_hrv'],
    ])
    expect(result.notEnough).toEqual([])
    const [slept] = result.improved
    expect(slept).toEqual({
      area: 'sleep', metric: 'sleep_asleep_minutes', unit: 'minutes', now: 440, before: 400, delta: 40,
      size: expect.any(Number), basis: 'daily-mean', days: [30, 31],
    })
    expect(slept!.size).toBe(Number(slept!.size!.toFixed(1)))
  })

  describe('a difference the precision of the page would misstate', () => {
    /** Exactly these two means, on days that swing `swing` around them. */
    const heartRate = (before: number, now: number, swing: number) => {
      seed('resting_heart_rate', (d) => {
        const day = Number(d.slice(8))
        return (d < MAY ? before : now) + (day === 31 ? 0 : day % 2 === 0 ? swing : -swing)
      })
      return review(...PERIOD)
    }

    it('prints with a decimal more where it would print as 0 and is a change', () => {
      expect(heartRate(55.3, 54.9, 0.2).improved).toMatchObject([{ now: 54.9, before: 55.3, delta: -0.4 }])
    })

    it('prints with a decimal more where it would print as much more than it is, also when that is the same', () => {
      expect(heartRate(46.32, 46.6, 5).same).toMatchObject([{ now: 46.6, before: 46.3, delta: 0.3 }])
    })

    it('keeps the precision of the page where the printed difference is about right, or is 0 and the same', () => {
      expect(heartRate(46.2, 47.26, 5).same).toMatchObject([{ now: 47, before: 46, delta: 1 }])
      test.db.delete(daily).run()
      expect(heartRate(46.1, 46.3, 5).same).toMatchObject([{ now: 46, before: 46, delta: 0 }])
    })

    it('prints with as many decimals as it takes, where one more still misstates it', () => {
      expect(heartRate(46.449, 46.551, 5).same).toMatchObject([{ now: 46.55, before: 46.45, delta: 0.1 }])
      test.db.delete(daily).run()
      expect(heartRate(55.32, 55.28, 0.02).improved).toMatchObject([{ now: 55.28, before: 55.32, delta: -0.04 }])
    })

    it('stops at three decimals more', () => {
      expect(heartRate(55.00004, 55, 0.00002).improved).toMatchObject([{ now: 55, before: 55, delta: 0 }])
    })

    it('goes by the week for a figure of a week', () => {
      // 0.1 a day is 0.7 a week, which 100 and 101 say well enough.
      const active = (before: number, now: number) => {
        test.db.delete(daily).run()
        seed('active_minutes_light', (d) => (d < MAY ? before : now) + (Number(d.slice(8)) === 31 ? 0 : Number(d.slice(8)) % 2 === 0 ? 5 : -5))
        return figure(q().healthReview({ from: '2026-06-01', to: '2026-06-30', today: '2026-07-10' }), 'active_minutes_per_week')
      }
      expect(active(14.3, 14.4)).toMatchObject({ now: 101, before: 100, delta: 1 })
      expect(active(14.34, 14.37)).toMatchObject({ now: 100.6, before: 100.4, delta: 0.2 })
    })
  })

  it('a metric nobody measured is in no list, one measured in only one period is in notEnough', () => {
    seed('daily_hrv', step(45, 45), { from: MAY })
    seed('weight', () => 80_000, { from: '2026-05-20', to: '2026-05-31' })
    seed('daily_vo2_max', (d) => (every(d, 5) ? 44 : null), { from: MAY })
    const result = review(...PERIOD)
    expect(everyMetric(result)).toHaveLength(3)
    expect(result.notEnough).toEqual([
      { area: 'recovery', metric: 'daily_hrv', reason: 'thin-days', days: [30, 0] },
      { area: 'fitness', metric: 'daily_vo2_max', reason: 'few-readings', days: [6, 0] },
      { area: 'body', metric: 'weight', reason: 'few-readings', days: [0, 12] },
    ])
  })

  it('a figure whose days were all barely observed was measured, and says why there is no answer', () => {
    seed('steps', () => 900, { coverage: 0.1 })
    expect(gap(review(...PERIOD), 'steps')).toEqual({ area: 'activity', metric: 'steps', reason: 'thin-coverage', days: [0, 0] })
  })

  describe('breathing', () => {
    it('is the rate over the day where both periods have it', () => {
      seed('respiratory_rate', step(14, 14, 0.5))
      seed('sleep_respiratory_rate', step(12, 12, 0.5))
      const metrics = everyMetric(review(...PERIOD))
      expect(metrics).toContain('respiratory_rate')
      expect(metrics).not.toContain('sleep_respiratory_rate')
    })

    it('is the sleeping rate for both where only one has the rate over the day', () => {
      seed('respiratory_rate', step(14, 14, 0.5), { from: MAY })
      seed('sleep_respiratory_rate', step(12, 12, 0.5))
      const result = review(...PERIOD)
      expect(everyMetric(result)).toEqual(['sleep_respiratory_rate'])
      expect(figure(result, 'sleep_respiratory_rate')).toMatchObject({ now: 12, before: 12, days: [30, 31] })
    })

    it('is the sleeping rate where the rate over the day is there for too few days of one period', () => {
      seed('respiratory_rate', step(14, 14, 0.5), { from: '2026-05-29' })
      seed('sleep_respiratory_rate', step(12, 12, 0.5))
      const result = review(...PERIOD)
      expect(everyMetric(result)).toEqual(['sleep_respiratory_rate'])
      expect(figure(result, 'sleep_respiratory_rate').days).toEqual([30, 31])
    })

    it('is refused on the kind with days in both periods where neither has enough', () => {
      seed('respiratory_rate', () => 14, { from: MAY })
      seed('sleep_respiratory_rate', () => 12, { from: '2026-05-29', to: '2026-06-03' })
      expect(review(...PERIOD).notEnough).toEqual([
        { area: 'vitals', metric: 'sleep_respiratory_rate', reason: 'thin-days', days: [3, 3] },
      ])
    })

    it('never sets the one against the other', () => {
      seed('respiratory_rate', () => 14, { from: MAY })
      seed('sleep_respiratory_rate', () => 12, { to: '2026-05-31' })
      const result = review(...PERIOD)
      expect(everyMetric(result)).toEqual(['respiratory_rate'])
      expect(gap(result, 'respiratory_rate')!.days).toEqual([30, 0])
    })
  })

  it('VO2 max is the first kind with readings in both periods', () => {
    seed('daily_vo2_max', (d) => (every(d, 5) ? 50 : null), { from: MAY })
    seed('run_vo2_max', (d) => (every(d, 5) ? (d < MAY ? 40 : 42) : null))
    const result = review(...PERIOD)
    expect(result.improved).toEqual([{
      area: 'fitness', metric: 'run_vo2_max', unit: 'ml_kg_min', now: 42, before: 40, delta: 2, size: null, basis: 'latest-reading', days: [6, 6],
    }])
  })

  it('workouts: 3 a week against 1 is improved, and an excluded one or a sauna does not count', () => {
    seed('steps', step(8_000, 8_000, 100))
    for (const d of datesIn({ from: '2025-12-01', to: '2026-06-29' })) {
      const weekday = new Date(`${d}T00:00:00Z`).getUTCDay()
      if (weekday === 1 || (d >= '2026-04-01' && [3, 5].includes(weekday))) seedWorkout(d)
      seedWorkout(d, 'SAUNA', { hour: '18' })
      if (weekday === 6) seedWorkout(d, 'CYCLING', { excluded: true })
    }
    const result = q().healthReview({ from: '2026-04-06', to: '2026-06-28', today: TODAY, against: { kind: 'chosen', from: '2026-01-05', to: '2026-03-29' } })
    expect(result.improved).toEqual([{
      area: 'activity', metric: 'workouts_per_week', unit: 'count', now: 3, before: 1, delta: 2, size: expect.any(Number), basis: 'daily-mean', days: [84, 84],
    }])
  })

  it('workouts: a day without steps says nothing about workouts, unless it has one', () => {
    // Four days of five have steps. The runs of June are on days without any.
    seed('steps', (d) => (every(d, 5) ? null : 8_000))
    const bare = (from: string, to: string) => datesIn({ from, to }).filter((d) => every(d, 5))
    const june = bare('2026-06-01', '2026-06-29')
    for (const d of june.slice(0, 4)) seedWorkout(d)
    const days = 29 - june.length + 4
    expect(figure(review(...PERIOD), 'workouts_per_week')).toMatchObject({
      now: Number((4 / days * 7).toFixed(1)), before: 0, days: [days, 31 - bare('2026-05-01', '2026-05-31').length],
    })
  })

  describe('workouts are refused with the steps, whose days they are judged on', () => {
    const runsOn = (which: (date: string) => boolean) => datesIn({ from: '2026-05-01', to: '2026-06-29' }).filter(which).forEach((d) => seedWorkout(d))
    const refusals = () => {
      const result = review(...PERIOD, { areas: ['activity'] })
      expect(figuresOf(result)).toEqual([])
      return result.notEnough.map(({ area: _, ...rest }) => rest)
    }

    it('with steps that were barely observed', () => {
      seed('steps', () => 8_000, { to: '2026-05-31' })
      seed('steps', () => 300, { from: MAY, coverage: 0.1 })
      runsOn((d) => d < MAY && every(d, 2))
      const refused = { reason: 'thin-coverage', days: [0, 31] }
      const may = datesIn({ from: '2026-05-01', to: '2026-05-31' }).filter((d) => every(d, 2)).length
      expect(refusals()).toEqual([{ metric: 'steps', ...refused }, { metric: 'workouts_per_week', ...refused, workouts: [0, may] }])
    })

    it('without a step counter', () => {
      // Every day of May and 23 days of June: a mean over the days with a run would call that the same.
      runsOn((d) => d < '2026-06-24')
      seedWorkout('2026-06-05', 'CYCLING', { hour: '18' })
      seedWorkout('2026-06-06', 'SAUNA', { hour: '18' })
      seedWorkout('2026-06-07', 'YOGA', { hour: '18', excluded: true })
      const workouts = [24, 31]
      expect(refusals()).toEqual([{ metric: 'workouts_per_week', reason: 'thin-days', days: [0, 0], workouts }])
      const counted = (anchor: string) => q().activityPeriod({ range: 'month', anchor, today: TODAY }).workoutCount
      expect([counted('2026-06-15'), counted('2026-05-15')]).toEqual(workouts)
      // Today's is not one of them yet.
      seedWorkout(TODAY)
      expect(refusals()[0]!.workouts).toEqual(workouts)
    })

    it('without a count for a period in which nothing at all was recorded', () => {
      seed('steps', () => 8_000, { from: '2026-06-18' })
      runsOn((d) => d >= '2026-06-18' && every(d, 2))
      const june = datesIn({ from: '2026-06-18', to: '2026-06-29' }).filter((d) => every(d, 2)).length
      expect(refusals().at(-1)).toMatchObject({ metric: 'workouts_per_week', workouts: [june, null] })
    })

    it('without a count for a period of today alone, also with a workout today', () => {
      seed('steps', () => 8_000)
      seedWorkout('2026-06-29')
      seedWorkout(TODAY)
      expect(gap(review(TODAY, TODAY), 'workouts_per_week')).toMatchObject({ workouts: [null, 1] })
    })

    it('with steps on half of the days', () => {
      seed('steps', (d) => (Number(d.slice(8)) % 2 === 0 ? 8_000 : null))
      runsOn((d) => every(d, 3))
      const refused = { reason: 'thin-days', days: [14, 15] }
      const runs = (from: string, to: string) => datesIn({ from, to }).filter((d) => every(d, 3)).length
      expect(refusals()).toEqual([
        { metric: 'steps', ...refused },
        { metric: 'workouts_per_week', ...refused, workouts: [runs('2026-06-01', '2026-06-29'), runs('2026-05-01', '2026-05-31')] },
      ])
    })
  })

  it('counts every workout of a day', () => {
    seed('steps', () => 8_000)
    for (const d of datesIn({ from: MAY, to: '2026-06-29' })) for (const hour of ['07', '12', '18']) seedWorkout(d, 'RUNNING', { hour })
    expect(figure(review(...PERIOD), 'workouts_per_week')).toMatchObject({ now: 21, before: 0 })
  })

  describe('bedtime variability', () => {
    /** Bedtimes this far either side of midnight, by turns. */
    const nights = (off: (date: string) => number | null, o: SeedOptions = {}) => seed('sleep_bedtime_minutes', (d) => {
      const by = off(d)
      return by === null ? null : every(d, 2) ? by : -by
    }, o)

    it('is better when lower, with a size below zero', () => {
      nights((d) => (d < MAY ? 60 : 20) + 3 * wobble(d, 1))
      const [steadier] = review(...PERIOD).improved
      expect(steadier).toMatchObject({ metric: 'sleep_bedtime_variability', area: 'sleep' })
      expect(steadier!.delta).toBeLessThan(0)
      expect(steadier!.size).toBeLessThan(0)
    })

    it('is worse when higher, with a size above zero', () => {
      nights((d) => (d < MAY ? 20 : 60) + 3 * wobble(d, 1))
      const [looser] = review(...PERIOD).worsened
      expect(looser!.metric).toBe('sleep_bedtime_variability')
      expect(looser!.size).toBeGreaterThan(0)
    })

    it('is refused on nights too few for any week, beside the time asleep', () => {
      const three = { from: '2026-06-10', to: '2026-06-12' }
      nights(() => 30, three)
      seed('sleep_asleep_minutes', () => 420, three)
      expect(review(...PERIOD).notEnough).toEqual([
        { area: 'sleep', metric: 'sleep_asleep_minutes', reason: 'thin-days', days: [3, 0] },
        { area: 'sleep', metric: 'sleep_bedtime_variability', reason: 'thin-days', days: [0, 0] },
      ])
    })

    it('is refused for its days and never for coverage, also where every night was there', () => {
      // The first four nights of the archive make up no week, so four days of seven have a value.
      nights(() => 30, { from: '2026-05-25' })
      expect(gap(review('2026-06-01', '2026-06-07'), 'sleep_bedtime_variability')).toMatchObject({ reason: 'thin-days', days: [7, 4] })
    })

    it('is in no list where the only nights lie in neither period', () => {
      nights(() => 30, { from: '2026-04-20', to: '2026-04-28' })
      expect(everyMetric(review(...PERIOD))).toEqual([])
    })

    it('is refused for a period without a night, right after nights enough for its weeks', () => {
      nights(() => 30, { to: '2026-05-31' })
      expect(gap(review('2026-06-01', '2026-06-04'), 'sleep_bedtime_variability')).toMatchObject({ reason: 'thin-days', days: [0, 4] })
    })

    it('goes by the device of the night itself, not of the week before it', () => {
      nights(() => 30, { mix: (d) => (d < MAY ? 'other' : 'watch') })
      // Most weeks ending on 1 to 7 June begin on the old device.
      expect(figure(review('2026-06-01', '2026-06-07'), 'sleep_bedtime_variability').device).toBe('different')
    })
  })

  it('counts a day of a sum as estimated when any part of it was', () => {
    seed('time_in_heart_rate_zone_vigorous_minutes', () => 9)
    seed('time_in_heart_rate_zone_peak_minutes', () => 3, { basis: (d) => (d >= '2026-06-20' ? ZONE_FORMULA_BASIS : null) })
    expect(figure(review(...PERIOD), HARD_ZONE_MINUTES.metric).estimatedDays).toEqual([10, 0])
  })

  it('areas: answers only those asked for, in the usual order, and reads no other metric', () => {
    seedEverything()
    const person = q()
    const series = vi.spyOn(person, 'series')
    const listed = vi.spyOn(person, 'sessions')
    const result = person.healthReview({ from: '2026-06-01', to: TODAY, today: TODAY, areas: ['sleep'] })
    expect(everyMetric(result).sort()).toEqual(ALL.slice(0, 5).sort())
    expect(series.mock.calls.map(([o]) => o.metric).sort()).toEqual([
      'sleep_asleep_minutes', 'sleep_bedtime_minutes', 'sleep_deep_minutes', 'sleep_efficiency', 'sleep_rem_minutes',
    ])
    expect(listed).not.toHaveBeenCalled()
    expect(REVIEW_AREAS).toEqual(['sleep', 'recovery', 'activity', 'fitness', 'body', 'vitals'])
  })

  it('reads the workouts and the devices once, and each metric once but for the line of the scale', () => {
    seedEverything()
    const person = q()
    const series = vi.spyOn(person, 'series')
    const listed = vi.spyOn(person, 'sessions')
    const devices = vi.spyOn(person, 'sourceRowKeys')
    person.healthReview({ from: '2026-06-01', to: TODAY, today: TODAY })
    const counts = new Map<string, number>()
    for (const [{ metric }] of series.mock.calls) counts.set(metric, (counts.get(metric) ?? 0) + 1)
    expect([...counts].filter(([, count]) => count > 1).map(([metric]) => metric).sort()).toEqual(['body_fat', 'weight'])
    expect(listed).toHaveBeenCalledTimes(1)
    expect(devices).toHaveBeenCalledTimes(1)
  })

  it('estimatedDays and device are absent when nothing is estimated and the device is the same', () => {
    seedEverything()
    for (const f of figuresOf(review(...PERIOD))) {
      expect(f).not.toHaveProperty('estimatedDays')
      expect(f).not.toHaveProperty('device')
    }
  })

  it('says for computed figures too which days were estimated and that another device counted them', () => {
    const mix = (d: string) => (d < MAY ? 'other' : 'watch')
    const formula = (d: string) => (d >= '2026-06-20' ? ZONE_FORMULA_BASIS : null)
    seed('time_in_heart_rate_zone_vigorous_minutes', step(9, 9), { mix, basis: formula })
    seed('time_in_heart_rate_zone_peak_minutes', (d) => (every(d, 2) ? 3 : null), { mix, basis: formula })
    seed('sleep_bedtime_minutes', step(0, 0, 30), { mix: () => null })
    seed('steps', step(8_000, 8_000), { mix })
    const result = review(...PERIOD)
    // Ten of the 29 days that count: today is not one of them.
    expect(figure(result, HARD_ZONE_MINUTES.metric)).toMatchObject({ estimatedDays: [10, 0], device: 'different', days: [29, 31] })
    expect(figure(result, 'workouts_per_week').device).toBe('different')
    expect(figure(result, 'sleep_bedtime_variability').device).toBe('unknown')
  })

  it('bedtime variability looks back a week from the first day, also where that is the first day read', () => {
    seed('sleep_bedtime_minutes', (d) => 40 * wobble(d, 3))
    const against = { kind: 'chosen', from: '2024-03-01', to: '2024-03-30' } as const
    const page = q().sleepPeriod({ range: '30days', anchor: '2024-03-30', today: TODAY, sleepTargetMinutes: 480, sleepUseBaseline: true })
    expect(figure(review(...PERIOD, { against }), 'sleep_bedtime_variability')).toMatchObject({
      before: Math.round(page.schedule.variability!.value!), days: [30, 30],
    })
  })

  it('has no recovery index and no body age', () => {
    seedEverything()
    for (const metric of everyMetric(review(...PERIOD))) expect(metric).not.toMatch(/recovery_index|body_age/)
  })

  it('drops the days after today, and sets the rest against as many before', () => {
    seedEverything()
    const result = q().healthReview({ from: '2026-06-01', to: '2026-06-30', today: '2026-06-10' })
    expect(result.period).toEqual({ from: '2026-06-01', to: '2026-06-10' })
    expect(result.against).toEqual({ from: '2026-05-22', to: '2026-05-31' })
    expect(figure(result, 'steps').days).toEqual([9, 10])
  })

  it('a period of today alone has no day that counts yet for what is adding up', () => {
    seedEverything()
    const result = review(TODAY, TODAY)
    for (const metric of ['steps', 'active_minutes_per_week', 'hard_zone_minutes', 'workouts_per_week']) {
      expect(gap(result, metric), metric).toMatchObject({ reason: 'thin-days', days: [0, expect.any(Number)] })
    }
  })

  it('a year earlier than a leap day starts on the 28th', () => {
    const result = q().healthReview({ from: '2028-02-29', to: '2028-03-30', today: '2028-04-01', against: { kind: 'year_earlier' } })
    expect(result.against).toEqual({ from: '2027-02-28', to: '2027-03-30' })
  })

  it('a year earlier than the archive: every figure is in notEnough, without an error', () => {
    seedEverything()
    const result = review('2024-01-01', '2024-03-31', { against: { kind: 'year_earlier' } })
    expect(figuresOf(result)).toEqual([])
    expect(result.notEnough.map((f) => f.metric)).toEqual(ALL)
    expect(result.notEnough.every((f) => f.days[0] > 0 && f.days[1] === 0)).toBe(true)
  })

  it('without any data every list is empty, back to the first year', () => {
    const empty = { improved: [], worsened: [], changed: [], unclear: [], same: [], notEnough: [] }
    expect(review(...PERIOD)).toMatchObject(empty)
    expect(review(...PERIOD, { against: { kind: 'chosen', from: '0001-01-01', to: '0001-02-01' } })).toMatchObject(empty)
  })

  it('refuses a period that starts after today, and an earlier one that overlaps', () => {
    expect(() => review('2026-07-01', '2026-07-31')).toThrow(ConfigError)
    expect(() => review(...PERIOD, { against: { kind: 'chosen', from: '2026-05-01', to: shiftLocalDate('2026-06-01', 3) } })).toThrow(ConfigError)
  })
})
