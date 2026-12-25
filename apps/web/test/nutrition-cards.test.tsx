// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { METRICS } from '@haelan/core/metrics'
import { NUTRIENTS } from '../../../packages/core/src/api/nutrients.js'
import { FIRST_NUTRIENTS as CORE_FIRST_NUTRIENTS } from '../../../packages/core/src/query/nutritionPeriod.js'
import type { DailyBarChart } from '../src/charts/DailyBarChart.js'
import type { Sparkline } from '../src/charts/Sparkline.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { NutritionPeriodData, PeriodFigure } from '../src/data/periodTypes.js'
import en from '../src/i18n/en.json' with { type: 'json' }
import nl from '../src/i18n/nl.json' with { type: 'json' }
import { I18nProvider, initI18n } from '../src/i18n/index.js'
import { Drinks, hasDrinks } from '../src/pages/nutrition/Drinks.js'
import { FoodLog, hasFoodLog } from '../src/pages/nutrition/FoodLog.js'
import { HowNutritionWorks } from '../src/pages/nutrition/HowNutritionWorks.js'
import { Macros, hasMacros } from '../src/pages/nutrition/Macros.js'
import { Meals, hasMeals } from '../src/pages/nutrition/Meals.js'
import { MoreNutrients, hasNutrients, NUTRIENTS_VISIBLE } from '../src/pages/nutrition/MoreNutrients.js'
import { FIRST_NUTRIENTS, nutrientLabel } from '../src/pages/nutrition/labels.js'
import * as fixtures from './fixtures/nutritionPeriod.js'

let strips: ComponentProps<typeof Sparkline>[] = []
vi.mock('../src/charts/Sparkline.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/charts/Sparkline.js')>()
  return { ...actual, Sparkline: (props: ComponentProps<typeof Sparkline>) => { strips.push(props); return <actual.Sparkline {...props} /> } }
})
let charts: ComponentProps<typeof DailyBarChart>[] = []
vi.mock('../src/charts/DailyBarChart.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/charts/DailyBarChart.js')>()
  return { ...actual, DailyBarChart: (props: ComponentProps<typeof DailyBarChart>) => { charts.push(props); return <actual.DailyBarChart {...props} /> } }
})

const { NUTRITION_DAY: _day, ...PERIODS } = fixtures
const { NUTRITION_MONTH, NUTRITION_QUARTER, NUTRITION_FEWER_MEALS, NUTRITION_NOTHING, NUTRITION_THIN_USUAL, NUTRITION_NO_CALORIES } = fixtures
const MONTH: NutritionPeriodData = NUTRITION_MONTH

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
  strips = []
  charts = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

const draw = (card: ReactNode, lng = 'en') => act(() => { root.render(<I18nProvider lng={lng}>{card}</I18nProvider>) })
const clean = (text: string | null | undefined) => (text ?? '').replaceAll('\u00a0', ' ')
const seen = (selector: string) => [...container.querySelectorAll(selector)].map((node) => clean(node.textContent))
const nothing = () => {}

function drinksCard(data: NutritionPeriodData, props: Partial<ComponentProps<typeof Drinks>> = {}) {
  return <Drinks data={data} overrides={undefined} span={6} onOpen={nothing} panel={null}
    today={{ isOpen: false, onOpen: nothing, onClose: nothing, dialogOpen: false }} {...props} />
}
function nutrientsCard(data: NutritionPeriodData, props: Partial<ComponentProps<typeof MoreNutrients>> = {}) {
  return <MoreNutrients nutrients={data.nutrients} loggedDays={data.calories?.loggedDays ?? null} span={6} expanded={false} onToggle={nothing} {...props} />
}
function logCard(data: NutritionPeriodData, props: Partial<ComponentProps<typeof FoodLog>> = {}) {
  return (
    <FoodLog log={data.log} range={data.period.range} span={6} expanded={false} onToggle={nothing}
      openDate={null} onOpen={nothing} onClose={nothing} panel={null} {...props} />
  )
}

const CARDS: [string, (data: NutritionPeriodData) => ReactNode, (data: NutritionPeriodData) => boolean, [string, string]][] = [
  ['macros', (data) => <Macros data={data} />, hasMacros, ['Protein, carbs and fat', 'Eiwit, koolhydraten en vet']],
  ['meals', (data) => <Meals data={data} span={6} />, hasMeals, ['Meals', 'Maaltijden']],
  ['drinks', (data) => drinksCard(data), hasDrinks, ['Drinks', 'Drinken']],
  ['nutrients', (data) => nutrientsCard(data), hasNutrients, ['More nutrients', 'Meer voedingsstoffen']],
  ['log', (data) => logCard(data), hasFoodLog, ['Food log', 'Eetlogboek']],
]

