import { describe, it, expect } from 'vitest'
import { dayMetricTarget } from '@haelan/core/target-key'
import { initI18n } from '../src/i18n/index.js'
import type { StoredOverride } from '../src/data/useAnnotations.js'
import type { FoodLogRow, NutritionPeriodData, PeriodRange } from '../src/data/periodTypes.js'
import type { Translate } from '../src/format.js'
import { periodVerdictLine, plainText } from '../src/pages/detail/periodText.js'
import type { Emphasised } from '../src/pages/detail/periodText.js'
import { chartCaption, heroLines, intakeBars, nutritionState, stateLine } from '../src/pages/nutrition/nutritionText.js'
import {
  NUTRITION_ALL_PARTLY, NUTRITION_FEWER_MEALS, NUTRITION_MONTH, NUTRITION_NEVER, NUTRITION_NO_CALORIES, NUTRITION_NOTHING,
  NUTRITION_ONLY_DRINK_TODAY, NUTRITION_ONLY_DRINKS, NUTRITION_ONLY_TODAY, NUTRITION_QUARTER, NUTRITION_THIN_USUAL,
} from './fixtures/nutritionPeriod.js'

const translate = { en: initI18n('en').t as unknown as Translate, nl: initI18n('nl').t as unknown as Translate }
/** What a reader sees: a no-break space as a space. */
const seen = (text: string | null) => (text === null ? null : text.replaceAll('\u00a0', ' '))
const LANGUAGES = ['en', 'nl'] as const

const MONTH: NutritionPeriodData = NUTRITION_MONTH
const QUARTER: NutritionPeriodData = NUTRITION_QUARTER
type Calories = NonNullable<NutritionPeriodData['calories']>
const withCalories = (over: Partial<Calories>, data = MONTH): NutritionPeriodData => ({ ...data, calories: { ...data.calories!, ...over } })
const over = (range: PeriodRange, data: NutritionPeriodData): NutritionPeriodData => ({ ...data, period: { ...data.period, range } })

const NOVEMBER = { ...MONTH.period, from: '2026-11-01', to: '2026-11-30', periodDays: 30, daysSoFar: 30, partial: false }
const DAY = { localDate: '2026-12-09', value: 670 }
const LINES: [string, NutritionPeriodData, string[], string[]][] = [
  ['a month with every line', MONTH,
    ['Average of 17 logged days. Left out: 3 days that look partly logged', 'Most: 2,440 kcal on Tue, Dec 1',
      'On those same days you burned about 2,380 kcal a day'],
    ['Gemiddelde van 17 gelogde dagen. Niet meegeteld: 3 dagen die deels gelogd lijken', 'Meeste: 2.440 kcal op di 1 dec',
      "Op diezelfde dagen verbrandde je zo'n 2.380 kcal per dag"]],
  ['three months', QUARTER,
    ['Average of 73 logged days. Left out: 4 days that look partly logged', 'Most: 2,440 kcal on Tue, Dec 1',
      'On those same days you burned about 2,380 kcal a day'],
    ['Gemiddelde van 73 gelogde dagen. Niet meegeteld: 4 dagen die deels gelogd lijken', 'Meeste: 2.440 kcal op di 1 dec',
      "Op diezelfde dagen verbrandde je zo'n 2.380 kcal per dag"]],
  ['a week with nothing left out and nothing burned', NUTRITION_THIN_USUAL,
    ['Average of 7 logged days', 'Most: 2,370 kcal on Mon, Dec 14'],
    ['Gemiddelde van 7 gelogde dagen', 'Meeste: 2.370 kcal op ma 14 dec']],
  ['one day logged and one left out', withCalories({ loggedDays: 1, partly: [DAY], high: null }),
    ['Average of 1 logged day. Left out: 1 day that looks partly logged', 'On that same day you burned about 2,380 kcal'],
    ['Gemiddelde van 1 gelogde dag. Niet meegeteld: 1 dag die deels gelogd lijkt', "Op diezelfde dag verbrandde je zo'n 2.380 kcal"]],
]

