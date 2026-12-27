import { describe, expect, it } from 'vitest'
import {
  PERIOD_RANGES, periodBounds, stepPeriod, earlierBlocks, weeksIn, yearEarlierDate, daysIn, datesIn, drawnByWeeks, isRolling, spanBefore,
} from '../src/query/periodBounds.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'

describe('periodBounds', () => {
  it('week runs Monday to Sunday, a Sunday belonging to the week before it', () => {
    expect(periodBounds('week', '2026-09-30')).toEqual({ from: '2026-09-28', to: '2026-10-04' })
    expect(periodBounds('week', '2026-10-04')).toEqual({ from: '2026-09-28', to: '2026-10-04' })
  })
  it('month is the calendar month, February in a leap year included', () => {
    expect(periodBounds('month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })
  it('3months is the anchor month and the two before it, across a year end', () => {
    expect(periodBounds('3months', '2026-01-15')).toEqual({ from: '2025-11-01', to: '2026-01-31' })
  })
  it('year is the calendar year', () => {
    expect(periodBounds('year', '2026-06-01')).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })
})

describe('stepPeriod', () => {
  it('clamps a month step onto the shorter month', () => {
    expect(stepPeriod('month', '2026-03-31', -1)).toBe('2026-02-28')
  })
  it('steps 3months by three months and year by twelve', () => {
    expect(stepPeriod('3months', '2026-05-10', -1)).toBe('2026-02-10')
    expect(stepPeriod('year', '2026-05-10', 1)).toBe('2027-05-10')
  })
  it('steps a week by seven days', () => {
    expect(stepPeriod('week', '2026-09-30', 1)).toBe('2026-10-07')
    expect(stepPeriod('week', '2026-09-30', -1)).toBe('2026-09-23')
  })
})

describe('earlierBlocks', () => {
  it('week: the twelve weeks before, oldest first, each Monday to Sunday', () => {
    const { unit, blocks } = earlierBlocks('week', periodBounds('week', '2026-09-30'))
    expect(unit).toBe('week')
    expect(blocks).toHaveLength(12)
    expect(blocks[11]).toEqual({ from: '2026-09-21', to: '2026-09-27' })
    expect(blocks[0]).toEqual({ from: '2026-07-06', to: '2026-07-12' })
  })
  it('month: the twelve calendar months before', () => {
    const { unit, blocks } = earlierBlocks('month', periodBounds('month', '2026-03-05'))
    expect(unit).toBe('month')
    expect(blocks).toHaveLength(12)
    expect(blocks[11]).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(blocks[0]).toEqual({ from: '2025-03-01', to: '2025-03-31' })
  })
  it('3months: four blocks of three months covering the twelve months before', () => {
    const { unit, blocks } = earlierBlocks('3months', periodBounds('3months', '2026-03-05'))
    expect(unit).toBe('quarter')
    expect(blocks).toEqual([
      { from: '2025-01-01', to: '2025-03-31' }, { from: '2025-04-01', to: '2025-06-30' },
      { from: '2025-07-01', to: '2025-09-30' }, { from: '2025-10-01', to: '2025-12-31' },
    ])
  })
  it('year: the previous year in its four quarters', () => {
    const { unit, blocks } = earlierBlocks('year', periodBounds('year', '2026-06-01'))
    expect(unit).toBe('year')
    expect(blocks.map((b) => b.from)).toEqual(['2025-01-01', '2025-04-01', '2025-07-01', '2025-10-01'])
    expect(blocks.map((b) => b.to)).toEqual(['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'])
  })
})

describe('weeksIn', () => {
  it('clips the first and last week to the span', () => {
    expect(weeksIn({ from: '2026-09-01', to: '2026-09-09' }, 'month')).toEqual([
      { from: '2026-09-01', to: '2026-09-06' }, { from: '2026-09-07', to: '2026-09-09' },
    ])
  })
  it('a span of one whole week is one block', () => {
    expect(weeksIn({ from: '2026-09-28', to: '2026-10-04' }, 'week')).toEqual([{ from: '2026-09-28', to: '2026-10-04' }])
  })
})

describe('rolling ranges', () => {
  it.each([
    ['7days', '2026-09-06', '2026-08-31', '2026-09-06'],
    ['30days', '2026-09-06', '2026-08-08', '2026-09-06'],
    ['90days', '2026-09-06', '2026-06-09', '2026-09-06'],
    ['12months', '2026-09-06', '2025-09-07', '2026-09-06'],
    ['12months', '2028-02-29', '2027-03-01', '2028-02-29'],
  ] as const)('%s ending %s', (range, anchor, from, to) => {
    expect(periodBounds(range, anchor)).toEqual({ from, to })
  })
  it('steps back one whole window, so no day is shown twice or skipped', () => {
    for (const range of ['7days', '30days', '90days', '12months'] as const) {
      for (const anchor of ['2026-09-06', '2028-02-29', '2029-02-28']) {
        const now = periodBounds(range, anchor)
        expect(periodBounds(range, stepPeriod(range, anchor, -1)).to, `${range} ${anchor}`).toBe(shiftLocalDate(now.from, -1))
      }
    }
    expect(stepPeriod('12months', '2026-09-06', -1)).toBe('2025-09-06')
  })
  it('steps forward as far as it steps back', () => {
    for (const range of ['7days', '30days', '90days', '12months'] as const) {
      expect(stepPeriod(range, stepPeriod(range, '2026-09-06', -1), 1), range).toBe('2026-09-06')
    }
  })
  it('judges 30 days against the twelve windows before it, back to back', () => {
    const { unit, blocks } = earlierBlocks('30days', periodBounds('30days', '2026-09-06'))
    expect(unit).toBe('30days')
    expect(blocks).toHaveLength(12)
    expect(blocks.at(-1)).toEqual({ from: '2026-07-09', to: '2026-08-07' })
    blocks.slice(1).forEach((b, i) => expect(b.from).toBe(shiftLocalDate(blocks[i]!.to, 1)))
    expect(blocks.map(daysIn)).toEqual(Array(12).fill(30))
  })
  it('judges 7 days against the twelve windows before it', () => {
    const { unit, blocks } = earlierBlocks('7days', periodBounds('7days', '2026-09-06'))
    expect([unit, blocks.length]).toEqual(['7days', 12])
    expect(blocks[0]).toEqual({ from: '2026-06-08', to: '2026-06-14' })
    expect(blocks.at(-1)).toEqual({ from: '2026-08-24', to: '2026-08-30' })
  })
  it('judges 90 days and 12 months against four earlier windows of 90 days', () => {
    for (const range of ['90days', '12months'] as const) {
      const bounds = periodBounds(range, '2026-09-06')
      const { unit, blocks } = earlierBlocks(range, bounds)
      expect(unit).toBe('90days')
      expect(blocks).toHaveLength(4)
      expect(blocks.map(daysIn)).toEqual([90, 90, 90, 90])
      expect(blocks.at(-1)!.to).toBe(shiftLocalDate(bounds.from, -1))
    }
  })
  it('cuts weeks back from the last day', () => {
    const weeks = weeksIn(periodBounds('90days', '2026-09-06'), '90days')
    expect(weeks.at(-1)).toEqual({ from: '2026-08-31', to: '2026-09-06' })
    expect(weeks[0]!).toEqual({ from: '2026-06-09', to: '2026-06-14' })
    expect(weeks).toHaveLength(13)
    // From a Thursday the weeks run Friday to Thursday.
    expect(weeksIn(periodBounds('90days', '2026-09-10'), '90days').at(-1)).toEqual({ from: '2026-09-04', to: '2026-09-10' })
  })
  it('has no weeks in a span that ends before it begins', () => {
    expect(weeksIn({ from: '2026-09-06', to: '2026-09-05' }, '90days')).toEqual([])
  })
  it('names which ranges roll and which are drawn by weeks', () => {
    expect(PERIOD_RANGES).toEqual(['week', 'month', '3months', 'year', '7days', '30days', '90days', '12months'])
    expect(PERIOD_RANGES.filter(isRolling)).toEqual(['7days', '30days', '90days', '12months'])
    expect(PERIOD_RANGES.filter(drawnByWeeks)).toEqual(['3months', 'year', '90days', '12months'])
  })
})

describe('spanBefore', () => {
  it('steps whole calendar months back by as many months', () => {
    expect(spanBefore({ from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(spanBefore({ from: '2026-01-01', to: '2026-12-31' })).toEqual({ from: '2025-01-01', to: '2025-12-31' })
    expect(spanBefore({ from: '2026-01-01', to: '2026-03-31' })).toEqual({ from: '2025-10-01', to: '2025-12-31' })
    expect(spanBefore({ from: '2025-11-01', to: '2026-02-28' })).toEqual({ from: '2025-07-01', to: '2025-10-31' })
    expect(spanBefore({ from: '2028-03-01', to: '2028-03-31' })).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })
  it('takes as many days right before any other span', () => {
    expect(spanBefore({ from: '2026-12-01', to: '2026-12-27' })).toEqual({ from: '2026-11-04', to: '2026-11-30' })
    expect(spanBefore({ from: '2026-11-02', to: '2026-11-30' })).toEqual({ from: '2026-10-04', to: '2026-11-01' })
    // In a leap year the 28th is not the end of February.
    expect(spanBefore({ from: '2028-02-01', to: '2028-02-28' })).toEqual({ from: '2028-01-04', to: '2028-01-31' })
    expect(spanBefore({ from: '2026-11-05', to: '2026-11-05' })).toEqual({ from: '2026-11-04', to: '2026-11-04' })
  })
})

describe('small helpers', () => {
  it('yearEarlierDate drops a leap day onto 28 February', () => {
    expect(yearEarlierDate('2028-02-29')).toBe('2027-02-28')
    expect(yearEarlierDate('2026-09-30')).toBe('2025-09-30')
  })
  it('daysIn and datesIn count both ends', () => {
    expect(daysIn({ from: '2026-09-28', to: '2026-10-04' })).toBe(7)
    expect(datesIn({ from: '2026-12-31', to: '2027-01-01' })).toEqual(['2026-12-31', '2027-01-01'])
  })
})
