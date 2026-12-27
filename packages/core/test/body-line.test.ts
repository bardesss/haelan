import { describe, expect, it } from 'vitest'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { bodyLineOf, changeBetween, changeOver, lineAt } from '../src/query/bodyLine.ts'

const STEP = 100
const JUNE = { from: '2026-06-01', to: '2026-06-30' }

/** Readings on the given day offsets from `start`. */
function on(start: string, offsets: number[], grams: (offset: number, i: number) => number): Map<string, number> {
  return new Map(offsets.map((offset, i) => [shiftLocalDate(start, offset), grams(offset, i)]))
}

const every = (step: number, count: number): number[] => Array.from({ length: count }, (_, i) => i * step)

/** mulberry32 through Box-Muller: the simulations must draw the same numbers on every run. */
function normals(seed: number): () => number {
  let state = seed
  const uniform = (): number => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform())
}

// June is judged after 120 earlier days, so the line and the swing are settled as in a real archive.
const WARM_UP = 120
const WARM_UP_START = shiftLocalDate(JUNE.from, -WARM_UP)

/** The share of simulated months that get each direction. */
function simulate(
  { runs, seed, every: rhythm, sd, perDay }: { runs: number, seed: number, every: number, sd: number, perDay: number },
): { up: number, down: number, steady: number } {
  const normal = normals(seed)
  const offsets = every(rhythm, Math.ceil((WARM_UP + 30) / rhythm))
  const counts = { up: 0, down: 0, steady: 0 }
  for (let run = 0; run < runs; run++) {
    const values = on(WARM_UP_START, offsets, offset => 80_000 + perDay * offset + sd * normal())
    counts[changeOver(bodyLineOf(values), JUNE, STEP)!.direction!] += 1
  }
  return { up: counts.up / runs, down: counts.down / runs, steady: counts.steady / runs }
}

describe('bodyLineOf', () => {
  it('gives the same line whatever period is asked for', () => {
    const normal = normals(1)
    const all = on('2026-01-01', every(1, 120), () => 80_000 + 400 * normal())
    const first = new Map([...all].slice(0, 60).reverse())
    expect(bodyLineOf(first).points).toEqual(bodyLineOf(all).points.slice(0, 60))
  })

  it('weighs a reading by the days since the last one', () => {
    const { points } = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-01-11', 81_000]]))
    expect(points[1]!.line).toBeCloseTo(80_632.1, 0)
  })

  it('scales a surprise by the noise still in the line before it', () => {
    const { points } = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-01-11', 81_000], ['2026-01-16', 80_000]]))
    // Before the second reading the line is the first one alone, so the squared weights add to 1.
    expect(points[1]!.surprise).toBeCloseTo(1000 / Math.sqrt(2))
    // Ten days moved the line a share a of the 1000 g, leaving weights 1 - a and a.
    const a = 1 - Math.exp(-1)
    expect(points[2]!.surprise).toBeCloseTo(-1000 * a / Math.sqrt(1 + (1 - a) ** 2 + a ** 2))
  })

  it('keeps the line over a gap of 30 days and restarts after 31', () => {
    const kept = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-01-31', 81_000]])).points[1]!
    expect(kept.restart).toBe(false)
    expect(kept.line).toBeLessThan(81_000)
    const fresh = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-02-01', 81_000]])).points[1]!
    expect(fresh.restart).toBe(true)
    expect(fresh.line).toBe(81_000)
  })
})

describe('lineAt', () => {
  it('reaches 30 days past the last reading and no further', () => {
    const line = bodyLineOf(new Map([['2026-01-01', 80_000]]))
    expect(lineAt(line, '2025-12-31')).toBeNull()
    expect(lineAt(line, '2026-01-31')).toBe(80_000)
    expect(lineAt(line, '2026-02-01')).toBeNull()
  })

  it('runs straight from one reading to the next, as the chart draws it', () => {
    const line = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-01-05', 82_000]]))
    const [start, end] = line.points.map(p => p.line) as [number, number]
    expect(lineAt(line, '2026-01-01')).toBe(start)
    expect(lineAt(line, '2026-01-02')).toBeCloseTo(start + (end - start) / 4, 6)
    expect(lineAt(line, '2026-01-04')).toBeCloseTo(start + 3 * (end - start) / 4, 6)
    expect(lineAt(line, '2026-01-05')).toBe(end)
    expect(lineAt(line, '2026-01-06')).toBe(end)
  })

  it('joins readings 30 days apart, and never reads towards one further on', () => {
    const joined = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-01-31', 82_000]]))
    expect(lineAt(joined, '2026-01-16')).toBeCloseTo((80_000 + joined.points[1]!.line) / 2, 6)
    const broken = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-02-01', 82_000]]))
    expect(lineAt(broken, '2026-01-16')).toBe(80_000)
    expect(lineAt(broken, '2026-01-31')).toBe(80_000)
    expect(lineAt(broken, '2026-02-01')).toBe(82_000)
  })

  it('joins the points of a line with one left out, however far apart, unless the next restarts', () => {
    const { points } = bodyLineOf(new Map([['2026-01-01', 80_000], ['2026-01-21', 81_000], ['2026-02-10', 82_000]]))
    const first = points[0]!, last = points[2]!
    const thinned = { points: [points[0]!, points[2]!] }
    expect(lineAt(thinned, '2026-02-05')).toBeCloseTo(first.line + 35 / 40 * (last.line - first.line), 6)
    const restarted = { points: [points[0]!, { ...points[2]!, restart: true }] }
    expect(lineAt(restarted, '2026-02-05')).toBeNull()
  })
})