describe('the lines under the calories', () => {
  it.each(LINES)('%s', (_name, data, en, nl) => {
    const lines = (language: 'en' | 'nl') => heroLines(data.calories!, language, translate[language]).map((line) => seen(plainText(line)))
    expect(lines('en')).toEqual(en)
    expect(lines('nl')).toEqual(nl)
  })

  it('sets the figures bold', () => {
    const strong = (line: Emphasised) => line.filter((run) => run.strong).map((run) => seen(run.text))
    expect(heroLines(MONTH.calories!, 'en', translate.en).map(strong)).toEqual([['17 logged days'], ['2,440 kcal'], ['2,380 kcal']])
  })

  // The verdict is the shared line on the page's own unit, and its window in the words of the range.
  it.each<[string, Calories, string, string]>([
    ['month', MONTH.calories!, 'below your usual 2,140 – 2,180 kcal for a month, last 12 months',
      'onder je gebruikelijke bereik 2.140 – 2.180 kcal voor een maand, afgelopen 12 maanden'],
    ['3 months', QUARTER.calories!, 'below your usual 2,160 – 2,170 kcal for 3 months, last 4 periods of 3 months',
      'onder je gebruikelijke bereik 2.160 – 2.170 kcal voor 3 maanden, afgelopen 4 periodes van 3 maanden'],
    ['week without a usual', NUTRITION_THIN_USUAL.calories, 'not enough history for a usual yet',
      'nog te weinig geschiedenis voor een gebruikelijke waarde'],
  ])('the shared verdict: %s', (_name, { figure }, en, nl) => {
    expect(seen(periodVerdictLine(figure, 'en', translate.en, { window: true }))).toBe(en)
    expect(seen(periodVerdictLine(figure, 'nl', translate.nl, { window: true }))).toBe(nl)
  })
})

