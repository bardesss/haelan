// @vitest-environment happy-dom
//
// The page around the real cards, hooks and a stubbed server. What a card or the panel says is in
// nutrition-hero, nutrition-cards and nutrition-panel; here is how the page puts them together.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act } from 'react'
import type { ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { DAILY_AGGS, METRICS } from '@haelan/core/metrics'
import { dayMetricTarget } from '@haelan/core/target-key'
import type { DailyBarChart } from '../src/charts/DailyBarChart.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { FoodLogRow, NutritionPeriodData } from '../src/data/periodTypes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { Nutrition } from '../src/pages/Nutrition.js'
import { navigate } from '../src/router.js'
import * as fixtures from './fixtures/nutritionPeriod.js'
import {
  NUTRITION_ALL_PARTLY, NUTRITION_DAY, NUTRITION_MONTH, NUTRITION_NEVER, NUTRITION_NO_CALORIES, NUTRITION_NOTHING, NUTRITION_ONLY_DRINKS,
  NUTRITION_ONLY_DRINK_TODAY, NUTRITION_ONLY_FOOD, NUTRITION_ONLY_TODAY, NUTRITION_QUARTER,
} from './fixtures/nutritionPeriod.js'
import { expectFocusRoundTrip } from './noteDialog.js'
import { flush } from './flush.js'
import { PERSON, WATCH, withQuery } from './sleepPageStub.js'

let charts: ComponentProps<typeof DailyBarChart>[] = []
vi.mock('../src/charts/DailyBarChart.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/charts/DailyBarChart.js')>()
  return {
    ...actual,
    DailyBarChart: (props: ComponentProps<typeof DailyBarChart>) => {
      charts.push(props)
      return <actual.DailyBarChart {...props} />
    },
  }
})
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

const PARTLY = '2026-12-20'
const CONFIRMED = '2026-12-14'
const EXCLUDED = '2026-12-11'

let container: HTMLDivElement
let root: Root
let restore: () => void = () => {}
beforeEach(() => {
  charts = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  restore()
  restore = () => {}
  container.remove()
})

interface Call { method: string, url: string, body: unknown }
interface Stub {
  period: NutritionPeriodData | ((url: string) => NutritionPeriodData)
  overrides?: () => unknown[]
  /** Whether food and drinks are stored; null refuses the request. */
  stored?: { food: boolean, drinks: boolean } | null
  write?: (call: Call) => [number, unknown]
  /** Whether the period now answers after everything else. */
  slowPeriod?: () => boolean
  /** What the answer on stored data waits for. */
  storedAfter?: Promise<void>
}
const URL_OF = {
  week: '/nutrition?range=week&on=2026-12-15', month: '/nutrition?range=month&on=2026-12-15',
  '3months': '/nutrition?range=3months&on=2026-12-15', year: '/nutrition?range=year&on=2026-12-15',
} as const

/** Mounts the whole page at `path`, settled; returns every request it made and ways to settle and to read everything again. */
async function page(stub: Stub, path: string = URL_OF.month, lng = 'en'): Promise<{ calls: Call[], settle: () => Promise<void>, readAgain: () => Promise<void> }> {
  act(() => { root.unmount() })
  root = createRoot(container)
  charts = []
  window.history.replaceState(null, '', path)
  const calls: Call[] = []
  restore()
  const original = globalThis.fetch
  restore = () => { globalThis.fetch = original }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const call = { method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null }
    calls.push(call)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (call.method !== 'GET') {
      const [status, body] = stub.write?.(call) ?? [500, { error: 'refused' }]
      return json(body, status)
    }
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/nutrition/period') && stub.slowPeriod?.() === true) await new Promise((resolve) => setTimeout(resolve, 60))
    if (url.includes('/nutrition/period')) return json(typeof stub.period === 'function' ? stub.period(url) : stub.period)
    if (url.includes('/nutrition/day/')) return json(NUTRITION_DAY)
    if (url.includes('/data-types')) {
      const { stored = { food: true, drinks: true } } = stub
      await stub.storedAfter
      if (stored === null) return json({ error: 'refused' }, 500)
      const type = (id: string, hasData: boolean) => ({ id, tier: 'daily', excluded: false, hasData, fromPhone: false })
      return json({ items: [type('nutrition-log', stored.food), type('hydration-log', stored.drinks)] })
    }
    if (url.includes('/sources')) return json({ items: [WATCH] })
    if (url.includes('/overrides')) return json({ items: stub.overrides?.() ?? [] })
    if (url.includes('/api/sync/status')) {
      return json({ running: false, lastFinishedAtMs: null, rebuild: { quarantined: false, droppedPages: 0, lastError: null, drops: [] } })
    }
    return json({ items: [] })
  }) as typeof fetch
  const { client, tree } = withQuery(<Nutrition />)
  act(() => { root.render(<I18nProvider lng={lng}>{tree}</I18nProvider>) })
  const settle = () => flush(client, () => container.innerHTML)
  await settle()
  const readAgain = async () => {
    act(() => { void client.invalidateQueries() })
    await settle()
  }
  return { calls, settle, readAgain }
}

