import { describe, expect, it } from 'vitest'
import { initI18n } from '../src/i18n/index.js'
import type { Translate } from '../src/format.js'
import {
  agoText, amountText, beatenText, extraLine, gainText, heroGain, monthOf, perDayText, periodText, yearBestText, recordKey, recordRateText, recordTitle, recordTypeText, recordValueText,
} from '../src/pages/records/recordsText.js'
import type { ComparedRecord, TextContext } from '../src/pages/records/recordsText.js'
import { plainText } from '../src/pages/detail/periodText.js'
import { dayRecord, periodTotal, TODAY, WEEK, workoutRecord } from './fixtures/allTime.js'

const context = (language: 'en' | 'nl', today = TODAY): TextContext => ({ t: initI18n(language).t as unknown as Translate, language, today })
const en = context('en')
const nl = context('nl')
/** As it reads, with its no-break spaces made plain. */
const said = (text: string) => text.replaceAll('\u00a0', ' ')
const day = (...args: Parameters<typeof dayRecord>): ComparedRecord => ({ of: 'day', record: dayRecord(...args) })
const workout = (...args: Parameters<typeof workoutRecord>): ComparedRecord => ({ of: 'session', record: workoutRecord(...args) })
const marks = (...pairs: [string, number][]) => pairs.map(([localDate, value]) => ({ localDate, value }))