describe('the state of the page', () => {
  const excluded: FoodLogRow = { localDate: '2026-12-11', kcal: null, entries: 4, state: 'excluded', overrideId: 'x' }
  it.each<[string, NutritionPeriodData, boolean | undefined, string]>([
    ['every card', MONTH, true, 'figure'],
    ['a usual too thin', NUTRITION_THIN_USUAL, true, 'figure'],
    ['nothing was ever stored', NUTRITION_NEVER, false, 'empty'],
    ['nothing here, while it is unknown whether anything is stored', NUTRITION_NEVER, undefined, 'nothing'],
    ['nothing here or known, but something is stored', NUTRITION_NEVER, true, 'nothing'],
    ['nothing here, something before', NUTRITION_NOTHING, true, 'nothing'],
    ['an answer about the stored data older than the entries', NUTRITION_NOTHING, false, 'nothing'],
    ['only a drink today', NUTRITION_ONLY_DRINK_TODAY, true, 'unfinished'],
    ['only drinks of today, all excluded', { ...NUTRITION_NOTHING, drinksToday: { milliliters: null } }, true, 'unfinished'],
    ['only food today', NUTRITION_ONLY_TODAY, true, 'unfinished'],
    ['only food without calories today', { ...NUTRITION_ONLY_TODAY, calories: null }, true, 'unfinished'],
    ['every day partly logged', NUTRITION_ALL_PARTLY, true, 'partly'],
    ['partly logged days, and food today', { ...NUTRITION_ALL_PARTLY, log: [{ localDate: NUTRITION_ALL_PARTLY.period.today, kcal: 900, entries: 2, state: 'today', overrideId: null }, ...NUTRITION_ALL_PARTLY.log] }, true, 'partly'],
    ['calories today after days without', { ...NUTRITION_ONLY_TODAY, log: [...NUTRITION_ONLY_TODAY.log, { localDate: '2026-12-11', kcal: null, entries: 1, state: 'logged', overrideId: null }] }, true, 'uncounted'],
    ['entries without calories', NUTRITION_NO_CALORIES, true, 'noCalories'],
    ['only drinks', NUTRITION_ONLY_DRINKS, true, 'noCalories'],
    ['drinks, and food without calories today', { ...NUTRITION_ONLY_TODAY, calories: null, drinks: MONTH.drinks }, true, 'noCalories'],
    ['only an excluded day', { ...NUTRITION_NOTHING, log: [excluded] }, true, 'excluded'],
    ['an excluded day, and drinks', { ...NUTRITION_ONLY_DRINKS, log: [excluded] }, true, 'excluded'],
    ['an excluded day, and food today', { ...NUTRITION_ONLY_TODAY, log: [...NUTRITION_ONLY_TODAY.log, excluded] }, true, 'excluded'],
    ['today excluded', { ...NUTRITION_NOTHING, log: [{ ...excluded, localDate: '2026-12-23' }] }, true, 'unfinished'],
    ['an excluded day beside one without calories', { ...NUTRITION_NO_CALORIES, log: [...NUTRITION_NO_CALORIES.log, excluded] }, true, 'noCalories'],
    ['fewer meals than calories', NUTRITION_FEWER_MEALS, true, 'figure'],
    ['an earlier month without entries, with today logged',
      { ...NUTRITION_NOTHING, period: { ...MONTH.period, from: '2026-10-01', to: '2026-10-31', partial: false }, lastLogged: '2026-12-23' }, true, 'nothing'],
  ])('%s', (_name, data, stored, state) => {
    expect(nutritionState(data, stored)).toBe(state)
  })

  it.each<[string, NutritionPeriodData, string, string]>([
    ['only today', NUTRITION_ONLY_TODAY, 'No finished day yet', 'Nog geen afgeronde dag'],
    ['all partly', NUTRITION_ALL_PARTLY, 'Every finished day with food looks partly logged', 'Elke afgeronde dag met eten lijkt deels gelogd'],
    ['the only day excluded', { ...NUTRITION_NOTHING, log: [excluded] },
      'The only finished day with food is excluded, so there is no average', 'De enige afgeronde dag met eten is uitgesloten, dus er is geen gemiddelde'],
    ['every day excluded, with food today', { ...NUTRITION_ONLY_TODAY, log: [...NUTRITION_ONLY_TODAY.log, excluded, { ...excluded, localDate: '2026-12-10' }] },
      'Every finished day with food is excluded, so there is no average', 'Elke afgeronde dag met eten is uitgesloten, dus er is geen gemiddelde'],
    ['nothing this week', over('week', NUTRITION_NOTHING), 'Nothing logged this week. Last logged: Sat, Nov 14', 'Niets gelogd deze week. Laatst gelogd: za 14 nov'],
    ['nothing this month', NUTRITION_NOTHING, 'Nothing logged this month. Last logged: Sat, Nov 14', 'Niets gelogd deze maand. Laatst gelogd: za 14 nov'],
    ['nothing these 3 months', over('3months', { ...NUTRITION_NOTHING, lastLogged: '2025-11-14' }),
      'Nothing logged these 3 months. Last logged: Fri, Nov 14, 2025', 'Niets gelogd deze 3 maanden. Laatst gelogd: vr 14 nov 2025'],
    ['nothing in an earlier month, logged since', { ...NUTRITION_NOTHING, period: NOVEMBER, lastLogged: '2026-12-23' },
      'Nothing logged this month', 'Niets gelogd deze maand'],
    ['nothing in an earlier month, last logged before it', { ...NUTRITION_NOTHING, period: NOVEMBER, lastLogged: '2026-10-14' },
      'Nothing logged this month. Last logged: Wed, Oct 14', 'Niets gelogd deze maand. Laatst gelogd: wo 14 okt'],
    ['nothing this year, none known', over('year', NUTRITION_NEVER), 'Nothing logged this year', 'Niets gelogd dit jaar'],
  ])('says so in place of the figure: %s', (_name, data, en, nl) => {
    const said = (language: 'en' | 'nl') => seen(stateLine(nutritionState(data, true), data, language, translate[language]))
    expect(said('en')).toBe(en)
    expect(said('nl')).toBe(nl)
  })

  // Every mix of finished days with food (partly logged, excluded, no calories, marked complete without
  // calories), today, a drink of today, and finished days with drinks. The sentence is what stands in the figure's place; null draws no line.
  describe('every mix of days without an average', () => {
    const row = (localDate: string, state: FoodLogRow['state'], kcal: number | null): FoodLogRow =>
      ({ localDate, state, kcal, entries: 1, overrideId: state === 'excluded' ? 'x' : null })
    const FINISHED = {
      partly: row('2026-12-09', 'partly', 600),
      excluded: row('2026-12-10', 'excluded', null),
      noCalories: row('2026-12-11', 'logged', null),
      confirmed: row('2026-12-12', 'confirmed', null),
    }
    const TODAY = {
      none: null,
      calories: row('2026-12-23', 'today', 900),
      noCalories: row('2026-12-23', 'today', null),
      excluded: row('2026-12-23', 'excluded', null),
      // A drink is in no log row, so only `drinksToday` tells of it.
      drink: null,
    }
    type Kind = keyof typeof FINISHED
    const mix = (kinds: Kind[], today: keyof typeof TODAY, drinks: boolean): NutritionPeriodData => {
      const todays = TODAY[today]
      const log = [...(todays === null ? [] : [todays]), ...kinds.map((kind) => FINISHED[kind])]
      const hasCalories = log.some((entry) => entry.kcal !== null)
      return {
        ...NUTRITION_NOTHING,
        log,
        calories: hasCalories ? {
          ...NUTRITION_ONLY_TODAY.calories,
          partly: kinds.includes('partly') ? [{ localDate: FINISHED.partly.localDate, value: 600 }] : [],
        } : null,
        drinks: drinks ? MONTH.drinks : null,
        drinksToday: today === 'drink' ? { milliliters: 300 } : null,
        lastLogged: today === 'drink' ? '2026-12-23' : log[0]?.localDate ?? (drinks ? '2026-12-12' : '2026-11-14'),
      }
    }

    const NONE = 'No finished day has calories that count'
    const EXCLUDED = 'The only finished day with food is excluded, so there is no average'
    const PARTLY = 'The only finished day with food looks partly logged'
    const UNFINISHED = 'No finished day yet'
    const NOTHING = 'Nothing logged this month. Last logged: Sat, Nov 14'
    type Row = [string, string | null, string | null, string | null, string | null, string | null]
    // Per kinds of finished day: today absent, with calories, without, excluded, and with only a drink.
    const WITHOUT_DRINKS: [Kind[], ...Row][] = [
      [[], 'nothing finished', NOTHING, UNFINISHED, UNFINISHED, UNFINISHED, UNFINISHED],
      [['partly'], 'partly', PARTLY, PARTLY, PARTLY, PARTLY, PARTLY],
      [['excluded'], 'excluded', EXCLUDED, EXCLUDED, EXCLUDED, EXCLUDED, EXCLUDED],
      [['noCalories'], 'no calories', null, NONE, null, null, null],
      [['confirmed'], 'complete without calories', null, NONE, null, null, null],
      [['partly', 'excluded'], 'partly and excluded', NONE, NONE, NONE, NONE, NONE],
      [['partly', 'noCalories'], 'partly and no calories', NONE, NONE, NONE, NONE, NONE],
      [['partly', 'confirmed'], 'partly and complete without calories', NONE, NONE, NONE, NONE, NONE],
      [['excluded', 'noCalories'], 'excluded and no calories', null, NONE, null, null, null],
      [['partly', 'excluded', 'noCalories'], 'all three', NONE, NONE, NONE, NONE, NONE],
    ]
    // Drinks change only the mixes without a finished day with food.
    const WITH_DRINKS: typeof WITHOUT_DRINKS = [
      [[], 'nothing finished', null, NONE, null, null, null],
      ...WITHOUT_DRINKS.slice(1),
    ]

    it.each([[false, WITHOUT_DRINKS], [true, WITH_DRINKS]] as const)('says a true sentence, with drinks: %s', (drinks, table) => {
      for (const [kinds, name, ...sentences] of table) {
        const days = ['none', 'calories', 'noCalories', 'excluded', 'drink'] as const
        const said = days.map((today) => {
          const data = mix([...kinds], today, drinks)
          return seen(stateLine(nutritionState(data, true), data, 'en', translate.en))
        })
        expect(said, name).toEqual(sentences)
      }
    })

    it('says it in Dutch', () => {
      const data = mix(['partly', 'excluded'], 'none', false)
      expect(stateLine(nutritionState(data, true), data, 'nl', translate.nl)).toBe('Geen afgeronde dag heeft calorieën die meetellen')
      const one = mix(['partly'], 'drink', true)
      expect(stateLine(nutritionState(one, true), one, 'nl', translate.nl)).toBe('De enige afgeronde dag met eten lijkt deels gelogd')
    })
  })

  it('says nothing beside a figure or without a hero', () => {
    for (const data of [MONTH, NUTRITION_NO_CALORIES]) expect(stateLine(nutritionState(data, true), data, 'en', translate.en)).toBeNull()
  })
})

