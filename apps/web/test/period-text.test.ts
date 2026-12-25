import { describe, it, expect } from 'vitest'
import {
  asPrinted, dayCountsLine, emphasise, monthName, periodDeviationLine, periodStripOf, periodValueLine, periodVerdictLine, plainText, standoutLines,
  thisPeriod, windowPhrase,
} from '../src/pages/detail/periodText.js'
import type { PeriodChange, PeriodFigure, PeriodStripPoint, PeriodWindow } from '../src/data/periodTypes.js'
import type { Translate } from '../src/format.js'
import { initI18n } from '../src/i18n/index.js'

// The real catalogues through a real i18next instance, as figure-text.test.ts does: the page reads
// what nl.json actually says, not what a stub believes it says. Synthetic figures throughout.
function tFor(language: 'en' | 'nl'): Translate {
  const instance = initI18n(language)
  return instance.t
}

const t = tFor('en')
const tNl = tFor('nl')
const NB = ' '

const MONTH: PeriodWindow = { unit: 'month', count: 12, from: '2025-08-01', to: '2026-07-31' }

function figure(overrides: Partial<PeriodFigure> = {}): PeriodFigure {
  return {
    metric: 'sleep_asleep_minutes', unit: 'minutes', precision: 0, direction: 'up', per: 'day',
    value: 420, total: null, days: 30,
    usual: { center: 430, low: 410, high: 450, thin: false, window: MONTH, periods: 12 },
    usualTotal: null, totalStanding: null, totalJudged: null,
    standing: 'within', judged: null, reason: null,
    counts: { within: 24, above: 3, below: 3, unjudged: 0 },
    daily: [], weekly: null, ...overrides,
  }
}

function point(from: string, value: number | null, o: Partial<PeriodStripPoint> = {}): PeriodStripPoint {
  return { from, to: from, value, band: null, standing: null, judged: null, days: value === null ? 0 : 1, ...o }
}

const NO_CHANGE: PeriodChange = { from: '2026-07-01', to: '2026-07-31', value: null, delta: null }

describe('windowPhrase', () => {
  it('names each window length in both languages', () => {
    expect(windowPhrase({ unit: 'week', count: 12, from: '2026-05-04', to: '2026-07-26' }, t)).toBe('for a week, last 12 weeks')
    expect(windowPhrase(MONTH, t)).toBe('for a month, last 12 months')
    expect(windowPhrase({ unit: 'quarter', count: 4, from: '2025-05-01', to: '2026-04-30' }, t))
      .toBe('for 3 months, last 4 periods of 3 months')
    expect(windowPhrase({ unit: 'week', count: 12, from: '2026-05-04', to: '2026-07-26' }, tNl)).toBe('voor een week, afgelopen 12 weken')
    expect(windowPhrase(MONTH, tNl)).toBe('voor een maand, afgelopen 12 maanden')
    expect(windowPhrase({ unit: 'quarter', count: 4, from: '2025-05-01', to: '2026-04-30' }, tNl))
      .toBe('voor 3 maanden, afgelopen 4 periodes van 3 maanden')
  })

  it('names a year by the year its usual comes from', () => {
    const year: PeriodWindow = { unit: 'year', count: 1, from: '2025-01-01', to: '2025-12-31' }
    expect(windowPhrase(year, t)).toBe('for a year, from 2025')
    expect(windowPhrase(year, tNl)).toBe('voor een jaar, uit 2025')
  })
})

describe('monthName', () => {
  it('names a month alone, from its key or a date inside it, in both languages', () => {
    expect(monthName('2026-08', 'en')).toBe('August')
    expect(monthName('2026-08-31', 'nl')).toBe('augustus')
    // UTC-anchored: the first of a month never slips back to the month before.
    expect(monthName('2026-01', 'en')).toBe('January')
  })
})

describe('thisPeriod', () => {
  it('names each range as a caption does, in both languages', () => {
    expect(['week', 'month', '3months', 'year'].map((range) => thisPeriod(range as never, t)))
      .toEqual(['this week', 'this month', 'these 3 months', 'this year'])
    expect(['week', 'month', '3months', 'year'].map((range) => thisPeriod(range as never, tNl)))
      .toEqual(['deze week', 'deze maand', 'deze 3 maanden', 'dit jaar'])
  })
})

