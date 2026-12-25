import { describe, it, expect } from 'vitest'
import { periodSumsOf } from '../src/api/recordPeriods.ts'

const day = (localDate: string, value: number) => ({ localDate, value })

describe('periodSumsOf', () => {
  // 2025-12-29 is a Monday, so its week holds the last three days of one year and four of the next.
  const overNewYear = [
    day('2025-12-28', 1),
    day('2025-12-29', 10),
    day('2025-12-31', 20),
    day('2026-01-01', 40),
    day('2026-01-04', 80),
    day('2026-01-05', 500),
  ]

  it('sums Monday to Sunday and calendar months, over New Year too', () => {
    expect(periodSumsOf(overNewYear, 'week')).toEqual([
      { from: '2025-12-22', to: '2025-12-28', value: 1, days: 1 },
      { from: '2025-12-29', to: '2026-01-04', value: 150, days: 4 },
      { from: '2026-01-05', to: '2026-01-11', value: 500, days: 1 },
    ])
    expect(periodSumsOf(overNewYear, 'month')).toEqual([
      { from: '2025-12-01', to: '2025-12-31', value: 31, days: 3 },
      { from: '2026-01-01', to: '2026-01-31', value: 620, days: 3 },
    ])
  })

  it('answers oldest first whatever order the days arrive in', () => {
    expect(periodSumsOf([...overNewYear].reverse(), 'week')).toEqual(periodSumsOf(overNewYear, 'week'))
  })

  it('counts a week with missing days by what it has', () => {
    expect(periodSumsOf([day('2026-08-31', 9_000), day('2026-09-04', 0), day('2026-09-06', 8_000)], 'week')).toEqual([
      { from: '2026-08-31', to: '2026-09-06', value: 17_000, days: 3 },
    ])
  })

  it('leaves out a period without any day', () => {
    expect(periodSumsOf([day('2026-01-15', 5), day('2026-03-15', 7)], 'month').map((p) => p.from))
      .toEqual(['2026-01-01', '2026-03-01'])
  })

  it('answers nothing for no days', () => {
    expect(periodSumsOf([], 'week')).toEqual([])
  })
})
