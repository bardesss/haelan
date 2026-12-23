import { describe, it, expect } from 'vitest'
import { initI18n } from '../src/i18n/index.js'
import type { BodyFigure, ChangeUsual, PeriodHeader, PeriodRange, PeriodWindow, WeightPeriodData } from '../src/data/periodTypes.js'
import type { Translate } from '../src/format.js'
import { plainText, windowPhrase } from '../src/pages/detail/periodText.js'
import type { Emphasised } from '../src/pages/detail/periodText.js'
import { changeWords, kg, lastLine, usualWords, yearAgoLine } from '../src/pages/weight/weightText.js'
import { weightPeriod } from './fixtures/weightPeriod.js'

const translate = { en: initI18n('en').t as unknown as Translate, nl: initI18n('nl').t as unknown as Translate }
const NB = '\u00a0'
const words = (line: Emphasised | null) => line === null ? null : plainText(line)
/** What a reader sees: the no-break spaces are asserted once, on their own. */
const seen = (text: string | null) => text === null ? null : text.replaceAll(NB, ' ')

const MONTH = weightPeriod()
const RUNNING = MONTH.period
const HEADERS: Record<PeriodRange, PeriodHeader> = {
  week: { ...RUNNING, range: 'week', from: '2026-12-21', to: '2026-12-27', periodDays: 7, daysSoFar: 3 },
  month: RUNNING,
  '3months': { ...RUNNING, range: '3months', from: '2026-10-01', to: '2026-12-31', periodDays: 92, daysSoFar: 84 },
  year: { ...RUNNING, range: 'year', from: '2026-01-01', to: '2026-12-31', periodDays: 365, daysSoFar: 357 },
}
const over = (header: PeriodHeader): PeriodHeader => ({ ...header, partial: false, daysSoFar: header.periodDays })
const WINDOWS: Record<Exclude<PeriodRange, 'year'>, PeriodWindow> = {
  week: { unit: 'week', count: 12, from: '2026-09-28', to: '2026-12-20' },
  month: MONTH.usual!.window,
  '3months': { unit: 'quarter', count: 4, from: '2025-10-01', to: '2026-09-30' },
}
const weight = (overrides: Partial<BodyFigure> = {}): BodyFigure => ({ ...MONTH.weight!, ...overrides })
const usual = (overrides: Partial<ChangeUsual> = {}): ChangeUsual => ({ ...MONTH.usual!, ...overrides })

describe('kg', () => {
  it.each([[84700, 'en', '84.7'], [84700, 'nl', '84,7'], [80000, 'en', '80.0'], [0, 'nl', '0,0']])(
    'prints %i grams in %s with one decimal and a no-break space', (grams, language, printed) => {
      expect(kg(grams, language)).toBe(`${printed}${NB}kg`)
    })
})

