import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { gainShareOf, historyOf, storyOf } from '../src/api/recordHistory.ts'
import type { RecordMark, WorkoutMark } from '../src/api/recordHistory.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'

const mark = (localDate: string, value: number): RecordMark => ({ localDate, value })
const higher = { lower: false, today: '2026-12-31' }
const story = (marks: RecordMark[], rule: { lower?: boolean, today?: string } = {}) => storyOf(marks, { ...higher, ...rule })!

describe('historyOf', () => {
  it('takes a step for every value better than all before it, whatever order they arrive in', () => {
    const steps = [mark('2026-01-01', 10), mark('2026-01-03', 20), mark('2026-01-05', 30)]
    const days = [steps[0]!, mark('2026-01-02', 5), steps[1]!, mark('2026-01-04', 15), steps[2]!, mark('2026-01-06', 29)]
    expect(historyOf(days, false)).toEqual(steps)
    expect(historyOf([...days].reverse(), false)).toEqual(steps)
  })

  it('leaves the list it was handed in its own order', () => {
    const days = [mark('2026-01-02', 5), mark('2026-01-01', 10)]
    historyOf(days, false)
    expect(days.map((d) => d.localDate)).toEqual(['2026-01-02', '2026-01-01'])
  })

  // Both orders: handed the earlier day first, a rule without the date sort passes by luck.
  it('gives a tie to the earlier day, and draws no step for it', () => {
    const early = mark('2026-01-02', 30)
    const late = mark('2026-01-05', 30)
    expect(historyOf([late, early], false)).toEqual([early])
    expect(historyOf([early, late], false)).toEqual([early])
  })

  it('runs the other way for a fastest time', () => {
    expect(historyOf([mark('2026-01-01', 300), mark('2026-01-02', 310), mark('2026-01-03', 290), mark('2026-01-04', 290)], true))
      .toEqual([mark('2026-01-01', 300), mark('2026-01-03', 290)])
  })

  it('keeps two steps of one day in the order given', () => {
    const run = (sessionId: string, localDate: string, value: number): WorkoutMark => ({ sessionId, localDate, value })
    const history = historyOf([
      run('morning', '2026-01-02', 20), run('noon', '2026-01-02', 25), run('evening', '2026-01-02', 30),
      run('before', '2026-01-01', 10),
    ], false)
    expect(history.map((m) => m.sessionId)).toEqual(['before', 'morning', 'noon', 'evening'])
  })
})

describe('storyOf, what the record is compared with', () => {
  it('compares with the best that stood 30 days before the record', () => {
    expect(story([mark('2026-01-01', 100), mark('2026-03-02', 120), mark('2026-03-05', 121)]))
      .toMatchObject({ before: mark('2026-01-01', 100), clear: true })
  })

  it('compares with the small step just before once the large one is 31 days old', () => {
    expect(story([mark('2026-01-01', 100), mark('2026-02-01', 120), mark('2026-03-04', 121)]))
      .toMatchObject({ before: mark('2026-02-01', 120), clear: false })
  })

  it('counts a best exactly 30 days old as standing, and one of 29 days not', () => {
    expect(story([mark('2026-01-01', 100), mark('2026-02-01', 120), mark('2026-03-03', 121)]).before).toEqual(mark('2026-02-01', 120))
    expect(story([mark('2026-01-01', 100), mark('2026-02-01', 120), mark('2026-03-02', 121)]).before).toEqual(mark('2026-01-01', 100))
  })

  it('uses the step just before when nothing is 30 days old', () => {
    expect(story([mark('2026-03-01', 100), mark('2026-03-02', 120), mark('2026-03-05', 121)]).before)
      .toEqual(mark('2026-03-02', 120))
  })
})