describe('periodVerdictLine', () => {
  it('words a month within its usual, the window following the range after a plain space', () => {
    const f = figure({ usual: { center: 430, low: 410, high: 450, thin: false, window: MONTH, periods: 12 } })
    expect(periodVerdictLine(f, 'en', t, { window: true })).toBe(`within your usual 6h${NB}50m – 7h${NB}30m for a month, last 12 months`)
    expect(periodVerdictLine(f, 'nl', tNl, { window: true }))
      .toBe(`binnen je gebruikelijke bereik 6u${NB}50m – 7u${NB}30m voor een maand, afgelopen 12 maanden`)
  })

  it("names the period's average and the period's length without the window", () => {
    const f = figure({ usual: { center: 430, low: 410, high: 450, thin: false, window: MONTH, periods: 12 } })
    expect(periodVerdictLine(f, 'en', t)).toBe(`average within your usual 6h${NB}50m – 7h${NB}30m for a month`)
    expect(periodVerdictLine(f, 'nl', tNl)).toBe(`gemiddeld binnen je gebruikelijke bereik 6u${NB}50m – 7u${NB}30m voor een maand`)
  })

  it("names an average above and below the usual for a month the same way, in both languages", () => {
    const usual = { center: 63, low: 62, high: 64, thin: false, window: MONTH, periods: 12 }
    const above = figure({ metric: 'resting_heart_rate', unit: 'bpm', value: 66, usual, standing: 'above' })
    expect(periodVerdictLine(above, 'en', t)).toBe(`average above your usual 62 – 64${NB}bpm for a month`)
    expect(periodVerdictLine(above, 'nl', tNl)).toBe(`gemiddeld boven je gebruikelijke bereik 62 – 64${NB}bpm voor een maand`)
    const below = figure({ metric: 'daily_hrv', unit: 'milliseconds', value: 45, usual: { ...usual, low: 50, high: 63 }, standing: 'below' })
    expect(periodVerdictLine(below, 'en', t)).toBe(`average below your usual 50 – 63${NB}ms for a month`)
    expect(periodVerdictLine(below, 'nl', tNl)).toBe(`gemiddeld onder je gebruikelijke bereik 50 – 63${NB}ms voor een maand`)
    // The hero names its window and keeps its verdict as it was.
    expect(periodVerdictLine(above, 'nl', tNl, { window: true }))
      .toBe(`boven je gebruikelijke bereik 62 – 64${NB}bpm voor een maand, afgelopen 12 maanden`)
  })

  it("names the period's length on 3 months and a year", () => {
    const quarter: PeriodWindow = { unit: 'quarter', count: 4, from: '2025-05-01', to: '2026-04-30' }
    const year: PeriodWindow = { unit: 'year', count: 1, from: '2025-01-01', to: '2025-12-31' }
    const f = (window: PeriodWindow) => figure({ value: 470, standing: 'above', usual: { center: 430, low: 410, high: 450, thin: false, window, periods: 4 } })
    expect(periodVerdictLine(f(quarter), 'en', t)).toBe(`average above your usual 6h${NB}50m – 7h${NB}30m for 3 months`)
    expect(periodVerdictLine(f(quarter), 'nl', tNl)).toBe(`gemiddeld boven je gebruikelijke bereik 6u${NB}50m – 7u${NB}30m voor 3 maanden`)
    expect(periodVerdictLine(f(year), 'en', t)).toBe(`average above your usual 6h${NB}50m – 7h${NB}30m for a year`)
    expect(periodVerdictLine(f(year), 'nl', tNl)).toBe(`gemiddeld boven je gebruikelijke bereik 6u${NB}50m – 7u${NB}30m voor een jaar`)
  })

  it('says where an average sits on a usual with no width', () => {
    const f = figure({ value: 410, usual: { center: 410, low: 410, high: 410, thin: false, window: MONTH, periods: 12 } })
    expect(periodVerdictLine(f, 'en', t)).toBe(`average at your usual 6h${NB}50m for a month`)
    expect(periodVerdictLine(f, 'nl', tNl)).toBe(`gemiddeld op je gebruikelijke 6u${NB}50m voor een maand`)
  })

  it('words a bedtime above its usual as later', () => {
    const f = figure({
      metric: 'sleep_bedtime_minutes', unit: 'minutes_from_local_midnight', direction: 'neutral', value: -20,
      usual: { center: -60, low: -75, high: -45, thin: false, window: MONTH, periods: 12 }, standing: 'above',
    })
    expect(periodVerdictLine(f, 'en', t, { window: true })).toBe('later than your usual 22:45 – 23:15 for a month, last 12 months')
    expect(periodVerdictLine(f, 'nl', tNl)).toBe('gemiddeld later dan je gebruikelijke 22:45 – 23:15 voor een maand')
    expect(periodVerdictLine(f, 'en', t)).toBe('average later than your usual 22:45 – 23:15 for a month')
    expect(periodVerdictLine({ ...f, value: -90, standing: 'below' }, 'nl', tNl))
      .toBe('gemiddeld eerder dan je gebruikelijke 22:45 – 23:15 voor een maand')
  })

  it('names the year its usual comes from on a year', () => {
    const f = figure({ usual: { center: 430, low: 410, high: 450, thin: false, periods: 4,
      window: { unit: 'year', count: 1, from: '2025-01-01', to: '2025-12-31' } } })
    expect(periodVerdictLine(f, 'en', t, { window: true })).toBe(`within your usual 6h${NB}50m – 7h${NB}30m for a year, from 2025`)
    expect(periodVerdictLine(f, 'nl', tNl, { window: true })).toBe(`binnen je gebruikelijke bereik 6u${NB}50m – 7u${NB}30m voor een jaar, uit 2025`)
  })

  it("says a per-week figure's range is a week's worth", () => {
    const active = figure({
      metric: 'active_minutes', per: 'week', value: 230,
      usual: { center: 235, low: 190, high: 280, thin: false, window: MONTH, periods: 12 },
    })
    expect(periodVerdictLine(active, 'en', t)).toBe(`within your usual 190 – 280${NB}min per week`)
    expect(periodVerdictLine(active, 'nl', tNl, { window: true }))
      .toBe(`binnen je gebruikelijke bereik 190 – 280${NB}min per week voor een maand, afgelopen 12 maanden`)
  })

  it("says a per-period figure's range is a period's worth, before the window", () => {
    const naps = figure({
      metric: 'sleep_nap_count', unit: 'count', direction: 'neutral', per: 'period', value: 3, total: 3,
      usual: { center: 3, low: 1, high: 5, thin: false, window: MONTH, periods: 12 },
    })
    expect(periodVerdictLine(naps, 'en', t)).toBe('within your usual 1 – 5 per month')
    expect(periodVerdictLine(naps, 'nl', tNl)).toBe('binnen je gebruikelijke bereik 1 – 5 per maand')
    expect(periodVerdictLine(naps, 'en', t, { window: true })).toBe('within your usual 1 – 5 per month for a month, last 12 months')
    const quarter = { ...naps, usual: { ...naps.usual!, window: { unit: 'quarter' as const, count: 4, from: '2025-07-01', to: '2026-06-30' } } }
    expect(periodVerdictLine(quarter, 'nl', tNl)).toBe('binnen je gebruikelijke bereik 1 – 5 per 3 maanden')
  })

  it("words a running period's per-period figure as its count so far beside the usual, with no verdict", () => {
    // The server leaves a per-period figure unjudged while its period runs.
    const naps = figure({
      metric: 'sleep_nap_count', unit: 'count', direction: 'neutral', per: 'period', value: 4.2, total: 3, standing: null,
      usual: { center: 3, low: 1, high: 5, thin: false, window: MONTH, periods: 12 },
    })
    expect(periodVerdictLine(naps, 'en', t)).toBe('so far; usual 1 – 5 a month')
    expect(periodVerdictLine(naps, 'nl', tNl)).toBe('tot nu toe; gebruikelijk 1 – 5 per maand')
    expect(periodVerdictLine(naps, 'en', t, { window: true })).toBe('so far; usual 1 – 5 a month for a month, last 12 months')
    const week = { ...naps, usual: { ...naps.usual!, window: { unit: 'week' as const, count: 12, from: '2026-05-04', to: '2026-07-26' } } }
    expect(periodVerdictLine(week, 'nl', tNl)).toBe('tot nu toe; gebruikelijk 1 – 5 per week')
    // A per-day figure the server left unjudged keeps verdictLine's own words.
    expect(periodVerdictLine({ ...naps, per: 'day' }, 'en', t)).not.toContain('so far; usual')
  })

  it("words a running period's zero-width usual as one value, not a range", () => {
    const naps = figure({
      metric: 'sleep_nap_count', unit: 'count', direction: 'neutral', per: 'period', value: 0, total: 0, standing: null,
      usual: { center: 0, low: 0, high: 0, thin: false, window: MONTH, periods: 12 },
    })
    expect(periodVerdictLine(naps, 'en', t)).toBe('so far; usual 0 a month')
    expect(periodVerdictLine(naps, 'nl', tNl)).toBe('tot nu toe; gebruikelijk 0 per maand')
    expect(periodVerdictLine(naps, 'en', t, { window: true })).toBe('so far; usual 0 a month for a month, last 12 months')
    const year = { ...naps, usual: { ...naps.usual!, window: { unit: 'year' as const, count: 1, from: '2025-01-01', to: '2025-12-31' } } }
    expect(periodVerdictLine(year, 'nl', tNl)).toBe('tot nu toe; gebruikelijk 0 per jaar')
  })

  it("judges a total by its total against the usual for a whole period's, and says the range is a period's", () => {
    // 146 km against a usual total of 146 - 152 km; the average's own verdict would be 'below'.
    const distance = figure({
      metric: 'distance', unit: 'millimeters', value: 5_000_000, total: 146_000_000, standing: 'below', judged: 'worse',
      usual: { center: 5_300_000, low: 5_200_000, high: 5_400_000, thin: false, window: MONTH, periods: 12 },
      usualTotal: { center: 149_000_000, low: 146_000_000, high: 152_000_000, thin: false, window: MONTH, periods: 12 },
      totalStanding: 'within', totalJudged: null,
    })
    expect(periodVerdictLine(distance, 'en', t)).toBe(`within your usual 146 – 152${NB}km for a month`)
    expect(periodVerdictLine(distance, 'nl', tNl)).toBe(`binnen je gebruikelijke bereik 146 – 152${NB}km voor een maand`)
    // The window phrase names the length itself.
    expect(periodVerdictLine(distance, 'en', t, { window: true })).toBe(`within your usual 146 – 152${NB}km for a month, last 12 months`)
    const year = { ...distance, usualTotal: { ...distance.usualTotal!, window: { unit: 'year' as const, count: 1, from: '2025-01-01', to: '2025-12-31' } } }
    expect(periodVerdictLine(year, 'nl', tNl)).toBe(`binnen je gebruikelijke bereik 146 – 152${NB}km voor een jaar`)
    const week = { ...distance, usualTotal: { ...distance.usualTotal!, window: { unit: 'week' as const, count: 12, from: '2026-05-04', to: '2026-07-26' } } }
    expect(periodVerdictLine(week, 'en', t)).toBe(`within your usual 146 – 152${NB}km for a week`)
    const quarter = { ...distance, usualTotal: { ...distance.usualTotal!, window: { unit: 'quarter' as const, count: 4, from: '2025-07-01', to: '2026-06-30' } } }
    expect(periodVerdictLine(quarter, 'nl', tNl)).toBe(`binnen je gebruikelijke bereik 146 – 152${NB}km voor 3 maanden`)
  })

  it("says the range is per day where a finished period's total has no usual of its own", () => {
    // usualTotal null: the total is printed beside the average's verdict and range.
    const distance = figure({
      metric: 'distance', unit: 'millimeters', value: 6_100_000, total: 183_000_000, standing: 'below', judged: 'worse',
      usual: { center: 6_100_000, low: 5_800_000, high: 6_400_000, thin: false, window: MONTH, periods: 12 },
    })
    expect(periodVerdictLine(distance, 'en', t)).toBe(`below your usual 5.8 – 6.4${NB}km per day`)
    expect(periodVerdictLine(distance, 'nl', tNl)).toBe(`onder je gebruikelijke bereik 5,8 – 6,4${NB}km per dag`)
  })

  it("words a running period's total as so far beside the usual for a whole period's", () => {
    const distance = figure({
      metric: 'distance', unit: 'millimeters', value: 5_000_000, total: 80_000_000, standing: 'within',
      usualTotal: { center: 149_000_000, low: 146_000_000, high: 152_000_000, thin: false, window: MONTH, periods: 12 },
      totalStanding: null, totalJudged: null,
    })
    expect(periodVerdictLine(distance, 'en', t)).toBe(`so far; usual 146 – 152${NB}km a month`)
    expect(periodVerdictLine(distance, 'nl', tNl)).toBe(`tot nu toe; gebruikelijk 146 – 152${NB}km per maand`)
  })

  it('judges a figure the page prints as an average by its average, whatever usual for a total it carries', () => {
    const energy = figure({
      metric: 'active_energy', unit: 'kcal', value: 500, total: 15_000, standing: 'within',
      usual: { center: 500, low: 480, high: 520, thin: false, window: MONTH, periods: 12 },
      usualTotal: { center: 15_000, low: 20_000, high: 21_000, thin: false, window: MONTH, periods: 12 },
      totalStanding: 'below', totalJudged: 'worse',
    })
    expect(asPrinted(energy)).toBe(energy)
    expect(periodVerdictLine(energy, 'en', t)).toBe(`average within your usual 480 – 520${NB}kcal for a month`)
    // A total without a usual for its total keeps its average's verdict too.
    const floors = figure({
      metric: 'floors', unit: 'count', value: 10, total: 300, standing: 'within',
      usual: { center: 10, low: 9, high: 11, thin: false, window: MONTH, periods: 12 },
    })
    expect(asPrinted(floors)).toBe(floors)
    expect(periodVerdictLine(floors, 'en', t)).toBe('within your usual 9 – 11 per day')
  })

  it('prints a reason the same with the window asked for', () => {
    expect(periodVerdictLine(figure({ reason: 'thin-usual', standing: null }), 'en', t, { window: true })).toBe('not enough history for a usual yet')
  })

  it('prints the reason, never a verdict', () => {
    expect(periodVerdictLine(figure({ reason: 'no-data', standing: null }), 'en', t)).toBeNull()
    expect(periodVerdictLine(figure({ reason: 'too-few-days', standing: null }), 'en', t)).toBe('too few days so far for a verdict')
    expect(periodVerdictLine(figure({ reason: 'too-few-days', standing: null }), 'nl', tNl)).toBe('nog te weinig dagen voor een oordeel')
    expect(periodVerdictLine(figure({ reason: 'thin-usual', standing: null }), 'en', t)).toBe('not enough history for a usual yet')
  })
})

