import { describe, expect, it } from 'vitest'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { bodyLineOf, changeOver } from '../src/query/bodyLine.ts'
import { datesIn, daysIn } from '../src/query/periodBounds.ts'
import type { DateSpan } from '../src/query/periodBounds.ts'
import { judgeBody, judgeDaily, judgeLatest } from '../src/query/periodCompare.ts'
import type { Spans } from '../src/query/periodCompare.ts'

const TO = '2026-11-30'

/** The `now` days up to TO, `gap` days of nothing, and the `before` days ahead of them. */
function spans(now: number, before: number, gap = 0): Spans {
  const from = shiftLocalDate(TO, 1 - now)
  const to = shiftLocalDate(from, -1 - gap)
  return { now: { from, to: TO }, before: { from: shiftLocalDate(to, 1 - before), to } }
}

const inside = (date: string, span: DateSpan): boolean => date >= span.from && date <= span.to

/** Standard normal days from a seed, each carrying `carry` of the day before: the same on every run. */
function noise(seed: number, carry = 0): () => number {
  let state = seed
  const uniform = (): number => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const normal = (): number => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform())
  let last = normal()
  return () => (last = carry * last + Math.sqrt(1 - carry * carry) * normal())
}

/** A value for each of the `days` days up to TO; `at` gets the days left until TO. */
const history = (days: number, at: (back: number, date: string) => number): Map<string, number> =>
  new Map(datesIn({ from: shiftLocalDate(TO, 1 - days), to: TO }).map((date, i) => [date, at(days - 1 - i, date)]))

/** `days` of noise with spread 1 around 50, raised by `shift` in the later period. */
function shifted(o: Spans, shift: number, next: () => number, days = 182): Map<string, number> {
  return history(days, (_, date) => 50 + next() + (inside(date, o.now) ? shift : 0))
}

const daily = (o: Spans, values: Map<string, number>, direction: 'up' | 'down' | 'neutral' = 'up') =>
  judgeDaily({ ...o, values, read: new Set(values.keys()), direction })

const without = (values: Map<string, number>, span: DateSpan, count: number): Map<string, number> => {
  const dropped = new Set(datesIn(span).slice(0, count))
  return new Map([...values].filter(([date]) => !dropped.has(date)))
}