describe('every card', () => {
  it.each(CARDS)('is there with data, titled in both languages, and absent without: %s', (_name, card, has, [english, dutch]) => {
    draw(card(MONTH))
    expect(seen('h2')).toEqual([english])
    expect(has(MONTH)).toBe(true)
    draw(card(MONTH), 'nl')
    expect(seen('h2')).toEqual([dutch])
    draw(card(NUTRITION_NOTHING))
    expect(container.innerHTML).toBe('')
    expect(has(NUTRITION_NOTHING)).toBe(false)
  })

  it.each(Object.entries(PERIODS))('takes no tone, and is drawn exactly when its test says so: %s', (_name, data) => {
    for (const lng of ['en', 'nl']) {
      for (const [name, card, has] of CARDS) {
        draw(card(data), lng)
        expect(container.querySelector('section') !== null, name).toBe(has(data))
        expect(container.querySelector('.better, .worse, .is-out'), name).toBeNull()
        expect(container.textContent, name).not.toMatch(/✦|nutrition\.period|undefined|NaN/)
      }
    }
    expect(strips.every((strip) => strip.dotTones === false)).toBe(true)
  })
})

describe('protein, carbs and fat', () => {
  it('names the three shares under their bar, then the figures a day', () => {
    draw(<Macros data={MONTH} />)
    expect(seen('.macro-shares li')).toEqual(['Protein 16%', 'Carbs 48%', 'Fat 36%'])
    expect(container.querySelectorAll('.macro-bar > span')).toHaveLength(3)
    expect(seen('.dash-caption')).toEqual(['share of the calories from these three', 'each line: every day this month · band = your usual day'])
    expect(seen('.figure-row-label')).toEqual(['Protein', 'Carbs', 'Fat'])
    expect(seen('.figure-row-value')).toEqual(['83 g a day', '248 g a day', '81 g a day'])
    expect(seen('.figure-row-verdict')[0]).toBe('average below your usual 86 – 87 g for a month')
  })

  it('says it in Dutch', () => {
    draw(<Macros data={MONTH} />, 'nl')
    expect(seen('.macro-shares li')).toEqual(['Eiwit 16%', 'Koolhydraten 48%', 'Vet 36%'])
    expect(seen('.dash-caption')).toEqual(['aandeel in de calorieën van deze drie', 'elk lijntje: elke dag deze maand · band = je gebruikelijke dag'])
    expect(seen('.figure-row-value')[0]).toBe('83 g per dag')
  })

  it('says on how many days it rests when those are fewer than the calories have', () => {
    const { macros, calories } = NUTRITION_MONTH
    const on12 = (figure: typeof macros.protein) => ({ ...figure, days: 12 })
    const data = {
      ...MONTH, calories: { ...calories, loggedDays: 19 },
      macros: { ...macros, protein: on12(macros.protein), carbs: on12(macros.carbs), fat: on12(macros.fat) },
    }
    draw(<Macros data={data} />)
    expect(seen('.macro-caption')).toEqual(['share of the calories from these three · on 12 of 19 days'])
    draw(<Macros data={data} />, 'nl')
    expect(seen('.macro-caption')).toEqual(['aandeel in de calorieën van deze drie · op 12 van 19 dagen'])
  })

  it('draws no bar for three measured zeros', () => {
    draw(<Macros data={{ ...MONTH, macros: { ...NUTRITION_MONTH.macros, shares: { protein: 0, carbs: 0, fat: 0 } } }} />)
    expect(container.querySelector('.macro-bar')).toBeNull()
    expect(seen('.macro-caption')).toEqual([])
    expect(container.querySelectorAll('.figure-row')).toHaveLength(3)
  })

  it('names the band of its strips by the range, and only while one is drawn', () => {
    draw(<Macros data={NUTRITION_QUARTER} />)
    expect(seen('.dash-caption').at(-1)).toBe('each line: a week\'s average, from 5 logged days in a full week · band = your usual week')
    draw(<Macros data={NUTRITION_QUARTER} />, 'nl')
    expect(seen('.dash-caption').at(-1)).toBe('elk lijntje: het gemiddelde van een week, vanaf 5 gelogde dagen in een volle week · band = je gebruikelijke week')
    const { macros } = NUTRITION_MONTH
    const unshaded = (figure: PeriodFigure): PeriodFigure => ({ ...figure, daily: figure.daily.map((day) => ({ ...day, band: null })) })
    draw(<Macros data={{ ...MONTH, macros: { ...macros, protein: unshaded(macros.protein), carbs: unshaded(macros.carbs), fat: unshaded(macros.fat) } }} />)
    expect(seen('.dash-caption')).toEqual(['share of the calories from these three'])
  })

  it('says how many days a strip\'s week needs by the read, also while no band is drawn', () => {
    const { macros, method } = NUTRITION_QUARTER
    const unshaded = (figure: PeriodFigure): PeriodFigure => ({ ...figure, weekly: figure.weekly!.map((week) => ({ ...week, band: null })) })
    draw(<Macros data={{
      ...NUTRITION_QUARTER, method: { ...method, weekStripMinDays: 6 },
      macros: { ...macros, protein: unshaded(macros.protein), carbs: unshaded(macros.carbs), fat: unshaded(macros.fat) },
    }} />)
    expect(seen('.dash-caption').at(-1)).toBe('each line: a week\'s average, from 6 logged days in a full week')
  })

  it('keeps every strip\'s arrays through a render that changes nothing', () => {
    draw(<Macros data={MONTH} />)
    const before = strips.at(-1)!
    draw(<Macros data={MONTH} />)
    expect(strips.at(-1)!.values).toBe(before.values)
  })
})

