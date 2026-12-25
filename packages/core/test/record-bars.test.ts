import { describe, it, expect } from 'vitest'
import { barsOf } from '../src/api/recordBars.ts'

const rising = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

describe('barsOf', () => {
  it('draws each value on its own at 400, and joins them by 2 at 401', () => {
    expect(barsOf(rising(400), 399, 400)).toEqual({ size: 1, values: rising(400), record: 399 })
    const joined = barsOf(rising(401), 400, 400)
    expect(joined.size).toBe(2)
    expect(joined.values).toHaveLength(201)
    expect(joined.values.slice(0, 2)).toEqual([2, 4])
    // The last group holds the one day left over.
    expect(joined.values.at(-1)).toBe(401)
    expect(joined.record).toBe(200)
  })

  it('keeps the record as the highest of its group, in the last group too', () => {
    for (const at of [0, 1, 2, 5, 6]) {
      const values = [1, 1, 1, 1, 1, 1, 1]
      values[at] = 9
      const bars = barsOf(values, at, 3)
      expect(bars.size).toBe(3)
      expect(bars.record).toBe(Math.floor(at / 3))
      expect(bars.values[bars.record]).toBe(9)
    }
  })

  it('draws one bar for one day', () => {
    expect(barsOf([12], 0, 400)).toEqual({ size: 1, values: [12], record: 0 })
  })

  it('stays at 400 bars or fewer over 3,650 days', () => {
    const bars = barsOf(rising(3650), 1234, 400)
    expect(bars.size).toBe(10)
    expect(bars.values).toHaveLength(365)
    expect(bars.record).toBe(123)
  })
})