const SINCE = '2026-03-12'
const CHANGES: [string, Partial<BodyFigure>, PeriodHeader, string, string][] = [
  ['running, down, week', { change: -800 }, HEADERS.week,
    'Going down: 0.8 kg so far this week', 'Gaat omlaag: tot nu toe 0,8 kg deze week'],
  ['running, down, month', { change: -800 }, HEADERS.month,
    'Going down: 0.8 kg so far this month', 'Gaat omlaag: tot nu toe 0,8 kg deze maand'],
  ['running, down, 3 months', { change: -800 }, HEADERS['3months'],
    'Going down: 0.8 kg so far these 3 months', 'Gaat omlaag: tot nu toe 0,8 kg deze 3 maanden'],
  ['running, up, year', { change: 800, direction: 'up' }, HEADERS.year,
    'Going up: 0.8 kg so far this year', 'Gaat omhoog: tot nu toe 0,8 kg dit jaar'],
  ['finished, up, week', { change: 400, direction: 'up' }, over(HEADERS.week),
    'Going up: 0.4 kg this week', 'Gaat omhoog: 0,4 kg deze week'],
  ['finished, up, month', { change: 400, direction: 'up' }, over(HEADERS.month),
    'Going up: 0.4 kg this month', 'Gaat omhoog: 0,4 kg deze maand'],
  ['finished, down, 3 months', { change: -400 }, over(HEADERS['3months']),
    'Going down: 0.4 kg these 3 months', 'Gaat omlaag: 0,4 kg deze 3 maanden'],
  ['finished, down, year', { change: -1200 }, over(HEADERS.year),
    'Going down: 1.2 kg this year', 'Gaat omlaag: 1,2 kg dit jaar'],
  ['steady, up', { change: 100, direction: 'steady' }, HEADERS.month,
    'Steady this month: 0.1 kg up', 'Stabiel deze maand: 0,1 kg omhoog'],
  ['steady, well above zero', { change: -400, direction: 'steady' }, over(HEADERS.week),
    'Steady this week: 0.4 kg down', 'Stabiel deze week: 0,4 kg omlaag'],
  ['steady, 0.0', { change: 0, direction: 'steady' }, HEADERS.month,
    'Steady this month', 'Stabiel deze maand'],
  ['since, down', { change: -800, since: SINCE }, HEADERS.year,
    'Going down: 0.8 kg since March 12', 'Gaat omlaag: 0,8 kg sinds 12 maart'],
  ['since, up, an earlier year', { change: 800, direction: 'up', since: '2025-03-12' }, over(HEADERS.year),
    'Going up: 0.8 kg since March 12, 2025', 'Gaat omhoog: 0,8 kg sinds 12 maart 2025'],
  ['stale while running, measured only up to its date', { change: -800, stale: true, lastDate: SINCE }, HEADERS.year,
    'Going down: 0.8 kg this year', 'Gaat omlaag: 0,8 kg dit jaar'],
  ['stale, since', { change: 800, direction: 'up', since: '2026-02-01', stale: true, lastDate: SINCE }, HEADERS.year,
    'Going up: 0.8 kg since February 1', 'Gaat omhoog: 0,8 kg sinds 1 februari'],
  ['since, steady', { change: 100, direction: 'steady', since: SINCE }, HEADERS.year,
    'Steady since March 12: 0.1 kg up', 'Stabiel sinds 12 maart: 0,1 kg omhoog'],
  ['since, steady, 0.0', { change: 0, direction: 'steady', since: SINCE }, HEADERS.year,
    'Steady since March 12', 'Stabiel sinds 12 maart'],
  ['few readings', { change: null, direction: null, reason: 'few-readings' }, HEADERS.month,
    'Too few weigh-ins this month for a direction', 'Te weinig wegingen deze maand voor een richting'],
  ['few readings, since', { change: null, direction: null, reason: 'few-readings', since: SINCE }, HEADERS.year,
    'Too few weigh-ins since March 12 for a direction', 'Te weinig wegingen sinds 12 maart voor een richting'],
  ['few surprises', { change: -800, direction: null, reason: 'few-surprises' }, HEADERS.month,
    '0.8 kg down. Too few weigh-ins yet to say whether this is a real change',
    '0,8 kg omlaag. Nog te weinig wegingen om te zeggen of dit een echte verandering is'],
  ['few surprises, since', { change: 300, direction: null, reason: 'few-surprises', since: SINCE }, HEADERS.year,
    '0.3 kg up since March 12. Too few weigh-ins yet to say whether this is a real change',
    '0,3 kg omhoog sinds 12 maart. Nog te weinig wegingen om te zeggen of dit een echte verandering is'],
  ['few surprises, 0.0', { change: 0, direction: null, reason: 'few-surprises' }, HEADERS.month,
    'Too few weigh-ins yet to say whether anything is changing',
    'Nog te weinig wegingen om te zeggen of er iets verandert'],
]

describe('the change in words', () => {
  it.each(CHANGES)('%s', (_state, overrides, period, en, nl) => {
    expect(seen(changeWords(weight(overrides), period, 'en', translate.en))).toBe(en)
    expect(seen(changeWords(weight(overrides), period, 'nl', translate.nl))).toBe(nl)
  })
})