describe('meals', () => {
  const widths = () => [...container.querySelectorAll<HTMLElement>('.meal-bar-fill')].map((bar) => bar.style.width)

  it('gives each its calories a day, a bar against the largest and its verdict', () => {
    draw(<Meals data={MONTH} span={6} />)
    expect(seen('.meal-name')).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Snacks'])
    expect(seen('.meal-value')).toEqual(['430 kcal a day', '590 kcal a day', '760 kcal a day', '230 kcal a day'])
    expect(widths()[2]).toBe('100%')
    expect(Number.parseFloat(widths()[3]!)).toBeCloseTo(230 / 760 * 100, 0)
    expect(seen('.figure-row-verdict')[3]).toBe('average above your usual 200 – 210 kcal for a month')
    expect(seen('.dash-caption')).toEqual(['50 kcal a day has no meal'])
  })

  it('says it in Dutch', () => {
    draw(<Meals data={MONTH} span={6} />, 'nl')
    expect(seen('.meal-name')).toEqual(['Ontbijt', 'Lunch', 'Avondeten', 'Tussendoortjes'])
    expect(seen('.meal-value')[0]).toBe('430 kcal per dag')
    expect(seen('.dash-caption')).toEqual(['50 kcal per dag heeft geen maaltijd'])
  })

  it('says when it rests on fewer days than the calories', () => {
    draw(<Meals data={NUTRITION_FEWER_MEALS} span={6} />)
    expect(seen('.dash-caption')).toEqual(['averaged over 5 of the 7 logged days; on the others no meal was filled in'])
    draw(<Meals data={NUTRITION_FEWER_MEALS} span={6} />, 'nl')
    expect(seen('.dash-caption')).toEqual(['gemiddeld over 5 van de 7 gelogde dagen; op de andere is geen maaltijd ingevuld'])
    const six = { ...NUTRITION_FEWER_MEALS, calories: { ...NUTRITION_FEWER_MEALS.calories, loggedDays: 6 } }
    draw(<Meals data={six} span={6} />)
    expect(seen('.dash-caption')).toEqual(['averaged over 5 of the 6 logged days; on the other no meal was filled in'])
  })

  it('leaves out a meal that is unknown, and draws no bar for four zeros', () => {
    const { meals } = NUTRITION_MONTH
    const withValue = (value: number | null, only?: string) => ({
      ...MONTH, meals: { ...meals, meals: meals.meals.map((one) => (only === undefined || one.meal === only ? { ...one, figure: { ...one.figure, value } } : one)) },
    })
    draw(<Meals data={withValue(null, 'lunch')} span={6} />)
    expect(seen('.meal-name')).toEqual(['Breakfast', 'Dinner', 'Snacks'])
    draw(<Meals data={withValue(0)} span={6} />)
    expect(seen('.meal-value')[0]).toBe('0 kcal a day')
    expect(widths()).toEqual(['0%', '0%', '0%', '0%'])
  })
})