describe('storyOf, clear and new', () => {
  it('is clear at exactly 1% and not under it', () => {
    expect(story([mark('2026-01-01', 10_000), mark('2026-03-01', 10_100)]).clear).toBe(true)
    expect(story([mark('2026-01-01', 10_000), mark('2026-03-01', 10_099)]).clear).toBe(false)
    expect(story([mark('2026-01-01', 10_000), mark('2026-03-01', 9_900)], { lower: true }).clear).toBe(true)
    expect(story([mark('2026-01-01', 10_000), mark('2026-03-01', 9_901)], { lower: true }).clear).toBe(false)
  })

  it('is clear from a best before of 0', () => {
    expect(story([mark('2026-01-01', 0), mark('2026-03-01', 1)]).clear).toBe(true)
  })

  it('calls a first value neither clear nor new, with before null', () => {
    expect(story([mark('2026-01-01', 10)], { today: '2026-01-01' })).toEqual({
      history: [mark('2026-01-01', 10)], top: [mark('2026-01-01', 10)], before: null, clear: false, isNew: false,
    })
  })

  it('never calls a small gain new', () => {
    expect(story([mark('2026-01-01', 10_000), mark('2026-03-01', 10_099)], { today: '2026-03-01' }).isNew).toBe(false)
  })

  it('is new 29 days after it was set and not on the 30th', () => {
    const days = [mark('2026-01-01', 10), mark('2026-03-01', 20)]
    expect(story(days, { today: shiftLocalDate('2026-03-01', 29) }).isNew).toBe(true)
    expect(story(days, { today: shiftLocalDate('2026-03-01', 30) })).toMatchObject({ clear: true, isNew: false })
  })

  it('is new when set after today, as happens after flying west', () => {
    expect(story([mark('2026-01-01', 10), mark('2026-03-02', 20)], { today: '2026-03-01' }).isNew).toBe(true)
  })

  it('decides new on the today it is given, across New Year', () => {
    const days = [mark('2025-10-01', 10), mark('2025-12-10', 20)]
    expect(story(days, { today: '2026-01-08' }).isNew).toBe(true)
    expect(story(days, { today: '2026-01-09' }).isNew).toBe(false)
  })
})

describe('storyOf, the 3 best', () => {
  it('answers the 3 best, equal values the earlier first, and fewer when there are fewer', () => {
    expect(story([mark('2026-01-04', 20), mark('2026-01-01', 5), mark('2026-01-03', 30), mark('2026-01-02', 20), mark('2026-01-05', 20)]).top)
      .toEqual([mark('2026-01-03', 30), mark('2026-01-02', 20), mark('2026-01-04', 20)])
    expect(story([mark('2026-01-01', 5), mark('2026-01-02', 4)]).top).toEqual([mark('2026-01-01', 5), mark('2026-01-02', 4)])
    expect(story([mark('2026-01-01', 300), mark('2026-01-02', 290)], { lower: true }).top)
      .toEqual([mark('2026-01-02', 290), mark('2026-01-01', 300)])
  })

  it('puts the record first in the 3 best', () => {
    const marks = fc.array(fc.record({
      sessionId: fc.uuid(), value: fc.integer({ min: 0, max: 6 }),
      localDate: fc.integer({ min: 0, max: 5 }).map((days) => shiftLocalDate('2026-01-01', days)),
    }), { minLength: 1, maxLength: 12 })
    fc.assert(fc.property(marks, fc.boolean(), (list, lower) => {
      const { history, top } = storyOf(list, { lower, today: '2026-01-06' })!
      expect(top[0]).toBe(history.at(-1))
      expect(new Set(top).size).toBe(Math.min(3, list.length))
    }))
  })

  it('keeps a negative best', () => {
    // No record goes negative today, but a rule that floors at zero would be wrong unnoticed.
    expect(story([mark('2026-01-01', -5)]).history).toEqual([mark('2026-01-01', -5)])
  })

  it('answers null for no marks', () => {
    // A zero would claim the best day was nothing, where there are no days at all.
    expect(storyOf([], higher)).toBeNull()
    expect(historyOf([], false)).toEqual([])
  })
})

describe('gainShareOf', () => {
  it('is the difference as a share of the best before, either way', () => {
    expect(gainShareOf(mark('2026-01-02', 110), mark('2026-01-01', 100))).toBeCloseTo(0.1)
    expect(gainShareOf(mark('2026-01-02', 90), mark('2026-01-01', 100))).toBeCloseTo(0.1)
    expect(gainShareOf(mark('2026-01-02', 5), mark('2026-01-01', 0))).toBe(Infinity)
    expect(gainShareOf(mark('2026-01-02', 5), null)).toBe(0)
  })
})