describe('changeOver', () => {
  it('calls a constant weight steady, float noise included', () => {
    const values = on('2026-05-01', every(1, 61), (_, i) => 80_000 + 1e-9 * (i % 3))
    const change = changeOver(bodyLineOf(values), JUNE, STEP)!
    expect(change.direction).toBe('steady')
    expect(change.change).toBeCloseTo(0)
    expect(change.reason).toBeNull()
  })

  it('calls a change that prints as zero steady', () => {
    // A gram a day without swings is beyond the limit, but prints as 0.0 kg over June.
    const change = changeOver(bodyLineOf(on('2026-05-01', every(1, 61), offset => 80_000 + offset)), JUNE, STEP)!
    expect(change.change).toBeGreaterThan(0)
    expect(change.direction).toBe('steady')
  })

  it('stays steady on a flat weight with swings about nine times in ten', () => {
    for (const sd of [400, 800]) {
      for (const rhythm of [1, 2, 7]) {
        const shares = simulate({ runs: 400, seed: sd + rhythm, every: rhythm, sd, perDay: 0 })
        const moved = shares.up + shares.down
        expect(moved, `sd ${sd}, every ${rhythm}`).toBeGreaterThanOrEqual(0.04)
        expect(moved, `sd ${sd}, every ${rhythm}`).toBeLessThanOrEqual(0.16)
      }
    }
  })

  it('sees 1 kg a month in daily weigh-ins', () => {
    const shares = simulate({ runs: 200, seed: 5, every: 1, sd: 400, perDay: -1000 / 30 })
    expect(shares.down).toBeGreaterThan(0.95)
  })

  it('measures from the first reading after a restart inside the span, and says since when', () => {
    const values = new Map([
      ['2026-05-01', 90_000], ['2026-05-02', 90_000],
      ['2026-06-10', 80_000], ['2026-06-11', 80_400], ['2026-06-12', 80_800],
    ])
    const line = bodyLineOf(values)
    const change = changeOver(line, JUNE, STEP)!
    expect(change.since).toBe('2026-06-10')
    expect(change.lastDate).toBe('2026-06-12')
    expect(change.value).toBe(line.points[4]!.line)
    expect(change.change).toBeCloseTo(line.points[4]!.line - 80_000)
  })

  it('gives neither when a restart is followed by no other reading, and still says since when', () => {
    const line = bodyLineOf(new Map([['2026-04-01', 90_000], ['2026-04-02', 90_000], ['2026-06-10', 80_000]]))
    const change = changeOver(line, { from: '2026-04-01', to: '2026-06-30' }, STEP)!
    expect(change.reason).toBe('few-readings')
    expect(change.change).toBeNull()
    expect(change.direction).toBeNull()
    expect(change.since).toBe('2026-06-10')
  })

  it('starts on the day before the span when the line reaches it', () => {
    const line = bodyLineOf(new Map([['2026-05-20', 80_000], ['2026-06-05', 81_000], ['2026-06-06', 81_000]]))
    const change = changeOver(line, JUNE, STEP)!
    expect(change.since).toBeNull()
    expect(change.change).toBeCloseTo(change.value - 80_000)
  })

  it('gives no direction under 8 surprises, but does give the change', () => {
    // The first reading has no surprise, so n readings give n - 1.
    const gaining = (count: number) => changeOver(
      bodyLineOf(on('2026-06-01', every(1, count), offset => 80_000 + 200 * offset)), JUNE, STEP)!
    const few = gaining(8)
    expect(few.direction).toBeNull()
    expect(few.reason).toBe('few-surprises')
    expect(few.change).toBeGreaterThan(0)
    const enough = gaining(9)
    expect(enough.direction).not.toBeNull()
    expect(enough.reason).toBeNull()
  })

  it('counts the surprises of the 90 days up to the last reading', () => {
    const reasonWith = (oldest: number) => {
      const offsets = [-100, -oldest, -75, -60, -45, -30, -20, -10, 0]
      return changeOver(bodyLineOf(on('2026-06-30', offsets, () => 80_000)), JUNE, STEP)!.reason
    }
    expect(reasonWith(90)).toBe('few-surprises')
    expect(reasonWith(89)).toBeNull()
  })

  it('gives neither under 2 readings', () => {
    const line = bodyLineOf(new Map([['2026-05-25', 80_000], ['2026-06-05', 81_000]]))
    const change = changeOver(line, JUNE, STEP)!
    expect(change.reason).toBe('few-readings')
    expect(change.change).toBeNull()
    expect(change.direction).toBeNull()
    expect(change.value).toBe(line.points[1]!.line)
  })

  it('answers null for a span without a reading', () => {
    expect(changeOver(bodyLineOf(new Map([['2026-05-25', 80_000]])), JUNE, STEP)).toBeNull()
    expect(changeOver(bodyLineOf(new Map()), JUNE, STEP)).toBeNull()
  })
})