describe('dayCountsLine', () => {
  it("counts active minutes' days as more and fewer, where sleep minutes are longer and shorter", () => {
    const f = figure({ metric: 'active_minutes', counts: { within: 24, above: 3, below: 2, unjudged: 1 } })
    expect(dayCountsLine(f, 'day', t)).toBe('24 of 30 days usual · 3 more · 2 fewer')
    expect(dayCountsLine(f, 'day', tNl)).toBe('24 van 30 dagen gebruikelijk · 3 meer · 2 minder')
  })

  it('counts a minutes figure\'s nights as longer and shorter', () => {
    const f = figure({ counts: { within: 24, above: 3, below: 2, unjudged: 1 } })
    expect(dayCountsLine(f, 'night', t)).toBe('24 of 30 nights usual · 3 longer · 2 shorter')
    expect(dayCountsLine(f, 'night', tNl)).toBe('24 van 30 nachten gebruikelijk · 3 langer · 2 korter')
  })

  it('counts a clock figure\'s nights as later and earlier', () => {
    const f = figure({ unit: 'minutes_from_local_midnight', counts: { within: 20, above: 4, below: 6, unjudged: 0 } })
    expect(dayCountsLine(f, 'night', t)).toBe('20 of 30 nights usual · 4 later · 6 earlier')
    expect(dayCountsLine(f, 'night', tNl)).toBe('20 van 30 nachten gebruikelijk · 4 later · 6 eerder')
  })

  it('counts any other figure\'s days as higher and lower', () => {
    const f = figure({ unit: 'bpm', counts: { within: 5, above: 1, below: 1, unjudged: 0 } })
    expect(dayCountsLine(f, 'day', t)).toBe('5 of 7 days usual · 1 higher · 1 lower')
    expect(dayCountsLine(f, 'day', tNl)).toBe('5 van 7 dagen gebruikelijk · 1 hoger · 1 lager')
  })

  it('counts mornings, and counts with no noun where the card says it once', () => {
    const f = figure({ unit: 'bpm', counts: { within: 25, above: 3, below: 2, unjudged: 0 } })
    expect(dayCountsLine(f, 'morning', t)).toBe('25 of 30 mornings usual · 3 higher · 2 lower')
    expect(dayCountsLine(f, 'morning', tNl)).toBe('25 van 30 ochtenden gebruikelijk · 3 hoger · 2 lager')
    expect(dayCountsLine(figure(), 'none', t)).toBe('24 of 30 usual · 3 longer · 3 shorter')
    expect(dayCountsLine(figure(), 'none', tNl)).toBe('24 van 30 gebruikelijk · 3 langer · 3 korter')
    expect(dayCountsLine(figure({ counts: { within: 1, above: 0, below: 0, unjudged: 0 } }), 'morning', tNl)).toBe('1 van 1 ochtend gebruikelijk')
  })

  it('leaves out the sides no day fell on, and says one night in the singular', () => {
    expect(dayCountsLine(figure({ counts: { within: 30, above: 0, below: 0, unjudged: 0 } }), 'night', t)).toBe('30 of 30 nights usual')
    expect(dayCountsLine(figure({ counts: { within: 1, above: 0, below: 0, unjudged: 0 } }), 'night', t)).toBe('1 of 1 night usual')
  })

  it('is null with no days, and with no day judged', () => {
    expect(dayCountsLine(figure({ counts: { within: 0, above: 0, below: 0, unjudged: 0 } }), 'night', t)).toBeNull()
    expect(dayCountsLine(figure({ counts: { within: 0, above: 0, below: 0, unjudged: 9 } }), 'day', t)).toBeNull()
  })
})