const FAT = MONTH.parts[0]!
const MASS = MONTH.parts[1]!
const PARTS: [string, BodyFigure, PeriodHeader, string, string][] = [
  ['down in points, without "so far"', FAT, HEADERS.month,
    'going down: 1.4 percentage points this month', 'gaat omlaag: 1,4 procentpunt deze maand'],
  ['up in kg', { ...MASS, change: 400, direction: 'up' }, HEADERS.week,
    'going up: 0.4 kg this week', 'gaat omhoog: 0,4 kg deze week'],
  ['steady', { ...FAT, change: 0.1, direction: 'steady' }, HEADERS['3months'],
    'steady these 3 months: 0.1 percentage points up', 'stabiel deze 3 maanden: 0,1 procentpunt omhoog'],
  ['steady, 0.0', { ...MASS, change: 0, direction: 'steady' }, HEADERS.year, 'steady this year', 'stabiel dit jaar'],
  ['since', { ...MASS, change: -400, since: SINCE }, HEADERS.year,
    'going down: 0.4 kg since March 12', 'gaat omlaag: 0,4 kg sinds 12 maart'],
  ['few readings', { ...FAT, change: null, direction: null, reason: 'few-readings' }, HEADERS.month,
    'too few readings this month for a direction', 'te weinig metingen deze maand voor een richting'],
  ['few surprises', { ...FAT, change: -0.4, direction: null, reason: 'few-surprises' }, HEADERS.month,
    '0.4 percentage points down this month, too few readings yet to say whether this is a real change',
    '0,4 procentpunt omlaag deze maand, nog te weinig metingen om te zeggen of dit een echte verandering is'],
  ['few surprises, 0.0', { ...FAT, change: 0, direction: null, reason: 'few-surprises' }, HEADERS.month,
    'too few readings yet to say whether anything is changing', 'nog te weinig metingen om te zeggen of er iets verandert'],
]

describe('a part\'s change in words', () => {
  it.each(PARTS)('%s', (_state, figure, period, en, nl) => {
    expect(seen(changeWords(figure, period, 'en', translate.en))).toBe(en)
    expect(seen(changeWords(figure, period, 'nl', translate.nl))).toBe(nl)
  })
})