describe('drinks', () => {
  it.each([
    ['en', 550, ['Wed, Dec 23', '0.6 L', 'so far']], ['nl', 550, ['wo 23 dec', '0,6 L', 'tot nu toe']],
    ['en', null, ['Wed, Dec 23', 'excluded']], ['nl', null, ['wo 23 dec', 'uitgesloten']],
  ])('has a row for today under the figures (%s, %s)', (lng, milliliters, cells) => {
    draw(drinksCard({ ...MONTH, drinksToday: { milliliters } }), lng)
    expect(seen('button.weigh-in-row span')).toEqual(cells)
    expect(seen('.drinks-value')).toHaveLength(1)
  })

  it('has none without a drink today, and is that row alone with nothing before today', () => {
    draw(drinksCard(MONTH))
    expect(container.querySelector('button.weigh-in-row')).toBeNull()
    const only = { ...MONTH, drinks: null, drinksToday: { milliliters: 300 } }
    expect(hasDrinks(only)).toBe(true)
    draw(drinksCard(only))
    expect(seen('.label')).toEqual(['Drinks'])
    expect(seen('button.weigh-in-row span')).toEqual(['Wed, Dec 23', '0.3 L', 'so far'])
    expect(container.querySelector('.drinks-value, .drinks-chart, .workout-hero-line, .dash-caption')).toBeNull()
  })

  it('leads with the litres a day and their verdict, over a bar a day', () => {
    draw(drinksCard(MONTH))
    expect(seen('.drinks-value')).toEqual(['1.8 L a day'])
    expect(seen('.detail-verdict')).toEqual(['within your usual 1.8 – 1.9 L for a month, last 12 months'])
    expect(charts.at(-1)!.bars).toHaveLength(31)
    expect(charts.at(-1)!.band).toEqual({ low: 1800, high: 1900 })
    expect(seen('.dash-caption')).toEqual([
      'shaded = your usual', 'tap a day for what you logged',
      'average of the 21 days with a drink logged · only drinks you logged count',
    ])
  })

  it('says it in Dutch', () => {
    draw(drinksCard(MONTH), 'nl')
    expect(seen('.drinks-value')).toEqual(['1,8 L per dag'])
    expect(seen('.dash-caption')).toEqual([
      'band = je gebruikelijke bereik', 'tik op een dag om te zien wat je logde',
      'gemiddelde van de 21 dagen met een gelogd drankje · alleen gelogd drinken telt mee',
    ])
  })

  it('words a single day, and shades nothing without a usual', () => {
    const { figure } = NUTRITION_MONTH.drinks
    draw(drinksCard({ ...MONTH, drinks: { weeks: null, excludedDays: [], figure: { ...figure, days: 1, usual: null, standing: null, reason: null } } }))
    expect(seen('.dash-caption').at(-1)).toBe('from 1 day with a drink logged · only drinks you logged count')
    expect(seen('.detail-verdict')).toEqual(['no usual yet'])
    expect(charts.at(-1)!.band).toBeNull()
  })

  // Litres are sent to a tenth, so a steady drinker's usual often has no width: nothing to see, nothing to name.
  it('shades and names no band without a width', () => {
    const { figure } = NUTRITION_MONTH.drinks
    draw(drinksCard({ ...MONTH, drinks: { weeks: null, excludedDays: [], figure: { ...figure, usual: { ...figure.usual, low: 1800, high: 1800 } } } }))
    expect(charts.at(-1)!.band).toBeNull()
    expect(seen('.dash-caption')[0]).toBe('tap a day for what you logged')
  })

  it.each([['en', 'Every drink you logged is excluded, so there is no average'], ['nl', 'Al het drinken dat je logde is uitgesloten, dus er is geen gemiddelde']])(
    'says so and still opens a day when every drink was excluded (%s)', (lng, words) => {
      const { figure } = NUTRITION_MONTH.drinks
      draw(drinksCard({ ...MONTH, drinks: {
        weeks: null, excludedDays: ['2026-12-22'], figure: { ...figure, value: null, days: 0, standing: null, daily: [] },
      } }), lng as 'en' | 'nl')
      expect(seen('.workout-hero-line')).toEqual([words])
      expect(container.querySelector('.drinks-value')).toBeNull()
      expect(container.querySelector('.detail-verdict')).toBeNull()
      expect(charts.at(-1)!.bars.filter((bar) => bar.opens === true).map((bar) => bar.from)).toEqual(['2026-12-22'])
    })

  it('draws a bar a week on 3 months', () => {
    draw(drinksCard(NUTRITION_QUARTER))
    expect(seen('.dash-caption')[0]).toBe("each bar: a week's average, from 3 logged days")
    expect(seen('.dash-caption')[1]).toBe('tap a week for the figures')
  })

  it('draws and explains no chart while every week is under three days', () => {
    const { drinks } = NUTRITION_QUARTER
    const data = { ...NUTRITION_QUARTER, drinks: { ...drinks, weeks: drinks.weeks.map((week) => ({ ...week, value: null, days: 1 })) } }
    draw(drinksCard(data))
    expect(seen('.drinks-value')).toEqual(['1.8 L a day'])
    expect(charts).toEqual([])
    expect(container.querySelector('.period-hero-strip')).toBeNull()
    expect(seen('.dash-caption')).toEqual(['average of the 78 days with a drink logged · only drinks you logged count'])
    draw(drinksCard(data, { panel: <p>the week</p> }))
    expect(seen('.period-hero-panel')).toEqual(['the week'])
    expect(charts).toEqual([])
  })

  it('opens the bar that is pressed and holds the panel', () => {
    const onOpen = vi.fn()
    draw(drinksCard(MONTH, { onOpen, panel: <p>the day</p> }))
    act(() => { container.querySelector<HTMLButtonElement>('.chart-keys button[aria-label*="Dec 22, 2026"]')!.click() })
    expect(onOpen).toHaveBeenCalledWith('2026-12-22')
    expect(seen('.period-hero-panel')).toEqual(['the day'])
  })

  it('keeps what the chart is drawn from through a render that changes nothing', () => {
    draw(drinksCard(MONTH))
    const before = charts.at(-1)!
    draw(drinksCard(MONTH, { onOpen: () => {} }))
    const after = charts.at(-1)!
    expect(after).not.toBe(before)
    expect([after.bars === before.bars, after.band === before.band, after.axis === before.axis]).toEqual([true, true, true])
  })
})

