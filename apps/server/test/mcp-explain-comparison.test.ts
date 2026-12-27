import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { gte, lt } from 'drizzle-orm'
import { PersonQuery, createTestDatabase, seedPerson, schema, DERIVATION_VERSION, shiftLocalDate, FLAT_SPREAD_EPSILON } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { explainTool } from '../src/mcp/tools/explain.ts'
import { comparePeriods } from '../src/mcp/tools/series.ts'

interface ComparisonEvidence {
  from: string
  to: string
  current: number | null
  delta: number | null
  basis: string
  outcome: string
  size: number | null
  reason: string | null
  currentFilledDays: { filled: number, of: number }
  currentDays: number
  device?: string
  currentFormulaDays: { formula: number, of: number }
  previousFormulaDays: { formula: number, of: number }
  spread: { spread: number, thin: boolean } | null
}

interface Answer { kind: string, finding: string, stoppedAt: string, walked: string[], evidence: ComparisonEvidence }

// The current period, a week; the one before it is 08-04 to 08-10.
const FROM = '2026-08-11'
const TO = '2026-08-17'
const CLAIM_WORDS = /\b(because|caused?|causes|should|recommend\w*|ready|readiness|risk\w*|advice|diagnos\w*)\b/i

describe('explain, kind comparison', () => {
  let test: TestDatabase
  let q: PersonQuery

  beforeEach(() => {
    test = createTestDatabase()
    seedPerson(test.db, 'robin', { displayName: 'Robin', timezone: 'UTC' })
    q = new PersonQuery(test.db, 'robin')
  })
  afterEach(() => test.cleanup())

  function daily(localDate: string, metric: string, agg: string, value: number, coverage: number | null = 0.9, basis: string | null = null): void {
    test.db.insert(schema.daily).values({
      personId: 'robin', localDate, metric, agg, source: 'merged', value, coverage, sourceMix: null, derivationVersion: DERIVATION_VERSION, basis,
    }).run()
  }

  /**
   * Steps for the 190 days before FROM on the fixtures' sine (8000, give or take 1500, so there are
   * weeks to know the swings from), then `previous` for each day of the week before FROM and
   * `current` for each of FROM to TO. `jitter` moves both weeks' days without moving their means.
   */
  function seedSteps(o: { previous: number, current: number, currentDays?: number, currentCoverage?: number, history?: boolean, jitter?: number }): void {
    const jitter = (i: number): number => (o.jitter ?? 200) * [1, -1, 1, -1, 1, -1, 0][i]!
    test.db.transaction(() => {
      if (o.history !== false) {
        for (let i = 0; i < 183; i += 1) daily(shiftLocalDate(FROM, -190 + i), 'steps', 'sum', 8000 + 1500 * Math.sin(i * 0.37))
      }
      for (let i = 0; i < 7; i += 1) daily(shiftLocalDate(FROM, -7 + i), 'steps', 'sum', o.previous + jitter(i))
      for (let i = 0; i < (o.currentDays ?? 7); i += 1) daily(shiftLocalDate(FROM, i), 'steps', 'sum', o.current + jitter(i), o.currentCoverage ?? 0.9)
    })
  }

  /** Weigh-ins on every second day, falling by `drop` grams a day from FROM on. */
  function seedWeight(drop: number, from = -60): void {
    for (let i = from; i < 7; i += 2) daily(shiftLocalDate(FROM, i), 'weight', 'last', 80_000 + (i % 4 === 0 ? 100 : -100) - Math.max(0, i) * drop, null)
  }

  function explain(args: Record<string, unknown> = {}): Answer {
    const raw = explainTool.run(q, { kind: 'comparison', metric: 'steps', from: FROM, to: TO, ...args }) as unknown as Omit<Answer, 'evidence'> & {
      evidence: Record<string, unknown> & { comparison: ComparisonEvidence }
    }
    expect(raw.kind).toBe('comparison')
    expect(['empty', 'recovery', 'workout', 'day'].map((k) => raw.evidence[k])).toEqual([null, null, null, null])
    expect(raw.finding).not.toMatch(CLAIM_WORDS)
    expect(raw.walked.at(-1)).toBe(raw.stoppedAt)
    return { ...raw, evidence: raw.evidence.comparison }
  }

  it('stops at thinDays, and says it is not a finding of no change', () => {
    // The current week is short of days, and its steps are far above the week before, so moved
    // would answer if the gate let the walk through.
    seedSteps({ previous: 8000, current: 20000, currentDays: 3 })
    const answer = explain()
    expect(answer.stoppedAt).toBe('thinDays')
    expect(answer.walked).toEqual(['thinDays'])
    expect(answer.evidence.reason).toBe('thin-days')
    expect(answer.evidence.delta).toBeNull()
    expect(answer.evidence.spread).toBeNull()
    expect(answer.finding).toBe(
      'Not enough data to compare 2026-08-11 to 2026-08-17 against 2026-08-04 to 2026-08-10: 3 of the 7 days and 7 of the 7 '
      + 'have a usable reading, and each period needs seven in ten. This is not a finding of no change.',
    )
  })

  it('stops at thinCoverage for days too thinly observed', () => {
    seedSteps({ previous: 8000, current: 20000, currentCoverage: 0.2 })
    const answer = explain()
    expect(answer.stoppedAt).toBe('thinCoverage')
    expect(answer.finding).toContain('This is not a finding of no change.')
  })

  it('counts each period by its own length, and leaves the running day out of the count', () => {
    seedSteps({ previous: 8000, current: 20000, currentDays: 3 })
    expect(explain({ againstFrom: '2026-07-01', againstTo: '2026-07-31' }).finding).toContain('3 of the 7 days and 31 of the 31 have a usable reading')
    expect(explain({ today: '2026-08-16' }).finding).toContain('2026-08-11 to 2026-08-15 against 2026-08-05 to 2026-08-10: 3 of the 5 days and 6 of the 6')
    expect(explain({ from: '2026-08-13', to: '2026-08-13', today: '2026-08-13' }).finding).toBe(
      'Not enough data to compare: 2026-08-13 is still running, so it is left out and no day remains. This is not a finding of no change.',
    )
  })

  it('stops at thinDays with too few readings of a now-and-then figure', () => {
    seedWeight(0, 0)
    const answer = explain({ metric: 'weight' })
    expect(answer.stoppedAt).toBe('thinDays')
    expect(answer.evidence).toMatchObject({ reason: 'few-readings', outcome: 'not_enough' })
    expect(answer.finding).toBe(
      'Not enough data to compare 2026-08-11 to 2026-08-17 against 2026-08-04 to 2026-08-10: too few readings, 4 and 0. '
      + 'This is not a finding of no change.',
    )
  })

  it('stops at spreadUnknown when two single days are all there is', () => {
    seedSteps({ previous: 8000, current: 20000 })
    const answer = explain({ to: FROM })
    expect(answer.stoppedAt).toBe('spreadUnknown')
    expect(answer.evidence).toMatchObject({ outcome: 'unclear', size: null })
    expect(answer.finding).toMatch(/a difference of 1\d{4}\. The days in the two periods say too little about how this figure normally varies .* not a finding of no change\.$/)
  })

  // Sixty identical days of a value with no exact binary form leave a spread of ~1e-11 rather than
  // zero. `spread > 0` let that through, and every difference then read as moved past it.
  it('stops at spreadUnknown for a flat history whose float spread is not exactly zero', () => {
    for (let i = 0; i < 60; i += 1) daily(shiftLocalDate(FROM, -60 + i), 'steps', 'sum', 8000.1)
    for (let i = 0; i < 7; i += 1) daily(shiftLocalDate(FROM, i), 'steps', 'sum', 8100)
    const answer = explain()
    expect(answer.evidence.spread?.thin).toBe(false)
    expect(answer.evidence.spread?.spread).toBeGreaterThan(0)
    expect(answer.evidence.spread?.spread).toBeLessThan(FLAT_SPREAD_EPSILON)
    expect(answer.stoppedAt).toBe('spreadUnknown')
    expect(answer.walked).toEqual(['thinDays', 'thinCoverage', 'spreadUnknown'])
  })

  it('stops at withinSpread for a difference that does not stand out, without calling it no change', () => {
    seedSteps({ previous: 8000, current: 8010 })
    const answer = explain()
    expect(answer.stoppedAt).toBe('withinSpread')
    expect(answer.evidence.outcome).toBe('same')
    expect(answer.finding).toBe(
      'steps averaged 8010 from 2026-08-11 to 2026-08-17, against 8000 from 2026-08-04 to 2026-08-10: a difference of 10, '
      + 'which does not stand out. That is not proof that nothing changed.',
    )
  })

  it('stops at withinSpread for a flat figure that stayed where it was, though it has no size', () => {
    seedSteps({ previous: 8000, current: 8000, jitter: 0 })
    const answer = explain()
    expect(answer.stoppedAt).toBe('withinSpread')
    expect(answer.evidence).toMatchObject({ outcome: 'same', size: null })
  })

  it.each([
    ['inside the ordinary swings', true],
    ['with too few weeks to know the swings', false],
  ])('stops at withinSpread for an unclear difference %s, and says what it is not', (_, history) => {
    seedSteps({ previous: 8000, current: 8900, history, jitter: 1000 })
    const answer = explain()
    expect(answer.stoppedAt).toBe('withinSpread')
    expect(answer.evidence.outcome).toBe('unclear')
    expect(answer.finding).toMatch(/: a difference of 900\. That has not been shown to be more than ordinary swings, so it may be chance; it is not a finding of no change\.$/)
    expect(answer.finding).not.toMatch(/alike|the same/)
  })

  it('stops at moved for a change, says which way is better, and what may still explain it', () => {
    seedSteps({ previous: 8000, current: 14000 })
    const answer = explain()
    expect(answer.stoppedAt).toBe('moved')
    expect(answer.walked).toEqual(['thinDays', 'thinCoverage', 'spreadUnknown', 'withinSpread', 'moved'])
    expect(answer.evidence.outcome).toBe('improved')
    expect(answer.finding).toContain(': higher by 6000, more than this figure\'s ordinary swings. haelan counts higher as the better way for it.')
    expect(answer.finding).toContain('A slow swing over weeks, as resting heart rate, HRV and skin temperature can have, may still show as a change.')
  })

  // A whole beat is the precision of a heart rate, and a change can be under one.
  it('shows a change that both figures would round away', () => {
    test.db.transaction(() => {
      for (let i = -190; i < 7; i += 1) {
        const later = i >= -60 + 7 ? 0.4 : 0
        daily(shiftLocalDate(FROM, i), 'resting_heart_rate', 'last', 56.2 - later + (i % 2 === 0 ? 0.3 : -0.3), null)
      }
    })
    const answer = explain({ metric: 'resting_heart_rate', from: shiftLocalDate(FROM, -53) })
    expect(answer.stoppedAt).toBe('moved')
    expect(answer.finding).toContain('averaged 55.8 bpm')
    expect(answer.finding).toContain('against 56.2 bpm')
    expect(answer.finding).toContain('lower by 0.4 bpm')
  })

  it('does not turn a small difference into a whole unit by rounding, and gives a share in points', () => {
    for (let i = -7; i < 7; i += 1) {
      const wobble = i % 2 === 0 ? 2 : -2
      daily(shiftLocalDate(FROM, i), 'resting_heart_rate', 'last', (i < 0 ? 56.4 : 56.7) + wobble * (i === -7 || i === 6 ? 0 : 1), null)
      daily(shiftLocalDate(FROM, i), 'sleep_efficiency', 'last', (i < 0 ? 90 : 92) + wobble, null)
    }
    expect(explain({ metric: 'resting_heart_rate' }).finding).toContain('averaged 56.7 bpm from 2026-08-11 to 2026-08-17, against 56.4 bpm')
    expect(explain({ metric: 'sleep_efficiency' }).finding).toMatch(/a difference of [\d.]+ percentage points/)
  })

  it('speaks of weight as a smoothed line, never better or worse and never as days that vary', () => {
    seedWeight(500)
    const answer = explain({ metric: 'weight' })
    expect(answer.stoppedAt).toBe('moved')
    expect(answer.evidence).toMatchObject({ outcome: 'changed', basis: 'trend-line', size: null })
    expect(answer.finding).toMatch(/^The smoothed line of weight stood at 7\d{4}\.\d grams at the end of 2026-08-11 to 2026-08-17, against 7\d{4}\.\d grams at the end of 2026-08-04 to 2026-08-10: lower by \d+\.\d grams, more than/)
    expect(answer.finding).toContain('haelan counts neither way as better.')
    expect(answer.finding).not.toMatch(/averaged|spread|worse|slow swing/)
  })

  it('says from which day weight is counted when a long gap broke its line', () => {
    for (const [i, value] of [[-42, 82_000], [-41, 82_100], [-3, 80_000], [0, 79_900], [3, 79_800], [6, 79_700]] as const) {
      daily(shiftLocalDate(FROM, i), 'weight', 'last', value, null)
    }
    const answer = explain({ metric: 'weight', from: shiftLocalDate(FROM, -25) })
    expect(answer.finding).toContain('against 80000.0 grams on 2026-08-08, where the line starts again after a long gap')
    expect(answer.finding).not.toContain('averaged')
  })

  it('gives the gap as the reason when the line has too few readings after it', () => {
    for (let i = -75; i <= -40; i += 5) daily(shiftLocalDate(FROM, i), 'weight', 'last', 80_000, null)
    daily('2026-08-16', 'weight', 'last', 79_000, null)
    expect(explain({ metric: 'weight', from: shiftLocalDate(FROM, -53) }).finding).toBe(
      'Not enough data to compare 2026-06-19 to 2026-08-17 against 2026-04-20 to 2026-06-18: after a long gap the line starts '
      + 'again on 2026-08-16, with too few readings since. This is not a finding of no change.',
    )
  })

  it('compares VO2 max by the last reading of each period', () => {
    daily('2026-08-06', 'daily_vo2_max', 'last', 42.1, null)
    daily('2026-08-13', 'daily_vo2_max', 'last', 43.4, null)
    const answer = explain({ metric: 'daily_vo2_max' })
    expect(answer.evidence.basis).toBe('latest-reading')
    expect(answer.finding).toContain('The last reading of daily_vo2_max in 2026-08-11 to 2026-08-17 was 43.4')
    expect(answer.finding).toContain('higher by 1.3')
    expect(answer.finding).toContain('It was not weighed against ordinary swings.')
    expect(answer.finding).not.toMatch(/averaged|spread|more than/)
  })

  // Without the history there are too few weeks to know the swings, so a large difference is unclear.
  it.each([
    { stoppedAt: 'moved', outcome: 'improved', current: 80, history: true },
    { stoppedAt: 'withinSpread', outcome: 'unclear', current: 56, history: false },
    { stoppedAt: 'withinSpread', outcome: 'same', current: 50, history: true },
  ])('states filled days when it answers $outcome', ({ stoppedAt, outcome, current, history }) => {
    const wobble = (i: number): number => (i % 2 === 0 ? 2 : -2)
    test.db.transaction(() => {
      if (history) for (let i = -190; i < -7; i += 1) daily(shiftLocalDate(FROM, i), 'daily_hrv', 'last', 50 + 4 * Math.sin(i * 0.37), null)
      for (let i = -7; i < 0; i += 1) daily(shiftLocalDate(FROM, i), 'daily_hrv', 'last', 50 + wobble(i), null)
      // Three of the current week's days have only the intraday hrv/mean a filled reading comes from.
      for (let i = 0; i < 7; i += 1) {
        if (i < 3) daily(shiftLocalDate(FROM, i), 'hrv', 'mean', current + wobble(i), null)
        else daily(shiftLocalDate(FROM, i), 'daily_hrv', 'last', current + wobble(i), null)
      }
    })
    const answer = explain({ metric: 'daily_hrv' })
    expect([answer.stoppedAt, answer.evidence.outcome]).toEqual([stoppedAt, outcome])
    expect(answer.evidence.currentFilledDays).toEqual({ filled: 3, of: 7 })
    expect(answer.finding).toContain('Of the days that count, 3 of 7 in 2026-08-11 to 2026-08-17 and 0 of 7 in 2026-08-04 to 2026-08-10 were filled from an intraday average, not measured.')
  })

  describe('another device', () => {
    const SENTENCE = ' The two figures come mainly from different devices, which can make a difference or hide one.'
    const mixOf = (source: string): string => JSON.stringify([{ source, hours: 20 }])
    /** Which source supplied the days before FROM, and those from it on; null names none. */
    function supply(before: string | null, now: string): void {
      test.db.update(schema.daily).set({ sourceMix: before === null ? null : mixOf(before) }).where(lt(schema.daily.localDate, FROM)).run()
      test.db.update(schema.daily).set({ sourceMix: mixOf(now) }).where(gte(schema.daily.localDate, FROM)).run()
    }

    it.each([
      { stoppedAt: 'moved', outcome: 'improved', current: 14000, to: TO },
      { stoppedAt: 'withinSpread', outcome: 'same', current: 8010, to: TO },
      { stoppedAt: 'withinSpread', outcome: 'unclear', current: 8900, to: TO, jitter: 1000 },
      { stoppedAt: 'spreadUnknown', outcome: 'unclear', current: 20000, to: FROM },
    ])('is said when $stoppedAt answers $outcome, and only then', ({ stoppedAt, outcome, current, to, jitter }) => {
      seedSteps({ previous: 8000, current, jitter })
      supply('watch', 'watch')
      const same = explain({ to })
      expect([same.stoppedAt, same.evidence.outcome]).toEqual([stoppedAt, outcome])
      expect(same.finding).not.toContain('device')
      expect(same.evidence).not.toHaveProperty('device')

      supply('watch', 'other watch')
      const different = explain({ to })
      expect(different.finding).toBe(same.finding + SENTENCE)
      expect(different.evidence.device).toBe('different')

      supply(null, 'watch')
      const unknown = explain({ to })
      expect(unknown.finding).toBe(same.finding)
      expect(unknown.evidence.device).toBe('unknown')
    })

    it('is not said where nothing was compared', () => {
      seedSteps({ previous: 8000, current: 20000, currentDays: 3 })
      supply('watch', 'other watch')
      const answer = explain()
      expect(answer.stoppedAt).toBe('thinDays')
      expect(answer.finding).not.toContain('device')
      expect(answer.evidence).not.toHaveProperty('device')
    })
  })

  it('states a filled day when there is too little to judge by', () => {
    daily(shiftLocalDate(FROM, -1), 'daily_hrv', 'last', 50, null)
    daily(FROM, 'hrv', 'mean', 60, null)
    const answer = explain({ metric: 'daily_hrv', to: FROM })
    expect(answer.stoppedAt).toBe('spreadUnknown')
    expect(answer.finding).toContain('Of the days that count, 1 of 1 in 2026-08-11 to 2026-08-11 and 0 of 1 in 2026-08-10 to 2026-08-10 were filled')
  })

  it('counts the same days in every figure, without a barely observed one', () => {
    seedSteps({ previous: 8000, current: 8900, currentDays: 6 })
    daily(TO, 'steps', 'sum', 40, 0.1)
    const { evidence } = explain()
    expect([evidence.currentDays, evidence.currentFilledDays.of, evidence.currentFormulaDays.of]).toEqual([6, 6, 6])
  })

  it('states the days estimated by the zone formula, which are no measurements either', () => {
    for (let i = -7; i < 7; i += 1) {
      daily(shiftLocalDate(FROM, i), 'time_in_heart_rate_zone_moderate_minutes', 'sum', 10 + (i % 3), null, i < 0 ? 'zone_formula' : null)
    }
    const answer = explain({ metric: 'time_in_heart_rate_zone_moderate_minutes' })
    expect(answer.evidence.previousFormulaDays).toEqual({ formula: 7, of: 7 })
    expect(answer.finding).toContain('Of the days that count, 0 of 7 in 2026-08-11 to 2026-08-17 and 7 of 7 in 2026-08-04 to 2026-08-10 were estimated from age and resting heart rate, not measured.')
    expect(answer.finding).not.toContain('intraday average')
  })

  it('takes the spread as of the first day of the period, so none of its own days sit in it', () => {
    seedSteps({ previous: 8000, current: 14000 })
    const answer = explain()
    const asOfFrom = q.baseline({ metric: 'steps', agg: 'sum', on: FROM })!.spread
    expect(answer.evidence.spread?.spread).toBe(asOfFrom)
    expect(q.baseline({ metric: 'steps', agg: 'sum', on: TO })!.spread).not.toBe(asOfFrom)
  })

  it('answers the numbers compare_periods answers', () => {
    seedSteps({ previous: 8000, current: 14000 })
    const answer = explain()
    const periods = comparePeriods.run(q, { metric: 'steps', agg: 'sum', from: FROM, to: TO }) as { delta: number }
    expect(answer.evidence.delta).toBe(periods.delta)
  })

  it('takes the arguments that choose the other period, as compare_periods does, and only for this kind', () => {
    seedSteps({ previous: 8000, current: 14000 })
    const chosen = { againstFrom: '2026-07-01', againstTo: '2026-07-31' }
    const periods = comparePeriods.run(q, { metric: 'steps', agg: 'sum', from: FROM, to: TO, ...chosen }) as { delta: number }
    expect(explain(chosen).evidence.delta).toBe(periods.delta)
    expect(() => explain({ againstFrom: '2026-07-01' })).toThrow('againstFrom and againstTo go together')
    expect(() => explainTool.run(q, { kind: 'empty', metric: 'steps', localDate: FROM, against: 'before' })).toThrow(/kind 'empty' takes no against/)
  })

  it('says in its description what the comparison links may be read as', () => {
    const { description } = explainTool
    const own = description.slice(description.indexOf('`comparison`:'))
    for (const word of ['`moved`', '`withinSpread`', '`same`', '`unclear`', '`thinDays`', '`thinCoverage`', '`spreadUnknown`', 'Never report', '"no change"', '`today`', '`against: year_earlier`', '`againstFrom`']) {
      expect(own).toContain(word)
    }
    expect(own).toContain('`evidence.comparison.spread` decided none')
    expect(own).not.toContain('mean of')
  })

  it('needs a metric and a range, and refuses a date', () => {
    expect(() => explainTool.run(q, { kind: 'comparison', metric: 'steps', from: FROM })).toThrow(/kind 'comparison' needs to/)
    expect(() => explainTool.run(q, { kind: 'comparison', metric: 'steps', from: FROM, to: TO, localDate: FROM })).toThrow(/kind 'comparison' takes no localDate/)
    expect(() => explainTool.run(q, { kind: 'empty', metric: 'steps', localDate: FROM, from: FROM })).toThrow(/kind 'empty' takes no from/)
  })
})
