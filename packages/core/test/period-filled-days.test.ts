import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, insertSample, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, sources } from '../src/db/schema/index.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { dayMetricTarget, sampleTarget } from '../src/derive/targetKey.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { readHealthPeriod } from '../src/query/healthPeriod.ts'
import { readRecoveryPeriod } from '../src/query/recoveryPeriod.ts'
import { readSleepPeriod } from '../src/query/sleepPeriod.ts'
import type { PeriodFigure } from '../src/query/periodFigure.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import type { PeriodRange } from '../src/query/periodBounds.ts'

// Which points of the overview reads rest on the day's intraday average rather than the device's own
// daily summary: the series read's `filled`, carried onto the strips. Synthetic daily rows only.
const TODAY = '2026-09-20'
const FIRST = '2026-05-01'
// Two days of the week of 10 August with readings but no summary.
const FILLED = ['2026-08-12', '2026-08-14']

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
})
afterEach(() => test.cleanup())

function seed(metric: string, agg: string, value: number, dates: readonly string[], source = 'merged') {
  test.db.insert(daily).values(dates.map((localDate, i) => ({
    personId: 'p1', localDate, metric, agg, source, value: value + (i % 2 === 0 ? 1 : -1), coverage: 1,
    sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
  }))).run()
}

/** A watch's summary and its readings on every day, the summary missing on `gaps`. */
function seedVitals(gaps: readonly string[], summarySource = 'merged') {
  const all = datesIn({ from: FIRST, to: TODAY })
  const summed = all.filter((date) => !gaps.includes(date))
  seed('daily_hrv', 'last', 45, summed, summarySource)
  seed('daily_spo2', 'last', 96, summed, summarySource)
  seed('hrv', 'mean', 40, all)
  seed('spo2', 'mean', 95, all)
  seed('resting_heart_rate', 'last', 55, all)
}

function figuresOf(range: PeriodRange): Record<string, PeriodFigure[]> {
  const q = new PersonQuery(test.db, 'p1')
  const input = { range, anchor: '2026-08-12', today: TODAY }
  return {
    health: readHealthPeriod(q, input).vitals,
    recovery: readRecoveryPeriod(q, input).figures,
    sleep: readSleepPeriod(q, { ...input, sleepTargetMinutes: 480, sleepUseBaseline: false }).mornings,
  }
}
const metricOf = (figures: PeriodFigure[], metric: string) => figures.find((f) => f.metric === metric)!
const markedDays = (figure: PeriodFigure) => figure.daily.filter((p) => p.filledDays !== undefined).map((p) => [p.from, p.filledDays])