describe('the caption', () => {
  it.each<[string, Parameters<typeof chartCaption>[0], string, string]>([
    ['nothing but bars', { striped: false, weekly: false, band: false, lastYear: false }, '', ''],
    ['days', { striped: true, weekly: false, band: true, lastYear: false },
      'striped = looks partly logged · shaded = your usual', 'gestreept = lijkt deels gelogd · band = je gebruikelijke bereik'],
    ['weeks', { striped: false, weekly: true, band: true, lastYear: false },
      "each bar: a week's average, from 3 logged days · shaded = your usual",
      'elke balk: het gemiddelde van een week, vanaf 3 gelogde dagen · band = je gebruikelijke bereik'],
    ['last year', { striped: false, weekly: false, band: false, lastYear: true }, 'dashed = last year', 'gestippeld = vorig jaar'],
  ])('names only what is drawn: %s', (_name, drawn, en, nl) => {
    expect(chartCaption(drawn, MONTH.method, translate.en)).toBe(en)
    expect(chartCaption(drawn, MONTH.method, translate.nl)).toBe(nl)
  })

  it('takes the days a week needs from the read', () => {
    const method = { ...QUARTER.method, weekMinDays: 5 }
    const weekly = { striped: false, weekly: true, band: false, lastYear: false }
    expect(chartCaption(weekly, method, translate.en)).toBe("each bar: a week's average, from 5 logged days")
    expect(chartCaption(weekly, method, translate.nl)).toBe('elke balk: het gemiddelde van een week, vanaf 5 gelogde dagen')
    const short = (language: 'en' | 'nl') => intakeBars({ ...QUARTER, method }, 'calories', undefined, translate[language]).find((bar) => bar.from === '2026-12-21')!.absent
    expect([short('en'), short('nl')]).toEqual(['fewer than 5 days that count', 'minder dan 5 dagen die meetellen'])
  })
})

