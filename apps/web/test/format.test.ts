import { describe, it, expect, afterEach } from 'vitest'
import {
  formatDuration, formatClock, kg,
  formatNumber, formatMetricValue, formatLocalDate, formatSignedDuration, formatSignedNumber,
} from '../src/format.js'

describe('formatDuration', () => {
  it('rounds to whole minutes before splitting, not after', () => {
    // Splitting first gives 6h and round(59.6)m, which renders as "6h 60m".
    expect(formatDuration(419.6, 'en')).toBe('7h 00m')
    expect(formatDuration(59.5, 'en')).toBe('1h 00m')
    expect(formatDuration(0, 'en')).toBe('0h 00m')
    expect(formatDuration(419, 'en')).toBe('6h 59m')
    expect(formatDuration(480, 'en')).toBe('8h 00m')
  })

  // Dutch writes an hour as "uur", so its short form is "u": "6u 36m", never the English "6h".
  // Minutes stay "m" in both. Whole strings, not substrings: toContain('36m') stays green on "6h 36m".
  it('writes the hour as "u" in Dutch and "h" in English', () => {
    expect(formatDuration(396, 'nl')).toBe('6u 36m')
    expect(formatDuration(396, 'nl-NL')).toBe('6u 36m')
    expect(formatDuration(396, 'en')).toBe('6h 36m')
    expect(formatDuration(396, 'en-GB')).toBe('6h 36m')
  })
})

describe('formatSignedDuration', () => {
  // One duration format across the app (formatDuration's): the night's balance printed "+2m" beside
  // a "0h 25m" awake time on the same page.
  it('keeps the empty hour under an hour, as formatDuration does, in both directions', () => {
    expect(formatSignedDuration(-7, '', 'en')).toBe('-0h 07m')
    expect(formatSignedDuration(23, '', 'en')).toBe('0h 23m')
    expect(formatSignedDuration(-22.5, '', 'en')).toBe('-0h 23m')
  })

  it('keeps hours and padded minutes from an hour up, with one leading minus', () => {
    expect(formatSignedDuration(-67, '', 'en')).toBe('-1h 07m')
    expect(formatSignedDuration(393, '', 'en')).toBe('6h 33m')
    expect(formatSignedDuration(59.6, '', 'en')).toBe('1h 00m')
  })

  it('carries no sign on a value that rounds to no minutes at all', () => {
    expect(formatSignedDuration(-0.4, '', 'en')).toBe('0h 00m')
    expect(formatSignedDuration(0, '', 'en')).toBe('0h 00m')
  })

  it('writes the hour as "u" in Dutch', () => {
    expect(formatSignedDuration(-67, '', 'nl')).toBe('-1u 07m')
    expect(formatSignedDuration(-7, '', 'nl')).toBe('-0u 07m')
  })

  it('answers the absent text for null', () => {
    expect(formatSignedDuration(null, '-', 'en')).toBe('-')
  })
})

describe('formatSignedNumber', () => {
  it('signs a positive or negative deviation and leaves a zero one bare', () => {
    expect(formatSignedNumber(0.6, 1, 'en', '—')).toBe('+0.6')
    expect(formatSignedNumber(-0.4, 1, 'en', '—')).toBe('-0.4')
    expect(formatSignedNumber(0, 1, 'en', '—')).toBe('0.0')
  })

  it('carries no sign on a value that rounds to zero at the given precision', () => {
    expect(formatSignedNumber(0.04, 1, 'en', '—')).toBe('0.0')
    expect(formatSignedNumber(-0.04, 1, 'en', '—')).toBe('0.0')
  })

  it('answers the absent text for null', () => {
    expect(formatSignedNumber(null, 1, 'en', '—')).toBe('—')
  })
})

describe('formatClock', () => {
  it('wraps past midnight and never renders a sixtieth minute', () => {
    expect(formatClock(23 * 60 + 59.6)).toBe('00:00')
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(23 * 60 + 30)).toBe('23:30')
    expect(formatClock(25 * 60)).toBe('01:00')
  })

  // A bedtime is measured from the midnight of the morning the night ended, so an 23:20 bedtime
  // arrives here as -40. Dashboard.tsx's inWindow keeps that page away from this case; nothing
  // stops the next caller, and the answer used to be the string "-1:-40".
  it('reads a minute before midnight as an evening clock time, not as a negative', () => {
    expect(formatClock(-40)).toBe('23:20')
    expect(formatClock(-1)).toBe('23:59')
    expect(formatClock(-24 * 60)).toBe('00:00')
    expect(formatClock(-25 * 60)).toBe('23:00')
  })
})