describe('more nutrients', () => {
  const names = () => seen('.nutrient-name')
  const one = NUTRITION_MONTH.nutrients[0]!
  const carrying = (keys: string[], days = 17, ofDays = 17): NutritionPeriodData =>
    ({ ...MONTH, nutrients: keys.map((key) => ({ ...one, key, days, ofDays })) })

  it('lists five with their amount and verdict, then all of them', () => {
    const onToggle = vi.fn()
    draw(nutrientsCard(MONTH, { onToggle }))
    expect(NUTRIENTS_VISIBLE).toBe(5)
    expect(names()).toEqual(['Fibre', 'Sugar', 'Saturated fat', 'Salt', 'Caffeine'])
    expect(seen('.nutrient-value').slice(3)).toEqual(['6.7 g', '180 mg'])
    expect(seen('.nutrient-verdict')[0]).toBe('average below your usual 24.6 – 25.1 g for a month')
    expect(seen('.dash-caption')).toEqual(['a day · as far as your food app sends them'])
    expect(seen('.period-list-toggle')).toEqual(['Show all 8 nutrients'])
    act(() => { container.querySelector<HTMLButtonElement>('.period-list-toggle')!.click() })
    expect(onToggle).toHaveBeenCalledOnce()
    draw(nutrientsCard(MONTH, { expanded: true }))
    expect(names()).toHaveLength(8)
  })

  it('says it in Dutch', () => {
    draw(nutrientsCard(MONTH), 'nl')
    expect(names()).toEqual(['Vezels', 'Suikers', 'Verzadigd vet', 'Zout', 'Cafeïne'])
    expect(seen('.dash-caption')).toEqual(['per dag · voor zover je voedingsapp ze doorgeeft'])
    expect(seen('.period-list-toggle')).toEqual(['Toon alle 8 voedingsstoffen'])
  })

  // As the server sends them, by metric name: iron and copper change places in Dutch.
  it('keeps the first six as sent and sorts the rest by their name in the reader\'s language', () => {
    const data = carrying(['dietary_fiber', 'cholesterol', 'copper', 'iron', 'zinc', 'phosphorus'])
    draw(nutrientsCard(data, { expanded: true }))
    expect(names()).toEqual(['Fibre', 'Cholesterol', 'Copper', 'Iron', 'Phosphorus', 'Zinc'])
    draw(nutrientsCard(data, { expanded: true }), 'nl')
    expect(names()).toEqual(['Vezels', 'Cholesterol', 'Fosfor', 'IJzer', 'Koper', 'Zink'])
  })

  it('leads with the same six as the server', () => {
    expect([...FIRST_NUTRIENTS]).toEqual(CORE_FIRST_NUTRIENTS)
  })

  it('names its days only under half of them', () => {
    const verdict = (days: number, ofDays: number, lng = 'en') => {
      draw(nutrientsCard(carrying(['iron'], days, ofDays), { loggedDays: ofDays }), lng)
      return seen('.nutrient-verdict')[0]
    }
    expect(verdict(6, 19)).toMatch(/ · on 6 of 19 days$/)
    expect(verdict(6, 19, 'nl')).toMatch(/ · op 6 van 19 dagen$/)
    expect(verdict(9, 18)).not.toContain('of 18 days')
    expect(verdict(19, 19)).not.toContain('19 days')
  })

  it('names no second total beside the hero\'s when some logged days have no calories', () => {
    const verdict = (loggedDays: number | null, days = 6, lng = 'en') => {
      draw(nutrientsCard(carrying(['iron'], days, 19), { loggedDays }), lng)
      return seen('.nutrient-verdict')[0]
    }
    expect(verdict(18)).toMatch(/ · on 6 days$/)
    expect(verdict(18, 1)).toMatch(/ · on 1 day$/)
    expect(verdict(18, 6, 'nl')).toMatch(/ · op 6 dagen$/)
    expect(verdict(18, 1, 'nl')).toMatch(/ · op 1 dag$/)
    // Without calories there is no hero to disagree with.
    expect(verdict(null)).toMatch(/ · on 6 of 19 days$/)
  })

  it('says when there is no usual yet', () => {
    draw(nutrientsCard(NUTRITION_THIN_USUAL))
    expect(seen('.nutrient-verdict')[0]).toBe('not enough history for a usual yet')
  })

  it('has a name in both languages for every nutrient that can arrive', () => {
    const macros = ['protein', 'carbohydrates', 'total_fat']
    // Sodium arrives as salt.
    const keys = [...NUTRIENTS.map(({ metric }) => metric).filter((metric) => !macros.includes(metric) && metric !== 'sodium'), 'salt']
    expect(keys.length).toBeGreaterThan(30)
    expect(keys.filter((key) => key !== 'salt').every((key) => METRICS[key] !== undefined)).toBe(true)
    for (const lng of ['en', 'nl']) {
      const { t } = initI18n(lng)
      const labels = keys.map((key) => nutrientLabel(key, t))
      expect(labels.filter((label) => label.includes('.'))).toEqual([])
      expect(new Set(labels).size).toBe(keys.length)
    }
  })
})