const STEADY = weight({ change: 100, direction: 'steady' })
const USUALS: [string, Partial<WeightPeriodData>, string | null, string | null][] = [
  ['more, running, week', { period: HEADERS.week, usual: usual({ window: WINDOWS.week }) },
    'more than your usual by day 3 of a week, 0.2 kg down to 0.3 kg up, last 12 weeks',
    'meer dan gebruikelijk voor jou op dag 3 van een week, 0,2 kg omlaag tot 0,3 kg omhoog, afgelopen 12 weken'],
  ['more, running, month', {},
    'more than your usual by day 23 of a month, 0.2 kg down to 0.3 kg up, last 12 months',
    'meer dan gebruikelijk voor jou op dag 23 van een maand, 0,2 kg omlaag tot 0,3 kg omhoog, afgelopen 12 maanden'],
  ['more, running, 3 months', { period: HEADERS['3months'], usual: usual({ window: WINDOWS['3months'] }) },
    'more than your usual by day 84 of 3 months, 0.2 kg down to 0.3 kg up, last 4 periods of 3 months',
    'meer dan gebruikelijk voor jou op dag 84 van 3 maanden, 0,2 kg omlaag tot 0,3 kg omhoog, afgelopen 4 periodes van 3 maanden'],
  ['more, finished, month', { period: over(HEADERS.month) },
    'more than your usual month, 0.2 kg down to 0.3 kg up, last 12 months',
    'meer dan gebruikelijk voor jou in een maand, 0,2 kg omlaag tot 0,3 kg omhoog, afgelopen 12 maanden'],
  ['within, running', { usual: usual({ standing: 'within', low: -900 }) },
    'within your usual by day 23 of a month, 0.9 kg down to 0.3 kg up, last 12 months',
    'binnen je gebruikelijke bereik op dag 23 van een maand, 0,9 kg omlaag tot 0,3 kg omhoog, afgelopen 12 maanden'],
  ['within, finished, week', { period: over(HEADERS.week), usual: usual({ standing: 'within', low: -900, window: WINDOWS.week }) },
    'within your usual week, 0.9 kg down to 0.3 kg up, last 12 weeks',
    'binnen je gebruikelijke bereik in een week, 0,9 kg omlaag tot 0,3 kg omhoog, afgelopen 12 weken'],
  ['less, both edges down', { usual: usual({ standing: 'less', low: -1500, high: -1000 }) },
    'less than your usual by day 23 of a month, 1.0 to 1.5 kg down, last 12 months',
    'minder dan gebruikelijk voor jou op dag 23 van een maand, 1,0 tot 1,5 kg omlaag, afgelopen 12 maanden'],
  ['other, both edges up, finished, 3 months',
    { period: over(HEADERS['3months']), usual: usual({ standing: 'other', low: 200, high: 500, window: WINDOWS['3months'] }) },
    'the other way from your usual 3 months, 0.2 to 0.5 kg up, last 4 periods of 3 months',
    'andersom dan gebruikelijk voor jou in 3 maanden, 0,2 tot 0,5 kg omhoog, afgelopen 4 periodes van 3 maanden'],
  ['other, an edge at 0.0 below', { usual: usual({ standing: 'other', low: 0, high: 300 }) },
    'the other way from your usual by day 23 of a month, 0.0 kg to 0.3 kg up, last 12 months',
    'andersom dan gebruikelijk voor jou op dag 23 van een maand, 0,0 kg tot 0,3 kg omhoog, afgelopen 12 maanden'],
  ['more, an edge at 0.0 above', { usual: usual({ low: -200, high: 0 }) },
    'more than your usual by day 23 of a month, 0.2 kg down to 0.0 kg, last 12 months',
    'meer dan gebruikelijk voor jou op dag 23 van een maand, 0,2 kg omlaag tot 0,0 kg, afgelopen 12 maanden'],
  ['more, both edges at 0.0, as one value', { usual: usual({ low: 0, high: 0 }) },
    'more than your usual by day 23 of a month, 0.0 kg, last 12 months',
    'meer dan gebruikelijk voor jou op dag 23 van een maand, 0,0 kg, afgelopen 12 maanden'],
  ['steady, running', { weight: STEADY, usual: usual({ standing: null }) },
    'your usual by day 23 of a month: 0.2 kg down to 0.3 kg up',
    'gebruikelijk voor jou op dag 23 van een maand: 0,2 kg omlaag tot 0,3 kg omhoog'],
  ['steady, finished, week', { weight: STEADY, period: over(HEADERS.week), usual: usual({ standing: null, window: WINDOWS.week }) },
    'your usual week: 0.2 kg down to 0.3 kg up', 'een gebruikelijke week voor jou: 0,2 kg omlaag tot 0,3 kg omhoog'],
  ['steady, finished, month', { weight: STEADY, period: over(HEADERS.month), usual: usual({ standing: null }) },
    'your usual month: 0.2 kg down to 0.3 kg up', 'een gebruikelijke maand voor jou: 0,2 kg omlaag tot 0,3 kg omhoog'],
  ['steady, finished, 3 months',
    { weight: STEADY, period: over(HEADERS['3months']), usual: usual({ standing: null, window: WINDOWS['3months'] }) },
    'your usual 3 months: 0.2 kg down to 0.3 kg up', 'gebruikelijk voor jou in 3 maanden: 0,2 kg omlaag tot 0,3 kg omhoog'],
  ['few surprises, with a usual', { weight: weight({ direction: null, reason: 'few-surprises' }), usual: usual({ standing: null }) },
    'your usual by day 23 of a month: 0.2 kg down to 0.3 kg up',
    'gebruikelijk voor jou op dag 23 van een maand: 0,2 kg omlaag tot 0,3 kg omhoog'],
  ['thin, running', { period: { ...RUNNING, daysSoFar: 3 }, usual: null, usualReason: 'thin' },
    'no usual yet by day 3 of a month', 'nog geen gebruikelijke waarde op dag 3 van een maand'],
  ['thin, finished, week', { period: over(HEADERS.week), usual: null, usualReason: 'thin' },
    'no usual yet for a week', 'nog geen gebruikelijke waarde voor een week'],
  ['thin, finished, month', { period: over(HEADERS.month), usual: null, usualReason: 'thin' },
    'no usual yet for a month', 'nog geen gebruikelijke waarde voor een maand'],
  ['thin, finished, 3 months', { period: over(HEADERS['3months']), usual: null, usualReason: 'thin' },
    'no usual yet for 3 months', 'nog geen gebruikelijke waarde voor 3 maanden'],
  ['partial', { weight: weight({ since: SINCE }), usual: null, usualReason: 'partial' }, null, null],
  ['few readings, whatever the usual says',
    { weight: weight({ change: null, direction: null, reason: 'few-readings' }), usual: usual({ standing: null }) }, null, null],
  ['few readings with a thin usual',
    { weight: weight({ change: null, direction: null, reason: 'few-readings' }), usual: null, usualReason: 'thin' }, null, null],
  ['no weight', { weight: null, usual: null, usualReason: null }, null, null],
  ['year, running', { period: HEADERS.year, usual: null, usualReason: 'year', yearAgo: { line: null, change: -1200, points: [] } },
    'last year: 1.2 kg down over the same days', 'vorig jaar: 1,2 kg omlaag over dezelfde dagen'],
  ['year, finished', { period: over(HEADERS.year), usual: null, usualReason: 'year', yearAgo: { line: null, change: 300, points: [] } },
    'last year: 0.3 kg up', 'vorig jaar: 0,3 kg omhoog'],
  ['year, 0.0', { period: HEADERS.year, usual: null, usualReason: 'year', yearAgo: { line: null, change: 0, points: [] } },
    'last year: no change over the same days', 'vorig jaar: geen verandering over dezelfde dagen'],
  ['year without last year\'s change', { period: HEADERS.year, usual: null, usualReason: 'year', yearAgo: { line: null, change: null, points: [] } },
    null, null],
  ['year, the change starting after a gap',
    { weight: weight({ since: SINCE }), period: HEADERS.year, usual: null, usualReason: 'year', yearAgo: { line: null, change: -1200, points: [] } },
    null, null],
]