describe('the bars', () => {
  const override = (metric: string, date: string, action: StoredOverride['action'], reason: string): StoredOverride =>
    ({ id: `${metric}-${date}`, scope: 'day_metric', targetKey: dayMetricTarget({ localDate: date, metric }), action, correctedValue: null, reason })
  const OVERRIDES = [
    override('nutrition', '2026-12-11', 'exclude', 'Birthday dinner'),
    override('nutrition', '2026-12-14', 'confirm', 'Marked as complete on the Nutrition page'),
    override('hydration', '2026-12-03', 'exclude', 'Left the bottle at work'),
  ]
  const bars = (data: NutritionPeriodData, of: 'calories' | 'drinks', language: 'en' | 'nl' = 'en', overrides = OVERRIDES) =>
    intakeBars(data, of, overrides, translate[language])
  const at = (list: ReturnType<typeof bars>, from: string) => list.find((bar) => bar.from === from)!

  it('fills every day of the period', () => {
    const month = bars(MONTH, 'calories')
    expect(month).toHaveLength(31)
    expect(at(month, '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-01', value: 2440, striped: false, note: null })
  })

  it('stripes the days left out, and only those', () => {
    const month = bars(MONTH, 'calories')
    expect(month.filter((bar) => bar.striped).map((bar) => [bar.from, bar.value]))
      .toEqual([['2026-12-09', 670], ['2026-12-17', 630], ['2026-12-20', 640]])
    expect(bars(MONTH, 'drinks').some((bar) => bar.striped)).toBe(false)
  })

  it.each(LANGUAGES)('says why a day has no bar: %s', (language) => {
    const said = {
      en: { excluded: 'excluded', today: 'not finished yet', later: 'still to come' },
      nl: { excluded: 'uitgesloten', today: 'nog niet afgerond', later: 'nog niet geweest' },
    }[language]
    const month = bars(MONTH, 'calories', language)
    expect(at(month, '2026-12-11')).toMatchObject({ value: null, note: 'Birthday dinner', absent: said.excluded })
    expect(at(month, '2026-12-23')).toMatchObject({ value: null, absent: said.today })
    expect(at(month, '2026-12-24')).toMatchObject({ value: null, absent: said.later, future: true })
    expect(at(month, '2026-12-31')).toMatchObject({ value: null, absent: said.later, future: true })
  })

  it('leaves a day without entries to the chart, which calls it nothing logged', () => {
    const day = at(bars(MONTH, 'calories'), '2026-12-06')
    expect(day.value).toBeNull()
    expect(day.absent).toBeUndefined()
    expect(day.future).toBeUndefined()
  })

  it('does not call a day nothing logged when its foods only lack calories', () => {
    const log: FoodLogRow = { localDate: '2026-12-06', kcal: null, entries: 1, state: 'logged', overrideId: null }
    const data = { ...MONTH, log: [...MONTH.log, log] }
    expect(at(bars(data, 'calories'), '2026-12-06').absent).toBe('no calories known')
    expect(at(bars(data, 'calories', 'nl'), '2026-12-06').absent).toBe('geen calorieën bekend')
  })

  it('knows an excluded day from the log before the overrides are there', () => {
    expect(at(bars(MONTH, 'calories', 'en', []), '2026-12-11')).toMatchObject({ absent: 'excluded', note: null })
  })

  it('opens a day whose foods or drinks were all excluded one by one, which has no note', () => {
    const data = { ...MONTH, log: MONTH.log.map((row) => (row.localDate === '2026-12-11' ? { ...row, entries: 0, overrideId: null } : row)),
      drinks: { ...MONTH.drinks!, excludedDays: ['2026-12-22'], figure: { ...MONTH.drinks!.figure,
        daily: MONTH.drinks!.figure.daily.filter((day) => day.from !== '2026-12-22') } } }
    expect(at(bars(data, 'calories', 'en', []), '2026-12-11')).toMatchObject({ value: null, absent: 'excluded', note: null, opens: true })
    expect(at(bars(data, 'drinks', 'en', []), '2026-12-22')).toMatchObject({ value: null, absent: 'excluded', note: null, opens: true })
    expect(bars(data, 'drinks', 'en', []).filter((bar) => bar.opens === true)).toHaveLength(1)
  })

  it('never shows the reason of a confirmation as a note', () => {
    expect(at(bars(MONTH, 'calories'), '2026-12-14').note).toBeNull()
  })

  it('keeps the exclusions of drinks and of calories apart', () => {
    const data = { ...MONTH, drinks: { ...MONTH.drinks!, figure: { ...MONTH.drinks!.figure,
      daily: MONTH.drinks!.figure.daily.filter((day) => day.from !== '2026-12-03') } } }
    expect(at(bars(data, 'drinks'), '2026-12-03')).toMatchObject({ value: null, note: 'Left the bottle at work', absent: 'excluded' })
    expect(at(bars(data, 'drinks'), '2026-12-11').value).not.toBeNull()
    expect(at(bars(data, 'calories'), '2026-12-03').note).toBeNull()
  })

  it.each(['calories', 'drinks'] as const)('goes on by week to the end of the period: %s', (of) => {
    const weeks = bars(QUARTER, of)
    expect(weeks).toHaveLength(14)
    expect(weeks[0]).toMatchObject({ from: '2026-10-01', to: '2026-10-04', striped: false, note: null })
    expect(weeks[0]!.value).toBe(QUARTER[of]!.weeks![0]!.value)
    expect(weeks.at(-1)).toMatchObject({ from: '2026-12-28', to: '2026-12-31', value: null, absent: 'still to come', future: true })
  })

  it.each([['en', 'fewer than 3 days that count'], ['nl', 'minder dan 3 dagen die meetellen']] as const)('says a week has too few days: %s', (language, words) => {
    expect(at(bars(QUARTER, 'calories', language), '2026-12-21')).toMatchObject({ to: '2026-12-22', value: null, absent: words })
  })

  describe('a week without a counted day', () => {
    const emptied = (log: FoodLogRow[]) => ({ ...withCalories({
      weeks: QUARTER.calories!.weeks!.map((week) => (week.from === '2026-11-02' ? { ...week, value: null, days: 0 } : week)),
    }, QUARTER), log })
    it('has too few when something was logged in it', () => {
      const partly: FoodLogRow = { localDate: '2026-11-04', kcal: 600, entries: 1, state: 'partly', overrideId: null }
      expect(at(bars(emptied([partly]), 'calories'), '2026-11-02').absent).toBe('fewer than 3 days that count')
    })
    it('has nothing logged otherwise', () => {
      expect(at(bars(emptied([]), 'calories'), '2026-11-02').absent).toBeUndefined()
    })
  })

  it('calls a week that starts today unfinished, not still to come', () => {
    const data = { ...QUARTER, period: { ...QUARTER.period, today: '2026-12-21' },
      calories: { ...QUARTER.calories!, weeks: QUARTER.calories!.weeks!.slice(0, -1) } }
    const week = at(bars(data, 'calories'), '2026-12-21')
    expect(week.absent).toBe('not finished yet')
    expect(week.future).toBeUndefined()
  })

  it('has none for a section that is not there', () => {
    expect(bars(NUTRITION_ONLY_DRINKS, 'calories')).toEqual([])
  })
})