const seen = (text: string | null | undefined) => text?.replaceAll('\u00a0', ' ')
const cards = () => [...container.querySelectorAll<HTMLElement>('section.card')]
const labelOf = (card: HTMLElement) => card.querySelector(':scope > .label')?.textContent
const cardLabels = () => cards().map(labelOf)
const cardFor = (label: string) => cards().find((card) => labelOf(card) === label)
/** Each card with its columns, in order. */
const layout = () => cards().map((card) => `${labelOf(card)} ${card.getAttribute('data-span')}`)
const button = (text: string) => [...container.querySelectorAll('button')].find((one) => one.textContent === text)
const press = (element: Element | null | undefined) => {
  if (!(element instanceof HTMLElement)) throw new Error('nothing to press')
  act(() => {
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    element.click()
  })
}
const panels = () => [...container.querySelectorAll('.point-panel')]
const titles = () => panels().map((panel) => panel.querySelector('.point-panel-title')?.textContent?.replace(/\s/g, ' '))
const actions = () => [...container.querySelectorAll('.point-panel-actions > *')].map((action) => action.textContent)
const rows = () => [...container.querySelectorAll<HTMLButtonElement>('button.weigh-in-row')]
const rowOf = (localDate: string, data: NutritionPeriodData = NUTRITION_MONTH) => rows()[data.log.findIndex((row) => row.localDate === localDate)]
const HERO_CHART = 'Calories eaten'
const DRINKS_CHART = 'Drinks'
const chartOf = (label: string) => charts.filter((chart) => chart.label === label).at(-1)
const tapBar = (label: string, from: string) => act(() => { chartOf(label)!.onOpen!(from) })
const listToggle = (label: string) => cardFor(label)!.querySelector('.period-list-toggle')

const HERO = 'Calories eaten a day'
const MACROS = 'Protein, carbs and fat'
const MEALS = 'Meals'
const DRINKS = 'Drinks'
const NUTRIENTS = 'More nutrients'
const LOG = 'Food log'
const HOW = 'How this works'

const monthWith = (localDate: string, change: Partial<FoodLogRow>): NutritionPeriodData =>
  ({ ...NUTRITION_MONTH, log: NUTRITION_MONTH.log.map((row) => (row.localDate === localDate ? { ...row, ...change } : row)) })