describe('the food log', () => {
  const rows = () => [...container.querySelectorAll('.weigh-in-row')].map((row) => [...row.children].map((cell) => clean(cell.textContent)))

  it('lists a day a row, newest first, seven before the rest', () => {
    draw(logCard(MONTH))
    expect(rows()).toHaveLength(7)
    expect(rows()[0]).toEqual(['Wed, Dec 23', '940 kcal', 'so far'])
    expect(rows()[1]).toEqual(['Tue, Dec 22', '2,270 kcal', '4 entries'])
    expect(rows()[3]).toEqual(['Sun, Dec 20', '640 kcal', 'partly logged'])
    expect(seen('.dash-caption')).toEqual(['newest first · tap a day for its meals'])
    expect(seen('.period-list-toggle')).toEqual(['Show all 22 days'])
  })

  it('gives a confirmed day its entries, and an excluded one no number', () => {
    draw(logCard(MONTH, { expanded: true }))
    const on = (day: string) => rows().find(([date]) => date === day)
    expect(on('Mon, Dec 14')).toEqual(['Mon, Dec 14', '720 kcal', '2 entries'])
    expect(on('Fri, Dec 11')).toEqual(['Fri, Dec 11', 'excluded'])
  })

  it('says it in Dutch', () => {
    draw(logCard(MONTH, { expanded: true }), 'nl')
    expect(rows().slice(0, 4).map((row) => row.at(-1))).toEqual(['tot nu toe', '4 items', '4 items', 'deels gelogd'])
    expect(seen('.dash-caption')).toEqual(['de nieuwste eerst · tik op een dag voor de maaltijden'])
    expect(rows().some((row) => row.at(-1) === 'uitgesloten')).toBe(true)
  })

  it('prints no number for a day without calories, and a single entry in the singular', () => {
    const [row] = NUTRITION_NO_CALORIES.log
    draw(logCard({ ...NUTRITION_NO_CALORIES, log: [{ ...row!, entries: 1 }] }))
    expect(rows()).toEqual([['Sun, Dec 20', '1 entry']])
  })

  it('goes by month on 3 months only', () => {
    draw(logCard(MONTH))
    expect(seen('.period-list-name')).toEqual([])
    draw(logCard(NUTRITION_QUARTER, { expanded: true }))
    expect(seen('.period-list-name')).toEqual(['December', 'November', 'October'])
  })

  function Opening() {
    const [open, setOpen] = useState<string | null>(null)
    return logCard(MONTH, {
      openDate: open, onOpen: setOpen, onClose: () => setOpen(null),
      panel: <div role="dialog"><button type="button" onClick={() => setOpen(null)}>close</button></div>,
    })
  }
  const row = (index: number) => container.querySelectorAll<HTMLButtonElement>('.weigh-in-row')[index]!
  const dialog = () => container.querySelector('[role="dialog"]')

  it('opens a day\'s panel at its row and gives the focus back when it closes', () => {
    draw(<Opening />)
    expect(row(2).getAttribute('aria-expanded')).toBe('false')
    act(() => { row(2).focus(); row(2).click() })
    expect(row(2).getAttribute('aria-expanded')).toBe('true')
    expect(row(2).parentElement!.contains(dialog())).toBe(true)
    const close = dialog()!.querySelector('button')!
    act(() => { close.focus(); close.click() })
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(row(2))
  })

  it('closes on a second press of its row', () => {
    draw(<Opening />)
    act(() => { row(0).click() })
    expect(dialog()).not.toBeNull()
    act(() => { row(0).click() })
    expect(dialog()).toBeNull()
  })

  // PointPanel closes on the press itself, before the row's own click.
  it('stays closed after a press on its row that the panel already closed on', () => {
    draw(<Opening />)
    act(() => { row(0).click() })
    act(() => { row(0).dispatchEvent(new Event('pointerdown', { bubbles: true })) })
    act(() => { dialog()!.querySelector('button')!.click() })
    act(() => { row(0).click() })
    expect(dialog()).toBeNull()
    act(() => { row(0).click() })
    expect(dialog()).not.toBeNull()
  })
})