describe('the words of a record', () => {
  it.each<[string, ComparedRecord, string, string]>([
    ['longest', workout('run', 'longest', marks(['2026-05-21', 3_200_000], ['2026-08-31', 3_231_000])), '31 s longer than in May', '31 s langer dan in mei'],
    ['furthest', workout('run', 'furthest', marks(['2025-12-19', 9_300], ['2026-05-21', 10_400])), '1.1 km further than in Dec 2025', '1,1 km verder dan in dec 2025'],
    ['a swim', workout('swim', 'furthest', marks(['2025-09-19', 800], ['2026-04-30', 2_000])), '1,200 m further than in Sep 2025', '1.200 m verder dan in sep 2025'],
    ['most climb', workout('run', 'most-climb', marks(['2025-10-05', 79], ['2026-08-25', 309])), '230 m more than in Oct 2025', '230 m meer dan in okt 2025'],
    ['fastest', workout('run', 'fastest-1k', marks(['2025-09-14', 298], ['2025-12-25', 291])), '7 s faster than in Sep 2025', '7 s sneller dan in sep 2025'],
    ['steps', day('steps', marks(['2025-12-01', 15_623], ['2026-01-09', 15_674])), '51 steps more than in Dec 2025', '51 stappen meer dan in dec 2025'],
    ['one step', day('steps', marks(['2025-12-01', 15_673], ['2026-01-09', 15_674])), '1 step more than in Dec 2025', '1 stap meer dan in dec 2025'],
    ['a day\'s distance', day('distance', marks(['2025-12-01', 11_979_000], ['2026-08-13', 12_100_000])), '121 m more than in Dec 2025', '121 m meer dan in dec 2025'],
    ['a floor', day('floors', marks(['2025-10-01', 20], ['2026-01-08', 21])), '1 more than in Oct 2025', '1 meer dan in okt 2025'],
    ['energy', day('active_energy', marks(['2026-04-01', 1_065], ['2026-06-14', 1_078])), '13 kcal more than in Apr', '13 kcal meer dan in apr'],
  ])('words a gain per kind of record: %s', (_, of, english, dutch) => {
    expect(said(gainText(of, en))).toBe(english)
    expect(said(gainText(of, nl))).toBe(dutch)
  })

  it('says whole minutes for a longer workout and a stopwatch for a faster one, from a minute up', () => {
    const longest = workout('run', 'longest', marks(['2026-01-01', 0], ['2026-05-01', 1]))
    const fastest = workout('run', 'fastest-5k', marks(['2026-01-01', 2], ['2026-05-01', 1]))
    expect([59_000, 60_000, 300_000].map((ms) => said(amountText(longest, ms, en)))).toEqual(['59 s', '1 min', '5 min'])
    expect([59, 60, 65].map((seconds) => said(amountText(fastest, seconds, nl)))).toEqual(['59 s', '1:00', '1:05'])
  })

  it('names the year only when it is not the present one', () => {
    expect([monthOf('2026-05-01', en), monthOf('2025-12-31', en)].map(said)).toEqual(['May', 'Dec 2025'])
    expect([monthOf('2026-05-01', nl), monthOf('2025-12-31', nl)].map(said)).toEqual(['mei', 'dec 2025'])
    expect(monthOf('2025-12-31', context('en', '2025-12-31'))).toBe('Dec')
  })

  it('names the day when both fall in one month', () => {
    const of = workout('run', 'longest', marks(['2026-05-03', 3_200_000], ['2026-05-21', 3_231_000]))
    expect(said(gainText(of, en))).toBe('31 s longer than on May 3')
    expect(said(gainText(of, nl))).toBe('31 s langer dan op 3 mei')
  })

  it('says "not beaten yet" without a best before', () => {
    const of = workout('run', 'fastest-10k', marks(['2026-05-21', 3_128]))
    expect([gainText(of, en), gainText(of, nl)]).toEqual(['not beaten yet', 'nog niet verbeterd'])
    expect(heroGain(of, en)).toBeNull()
    expect(beatenText(of, en)).toBeNull()
  })

  it('sets the gain bold in the newest record, and dates what it beat', () => {
    const of = workout('run', 'most-climb', marks(['2025-09-14', 44], ['2025-10-05', 79], ['2026-08-25', 309]))
    const line = heroGain(of, en)!
    expect(said(plainText(line))).toBe('230 m more than your best before it, on Oct 5, 2025')
    expect(line.filter((run) => run.strong).map((run) => said(run.text))).toEqual(['230 m more'])
    expect(said(plainText(heroGain(of, nl)!))).toBe('230 m meer dan je vorige beste, op 5 okt 2025')
  })

  it('counts how often a record was beaten, since the first one', () => {
    const twice = workout('run', 'most-climb', marks(['2025-09-14', 44], ['2025-10-05', 79], ['2026-08-25', 309]))
    const once = workout('run', 'most-climb', marks(['2026-03-14', 44], ['2026-08-25', 309]))
    expect([beatenText(twice, en), beatenText(once, en)].map((text) => said(text!))).toEqual(['Beaten 2 times since September 2025', 'Beaten once since March'])
    expect([beatenText(twice, nl), beatenText(once, nl)].map((text) => said(text!))).toEqual(['2 keer verbeterd sinds september 2025', '1 keer verbeterd sinds maart'])
  })

  it('says how long ago in days, then months, then years', () => {
    expect(['2026-09-05', '2026-08-25', '2026-08-07', '2026-08-06', '2026-02-20', '2025-09-07', '2025-09-06', '2023-10-01'].map((date) => said(agoText(date, en))))
      .toEqual(['yesterday', '12 days ago', '30 days ago', '1 month ago', '6 months ago', '11 months ago', '1 year ago', '2 years ago'])
    expect(agoText('2026-08-25', nl)).toBe('12 dagen geleden')
    // Counted, not named by the calendar: October is not the month before December.
    expect(agoText('2026-10-20', { ...nl, today: '2026-12-01' })).toBe('1 maand geleden')
  })

  it('says "today" for a record dated tomorrow', () => {
    expect([agoText(TODAY, en), agoText('2026-09-07', en), agoText('2026-09-07', nl)]).toEqual(['today', 'today', 'vandaag'])
  })

  it('gives a pace to a run, a speed to a ride and nothing to a kilometre', () => {
    const rate = (category: 'run' | 'ride', kind: 'fastest-1k' | 'fastest-mile' | 'fastest-20k' | 'longest', value: number, c = en) =>
      recordRateText(workoutRecord(category, kind, marks(['2026-05-01', value])), c)
    expect(said(rate('run', 'fastest-mile', 493)!)).toBe('5:06 /km')
    expect(said(rate('ride', 'fastest-20k', 2_400)!)).toBe('30.0 km/h')
    expect(said(rate('ride', 'fastest-20k', 2_400, nl)!)).toBe('30,0 km/u')
    expect([rate('run', 'fastest-1k', 291), rate('run', 'longest', 3_600_000)]).toEqual([null, null])
  })

  it('names the type only where it says more than the sport', () => {
    const type = (exerciseType: string | null) => recordTypeText(workoutRecord('run', 'longest', marks(['2026-05-01', 1]), { exerciseType }), nl)
    expect([type('TRAIL_RUN'), type('RUNNING'), type(null), type('EXERCISE_TYPE_UNSPECIFIED')]).toEqual(['Trailrun', null, null, null])
  })

  it('titles a record with its sport, and a day as a best day', () => {
    const climb = workout('run', 'most-climb', marks(['2026-05-01', 1]))
    const steps = day('steps', marks(['2026-05-01', 1]))
    expect([recordTitle(climb, en), recordTitle(climb, nl)]).toEqual(['Most climb, running', 'Meeste klim, hardlopen'])
    expect([recordTitle(steps, en), recordTitle(steps, nl)]).toEqual(['Steps, best day', 'Stappen, beste dag'])
    expect([recordKey(climb), recordKey(steps)]).toEqual(['run:most-climb', 'day:steps'])
  })

  it('says almost, else the best this year, else nothing', () => {
    const record = marks(['2025-12-19', 1_547])
    const almost = { localDate: '2026-05-21', value: 1_559, sessionId: 'a' }
    const yearBest = { localDate: '2026-07-02', value: 1_560, sessionId: 'b' }
    const both = workout('run', 'fastest-5k', record, { almost, yearBest })
    expect([extraLine(both, en), extraLine(both, nl)].map((line) => said(line!))).toEqual(['Almost on May 21: 12 s off', 'Bijna op 21 mei: 12 s verschil'])
    expect(said(yearBestText(both, en)!)).toBe('Best this year: 26:00, Jul 2')
    const year = workout('run', 'fastest-5k', record, { yearBest })
    expect([extraLine(year, en), extraLine(year, nl)].map((line) => said(line!))).toEqual(['Best this year: 26:00, Jul 2', 'Beste dit jaar: 26:00, 2 jul'])
    const none = workout('run', 'fastest-5k', record)
    expect([extraLine(none, en), yearBestText(none, en), extraLine({ of: 'period', record: WEEK }, en)]).toEqual([null, null, null])
  })

  it('says a near miss of last year with its year, in the unit of its record', () => {
    const steps = day('steps', marks(['2025-11-01', 15_674]), { almost: { localDate: '2025-12-21', value: 15_623 } })
    expect(said(extraLine(steps, en)!)).toBe('Almost on Dec 21, 2025: 51 steps off')
    expect(said(extraLine(steps, nl)!)).toBe('Bijna op 21 dec 2025: 51 stappen verschil')
    const distance = day('distance', marks(['2026-01-01', 12_100_000]), { almost: { localDate: '2026-08-13', value: 12_000_000 } })
    expect(said(extraLine(distance, en)!)).toBe('Almost on Aug 13: 100 m off')
  })

  it('names a week by its days and a month by its name, with what it comes to a day', () => {
    const month = periodTotal('distance', 'month', [{ from: '2025-08-01', to: '2025-08-31', value: 211_000_000, days: 31 }], { perDay: 6_806_000 })
    expect([recordKey({ of: 'period', record: WEEK }), recordKey({ of: 'period', record: month })]).toEqual(['week:steps', 'month:distance'])
    expect([en, nl].map((c) => recordTitle({ of: 'period', record: WEEK }, c))).toEqual(['Steps, best week', 'Stappen, beste week'])
    expect([en, nl].map((c) => recordTitle({ of: 'period', record: month }, c))).toEqual(['Distance, best month', 'Afstand, beste maand'])
    expect(said(recordValueText({ of: 'period', record: WEEK }, WEEK.value, en))).toBe('62,300 steps')
    expect(said(recordValueText({ of: 'period', record: month }, month.value, nl))).toBe('211 km')
    expect([en, nl].map((c) => said(periodText('week', WEEK, c)).replaceAll('\u2009', ' '))).toEqual(['Aug 31 – Sep 6, 2026', '31 aug – 6 sep 2026'])
    expect([en, nl].map((c) => said(periodText('month', month, c)))).toEqual(['August 2025', 'augustus 2025'])
    expect([en, nl].map((c) => said(perDayText(month, c)))).toEqual(['6.8 km a day', '6,8 km per dag'])
  })

  it('says "so far" while the week or month runs', () => {
    expect([en, nl].map((c) => said(perDayText(WEEK, c)))).toEqual(['8,900 a day · so far', '8.900 per dag · tot nu toe'])
    expect(said(perDayText({ ...WEEK, running: false }, en))).toBe('8,900 a day')
  })

  it('keeps every figure and its unit on one line', () => {
    const values = [
      recordValueText(day('steps', marks(['2026-05-01', 1])), 15_674, en), recordValueText(day('distance', marks(['2026-05-01', 1])), 12_100_000, en),
      recordValueText(day('floors', marks(['2026-05-01', 1])), 21, en), recordValueText(day('total_calories', marks(['2026-05-01', 1])), 2_496, nl),
      recordValueText(workout('run', 'longest', marks(['2026-05-01', 1])), 54 * 60_000, nl), recordValueText(workout('swim', 'furthest', marks(['2026-05-01', 1])), 2_000, en),
      recordValueText(workout('walk', 'furthest', marks(['2026-05-01', 1])), 800, en), recordValueText(workout('walk', 'most-climb', marks(['2026-05-01', 1])), 1_250, nl),
      recordValueText(workout('run', 'fastest-5k', marks(['2026-05-01', 1])), 3_662, en),
    ]
    expect(values).toEqual(['15,674\u00a0steps', '12.1\u00a0km', '21', '2.496\u00a0kcal', '0u\u00a054m', '2,000\u00a0m', '800\u00a0m', '1.250\u00a0m', '1:01:02'])
    expect(gainText(day('steps', marks(['2025-12-01', 1], ['2026-01-09', 52])), en)).toContain('51\u00a0steps')
  })
})