describe('emphasise', () => {
  it('sets the named values apart from the catalogue\'s words around them', () => {
    expect(emphasise(t, 'period.standout.previous', { delta: '+3', period: 'July' }, ['delta']))
      .toEqual([{ text: '+3', strong: true }, { text: ' against July', strong: false }])
    expect(emphasise(tNl, 'sleep.period.sides', { bed: '45 min later', wake: '70 min later' }, ['bed', 'wake'])).toEqual([
      { text: 'In het weekend ', strong: false }, { text: '45 min later', strong: true }, { text: ' naar bed en ', strong: false },
      { text: '70 min later', strong: true }, { text: ' wakker', strong: false },
    ])
  })

  it('leaves a value it was not asked to emphasise in the plain text', () => {
    expect(emphasise(t, 'period.standout.previous', { delta: '+3', period: 'July' }, [])).toEqual([{ text: '+3 against July', strong: false }])
  })
})

describe('standoutLines', () => {
  const previous: PeriodChange = { from: '2026-07-01', to: '2026-07-31', value: 397, delta: 23 }
  const plain = (lines: ReturnType<typeof standoutLines>) => lines.map(plainText)
  const strong = (lines: ReturnType<typeof standoutLines>) => lines.map((line) => line.filter((run) => run.strong).map((run) => run.text))

  it('names a good high with its weekday and ✦, and the change against the month before, a line each', () => {
    const o = { figure: figure(), high: { localDate: '2026-08-23', value: 501, good: true }, previous, yearEarlier: null, highWord: 'longest' as const }
    const en = standoutLines({ ...o, language: 'en', t })
    expect(plain(en)).toEqual([`longest: 8h${NB}21m on Sun, Aug 23 ✦`, `+0h${NB}23m against July`])
    expect(strong(en)).toEqual([[`8h${NB}21m`], [`+0h${NB}23m`]])
    expect(en.map((line) => line.filter((run) => run.good === true).map((run) => run.text))).toEqual([['✦'], []])
    const nl = standoutLines({ ...o, language: 'nl', t: tNl })
    expect(plain(nl)).toEqual([`je langste: 8u${NB}21m op zo 23 aug ✦`, `+0u${NB}23m tegenover juli`])
    expect(strong(nl)).toEqual([[`8u${NB}21m`], [`+0u${NB}23m`]])
  })

  it('says a change is a day\'s worth with perDay, against the month before and a year earlier', () => {
    const steps = figure({ metric: 'steps', unit: 'count', value: 8241 })
    const o = {
      figure: steps, high: null, previous: { from: '2026-08-01', to: '2026-08-31', value: 7629, delta: 612 },
      yearEarlier: { from: '2025-09-01', to: '2025-09-30', value: 7900, delta: 341 }, highWord: 'busiest' as const, perDay: true,
    }
    expect(plain(standoutLines({ ...o, language: 'en', t }))).toEqual(['+612 a day against August', '+341 a day against last year'])
    expect(plain(standoutLines({ ...o, language: 'nl', t: tNl }))).toEqual(['+612 per dag tegenover augustus', '+341 per dag tegenover vorig jaar'])
    expect(plain(standoutLines({ ...o, perDay: false, language: 'en', t }))).toEqual(['+612 against August', '+341 against last year'])
  })

  it('leaves the ✦ off a high that is not good', () => {
    const o = { figure: figure(), high: { localDate: '2026-08-23', value: 501, good: false }, previous: NO_CHANGE, yearEarlier: null, highWord: 'longest' as const }
    expect(plain(standoutLines({ ...o, language: 'en', t }))).toEqual([`longest: 8h${NB}21m on Sun, Aug 23`])
  })

  it('adds the change against the same period a year earlier as its own line', () => {
    const o = {
      figure: figure(), high: null, previous: { ...previous, delta: -10 },
      yearEarlier: { from: '2025-08-01', to: '2025-08-31', value: 410, delta: 10 }, highWord: 'longest' as const,
    }
    expect(plain(standoutLines({ ...o, language: 'en', t }))).toEqual([`-0h${NB}10m against July`, `+0h${NB}10m against last year`])
    const nl = standoutLines({ ...o, language: 'nl', t: tNl })
    expect(plain(nl)).toEqual([`-0u${NB}10m tegenover juli`, `+0u${NB}10m tegenover vorig jaar`])
    expect(strong(nl)[1]).toEqual([`+0u${NB}10m`])
  })

  it('says a year-earlier change spanning the same days as the period before only once', () => {
    const lastYear = { from: '2025-01-01', to: '2025-12-31', value: 400, delta: 5 }
    expect(plain(standoutLines({
      figure: figure(), high: null, previous: lastYear, yearEarlier: { ...lastYear }, highWord: 'longest', language: 'en', t,
    }))).toEqual([`+0h${NB}05m against 2025`])
  })

  it('names the period before by its length', () => {
    const base = { figure: figure(), high: null, yearEarlier: null, highWord: 'busiest' as const, language: 'en', t }
    expect(plain(standoutLines({ ...base, previous: { from: '2026-08-24', to: '2026-08-30', value: 400, delta: 5 } })))
      .toEqual([`+0h${NB}05m against the week before`])
    expect(plain(standoutLines({ ...base, previous: { from: '2026-04-01', to: '2026-06-30', value: 400, delta: 5 } })))
      .toEqual([`+0h${NB}05m against the 3 months before`])
    expect(plain(standoutLines({ ...base, previous: { from: '2025-01-01', to: '2025-12-31', value: 400, delta: 5 } })))
      .toEqual([`+0h${NB}05m against 2025`])
    expect(plain(standoutLines({ ...base, t: tNl, language: 'nl', previous: { from: '2026-08-24', to: '2026-08-30', value: 400, delta: 5 } })))
      .toEqual([`+0u${NB}05m tegenover de week ervoor`])
  })

  it('words a busiest high and a non-duration difference', () => {
    const steps = figure({ metric: 'steps', unit: 'count' })
    expect(plain(standoutLines({
      figure: steps, high: { localDate: '2026-08-02', value: 15000, good: true },
      previous: { from: '2026-07-01', to: '2026-07-31', value: 8000, delta: 450 }, yearEarlier: null,
      highWord: 'busiest', language: 'en', t,
    }))).toEqual(['busiest: 15,000 on Sun, Aug 2 ✦', '+450 against July'])
  })

  it('words a short span\'s change in minutes', () => {
    const active = figure({ metric: 'active_minutes', per: 'week' })
    expect(plain(standoutLines({
      figure: active, high: null, previous: { from: '2026-07-01', to: '2026-07-31', value: 150, delta: -12 }, yearEarlier: null,
      highWord: 'busiest', language: 'en', t,
    }))).toEqual([`-12${NB}min against July`])
  })

  it('is empty when nothing stood out', () => {
    expect(standoutLines({
      figure: figure(), high: null, previous: NO_CHANGE, yearEarlier: { ...NO_CHANGE }, highWord: 'longest', language: 'en', t,
    })).toEqual([])
  })
})