describe('the layout', () => {
  it('draws the cards in order, the smaller ones in twos', async () => {
    await page({ period: NUTRITION_MONTH })
    expect(layout()).toEqual([`${HERO} 12`, `${MACROS} 12`, `${MEALS} 6`, `${DRINKS} 6`, `${NUTRIENTS} 6`, `${LOG} 6`, `${HOW} 12`])
  })

  it('says the same in Dutch', async () => {
    await page({ period: NUTRITION_MONTH }, URL_OF.month, 'nl')
    expect(container.querySelector('h1')?.textContent).toBe('Voeding')
    expect(cardLabels()).toEqual(['Gegeten calorieën per dag', 'Eiwit, koolhydraten en vet', 'Maaltijden', 'Drinken', 'Meer voedingsstoffen',
      'Eetlogboek', 'Hoe dit werkt'])
  })

  it.each<[string, NutritionPeriodData, string[]]>([
    ['no drinks', NUTRITION_ONLY_FOOD, [`${HERO} 12`, `${MACROS} 12`, `${MEALS} 6`, `${NUTRIENTS} 6`, `${LOG} 12`, `${HOW} 12`]],
    ['no meals', { ...NUTRITION_MONTH, meals: null }, [`${HERO} 12`, `${MACROS} 12`, `${DRINKS} 6`, `${NUTRIENTS} 6`, `${LOG} 12`, `${HOW} 12`]],
    ['no nutrients', { ...NUTRITION_MONTH, nutrients: [] }, [`${HERO} 12`, `${MACROS} 12`, `${MEALS} 6`, `${DRINKS} 6`, `${LOG} 12`, `${HOW} 12`]],
    ['no macros', { ...NUTRITION_MONTH, macros: null }, [`${HERO} 12`, `${MEALS} 6`, `${DRINKS} 6`, `${NUTRIENTS} 6`, `${LOG} 6`, `${HOW} 12`]],
    ['no food', NUTRITION_ONLY_DRINKS, [`${DRINKS} 12`, `${HOW} 12`]],
    ['no calories', NUTRITION_NO_CALORIES, [`${MACROS} 12`, `${NUTRIENTS} 6`, `${LOG} 6`, `${HOW} 12`]],
    ['only a drink today', NUTRITION_ONLY_DRINK_TODAY, [`${HERO} 12`, `${DRINKS} 12`, `${HOW} 12`]],
    ['only today', NUTRITION_ONLY_TODAY, [`${HERO} 12`, `${LOG} 12`, `${HOW} 12`]],
  ])('leaves out a card without data and closes the row: %s', async (_name, period, expected) => {
    await page({ period })
    expect(layout()).toEqual(expected)
  })

  it('gives an opened list its own row and pairs the rest again', async () => {
    await page({ period: NUTRITION_MONTH })
    press(listToggle(NUTRIENTS))
    expect(layout().slice(2, 6)).toEqual([`${MEALS} 6`, `${DRINKS} 6`, `${NUTRIENTS} 12`, `${LOG} 12`])
    // Each list its own: one opens and closes without the other.
    expect(rows()).toHaveLength(7)
    press(listToggle(LOG))
    expect(rows()).toHaveLength(NUTRITION_MONTH.log.length)
    press(listToggle(NUTRIENTS))
    expect(rows()).toHaveLength(NUTRITION_MONTH.log.length)
    expect(layout().slice(2, 6)).toEqual([`${MEALS} 6`, `${DRINKS} 6`, `${NUTRIENTS} 12`, `${LOG} 12`])
    press(listToggle(LOG))
    expect(layout().slice(2, 6)).toEqual([`${MEALS} 6`, `${DRINKS} 6`, `${NUTRIENTS} 6`, `${LOG} 6`])
  })

  it('leaves no hole beside a list that opens between two cards', async () => {
    await page({ period: { ...NUTRITION_MONTH, meals: null } })
    press(listToggle(NUTRIENTS))
    expect(layout().slice(2, 5)).toEqual([`${DRINKS} 12`, `${NUTRIENTS} 12`, `${LOG} 12`])
    press(listToggle(NUTRIENTS))
    press(listToggle(LOG))
    expect(layout().slice(2, 5)).toEqual([`${DRINKS} 6`, `${NUTRIENTS} 6`, `${LOG} 12`])
  })

  it('shows both lists closed in a new period', async () => {
    const { settle } = await page({ period: NUTRITION_MONTH })
    press(listToggle(NUTRIENTS))
    press(listToggle(LOG))
    act(() => { navigate('/nutrition?range=month&on=2026-11-15') })
    await settle()
    expect([NUTRIENTS, LOG].map((label) => listToggle(label)?.getAttribute('aria-expanded'))).toEqual(['false', 'false'])
  })
})

