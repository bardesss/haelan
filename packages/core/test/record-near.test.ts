import { describe, it, expect } from 'vitest'
import { almostOf, yearBestOf } from '../src/api/recordNear.ts'

const mark = (localDate: string, value: number) => ({ localDate, value })

describe('yearBestOf', () => {
  const higher = { lower: false, today: '2026-09-06' }

  it('has a best of this year only when the record is from an earlier year', () => {
    const old = mark('2025-10-05', 100)
    const spring = mark('2026-03-01', 80)
    const summer = mark('2026-07-02', 90)
    expect(yearBestOf([old, spring, summer], old, higher)).toBe(summer)

    const record = mark('2026-08-01', 110)
    expect(yearBestOf([old, spring, summer, record], record, higher)).toBeNull()
  })

  it('answers null for a record dated in a later year than today', () => {
    const record = mark('2027-01-01', 100)
    expect(yearBestOf([mark('2026-05-01', 90), record], record, { lower: false, today: '2026-12-31' })).toBeNull()
  })

  it('answers null when this year has no value', () => {
    const record = mark('2025-10-05', 100)
    expect(yearBestOf([mark('2024-05-01', 90), record], record, higher)).toBeNull()
  })

  it('does not call a year of zeros a best', () => {
    const record = mark('2025-05-01', 21)
    expect(yearBestOf([record, mark('2026-01-01', 0)], record, higher)).toBeNull()
  })

  it('takes the year from the today it is given', () => {
    const record = mark('2024-06-01', 100)
    const lastDay = mark('2025-12-31', 90)
    const newYear = mark('2026-01-01', 80)
    const marks = [record, lastDay, newYear]
    expect(yearBestOf(marks, record, { lower: false, today: '2025-12-31' })).toBe(lastDay)
    expect(yearBestOf(marks, record, { lower: false, today: '2026-01-01' })).toBe(newYear)
  })

  it('takes the lowest value for a fastest time', () => {
    const record = mark('2025-10-05', 290)
    const fast = mark('2026-07-02', 295)
    expect(yearBestOf([record, mark('2026-03-01', 310), fast, mark('2026-08-01', 300)], record, { lower: true, today: '2026-09-06' }))
      .toBe(fast)
  })

  it('gives equal values to the earlier one, in either order', () => {
    const record = mark('2025-10-05', 100)
    const early = mark('2026-03-01', 90)
    const late = mark('2026-07-02', 90)
    expect(yearBestOf([record, early, late], record, higher)).toBe(early)
    expect(yearBestOf([late, early, record], record, higher)).toBe(early)
  })
})

describe('almostOf', () => {
  const today = '2026-09-06'

  it('finds the closest later value within 1%, and not one equal to it', () => {
    const record = mark('2026-01-10', 10_000)
    const closest = mark('2026-05-21', 9_950)
    expect(almostOf([
      mark('2026-01-01', 9_999), // before the record: a step up to it, not a near miss
      record,
      mark('2026-02-01', 10_000),
      mark('2026-03-01', 9_920),
      closest,
      mark('2026-06-01', 9_940),
    ], record, today)).toBe(closest)
  })

  it('counts a difference of exactly 1% and nothing more', () => {
    const record = mark('2026-01-10', 10_000)
    const edge = mark('2026-05-21', 9_900)
    expect(almostOf([record, edge], record, today)).toBe(edge)
    expect(almostOf([record, mark('2026-05-21', 9_899)], record, today)).toBeNull()
  })

  it('finds a slower time close to a fastest one', () => {
    const record = mark('2026-01-10', 1_500)
    const close = mark('2026-05-21', 1_512)
    expect(almostOf([record, mark('2026-04-01', 1_516), close], record, today)).toBe(close)
  })

  it('does not count another workout of the day the record was set', () => {
    const record = mark('2026-01-10', 10_000)
    expect(almostOf([record, mark('2026-01-10', 9_990)], record, today)).toBeNull()
  })

  it('gives an equal difference to the earlier one, in either order', () => {
    const record = mark('2026-01-10', 10_000)
    const early = mark('2026-03-01', 9_950)
    const late = mark('2026-05-21', 9_950)
    expect(almostOf([record, early, late], record, today)).toBe(early)
    expect(almostOf([late, early, record], record, today)).toBe(early)
  })

  it('looks back 12 months and no further', () => {
    const record = mark('2024-01-10', 10_000)
    const yearAgo = mark('2025-09-06', 9_950)
    expect(almostOf([record, yearAgo], record, today)).toBe(yearAgo)
    expect(almostOf([record, mark('2025-09-05', 9_950)], record, today)).toBeNull()
  })

  it('looks back from Feb 29 to Feb 28', () => {
    const record = mark('2026-01-10', 10_000)
    const yearAgo = mark('2027-02-28', 9_950)
    expect(almostOf([record, yearAgo], record, '2028-02-29')).toBe(yearAgo)
    expect(almostOf([record, mark('2027-02-27', 9_950)], record, '2028-02-29')).toBeNull()
  })
})