describe('periodDeviationLine', () => {
  it('words skin temperature as a deviation of the average, naming the period but no window', () => {
    const skin = figure({ metric: 'sleep_temperature', unit: 'celsius', precision: 1, value: 33.8,
      usual: { center: 33.7, low: 33.5, high: 34.0, thin: false, window: MONTH, periods: 12 } })
    expect(periodDeviationLine(skin, 'en', t)).toEqual({ value: `+0.1${NB}°C`, verdict: `average within your usual -0.2 – +0.3${NB}°C for a month` })
    expect(periodDeviationLine({ ...skin, value: 34.3, standing: 'above' }, 'nl', tNl))
      .toEqual({ value: `+0,6${NB}°C`, verdict: `gemiddeld boven je gebruikelijke bereik -0,2 – +0,3${NB}°C voor een maand` })
  })
})

describe('periodStripOf', () => {
  const band = { center: 420, low: 400, high: 440, thin: false }

  it('draws the daily points, in stripOf\'s shape', () => {
    const f = figure({ daily: [
      point('2026-08-01', 410, { band, standing: 'within' }),
      point('2026-08-02', null),
      point('2026-08-03', 380, { band: { ...band, thin: true }, standing: 'below', judged: 'worse' }),
    ] })
    expect(periodStripOf(f, 'en')).toEqual({
      values: [410, null, 380],
      labels: ['2026-08-01', '2026-08-02', '2026-08-03'],
      bands: [{ low: 400, high: 440 }, null, null],
      pointStandings: ['within', null, 'below'],
      pointJudged: [null, null, 'worse'],
      weekly: false,
    })
  })

  it('draws the weekly points over the daily ones when there are both', () => {
    const f = figure({
      daily: [point('2026-08-01', 1), point('2026-08-02', 2)],
      weekly: [point('2026-07-27', 400, { to: '2026-08-02' }), point('2026-08-03', 420, { to: '2026-08-09' })],
    })
    expect(periodStripOf(f, 'en')).toEqual({
      values: [400, 420], labels: ['2026-07-27', '2026-08-03'], bands: undefined,
      names: { column: 'week', words: ['Jul 27\u2009–\u2009Aug 2, 2026', 'Aug 3\u2009–\u20099, 2026'] },
      pointStandings: [null, null], pointJudged: [null, null], weekly: true,
    })
  })

  it('is null below two points with a value', () => {
    expect(periodStripOf(figure({ daily: [point('2026-08-01', 410), point('2026-08-02', null)] }), 'en')).toBeNull()
    expect(periodStripOf(figure({ daily: [] }), 'en')).toBeNull()
  })
})