describe('the control row', () => {
  it('exports the calories, the three macros and the drinks as daily sums, which the server knows', async () => {
    await page({ period: NUTRITION_MONTH }, `${URL_OF.month}&source=watch`)
    const exported = new URLSearchParams(container.querySelector('a[href*="/export?"]')!.getAttribute('href')!.split('?')[1])
    const metrics = exported.getAll('metric')
    expect(metrics).toEqual(['nutrition', 'protein', 'carbohydrates', 'total_fat', 'hydration'])
    expect(Object.fromEntries(['agg', 'from', 'to', 'source'].map((name) => [name, exported.get(name)])))
      .toEqual({ agg: 'sum', from: '2026-12-01', to: '2026-12-31', source: 'watch' })
    expect(DAILY_AGGS).toContain('sum')
    for (const metric of metrics) expect(METRICS[metric]?.aggs, metric).toContain('sum')
  })

  it('asks for the chosen source', async () => {
    const { calls } = await page({ period: NUTRITION_MONTH }, `${URL_OF.month}&source=watch`)
    expect(calls.some(({ url }) => url.includes('/nutrition/period') && url.includes('source=watch'))).toBe(true)
  })

  it('sends the Day tab to the dashboard', async () => {
    const { calls } = await page({ period: NUTRITION_MONTH }, '/nutrition?range=day&on=2026-12-15&source=watch')
    expect(window.location.pathname + window.location.search).toBe('/?day=2026-12-15')
    expect(calls.some(({ url }) => url.includes('/nutrition/period') && url.includes('range=day'))).toBe(false)
  })

  it.each(['week', 'month', '3months', 'year'] as const)('draws last year on %s only while it is compared', async (range) => {
    const data = range === '3months' || range === 'year' ? NUTRITION_QUARTER : NUTRITION_MONTH
    const period = { ...data, period: { ...data.period, range } }
    await page({ period }, URL_OF[range])
    expect(chartOf(HERO_CHART)!.lastYear).toBeNull()
    expect(button('Compare with last year')?.getAttribute('aria-pressed')).toBe('false')
    press(button('Compare with last year'))
    expect(chartOf(HERO_CHART)!.lastYear).toEqual(data.calories.lastYear)
    expect(cardFor(HERO)!.querySelector('.period-hero-captions')?.textContent).toContain('dashed = last year')
  })

  it('offers the comparison only when there are calories', async () => {
    await page({ period: NUTRITION_ONLY_DRINKS }, `${URL_OF.month}&compare=year`)
    expect(cardFor(DRINKS)).toBeDefined()
    expect(button('Compare with last year')).toBeUndefined()
    await page({ period: NUTRITION_ONLY_TODAY })
    expect(button('Compare with last year')).toBeDefined()
  })

  it('does not offer the comparison again while the next period loads, with only drinks', async () => {
    let slow = false
    const { settle } = await page({ period: NUTRITION_ONLY_DRINKS, slowPeriod: () => slow })
    slow = true
    act(() => { navigate('/nutrition?range=month&on=2026-11-15') })
    expect(cardFor(HOW)).toBeUndefined()
    expect(button('Compare with last year')).toBeUndefined()
    await settle()
    expect(cardFor(HOW)).toBeDefined()
    expect(button('Compare with last year')).toBeUndefined()
  })
})

describe('the states', () => {
  it.each([
    ['en', 'No food or drinks yet', 'Log in Google Health, or in a food app that shares with Health Connect and the haelan phone app. The page fills itself.'],
    ['nl', 'Nog geen eten of drinken',
      'Log in Google Health, of in een voedingsapp die deelt met Health Connect en de haelan-app op je telefoon. De pagina vult zich vanzelf.'],
  ])('is empty only for somebody who never logged anything (%s)', async (lng, title, detail) => {
    await page({ period: NUTRITION_NEVER, stored: { food: false, drinks: false } }, URL_OF.month, lng)
    expect(container.querySelector('.empty')?.textContent).toBe(`${title}${detail}`)
    expect(cards()).toHaveLength(1)
    expect(container.querySelector('.controls')).not.toBeNull()
  })

  it.each<[string, Stub['stored']]>([
    ['it cannot tell', null], ['there is food elsewhere', { food: true, drinks: false }], ['there are drinks elsewhere', { food: false, drinks: true }],
  ])('claims no such thing when %s', async (_name, stored) => {
    // As a chosen source without food answers: nothing in the period and nothing before it.
    await page({ period: NUTRITION_NEVER, stored }, `${URL_OF.month}&source=watch`)
    expect(container.querySelector('.empty')).toBeNull()
    expect(cardLabels()).toEqual([HERO, HOW])
    expect(cardFor(HERO)!.textContent).toContain('Nothing logged this month')
  })

  it('is not empty while it is still asking whether anything is stored', async () => {
    let answer = () => {}
    const storedAfter = new Promise<void>((resolve) => { answer = resolve })
    const settled = page({ period: NUTRITION_NEVER, stored: { food: false, drinks: false }, storedAfter })
    await vi.waitFor(() => { expect(cardFor(HERO)).toBeDefined() })
    expect(container.querySelector('.empty')).toBeNull()
    answer()
    await settled
    expect(container.querySelector('.empty')).not.toBeNull()
  })

  it.each<[string, NutritionPeriodData, string]>([
    ['nothing in the period', NUTRITION_NOTHING, 'Nothing logged this month. Last logged: Sat, Nov 14'],
    ['only a drink today', NUTRITION_ONLY_DRINK_TODAY, 'No finished day yet'],
    ['only food today', NUTRITION_ONLY_TODAY, 'No finished day yet'],
    ['every day partly logged', NUTRITION_ALL_PARTLY, 'Every finished day with food looks partly logged'],
    ['the only day excluded', { ...NUTRITION_NOTHING, log: [{ localDate: '2026-12-11', kcal: null, entries: 4, state: 'excluded', overrideId: 'x' }] },
      'The only finished day with food is excluded, so there is no average'],
  ])('says why there is no figure: %s', async (_name, period, said) => {
    await page({ period })
    expect(seen(cardFor(HERO)!.querySelector('.workout-hero-line')?.textContent)).toBe(said)
    expect(container.querySelector('.empty')).toBeNull()
  })

  const STATES = Object.entries(fixtures).filter(([name]) => name !== 'NUTRITION_DAY') as [string, NutritionPeriodData][]
  it.each(STATES.flatMap(([name, data]) => ['en', 'nl'].map((lng) => [name, lng, data] as const)))(
    'calls nothing good or bad: %s (%s)', async (_name, lng, data) => {
      await page({ period: data }, `${URL_OF[data.period.range]}&compare=year`, lng)
      const plain = () => {
        expect(container.querySelector('.card')).not.toBeNull()
        expect(container.querySelector('.better, .worse, .is-out, .period-good, .night-row-dot')).toBeNull()
        expect(container.textContent).not.toContain('✦')
        expect(container.textContent).not.toMatch(/\bnutrition\.[a-z]|undefined|NaN/)
      }
      plain()
      const states = new Set<string>()
      const first = data.drinksToday === null ? 0 : 1
      for (const [index, row] of rows().entries()) {
        // Today's row in the drinks comes before the food log's.
        const state = index < first ? 'drinksToday' : data.log[index - first]!.state
        if (states.has(state)) continue
        states.add(state)
        press(row)
        expect(panels()).toHaveLength(1)
        plain()
      }
    })
})