describe('judgeDaily', () => {
  const quarters = spans(90, 90)

  it('a shift of one spread is improved for up, worsened for down, changed for neutral', () => {
    const up = shifted(quarters, 1, noise(1))
    const result = daily(quarters, up)
    expect(result).toMatchObject({ outcome: 'improved', reason: null, basis: 'daily-mean', days: [90, 90], since: null })
    expect(result.delta).toBeCloseTo(result.now! - result.before!)
    expect(result.size).toBeGreaterThan(0.7)
    expect(result.size).toBeLessThan(1.3)
    expect(daily(quarters, up, 'down').outcome).toBe('worsened')
    expect(daily(quarters, up, 'neutral').outcome).toBe('changed')
    const down = shifted(quarters, -1, noise(1))
    expect(daily(quarters, down).outcome).toBe('worsened')
    expect(daily(quarters, down, 'down').outcome).toBe('improved')
    expect(daily(quarters, down).size).toBeLessThan(0)
  })

  it('no shift is same or unclear, and |size| < 0.3 is always same', () => {
    expect(['same', 'unclear']).toContain(daily(quarters, shifted(quarters, 0, noise(1))).outcome)
    // Chance alone calls a change now and then (its rate is tested below), but never on a small size.
    const seen = new Set<string>()
    for (let seed = 1; seed <= 50; seed++) {
      const { outcome, size } = daily(quarters, shifted(quarters, 0, noise(seed, 0.3)))
      expect(outcome === 'same', `seed ${seed}`).toBe(Math.abs(size!) < 0.3)
      seen.add(outcome)
    }
    expect(seen).toContain('same')
    expect(seen).toContain('unclear')
    // Every week alike, so any difference is beyond the swings, and it still is too small to matter.
    const steady = (shift: number) => daily(quarters, history(182, (back, date) =>
      (back % 7) - 3 + (inside(date, quarters.now) ? shift : 0)))
    expect(steady(0.5)).toMatchObject({ outcome: 'same' })
    expect(steady(0.7)).toMatchObject({ outcome: 'improved' })
  })

  it('divides by the spread around each period its own mean', () => {
    const o = spans(4, 4)
    // Squares around the means 13 and 2: 20 + 20, over 8 - 2.
    const values = new Map(datesIn({ from: o.before.from, to: TO }).map((date, i) => [date, [-1, 1, 3, 5, 10, 12, 14, 16][i]!]))
    const result = daily(o, values)
    expect(result).toMatchObject({ now: 13, before: 2, delta: 11, days: [4, 4] })
    expect(result.size).toBeCloseTo(11 / Math.sqrt(40 / 6))
  })

  it('takes a size of 0.3 on paper as 0.3, whatever the decimals make of it', () => {
    const o = spans(5, 5)
    // Squares of 4 + 4 around the two means, over 10 - 2, so the spread is `scale` and the size is the shift.
    const at = (base: number, scale: number, shift: number) => daily(o, history(182, (_, date) => {
      const span = inside(date, o.now) ? o.now : o.before
      return base + scale * ([1, -1, 1, -1, 0][daysIn({ from: span.from, to: date }) - 1] ?? 0) + (span === o.now ? shift * scale : 0)
    }))
    const sizes: number[] = []
    for (const base of [0.1, 7.3, 61.7, 8123.4]) {
      for (const scale of [0.1, 0.7, 1, 3]) {
        for (const shift of [0.3, -0.3]) {
          const { outcome, size } = at(base, scale, shift)
          expect(outcome, `${base}, ${scale}, ${shift}`).not.toBe('same')
          sizes.push(Math.abs(size!))
        }
        expect(at(base, scale, 0.299).outcome).toBe('same')
      }
    }
    expect(Math.min(...sizes)).toBeLessThan(0.3)
  })

  it('6 days against 92, shifted 0.7 spread: unclear, with size not null', () => {
    const o = spans(6, 92)
    // Noise that averages out in both periods, so the shift is the whole difference.
    const values = history(182, (back, date) => 50 + (back % 2 === 0 ? 1 : -1) + (inside(date, o.now) ? 0.7 : 0)
      + (Math.floor(back / 7) % 2 === 0 ? 0.3 : -0.3))
    const result = daily(o, values)
    expect(result.outcome).toBe('unclear')
    expect(result.reason).toBeNull()
    expect(result.size).toBeGreaterThan(0.3)
  })

  it('four weeks of history, shifted two spreads: unclear', () => {
    const o = spans(14, 14)
    const result = daily(o, shifted(o, 2, noise(3), 28))
    expect(result.outcome).toBe('unclear')
    expect(result.size).toBeGreaterThan(1)
  })

  it('needs six pairs of neighbouring weeks, and five days in a week', () => {
    // The seventh week back has 5 of its days in 47 days of history and 4 in 46.
    const o = spans(23, 23)
    expect(daily(o, shifted(o, 5, noise(4), 47)).outcome).toBe('improved')
    expect(daily(o, shifted(o, 5, noise(4), 46)).outcome).toBe('unclear')
    // Weeks on either side of a missing one are not neighbours: seven weeks have 6 pairs, 3 and 3 have 4.
    const two = spans(21, 21, 7)
    const apart = shifted(two, 5, noise(4), 49)
    expect(daily(two, apart).outcome).toBe('improved')
    expect(daily(two, without(apart, { from: shiftLocalDate(two.before.to, 1), to: shiftLocalDate(two.now.from, -1) }, 7)).outcome).toBe('unclear')
  })

  describe('against swings worked out by hand', () => {
    // Weeks one above and one below in turn, with each period's four weeks averaging out. Neighbours
    // differ by 2, except 2 - d where the later period starts: with 25 pairs, d has to pass
    // 2.5 * sqrt((24 * 4 + (d - 2)^2) / 25 / 2) * sqrt(7 / 28 + 7 / 28), which it does from 2.452 on.
    // The eight weeks of the two periods alone would put that at 2.319.
    const o = spans(28, 28)
    const weeks = (d: number, days = 182) => history(days, (back, date) =>
      (Math.floor(back / 7) % 2 === 0 ? 1 : -1) + ((back % 7) - 3) / 2 + (inside(date, o.now) ? d : 0))

    it('takes the 26 weeks up to the end, also where the periods are shorter', () => {
      expect(daily(o, weeks(2.44)).outcome).toBe('unclear')
      expect(daily(o, weeks(2.46)).outcome).toBe('improved')
    })

    it('weighs each period by its own number of days', () => {
      // 14 days against 56: d has to pass 2.5 * sqrt((24 * 4 + (d - 2)^2) / 25 / 2) * sqrt(7 / 14 + 7 / 56), so 2.747.
      const uneven = spans(14, 56)
      const at = (d: number) => daily(uneven, history(182, (back, date) =>
        (Math.floor(back / 7) % 2 === 0 ? 1 : -1) + ((back % 7) - 3) / 2 + (inside(date, uneven.now) ? d : 0)))
      expect(at(2.73).outcome).toBe('unclear')
      expect(at(2.76).outcome).toBe('improved')
    })

    it('counts the weeks back from the last day', () => {
      // 30 weeks and 3 days. Counted from the first day, every week would straddle a high and a low one and hide the swings.
      const long = spans(28, 28, 157)
      expect(daysIn({ from: long.before.from, to: TO })).toBe(213)
      const values = history(213, (back, date) => (Math.floor(back / 7) % 2 === 0 ? 1 : -1) + (inside(date, long.now) ? 2 : 0))
      expect(daily(long, values)).toMatchObject({ outcome: 'unclear', delta: 2 })
    })

    it('counts the 26th week back', () => {
      const at = (last: number) => daily(o, history(182, (back, date) =>
        (back % 7) - 3 + (back >= 175 ? last : 0) + (inside(date, o.now) ? 4 : 0)))
      expect(at(0).outcome).toBe('improved')
      expect(at(60).outcome).toBe('unclear')
    })

    it('leaves out days before those 26 weeks and after the later period', () => {
      const values = weeks(2.46)
      const more = new Map([...values,
        ...datesIn({ from: shiftLocalDate(TO, -195), to: shiftLocalDate(TO, -182) }).map((d) => [d, 900] as const),
        ...datesIn({ from: shiftLocalDate(TO, 1), to: shiftLocalDate(TO, 14) }).map((d) => [d, -900] as const)])
      expect(daily(o, more)).toEqual(daily(o, values))
    })
  })

  it('reaches back to the start of an earlier period that is further off, and not beyond it', () => {
    const o = spans(28, 28, 200)
    const values = history(daysIn({ from: o.before.from, to: TO }), (back, date) =>
      (Math.floor(back / 7) % 2 === 0 ? 1 : -1) + (inside(date, o.now) ? 4 : 0))
    expect(daily(o, values).outcome).toBe('improved')
    // Outside the last 26 weeks, and only the swings can see it: it lies between the periods.
    const swung = new Map(values)
    for (const date of datesIn({ from: shiftLocalDate(TO, -202), to: shiftLocalDate(TO, -190) })) swung.set(date, 60)
    expect(daily(o, swung)).toEqual({ ...daily(o, values), outcome: 'unclear' })
    const older = new Map(values)
    for (let i = 1; i <= 20; i++) older.set(shiftLocalDate(o.before.from, -i), 900)
    expect(daily(o, older)).toEqual(daily(o, values))
  })

  it('one day against one day: outcome unclear, size null', () => {
    const o = spans(1, 1)
    const result = daily(o, shifted(o, 5, noise(5)))
    expect(result).toMatchObject({ outcome: 'unclear', reason: null, size: null, days: [1, 1] })
    expect(result.delta).not.toBeNull()
    expect(daily(o, history(182, () => 7))).toMatchObject({ outcome: 'unclear', size: null, delta: 0 })
    expect(daily(spans(2, 1), history(182, () => 7))).toMatchObject({ outcome: 'unclear', size: null })
    expect(daily(spans(2, 2), history(182, () => 7))).toMatchObject({ outcome: 'same', size: null })
  })

  it('a figure that never varies: same when equal, unclear when not, size null', () => {
    const flat = (shift: number) => daily(quarters, history(182, (_, date) => 0.1 + (inside(date, quarters.now) ? shift : 0)))
    expect(flat(0)).toMatchObject({ outcome: 'same', size: null })
    expect(flat(1)).toMatchObject({ outcome: 'unclear', size: null, reason: null })
  })

  it('62 of 90 days in one period: not_enough, thin-days, now and before null, days [62, 90]', () => {
    const all = shifted(quarters, 0, noise(6))
    expect(daily(quarters, without(all, quarters.now, 28))).toEqual({
      outcome: 'not_enough', reason: 'thin-days', basis: 'daily-mean',
      now: null, before: null, delta: null, size: null, days: [62, 90], since: null,
    })
    expect(daily(quarters, without(all, quarters.now, 27)).outcome).not.toBe('not_enough')
    expect(daily(quarters, new Map())).toMatchObject({ outcome: 'not_enough', reason: 'thin-days', days: [0, 0] })
  })

  it('90 days read and 50 of them counted: not_enough, thin-coverage', () => {
    const all = shifted(quarters, 0, noise(7))
    const read = new Set(all.keys())
    const counted = without(all, quarters.now, 40)
    expect(judgeDaily({ ...quarters, values: counted, read, direction: 'up' }))
      .toMatchObject({ outcome: 'not_enough', reason: 'thin-coverage', now: null, before: null, days: [50, 90] })
    // The other period has too few readings of any kind, which more coverage would not mend.
    const thinBefore = without(counted, quarters.before, 40)
    const readBefore = new Set([...read].filter((d) => thinBefore.has(d) || !inside(d, quarters.before)))
    expect(judgeDaily({ ...quarters, values: thinBefore, read: readBefore, direction: 'up' }))
      .toMatchObject({ outcome: 'not_enough', reason: 'thin-days', days: [50, 50] })
  })

  describe('over many people without and with a change', () => {
    const RUNS = 1000
    const called = (shift: number): number => {
      const next = noise(20261227, 0.3)
      let count = 0
      for (let run = 0; run < RUNS; run++) {
        const { outcome } = daily(quarters, shifted(quarters, shift, next))
        if (outcome === 'improved' || (shift === 0 && outcome === 'worsened')) count += 1
      }
      return count / RUNS
    }

    it('no change is called one in at most 6% of runs', () => {
      expect(called(0)).toBeLessThanOrEqual(0.06)
    })

    it('a shift of half a spread is found in at least 40% of runs', () => {
      expect(called(0.5)).toBeGreaterThanOrEqual(0.4)
    })
  })
})

