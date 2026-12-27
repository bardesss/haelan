import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { ConfigError } from '../src/errors.ts'
import { datesIn } from '../src/query/periodBounds.ts'
import { PersonQuery } from '../src/query/personQuery.ts'

// Synthetic days only, daily rows as the derive step stores them.
const TODAY = '2026-09-06'
const YESTERDAY = '2026-09-05'

let test: TestDatabase
beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
})
afterEach(() => test.cleanup())

const q = () => new PersonQuery(test.db, 'p1')
const readDay = (localDate = TODAY) => q().activityDay({ localDate, today: TODAY })

function seed(metric: string, value: (date: string) => number | null, to = TODAY): void {
  const rows = datesIn({ from: shiftLocalDate(TODAY, -200), to }).flatMap((localDate) => {
    const v = value(localDate)
    return v === null ? [] : [{
      personId: 'p1', localDate, metric, agg: 'sum', source: 'merged', value: v, coverage: 1,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }]
  })
  test.db.insert(daily).values(rows).run()
}
const jitter = (date: string) => (Number(date.slice(8, 10)) % 2 === 0 ? 1 : -1)

describe('activityDay', () => {
  it('gives today its distance, energy and zones without judging a day still running', () => {
    seed('distance', (d) => (d === TODAY ? 4_200_000 : 7_000_000 + jitter(d) * 100_000))
    seed('active_energy', (d) => (d === TODAY ? 210 : 500 + jitter(d) * 10))
    seed('active_zone_minutes_fat_burn', () => 12)
    seed('active_zone_minutes_cardio', () => 5)
    seed('active_zone_minutes_peak', () => 1)
    const day = readDay()
    expect(day).toMatchObject({
      localDate: TODAY, today: TODAY,
      distance: { metric: 'distance', value: 4_200_000, unit: 'millimeters', standing: null, judged: null },
      activeEnergy: { metric: 'active_energy', value: 210, standing: null, judged: null },
      zoneMinutes: { fatBurn: 12, cardio: 5, peak: 1 },
    })
    expect(day.distance.baseline).toMatchObject({ thin: false })
  })

  it('agrees with the period on a finished day', () => {
    seed('distance', (d) => (d === '2026-09-03' ? 4_200_000 : 7_000_000 + jitter(d) * 100_000))
    seed('active_energy', (d) => 500 + jitter(d) * 10)
    const { figures } = q().activityPeriod({ range: 'week', anchor: '2026-09-03', today: TODAY })
    const point = figures.find((f) => f.metric === 'distance')!.daily.find((p) => p.from === '2026-09-03')!
    expect(point.standing).toBe('below')
    expect(readDay('2026-09-03').distance).toMatchObject({ value: point.value, standing: point.standing, judged: point.judged, baseline: point.band })
  })

  it('shows a barely worn day without a verdict, since its usual leaves such days out', () => {
    seed('distance', (d) => (d === '2026-09-03' ? 900_000 : 7_000_000 + jitter(d) * 100_000))
    test.db.update(daily).set({ coverage: 0.1 }).where(eq(daily.localDate, '2026-09-03')).run()
    const { figures } = q().activityPeriod({ range: 'week', anchor: '2026-09-03', today: TODAY })
    expect(figures.find((f) => f.metric === 'distance')!.daily.find((p) => p.from === '2026-09-03')).toMatchObject({ value: null, standing: null })
    expect(readDay('2026-09-03').distance).toMatchObject({ value: 900_000, standing: null, judged: null })
  })

  it('sends the seven days up to it as the period draws them, a barely worn one as a gap', () => {
    seed('distance', (d) => (d === '2026-09-01' ? null : 7_000_000 + jitter(d) * 100_000))
    test.db.update(daily).set({ coverage: 0.1 }).where(eq(daily.localDate, '2026-09-03')).run()
    const { figures } = q().activityPeriod({ range: '7days', anchor: YESTERDAY, today: TODAY })
    const drawn = figures.find((f) => f.metric === 'distance')!.daily.map((p) => [p.from, p.value, p.standing])
    const strip = readDay(YESTERDAY).distance.strip!
    expect(strip.map((d) => [d.localDate, d.value, d.standing])).toEqual(drawn)
    expect(drawn.filter(([, value]) => value === null).map(([date]) => date)).toEqual(['2026-09-01', '2026-09-03'])
    expect(strip.find((d) => d.localDate === '2026-09-03')).toMatchObject({ judged: null })
  })

  it('has no earlier day in the strip on a first day, and one per figure', () => {
    seed('distance', (d) => (d === TODAY ? 900_000 : null))
    seed('active_energy', (d) => (d >= YESTERDAY ? 200 : null))
    const { distance, activeEnergy } = readDay()
    expect(distance.strip!.map((d) => d.value)).toEqual([null, null, null, null, null, null, 900_000])
    expect(activeEnergy.strip!.map((d) => d.value)).toEqual([null, null, null, null, null, 200, 200])
    expect(distance.strip!.at(-1)).toMatchObject({ localDate: TODAY, standing: null, judged: null })
  })

  it('names the days whose steps the period draws, and needs none for the active minutes', () => {
    seed('steps', (d) => (d === '2026-09-01' ? null : 8000))
    seed('active_minutes_light', (d) => (d === '2026-09-01' ? null : 30))
    test.db.update(daily).set({ coverage: 0.1 }).where(eq(daily.localDate, '2026-09-03')).run()
    const { hero, figures } = q().activityPeriod({ range: '7days', anchor: YESTERDAY, today: TODAY })
    const drawn = (of: typeof hero) => of.daily.filter((p) => p.value !== null).map((p) => p.from)
    expect(readDay(YESTERDAY).stepsDays).toEqual(drawn(hero))
    expect(drawn(hero)).toEqual(['2026-08-30', '2026-08-31', '2026-09-02', '2026-09-04', '2026-09-05'])
    const { day } = q().glance({ today: TODAY, nowMs: Date.parse('2026-09-06T10:00:00Z'), day: YESTERDAY, dayEndMs: Date.parse('2026-09-05T22:00:00Z') })
    const sent = (strip: readonly { localDate: string, value: number | null }[]) => strip.filter((d) => d.value !== null).map((d) => d.localDate)
    expect(sent(day.steps.strip), 'the glance has the barely worn day').toContain('2026-09-03')
    expect(sent(day.activeMinutes.strip)).toEqual(drawn(figures.find((f) => f.metric === 'active_minutes')!))
  })

  it('counts a zone without minutes as none beside one with, and has no zones without any', () => {
    seed('active_zone_minutes_cardio', (d) => (d === YESTERDAY ? null : 5))
    expect(readDay().zoneMinutes).toEqual({ fatBurn: 0, cardio: 5, peak: 0 })
    expect(readDay(YESTERDAY).zoneMinutes).toBeNull()
    expect(readDay().distance).toMatchObject({ value: null, standing: null })
  })

  it('refuses a malformed date and one after today', () => {
    expect(() => readDay('2026-02-30')).toThrow(ConfigError)
    expect(() => readDay('2026-09-07')).toThrow(ConfigError)
  })
})