describe('how this works', () => {
  it('makes five points, every number the read\'s own', () => {
    const method = { windowDays: 45, minDays: 9, share: 0.4, weekMinDays: 3, weekStripMinDays: 5 }
    for (const lng of ['en', 'nl']) {
      draw(<HowNutritionWorks method={method} />, lng)
      expect(seen('p')).toHaveLength(5)
      expect(seen('p')[1]).toMatch(/40%.*45.*9/)
    }
  })

  it('compares with nobody else and calls nothing good or bad', () => {
    draw(<HowNutritionWorks method={NUTRITION_MONTH.method} />)
    expect(seen('h2')).toEqual(['How this works'])
    expect(seen('p').at(-1)).toBe('This page compares you only with yourself, in your own earlier periods. It sets no target and calls nothing good or bad.')
    draw(<HowNutritionWorks method={NUTRITION_MONTH.method} />, 'nl')
    expect(seen('h2')).toEqual(['Hoe dit werkt'])
    expect(seen('p').at(-1)).toBe('Deze pagina vergelijkt je alleen met je eigen eerdere periodes. Ze stelt geen doel en noemt niets goed of slecht.')
  })
})

describe('the Dutch of the cards', () => {
  it('says gebruikelijk, never normaal or gewoon', () => {
    expect(JSON.stringify(nl.nutrition)).not.toMatch(/normaal|gewoon/i)
    expect(Object.keys(nl.nutrition.period).sort()).toEqual(Object.keys(en.nutrition.period).sort())
  })
})