describe('filled days on the period reads', () => {
  it('marks the filled days of HRV and oxygen on every page that draws them, and no other day', () => {
    seedVitals(FILLED)
    const { health, recovery, sleep } = figuresOf('week')
    const expected = FILLED.map((date) => [date, 1])
    expect(markedDays(metricOf(health!, 'daily_hrv'))).toEqual(expected)
    expect(markedDays(metricOf(health!, 'daily_spo2'))).toEqual(expected)
    expect(markedDays(metricOf(recovery!, 'daily_hrv'))).toEqual(expected)
    expect(markedDays(metricOf(sleep!, 'daily_hrv'))).toEqual(expected)
    expect(markedDays(metricOf(sleep!, 'daily_spo2'))).toEqual(expected)
    expect(markedDays(metricOf(health!, 'resting_heart_rate'))).toEqual([])
  })

  it('sends no field at all in a period without a filled day', () => {
    // Days filled outside the period do not reach it.
    seedVitals(['2026-08-03'])
    for (const figures of Object.values(figuresOf('week'))) {
      expect(JSON.stringify(figures)).not.toContain('filled')
    }
  })

  it('counts the filled days of a week whose average holds some, and leaves the other weeks alone', () => {
    seedVitals(FILLED)
    const { weekly } = metricOf(figuresOf('3months').health!, 'daily_hrv')
    expect(weekly!.filter((p) => p.filledDays !== undefined).map((p) => [p.from, p.filledDays, p.days])).toEqual([['2026-08-10', 2, 7]])
  })

  it('counts nothing on a week too thin for an average', () => {
    const all = datesIn({ from: FIRST, to: TODAY })
    // The week of 10 August keeps two readings and no summary: no average, so nothing to call estimated.
    const thin = all.filter((date) => date < '2026-08-10' || date > '2026-08-16' || FILLED.includes(date))
    seed('hrv', 'mean', 40, thin)
    const { weekly } = metricOf(figuresOf('3months').health!, 'daily_hrv')
    const week = weekly!.find((p) => p.from === '2026-08-10')!
    expect(week.value).toBeNull()
    expect(week).not.toHaveProperty('filledDays')
  })

  describe('with overrides, through the derivation that applies them', () => {
    const DAY = '2026-08-12'
    const at = (hour: number) => Date.parse(`${DAY}T0${hour}:00:00Z`)
    let store: OverrideStore
    let drain: () => void

    beforeEach(() => {
      test.db.insert(sources).values({ id: 'phone', personId: 'p1', externalId: 'phone', displayName: 'phone', kind: 'device', createdAtMs: 0 }).run()
      const queue = new DeriveQueue(test.db)
      const priority = new SourcePriorityStore(test.db, queue)
      const settings = new SettingsStore(test.db)
      store = new OverrideStore(test.db, queue)
      settings.put({ baseUrl: 'http://localhost:4235', consentPath: 'localhost', nowMs: 1 })
      drain = () => { runDerive({ db: test.db, queue, priority, overrides: store, settings, nowMs: 1 }) }
      for (const [hour, value] of [[1, 30], [2, 50]] as const) {
        insertSample(test.db, { personId: 'p1', sourceId: 'phone', metric: 'hrv', utcMs: at(hour), tzOffsetMinutes: 120, agg: 'raw', value })
      }
      queue.markDirty({ personId: 'p1', localDate: DAY, nowMs: 1 })
      drain()
    })

    const target = (hour: number) => sampleTarget({ source: 'phone', metric: 'hrv', utcMs: at(hour) })
    const hrvDay = () => metricOf(figuresOf('week').health!, 'daily_hrv')?.daily.find((p) => p.from === DAY)

    it('keeps the mark on a day with a corrected reading: its average is still an average', () => {
      expect(hrvDay()).toMatchObject({ value: 40, filledDays: 1 })
      store.put({ personId: 'p1', scope: 'sample', targetKey: target(2), action: 'correct', correctedValue: 34, reason: 'test', nowMs: 2 })
      drain()
      expect(hrvDay()).toMatchObject({ value: 32, filledDays: 1 })
    })

    it('leaves a day whose readings are all excluded empty and unmarked', () => {
      // Another day keeps the figure on the page.
      seed('daily_hrv', 'last', 45, ['2026-08-13'])
      for (const hour of [1, 2]) store.put({ personId: 'p1', scope: 'sample', targetKey: target(hour), action: 'exclude', reason: 'test', nowMs: 2 })
      drain()
      expect(hrvDay()!.value).toBeNull()
      expect(hrvDay()).not.toHaveProperty('filledDays')
    })

    it('leaves an excluded summary without readings behind it empty and unmarked', () => {
      seed('daily_spo2', 'last', 96, ['2026-08-12', '2026-08-13'], 'provider')
      store.put({ personId: 'p1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: DAY, metric: 'daily_spo2' }), action: 'exclude', reason: 'test', nowMs: 2 })
      drain()
      const day = metricOf(figuresOf('week').health!, 'daily_spo2').daily.find((p) => p.from === DAY)!
      expect(day.value).toBeNull()
      expect(day).not.toHaveProperty('filledDays')
    })
  })
})