describe('the usual in words', () => {
  it.each(USUALS)('%s', (_state, overrides, en, nl) => {
    expect(seen(usualWords(weightPeriod(overrides), 'en', translate.en))).toBe(en)
    expect(seen(usualWords(weightPeriod(overrides), 'nl', translate.nl))).toBe(nl)
  })

  it.each(Object.values(WINDOWS))('names the window as every other page does: $unit', (window) => {
    for (const t of [translate.en, translate.nl]) {
      expect(windowPhrase(window, t).endsWith(`, ${t(`weight.period.usual.window.${window.unit}`, { count: window.count })}`)).toBe(true)
    }
  })
})

describe('the last weigh-in and a year ago', () => {
  it.each([
    ['this year', { localDate: '2026-12-23', value: 80800 }, 'Last weigh-in: 80.8 kg on Wed, Dec 23', 'Laatste weging: 80,8 kg op wo 23 dec'],
    ['an earlier year', { localDate: '2025-12-23', value: 80800 }, 'Last weigh-in: 80.8 kg on Tue, Dec 23, 2025', 'Laatste weging: 80,8 kg op di 23 dec 2025'],
    ['never', null, null, null],
  ])('the last one: %s', (_state, last, en, nl) => {
    expect(seen(words(lastLine(weightPeriod({ last }), 'en', translate.en)))).toBe(en)
    expect(seen(words(lastLine(weightPeriod({ last }), 'nl', translate.nl)))).toBe(nl)
  })

  it.each([
    ['lower', 84900, '0.2 kg lower than a year ago', '0,2 kg lager dan een jaar geleden'],
    ['higher', 84200, '0.5 kg higher than a year ago', '0,5 kg hoger dan een jaar geleden'],
    ['the same', 84700, 'the same as a year ago', 'hetzelfde als een jaar geleden'],
    ['no line then', null, null, null],
  ])('a year ago: %s', (_state, line, en, nl) => {
    const data = weightPeriod({ yearAgo: { line, change: null, points: [] } })
    expect(seen(words(yearAgoLine(data, 'en', translate.en)))).toBe(en)
    expect(seen(words(yearAgoLine(data, 'nl', translate.nl)))).toBe(nl)
  })
})