describe('judgeBody', () => {
  const STEP = 100
  const months = spans(30, 30)
  const weighed = (o: Spans, grams: (back: number) => number, skip: (date: string) => boolean = () => false) =>
    bodyLineOf(new Map([...history(daysIn({ from: o.before.from, to: TO }) + 30, grams)].filter(([date]) => !skip(date))))

  it('with adjoining periods, now, delta and since equal changeOver on the same span', () => {
    const next = noise(8)
    const line = weighed(months, (back) => 80_000 + 60 * back + 200 * next())
    const change = changeOver(line, months.now, STEP)!
    const result = judgeBody({ ...months, line, step: STEP })
    expect(result).toMatchObject({
      outcome: 'changed', reason: null, basis: 'trend-line',
      now: change.value, delta: change.change, since: null, size: null, days: [30, 30],
    })
    expect(result.before).toBeCloseTo(change.value - change.change!)
    const flat = weighed(months, () => 80_000)
    expect(judgeBody({ ...months, line: flat, step: STEP })).toMatchObject({ outcome: 'same', delta: 0 })
  })

  it('a gap of 40 days inside the later period: since is set and delta starts there', () => {
    const o = spans(90, 90)
    const gap = { from: shiftLocalDate(o.now.from, 10), to: shiftLocalDate(o.now.from, 49) }
    const line = weighed(o, (back) => 80_000 + 50 * back, (date) => inside(date, gap))
    const result = judgeBody({ ...o, line, step: STEP })
    const restart = line.points.find((p) => p.localDate === shiftLocalDate(gap.to, 1))!
    expect(result.since).toBe(restart.localDate)
    expect(result.before).toBeCloseTo(restart.line)
    expect(result.delta).toBeCloseTo(line.points.at(-1)!.line - restart.line)
    expect(result).toMatchObject({ outcome: 'changed', days: [50, 90] })
  })

  it('periods apart are compared at the last reading of each, also across a gap', () => {
    const o = spans(30, 30, 60)
    const joined = weighed(o, (back) => 80_000 + 50 * back)
    const broken = weighed(o, (back) => 80_000 + 50 * back, (date) => date > o.before.to && date < o.now.from)
    for (const line of [joined, broken]) {
      const result = judgeBody({ ...o, line, step: STEP })
      const start = line.points.find((p) => p.localDate === o.before.to)!
      expect(result).toMatchObject({ outcome: 'changed', since: null, now: line.points.at(-1)!.line, days: [30, 30] })
      expect(result.before).toBeCloseTo(start.line)
      expect(result.delta).toBeCloseTo(line.points.at(-1)!.line - start.line)
    }
  })

  it('an earlier period without a weigh-in: not_enough, few-readings', () => {
    const refused = { outcome: 'not_enough', reason: 'few-readings', basis: 'trend-line', now: null, before: null, delta: null, size: null }
    for (const o of [months, spans(30, 30, 5)]) {
      // The line reaches in from the days before, and that is no reading of the period itself.
      const noBefore = weighed(o, () => 80_000, (date) => inside(date, o.before))
      expect(judgeBody({ ...o, line: noBefore, step: STEP })).toMatchObject({ ...refused, days: [30, 0] })
      const noNow = weighed(o, () => 80_000, (date) => inside(date, o.now))
      expect(judgeBody({ ...o, line: noNow, step: STEP })).toMatchObject({ ...refused, days: [0, 30] })
    }
    // changeOver gives no change on a single reading either.
    const single = weighed(months, () => 80_000, (date) => inside(date, months.now) && date !== TO)
    expect(judgeBody({ ...months, line: single, step: STEP })).toMatchObject({ ...refused, days: [1, 30] })
  })

  it('a later period needs two weigh-ins, next to the earlier one or apart from it', () => {
    for (const o of [months, spans(30, 30, 5), spans(30, 30, 60)]) {
      const last = (count: number) => weighed(o, (back) => 80_000 + 50 * back,
        (date) => date > o.before.to && date <= shiftLocalDate(TO, -count))
      expect(judgeBody({ ...o, line: last(1), step: STEP })).toMatchObject({
        outcome: 'not_enough', reason: 'few-readings', now: null, before: null, delta: null, days: [1, 30],
      })
      const answered = judgeBody({ ...o, line: last(2), step: STEP })
      expect(answered).toMatchObject({ reason: null, days: [2, 30] })
      expect(answered.delta).toBeLessThan(0)
    }
  })

  it('after a restart in the later period only the restart and what follows count, and a refusal says since when', () => {
    for (const o of [spans(90, 90), spans(90, 90, 5)]) {
      const gapFrom = shiftLocalDate(o.now.from, 10)
      const last = (count: number) => weighed(o, (back) => 80_000 + 50 * back,
        (date) => date >= gapFrom && date <= shiftLocalDate(TO, -count))
      expect(judgeBody({ ...o, line: last(1), step: STEP })).toEqual({
        outcome: 'not_enough', reason: 'few-readings', basis: 'trend-line',
        now: null, before: null, delta: null, size: null, days: [11, 90], since: TO,
      })
      expect(judgeBody({ ...o, line: last(2), step: STEP })).toMatchObject({ reason: null, days: [12, 90] })
    }
  })

  it('fewer than 8 surprises: unclear', () => {
    for (const o of [months, spans(30, 30, 5)]) {
      const kept = new Set([0, 5, 10, 40, 45, 50].map((back) => shiftLocalDate(TO, -back)))
      const line = weighed(o, (back) => 80_000 + 100 * back, (date) => !kept.has(date))
      const result = judgeBody({ ...o, line, step: STEP })
      expect(result).toMatchObject({ outcome: 'unclear', reason: null, days: [3, 3] })
      expect(result.delta).toBeLessThan(0)
    }
  })
})