describe('changeBetween', () => {
  const LAST_OF_MAY = '2026-05-31'

  it('agrees with changeOver on adjoining periods without a gap', () => {
    const directions = new Set<string | null>()
    for (let seed = 1; seed <= 60; seed++) {
      const normal = normals(seed)
      // From too few surprises to plenty, and from no change to a clear one.
      const rhythm = 1 + seed % 9
      const values = on('2026-05-01', every(rhythm, Math.ceil(61 / rhythm)), offset => 80_000 + (seed % 4) * 20 * offset + 300 * normal())
      const line = bodyLineOf(values)
      const over = changeOver(line, JUNE, STEP)!
      expect(over.since).toBeNull()
      expect(changeBetween(line, LAST_OF_MAY, JUNE.to, STEP), `seed ${seed}`).toEqual(over)
      directions.add(over.direction)
    }
    expect(directions).toEqual(new Set(['up', 'down', 'steady', null]))
  })

  it('keeps nothing of the start in the end across a gap of over 30 days', () => {
    const early = on('2026-04-01', every(1, 20), (_, i) => 80_000 + (i % 2 === 0 ? 300 : -300))
    // One reading after the gap is the whole line, so its squared weights are 1.
    const at = (grams: number) => changeBetween(
      bodyLineOf(new Map([...early, ['2026-05-21', grams]])), '2026-04-30', JUNE.to, STEP)!
    const start = bodyLineOf(early).points.at(-1)!
    const swing = Math.sqrt(bodyLineOf(early).points.flatMap(p => p.surprise ?? []).reduce((sum, s) => sum + s * s, 0) / 19)
    const limit = 1.65 * swing * Math.sqrt(1 + start.squares)
    expect(at(start.line + limit - 1).direction).toBe('steady')
    expect(at(start.line + limit + 1)).toMatchObject({ direction: 'up', reason: null, since: null, lastDate: '2026-05-21' })
    expect(at(start.line - limit - 1).direction).toBe('down')
  })

  describe('with one more reading five days on', () => {
    const early = on('2026-04-01', every(1, 20), (_, i) => 80_000 + (i % 2 === 0 ? 300 : -300))
    const { points } = bodyLineOf(early)
    // That reading keeps exp(-5 / 10) of the start and takes the rest itself.
    const kept = Math.exp(-0.5)
    /** Its value for a given change of the line. */
    const reading = (from: number, change: number) => from + change / (1 - kept)
    /** The largest change that is still steady, from a start whose squared weights add to `startSquares`. */
    const limitFrom = (startSquares: number): number => {
      const squares = startSquares * (1 - kept) ** 2 + (1 - kept) ** 2
      // That reading is a surprise too, so the limit grows with the change c it brings:
      // c^2 = k * (sum + c^2 / own), solved for c.
      const sum = points.flatMap(p => p.surprise ?? []).reduce((total, s) => total + s * s, 0)
      const own = (1 - kept) ** 2 * (1 + startSquares)
      const k = 1.65 ** 2 * squares / 20
      return Math.sqrt(k * sum / (1 - k / own))
    }

    it('keeps a share of the start in the end on an unbroken line', () => {
      const start = points.at(-1)!
      const limit = limitFrom(start.squares)
      const at = (change: number) => changeBetween(
        bodyLineOf(new Map([...early, ['2026-04-25', reading(start.line, change)]])), '2026-04-20', JUNE.to, STEP)!
      expect(limit).toBeGreaterThan(STEP)
      expect(at(limit - 1).direction).toBe('steady')
      expect(at(limit + 1).direction).toBe('up')
      expect(at(limit + 1).change).toBeCloseTo(limit + 1)
    })

    it('does so too where the start is itself the first reading after a gap', () => {
      const limit = limitFrom(1)
      const at = (change: number) => changeOver(
        bodyLineOf(new Map([...early, ['2026-06-01', 81_000], ['2026-06-06', reading(81_000, change)]])), JUNE, STEP)!
      expect(limit).toBeGreaterThan(STEP)
      expect(at(limit - 1)).toMatchObject({ direction: 'steady', since: '2026-06-01' })
      expect(at(limit + 1)).toMatchObject({ direction: 'up', since: '2026-06-01' })
    })
  })

  it('answers null without a reading up to the start, or none after it', () => {
    const line = bodyLineOf(on('2026-05-10', every(1, 10), () => 80_000))
    expect(changeBetween(line, '2026-05-09', JUNE.to, STEP)).toBeNull()
    expect(changeBetween(line, LAST_OF_MAY, JUNE.to, STEP)).toBeNull()
    expect(changeBetween(bodyLineOf(new Map()), LAST_OF_MAY, JUNE.to, STEP)).toBeNull()
  })
})