describe('the open panel', () => {
  it('is the same from the calories and the food log, and stands where it was opened', async () => {
    const { settle } = await page({ period: NUTRITION_MONTH })
    tapBar(HERO_CHART, '2026-12-22')
    await settle()
    expect(titles()).toEqual(['Tuesday, December 22'])
    expect(cardFor(HERO)!.querySelector('.period-hero-panel .point-panel')).not.toBeNull()
    const said = panels()[0]!.textContent
    press(rowOf('2026-12-22'))
    await settle()
    expect(panels().map((panel) => panel.textContent)).toEqual([said])
    expect(cardFor(LOG)!.querySelector('.period-hero-panel .point-panel')).not.toBeNull()
  })

  it('is one at a time, over all three places', async () => {
    await page({ period: NUTRITION_MONTH })
    tapBar(HERO_CHART, '2026-12-22')
    tapBar(DRINKS_CHART, '2026-12-21')
    expect(titles()).toEqual(['Monday, December 21'])
    expect(cardFor(DRINKS)!.querySelector('.point-panel')).not.toBeNull()
    act(() => { rowOf('2026-12-22')!.click() })
    expect(titles()).toEqual(['Tuesday, December 22'])
    tapBar(HERO_CHART, '2026-12-21')
    expect(titles()).toEqual(['Monday, December 21'])
    expect(cardFor(LOG)!.querySelector('.point-panel')).toBeNull()
  })

  it.each([
    ['period', '/nutrition?range=month&on=2026-11-15'], ['source', `${URL_OF.month}&source=watch`],
  ])('closes with a change of %s, and stays closed on the way back', async (_name, elsewhere) => {
    const { settle } = await page({ period: NUTRITION_MONTH })
    tapBar(DRINKS_CHART, '2026-12-21')
    expect(panels()).toHaveLength(1)
    for (const path of [elsewhere, URL_OF.month]) {
      act(() => { navigate(path) })
      await settle()
      expect(cardFor(DRINKS)).toBeDefined()
      expect(panels(), path).toHaveLength(0)
    }
  })

  it.each([
    ['the calories', 'Calories eaten', () => tapBar(HERO_CHART, '2026-12-22')],
    ['the food log', 'Calories eaten', () => press(rowOf('2026-12-22'))],
    ['the drinks', 'Drinks', () => tapBar(DRINKS_CHART, '2026-12-22')],
  ])('excludes what it was opened from: %s', async (_name, metric, open) => {
    await page({ period: NUTRITION_MONTH })
    open()
    press(button('Exclude the day or add a note'))
    expect(panels()).toHaveLength(0)
    expect(container.querySelector('.annotate-panel h2')?.textContent).toBe(`${metric} on Dec 22, 2026`)
  })

  it.each(['3months', 'year'] as const)('is a week\'s from a bar on %s, and a day\'s from the food log', async (range) => {
    const period = { ...NUTRITION_QUARTER, period: { ...NUTRITION_QUARTER.period, range } }
    await page({ period }, `${URL_OF[range]}&compare=year&source=watch`)
    for (const [chart, label] of [[HERO_CHART, HERO], [DRINKS_CHART, DRINKS]] as const) {
      tapBar(chart, '2026-10-05')
      expect(titles()).toEqual(['Oct 5 – 11, 2026'])
      expect(actions()).toEqual(['View week'])
      expect(cardFor(label)!.querySelector('.point-panel-actions a')?.getAttribute('href'))
        .toBe('/nutrition?range=week&on=2026-10-05&source=watch&compare=year')
    }
    press(rowOf('2026-12-22', NUTRITION_QUARTER))
    expect(titles()).toEqual(['Tuesday, December 22'])
  })

  it.each([['without calories', { calories: null }], ['without that week', { calories: { ...NUTRITION_QUARTER.calories, weeks: [] } }]] as const)(
    'never turns a week into a day when a new read comes %s, and leaves it closed after that', async (_name, change) => {
      let later = false
      const { readAgain } = await page({ period: () => (later ? { ...NUTRITION_QUARTER, ...change } as NutritionPeriodData : NUTRITION_QUARTER) }, URL_OF['3months'])
      tapBar(HERO_CHART, '2026-10-05')
      expect(titles()).toEqual(['Oct 5 – 11, 2026'])
      later = true
      await readAgain()
      expect(cardFor(LOG)).toBeDefined()
      expect(titles()).toEqual([])
      later = false
      await readAgain()
      expect(chartOf(HERO_CHART)).toBeDefined()
      expect(titles()).toEqual([])
    })

  const { calories } = NUTRITION_QUARTER
  it.each([
    ['its chart when only its bar is gone', { calories: { ...calories, weeks: calories.weeks.filter((week) => week.from !== '2026-10-05') } },
      () => cardFor(HERO)!.querySelector('.chart-keys button[tabindex="0"]')],
    ['the title when the chart is gone too', { calories: null }, () => container.querySelector('h1')],
  ])('gives the focus of a week that vanished to %s', async (_name, change, target) => {
    let later = false
    const { readAgain } = await page({ period: () => (later ? { ...NUTRITION_QUARTER, ...change } as NutritionPeriodData : NUTRITION_QUARTER) }, URL_OF['3months'])
    const bar = [...cardFor(HERO)!.querySelectorAll<HTMLButtonElement>('.chart-keys button')]
      .find((one) => one.getAttribute('aria-label')!.includes('Oct 5'))!
    act(() => { bar.focus(); bar.click() })
    act(() => { container.querySelector<HTMLButtonElement>('.point-panel-close')!.focus() })
    later = true
    await readAgain()
    expect(titles()).toEqual([])
    expect(target()).not.toBeNull()
    expect(document.activeElement).toBe(target())
  })

  it('opens from the keyboard and gives the focus back to its bar', async () => {
    await page({ period: NUTRITION_MONTH })
    const bar = cardFor(DRINKS)!.querySelector<HTMLButtonElement>('.chart-keys button[tabindex="0"]')!
    act(() => { bar.focus(); bar.click() })
    const close = container.querySelector<HTMLButtonElement>('.point-panel-close')!
    act(() => { close.focus(); close.click() })
    expect(panels()).toHaveLength(0)
    expect(document.activeElement).toBe(bar)
  })

  it('leaves the charts alone when a panel opens', async () => {
    await page({ period: NUTRITION_MONTH, overrides: () => [EXCLUSION] })
    const before = [HERO_CHART, DRINKS_CHART].map((label) => chartOf(label)!)
    press(rows()[0])
    for (const [index, label] of [HERO_CHART, DRINKS_CHART].entries()) {
      const after = chartOf(label)!
      expect(after).not.toBe(before[index])
      for (const key of ['bars', 'band', 'lastYear', 'axis', 'onOpen'] as const) expect(after[key], `${label} ${key}`).toBe(before[index]![key])
    }
  })
})

