import { describe, expect, it } from 'vitest'
import { datesIn } from '../src/query/periodBounds.ts'
import { periodFigureOf } from '../src/query/periodFigure.ts'
import { mostOutside, vitalsDaysOf, vitalsSummaryOf } from '../src/query/vitalsCount.ts'
import type { VitalSeries, VitalsDay } from '../src/query/vitalsCount.ts'

const DATES = datesIn({ from: '2026-05-01', to: '2026-08-31' })
const DAY = '2026-08-20'
// Alternates either side of a level, so every baseline has a spread and every ordinary day is within it.
const series = (level: number, by: number, precision: number, over: Record<string, number | null> = {}) => ({
  precision,
  values: new Map(DATES.flatMap((d, i) => {
    const v = d in over ? over[d]! : level + (i % 2 === 0 ? by : -by)
    return v === null ? [] : [[d, v] as const]
  })),
})
const on = (all: VitalSeries[]) => vitalsDaysOf(all, [DAY])[0]

describe('vitalsDaysOf', () => {
  it('counts a day above and a day below alike, the better side included', () => {
    expect(on([series(55, 1, 0, { [DAY]: 40 }), series(45, 3, 0, { [DAY]: 90 }), series(14, 0.2, 1)]))
      .toEqual({ localDate: DAY, outside: 2, of: 3 })
  })
  it('leaves out a day with two judged vitals, and counts one with three', () => {
    const two = [series(55, 1, 0), series(45, 3, 0), series(14, 0.2, 1, { [DAY]: null })]
    expect(on(two)).toBeUndefined()
    expect(on([...two, series(96, 0.5, 1)])).toEqual({ localDate: DAY, outside: 0, of: 3 })
  })
  it("takes a vital's second series on a day its first has nothing, against that series' own usual", () => {
    const others = [series(55, 1, 0), series(45, 3, 0)]
    const second = series(20, 0.2, 1, { [DAY]: 25 })
    expect(on([...others, { ...series(14, 0.2, 1, { [DAY]: null }), otherwise: { values: second.values, notOn: new Map() } }])).toEqual({ localDate: DAY, outside: 1, of: 3 })
    expect(on([...others, { ...series(14, 0.2, 1), otherwise: { values: second.values, notOn: new Map() } }])).toEqual({ localDate: DAY, outside: 0, of: 3 })
  })
  it('takes the second series on a day the first cannot be judged, unless the first was thrown out', () => {
    const late = series(14, 0.2, 1)
    for (const d of DATES) if (d < '2026-08-10') late.values.delete(d)
    const second = series(20, 0.2, 1, { [DAY]: 25 })
    const all = (notOn: ReadonlyMap<string, unknown>, values: ReadonlyMap<string, number> = second.values) =>
      [series(55, 1, 0), series(45, 3, 0), series(96, 0.5, 1), { ...late, otherwise: { values, notOn } }]
    expect(on(all(new Map()))).toEqual({ localDate: DAY, outside: 1, of: 4 })
    expect(on(all(new Map([[DAY, 'o1']])))).toEqual({ localDate: DAY, outside: 0, of: 3 })
    // A second that cannot be judged either adds nothing.
    expect(on(all(new Map(), new Map([[DAY, 25]])))).toEqual({ localDate: DAY, outside: 0, of: 3 })
  })
  it('never counts a flat vital as outside', () => {
    expect(on([series(34.1, 0, 1), series(55, 1, 0), series(45, 3, 0)])).toEqual({ localDate: DAY, outside: 0, of: 3 })
  })
  it('judges the rounded value on the rounded band, as the page draws it', () => {
    // The band is 54 to 56 once rounded, and 56.4 prints as 56.
    expect(on([series(55, 1, 0, { [DAY]: 56.4 }), series(45, 3, 0), series(14, 0.2, 1)])!.outside).toBe(0)
  })
  it('does not count a vital in "of" until it has a usual of its own', () => {
    const late = series(96, 0.5, 1)
    for (const d of DATES) if (d < '2026-07-01') late.values.delete(d)
    const all = [series(55, 1, 0), series(45, 3, 0), series(14, 0.2, 1), late]
    // Ten days of its own on 11 July, then fifty on DAY: a usual needs 42 of the 60.
    expect(vitalsDaysOf(all, ['2026-07-11', DAY]).map((d) => [d.localDate, d.of])).toEqual([['2026-07-11', 3], [DAY, 4]])
  })
})

describe('vitalsSummaryOf', () => {
  const f = (standing: 'above' | 'below' | 'within' | null, reason: 'too-few-days' | 'thin-usual' | null = null) => ({ standing, reason })
  it('counts the judged and those outside', () => {
    expect(vitalsSummaryOf([f('above'), f('below'), f('within'), f(null, 'thin-usual')])).toEqual({ outside: 2, of: 3, reason: null })
  })
  it('says why nothing is judged, too few days before a thin usual', () => {
    expect(vitalsSummaryOf([f(null, 'thin-usual'), f(null, 'too-few-days')])).toEqual({ outside: 0, of: 0, reason: 'too-few-days' })
    expect(vitalsSummaryOf([f(null, 'thin-usual')]).reason).toBe('thin-usual')
    expect(vitalsSummaryOf([]).reason).toBe('no-data')
  })
})

describe('mostOutside', () => {
  const heroOf = (days: readonly VitalsDay[]) => periodFigureOf({
    metric: 'vitals_outside', unit: 'count', precision: 1, direction: 'neutral',
    range: 'month', anchor: DAY, lastDay: DAY, additive: false, dailyBands: new Map(),
    values: new Map(days.map((d) => [d.localDate, d.outside])),
  })
  const day = (localDate: string, outside: number, of: number): VitalsDay => ({ localDate, outside, of })

  it('takes the first day on a tie', () => {
    const days = [day('2026-08-03', 1, 4), day('2026-08-05', 3, 4), day('2026-08-09', 3, 4)]
    expect(mostOutside(heroOf(days), days)).toEqual({ localDate: '2026-08-05', value: 3, good: false, of: 4 })
  })
  it('says out of how many that day was judged', () => {
    const days = [day('2026-08-03', 1, 5), day('2026-08-05', 2, 3), day('2026-08-09', 0, 4)]
    expect(mostOutside(heroOf(days), days)!.of).toBe(3)
  })
  it('is null when no day has a vital outside', () => {
    const days = [day('2026-08-03', 0, 5), day('2026-08-05', 0, 3)]
    expect(mostOutside(heroOf(days), days)).toBeNull()
    expect(mostOutside(heroOf([]), [])).toBeNull()
  })
})