describe('periodValueLine', () => {
  it('prints a total with its per-day average under it', () => {
    const f = figure({ metric: 'distance', unit: 'meters', precision: 0, value: 5200, total: 156000 })
    expect(periodValueLine(f, 'en', t)).toEqual({ value: `156.00${NB}km`, under: `5.20${NB}km per day on average` })
    expect(periodValueLine(f, 'nl', tNl)).toEqual({ value: `156,00${NB}km`, under: `5,20${NB}km per dag gemiddeld` })
  })

  it('prints the sleep hero\'s average, not the total the server also sends', () => {
    expect(periodValueLine(figure({ value: 420, total: 12600 }), 'en', t)).toEqual({ value: `7h${NB}00m`, under: null })
  })

  it("prints a running period's per-period figure as its count so far, with nothing under it", () => {
    // Three naps so far, a pace of 4.2 over the period: unjudged while it runs, and the value printed is the three.
    const naps = figure({ metric: 'sleep_nap_count', unit: 'count', direction: 'neutral', per: 'period', value: 4.2, total: 3, standing: null })
    expect(periodValueLine(naps, 'en', t)).toEqual({ value: '3', under: null })
  })

  it("prints a finished period's per-period figure as the total it was judged on", () => {
    const naps = figure({ metric: 'sleep_nap_count', unit: 'count', direction: 'neutral', per: 'period', value: 4, total: 4, standing: 'within' })
    expect(periodValueLine(naps, 'en', t)).toEqual({ value: '4', under: null })
    expect(periodVerdictLine({ ...naps, usual: { center: 3, low: 1, high: 5, thin: false, window: MONTH, periods: 12 } }, 'en', t))
      .toBe('within your usual 1 – 5 per month')
  })

  it('prints the value alone for a figure with no total', () => {
    expect(periodValueLine(figure(), 'en', t)).toEqual({ value: `7h${NB}00m`, under: null })
  })
})