describe('judgeLatest', () => {
  const months = spans(30, 30)
  const latest = (now: number | null, before: number | null, direction: 'up' | 'down' | 'neutral' = 'up') => judgeLatest({
    ...months, direction,
    // Newest first, with an older reading in each period and one on either side that must not count.
    values: new Map([
      [shiftLocalDate(TO, 1), 90],
      ...(now === null ? [] : [[TO, now], [months.now.from, 10]] as const),
      ...(before === null ? [] : [[months.before.to, before], [months.before.from, 10]] as const),
      [shiftLocalDate(months.before.from, -1), 90],
    ]),
  })

  it('44.2 against 43.5 is same, 44.6 against 43.5 is improved, no reading before is few-readings', () => {
    expect(latest(44.2, 43.5)).toMatchObject({
      outcome: 'same', reason: null, basis: 'latest-reading', now: 44.2, before: 43.5, size: null, days: [2, 2], since: null,
    })
    expect(latest(44.6, 43.5).outcome).toBe('improved')
    expect(latest(44.6, 43.5).delta).toBeCloseTo(1.1)
    expect(latest(44.6, null)).toMatchObject({
      outcome: 'not_enough', reason: 'few-readings', now: null, before: null, delta: null, days: [2, 0],
    })
    expect(latest(null, 43.5)).toMatchObject({ outcome: 'not_enough', reason: 'few-readings', days: [0, 2] })
  })

  it('counts a rise of one that the decimals leave just under it', () => {
    expect(32.3 - 31.3).toBeLessThan(1)
    expect(latest(32.3, 31.3).outcome).toBe('improved')
  })

  it('follows the direction, and a neutral one is never better or worse', () => {
    expect(latest(42.5, 43.5).outcome).toBe('worsened')
    expect(latest(42.5, 43.5, 'down').outcome).toBe('improved')
    expect(latest(42.5, 43.5, 'neutral').outcome).toBe('changed')
    expect(latest(44.6, 43.5, 'neutral').outcome).toBe('changed')
  })
})