const override = (id: string, localDate: string, action: string, metric = 'nutrition') => ({
  id, scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action, correctedValue: null, reason: 'on holiday',
})
// The id the period's own row has.
const EXCLUSION = override('excluded-1', EXCLUDED, 'exclude')
const applied = (id: string, localDate: string) => ({ id, affected: { from: localDate, to: localDate }, applied: true })

describe('the focus, through "Exclude the day or add a note"', () => {
  const DAY = '2026-12-22'
  const barOf = (label: string) =>
    [...cardFor(label)!.querySelectorAll<HTMLButtonElement>('.chart-keys button')].find((one) => one.getAttribute('aria-label')?.includes('Dec 22'))
  const dialog = () => container.querySelector<HTMLElement>('.annotate-panel')
  const openDialog = (opener: HTMLElement) => {
    act(() => { opener.focus(); opener.click() })
    const annotate = button('Exclude the day or add a note')!
    act(() => { annotate.focus(); annotate.click() })
    expect(dialog()).not.toBeNull()
    // Nothing under the dialog takes it meanwhile.
    expect(document.activeElement).toBe(dialog()!.querySelector('h2'))
  }
  const PLACES: [string, string, () => HTMLElement][] = [
    ['the calories', 'nutrition', () => barOf(HERO)!], ['the drinks', 'hydration', () => barOf(DRINKS)!], ['the food log', 'nutrition', () => rowOf(DAY)!],
  ]

  it.each(PLACES)('comes back when it is cancelled, from %s', async (_name, _metric, opener) => {
    await page({ period: NUTRITION_MONTH })
    openDialog(opener())
    const close = dialog()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!
    act(() => { close.focus(); close.click() })
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(opener())
  })

  it.each(PLACES)('comes back after a mouse or a finger too, from %s', async (_name, metric, opener) => {
    await page({ period: NUTRITION_MONTH })
    expectFocusRoundTrip(() => {
      if (opener() === rowOf(DAY)) press(opener())
      else tapBar(metric === 'nutrition' ? HERO_CHART : DRINKS_CHART, DAY)
      act(() => { button('Exclude the day or add a note')!.click() })
    }, () => (opener() === rowOf(DAY) ? opener() : opener().closest('.chart-keys')!.querySelector('[tabindex="0"]')))
  })

  it.each(PLACES)('comes back when the day is excluded, from %s', async (_name, metric, opener) => {
    let excluded = false
    const without = (section: NutritionPeriodData['calories']) => (section === null ? null : {
      ...section, figure: { ...section.figure, daily: section.figure.daily.filter(({ from }) => from !== DAY) },
    })
    const after = (metric === 'nutrition'
      ? { ...monthWith(DAY, { state: 'excluded', overrideId: 'o3' }), calories: without(NUTRITION_MONTH.calories) }
      : { ...NUTRITION_MONTH, drinks: without(NUTRITION_MONTH.drinks as unknown as NutritionPeriodData['calories']) }) as NutritionPeriodData
    const { calls, settle } = await page({
      period: () => (excluded ? after : NUTRITION_MONTH),
      overrides: () => (excluded ? [override('o3', DAY, 'exclude', metric)] : []),
      write: () => { excluded = true; return [200, applied('o3', DAY)] },
      slowPeriod: () => excluded,
    })
    openDialog(opener())
    const reason = dialog()!.querySelector<HTMLInputElement>('form input')!
    act(() => {
      reason.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(reason, 'on holiday')
      reason.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => { dialog()!.querySelector<HTMLButtonElement>('[type="submit"]')!.click() })
    await settle()
    expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(1)
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(opener())
    if (metric === 'hydration' || opener() !== rowOf(DAY)) expect(document.activeElement?.getAttribute('aria-label')).toContain('on holiday')
  })
})

describe('putting a day right', () => {
  it.each([
    ['the calories', () => tapBar(HERO_CHART, PARTLY)],
    ['the food log', () => press(rowOf(PARTLY))],
  ])('marks a day complete and undoes it with the id of the new read, from %s', async (_name, open) => {
    let confirmed = false
    const { calls, settle } = await page({
      period: () => (confirmed ? monthWith(PARTLY, { state: 'confirmed', overrideId: 'new' }) : NUTRITION_MONTH),
      write: ({ method }) => { confirmed = method === 'POST'; return [200, applied('new', PARTLY)] },
    })
    open()
    await settle()
    const complete = button('This day was complete')!
    act(() => { complete.focus() })
    press(complete)
    await settle()
    expect(calls.filter(({ method }) => method === 'POST').map(({ body }) => body)).toEqual([expect.objectContaining({
      action: 'confirm', targetKey: dayMetricTarget({ localDate: PARTLY, metric: 'nutrition' }),
    })])
    expect(actions()).toContain('Undo')
    expect(panels()[0]!.contains(document.activeElement)).toBe(true)
    press(button('Undo'))
    await settle()
    expect(calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)).toEqual(['/api/v1/p/p1/overrides/new'])
    expect(actions()).toContain('This day was complete')
    expect(panels()[0]!.contains(document.activeElement)).toBe(true)
  })

  it('puts an excluded day back from its bar and gives the focus back to it', async () => {
    let back = false
    const { calories } = NUTRITION_MONTH
    const template = calories.figure.daily[0]!
    const daily = [...calories.figure.daily, { ...template, from: EXCLUDED, to: EXCLUDED, value: 2010 }].sort((a, b) => a.from.localeCompare(b.from))
    const returned = {
      ...monthWith(EXCLUDED, { state: 'logged', kcal: 2010, overrideId: null }),
      calories: { ...calories, figure: { ...calories.figure, daily } },
    } as NutritionPeriodData
    const { calls, settle } = await page({
      period: () => (back ? returned : NUTRITION_MONTH),
      overrides: () => (back ? [] : [EXCLUSION]),
      write: () => { back = true; return [200, applied('excluded-1', EXCLUDED)] },
      // The overrides come first, so for a moment the day has neither a note nor a value, and no bar.
      slowPeriod: () => back,
    })
    const barOf = (words: string) =>
      [...cardFor(HERO)!.querySelectorAll<HTMLButtonElement>('.chart-keys button')].find((one) => one.getAttribute('aria-label')?.includes(words))
    const bar = barOf('on holiday')!
    act(() => { bar.focus(); bar.click() })
    const putBack = button('Put back')!
    act(() => { putBack.focus() })
    press(putBack)
    await settle()
    expect(calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)).toEqual(['/api/v1/p/p1/overrides/excluded-1'])
    expect(panels()).toHaveLength(0)
    expect(seen(document.activeElement?.getAttribute('aria-label'))).toContain('2,010 kcal')
  })

  it.each([['month', NUTRITION_MONTH], ['3months', NUTRITION_QUARTER]] as const)(
    'opens the drinks of today from their row, without any food logged (%s)', async (range, data) => {
      const { calls } = await page({ period: { ...data, log: data.log.filter((row) => row.localDate !== '2026-12-23'), drinksToday: { milliliters: 600 } } }, URL_OF[range])
      const row = cardFor(DRINKS)!.querySelector<HTMLButtonElement>('button.weigh-in-row')!
      press(row)
      expect(titles()).toEqual(['Wednesday, December 23'])
      expect(row.nextElementSibling?.querySelector('.point-panel')).not.toBeNull()
      expect(calls.some(({ url }) => url.includes('/nutrition/day/2026-12-23'))).toBe(true)
      press(container.querySelector('.point-panel-close'))
      expect(panels()).toHaveLength(0)
      expect(document.activeElement).toBe(row)
      // The dialog of the whole day is about the drinks.
      press(row)
      press(button('Exclude the day or add a note'))
      expect(container.querySelector('.annotate-panel h2')?.textContent).toMatch(/Dec 23, 2026/)
      expect(container.querySelector('.annotate-panel h2')?.textContent).not.toMatch(/Calories/)
    })

  it('puts excluded drinks back from the drinks chart', async () => {
    let back = false
    const { calls, settle } = await page({
      period: NUTRITION_MONTH, overrides: () => (back ? [] : [override('o2', '2026-12-22', 'exclude', 'hydration')]),
      write: () => { back = true; return [200, applied('o2', '2026-12-22')] },
    })
    tapBar(DRINKS_CHART, '2026-12-22')
    press(button('Put the drinks back'))
    await settle()
    expect(calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)).toEqual(['/api/v1/p/p1/overrides/o2'])
    expect(panels()).toHaveLength(0)
  })

  it('keeps the panel open with a message when it fails, and starts without it the next time', async () => {
    const { settle } = await page({ period: NUTRITION_MONTH, write: () => [500, { error: 'internal' }] })
    press(rowOf(PARTLY))
    press(button('This day was complete'))
    await settle()
    expect(panels()[0]!.querySelector('[role="alert"]')).not.toBeNull()
    press(container.querySelector('.point-panel-close'))
    tapBar(HERO_CHART, PARTLY)
    expect(panels()[0]!.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows no words of its own as a note on a confirmed day', async () => {
    await page({ period: NUTRITION_MONTH, overrides: () => [EXCLUSION, { ...override('confirmed-1', CONFIRMED, 'confirm'), reason: 'Marked as complete on the Nutrition page' }] })
    const notes = chartOf(HERO_CHART)!.bars.flatMap((bar) => (bar.note === null ? [] : [[bar.from, bar.note]]))
    expect(notes).toEqual([[EXCLUDED, 'on holiday']])
  })
})