describe('formatNumber', () => {
  it('rounds to the requested precision and never leaves a raw many-decimal float', () => {
    expect(formatNumber(90.18407633664866, 0, 'en', 'absent')).toBe('90')
    expect(formatNumber(14.666666666666666, 1, 'en', 'absent')).toBe('14.7')
  })

  it('returns the absent text for null rather than formatting a zero', () => {
    // A null reading and a real zero reading are two different facts; the absence audit's own
    // point (Sparkline.tsx, HeartRateRange.tsx) is that a formatter must keep them apart rather
    // than let `0 ?? absent` collapse them, which is exactly why formatNumber checks `=== null`
    // rather than falsy.
    expect(formatNumber(null, 0, 'en', 'no reading')).toBe('no reading')
    expect(formatNumber(0, 0, 'en', 'no reading')).toBe('0')
  })

  it('groups thousands and separates decimals per language, not one hardcoded locale', () => {
    expect(formatNumber(1234.5, 1, 'en', 'absent')).toBe('1,234.5')
    expect(formatNumber(1234.5, 1, 'nl', 'absent')).toBe('1.234,5')
  })
})

describe('formatMetricValue', () => {
  // The reported bug's own shape, reproduced against the catalogue directly rather than through
  // a chart: heart_rate's precision is 0 (metrics.ts), so a raw weighted mean has to lose its
  // decimals here, not just at the one call site that happened to get fixed first.
  it('reads precision off METRICS[metric] rather than assuming a caller passed the right one', () => {
    expect(formatMetricValue(90.18407633664866, 'heart_rate', 'en', 'absent')).toBe('90')
    expect(formatMetricValue(14.666666666666666, 'respiratory_rate', 'en', 'absent')).toBe('14.7')
  })

  it('never applies a converted-unit precision to a value still in the metric\'s stored unit', () => {
    // distance's own catalogue precision (0) is declared in millimeters, its stored unit
    // (metrics.ts's own comment on the entry): a millimeter value is never a fraction, so
    // precision 0 is right for it regardless of what Activity.tsx later converts a SUM of these
    // into for display. This is the boundary formatNumber's own doc comment draws: a converted
    // km value would need its own precision passed to formatNumber directly, never through this
    // function and a metric id.
    expect(formatMetricValue(5000000, 'distance', 'en', 'absent')).toBe('5,000,000')
  })

  // M3e review, Minor 4: `METRICS[metric]?.precision ?? 0` used to default a metric this app has
  // never heard of to precision 0 with no error at all, which would have quietly dropped a decimal
  // off spo2, daily_spo2, weight, body_fat or respiratory_rate (the catalogue's own precision-1
  // metrics) the moment a caller misspelled one of their ids. A caller passing a real id gets its
  // real precision regardless of which metric; a caller passing anything else now finds out
  // immediately rather than shipping a silently rounder number.
  it('throws rather than silently defaulting to precision 0 for an id the catalogue does not carry', () => {
    expect(() => formatMetricValue(14.7, 'respiratory_rat', 'en', 'absent')).toThrow(/respiratory_rat/)
    expect(() => formatMetricValue(14.7, 'not_a_metric', 'en', 'absent')).toThrow()
  })
})

describe('formatLocalDate', () => {
  // Restored after every test in this block, not just the one that sets it: a thrown assertion
  // would otherwise leave America/Los_Angeles active for every test vitest runs after this file,
  // which is a much stranger bug report than the one this suite exists to catch. process.env.TZ
  // is unset on this machine, so a plain `process.env.TZ = originalTZ` restore assigns
  // `undefined`, and Node coerces an env var assigned `undefined` to the literal string
  // "undefined" rather than clearing it (confirmed directly: `process.env.TZ = undefined` then
  // reading it back gives the string "undefined", not the value undefined). delete is what
  // actually gets back to "unset" when it started that way, rather than trusting this runtime's
  // own env handling not to share that footgun.
  const originalTZ = process.env.TZ
  afterEach(() => {
    if (originalTZ === undefined) delete process.env.TZ
    else process.env.TZ = originalTZ
  })

  it('reads the reader\'s own locale, not one hardcoded form', () => {
    expect(formatLocalDate('2026-08-03', 'en')).toBe('Aug 3, 2026')
    expect(formatLocalDate('2026-08-03', 'nl')).toBe('3 aug 2026')
  })

  // The previous version of this test asserted against dates that read identically with and
  // without the UTC anchor from both this machine (Europe/Amsterdam, ahead of UTC) and CI (a UTC
  // Linux runner), so it passed whether or not `formatLocalDate` actually pinned the time zone:
  // Amsterdam and UTC only disagree with a zone that sits BEHIND UTC. Forcing one here is what
  // makes the assertion mean anything. An externally set TZ environment variable does not reach
  // Intl on this Node build (confirmed by hand: `TZ=America/Los_Angeles node ...` still resolved
  // Europe/Amsterdam), but a runtime assignment to `process.env.TZ` does, immediately, which is
  // why this sets it inside the test rather than around the whole process.
  it('does not lose a day to a reader west of UTC', () => {
    process.env.TZ = 'America/Los_Angeles'
    expect(formatLocalDate('2026-01-01', 'en')).toBe('Jan 1, 2026')
  })
})

describe('kg', () => {
  it.each([[84700, 'en', '84.7'], [84700, 'nl', '84,7'], [80000, 'en', '80.0'], [0, 'nl', '0,0']])(
    'prints %i grams in %s with one decimal and a no-break space', (grams, language, printed) => {
      expect(kg(grams, language)).toBe(`${printed}\u00a0kg`)
    })
})
