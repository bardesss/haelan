// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import * as echarts from 'echarts'
import { dayMetricTarget } from '@haelan/core/target-key'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { NutritionPeriodData } from '../src/data/periodTypes.js'
import type { StoredOverride } from '../src/data/useAnnotations.js'
import { I18nProvider } from '../src/i18n/index.js'
import { NutritionHero } from '../src/pages/nutrition/NutritionHero.js'
import { nutritionState } from '../src/pages/nutrition/nutritionText.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import * as fixtures from './fixtures/nutritionPeriod.js'

const { NUTRITION_DAY: _day, ...PERIODS } = fixtures
const { NUTRITION_MONTH, NUTRITION_QUARTER, NUTRITION_ALL_PARTLY, NUTRITION_ONLY_TODAY, NUTRITION_THIN_USUAL } = fixtures

let container: HTMLDivElement
let root: Root
const realMatchMedia = window.matchMedia
beforeEach(() => {
  for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  window.matchMedia = realMatchMedia
})

type Props = Parameters<typeof NutritionHero>[0]
const OVERRIDES: StoredOverride[] = [{
  id: 'excluded-1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: '2026-12-11', metric: 'nutrition' }),
  action: 'exclude', correctedValue: null, reason: 'Birthday dinner',
}]
const draw = (data: NutritionPeriodData, props: Partial<Props> = {}, lng = 'en') => act(() => {
  root.render(<I18nProvider lng={lng}>
    <NutritionHero data={data} state={nutritionState(data, true)} overrides={undefined} comparing={false} onOpen={() => {}} panel={null} {...props} />
  </I18nProvider>)
})
const seen = (selector: string) => [...container.querySelectorAll(selector)].map((node) => node.textContent?.replaceAll('\u00a0', ' '))
const chart = () => container.querySelector<HTMLDivElement>('div[role="img"]')
type Series = { type: string, markArea?: { data: { yAxis: number }[][] } }
const series = () => (echarts.getInstanceByDom(chart()!)!.getOption() as unknown as { series: Series[] }).series
const line = () => series().find((one) => one.type === 'line')

describe('the hero', () => {
  it('leads with the average, its verdict and what it rests on, then the chart and its captions', () => {
    draw(NUTRITION_MONTH)
    expect(container.textContent).toContain('Calories eaten a day')
    expect(seen('.detail-hero-value')).toEqual(['2,070 kcal'])
    expect(seen('.detail-verdict')).toEqual(['below your usual 2,140 – 2,180 kcal for a month, last 12 months'])
    expect(seen('.workout-hero-line')).toHaveLength(3)
    expect(seen('.period-hero-captions p')).toEqual(['striped = looks partly logged · shaded = your usual', 'tap a day for what you ate'])
    expect(series()[0]!.markArea!.data).toMatchObject([[{ yAxis: 2140 }, { yAxis: 2180 }]])
    expect(container.querySelectorAll('tbody tr').length).toBeGreaterThan(0)
  })

  it('says it all in Dutch', () => {
    draw(NUTRITION_MONTH, {}, 'nl')
    expect(container.textContent).toContain('Gegeten calorieën per dag')
    expect(seen('.detail-hero-value')).toEqual(['2.070 kcal'])
    expect(seen('.period-hero-captions p'))
      .toEqual(['gestreept = lijkt deels gelogd · band = je gebruikelijke bereik', 'tik op een dag om te zien wat je at'])
  })

  it('says what a week\'s bar is', () => {
    draw(NUTRITION_QUARTER)
    expect(seen('.period-hero-captions p'))
      .toEqual(["each bar: a week's average, from 3 logged days · shaded = your usual", 'tap a week for the figures'])
  })

  it('shades nothing and says so without a usual', () => {
    draw(NUTRITION_THIN_USUAL)
    expect(seen('.detail-verdict')).toEqual(['not enough history for a usual yet'])
    expect(series()[0]!.markArea).toBeUndefined()
    expect(seen('.period-hero-captions p')).toEqual(['tap a day for what you ate'])
  })

  it('draws last year and names it only while it is compared', () => {
    draw(NUTRITION_MONTH)
    expect(line()).toBeUndefined()
    draw(NUTRITION_MONTH, { comparing: true })
    expect(line()).toBeDefined()
    expect(seen('.period-hero-captions p')[0]).toBe('striped = looks partly logged · shaded = your usual · dashed = last year')
    draw(NUTRITION_THIN_USUAL, { comparing: true })
    expect(seen('.period-hero-captions p')).toEqual(['tap a day for what you ate'])
  })

  it('draws the striped bars of a period without a figure', () => {
    draw(NUTRITION_ALL_PARTLY)
    expect(seen('.detail-hero-value')).toEqual([])
    expect(seen('.workout-hero-line')).toEqual(['Every finished day with food looks partly logged'])
    expect(chart()).not.toBeNull()
  })

  it('draws no chart without a bar', () => {
    draw(NUTRITION_ONLY_TODAY)
    expect(seen('.workout-hero-line')).toEqual(['No finished day yet'])
    expect(chart()).toBeNull()
    expect(seen('.period-hero-captions')).toEqual([])
  })

  it.each([['entries without calories', fixtures.NUTRITION_NO_CALORIES], ['only drinks', fixtures.NUTRITION_ONLY_DRINKS]])(
    'is absent without calories: %s', (_name, data) => {
      draw(data)
      expect(container.innerHTML).toBe('')
    })

  it('says in its place that nothing was logged', () => {
    draw(fixtures.NUTRITION_NOTHING)
    expect(seen('.workout-hero-line')).toEqual(['Nothing logged this month. Last logged: Sat, Nov 14'])
  })

  it('opens the bar that is pressed and holds the panel', () => {
    const onOpen = vi.fn()
    draw(NUTRITION_MONTH, { onOpen, panel: <p>the day</p> })
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label*="Dec 22, 2026"]')!.click() })
    expect(onOpen).toHaveBeenCalledWith('2026-12-22')
    expect(seen('.period-hero-panel')).toEqual(['the day'])
  })

  // Excluding the only day with calories takes the section away under the panel that did it.
  it('keeps an open panel when the calories go', () => {
    draw(fixtures.NUTRITION_NO_CALORIES, { panel: <p>the day</p> })
    expect(seen('.period-hero-panel')).toEqual(['the day'])
    expect(chart()).toBeNull()
    draw(fixtures.NUTRITION_NOTHING, { panel: <p>the day</p> })
    expect(seen('.period-hero-panel')).toEqual(['the day'])
  })

  it('is 260 high, and 210 on a phone', () => {
    draw(NUTRITION_MONTH)
    expect(chart()!.style.height).toBe('260px')
    act(() => { root.unmount() })
    root = createRoot(container)
    window.matchMedia = ((query: string) => (query !== PHONE_MEDIA_QUERY ? realMatchMedia.call(window, query) : {
      matches: true, media: query, addEventListener() {}, removeEventListener() {},
    })) as typeof window.matchMedia
    draw(NUTRITION_MONTH)
    expect(chart()!.style.height).toBe('210px')
  })

  // The page re-renders for a press or a refetch without changing what is drawn.
  it.each<[string, Partial<Props>]>([['plain', {}], ['compared, with overrides', { comparing: true, overrides: OVERRIDES }]])(
    'keeps the chart through a render that changes nothing: %s', (_name, props) => {
    draw(NUTRITION_MONTH, props)
    const before = echarts.getInstanceByDom(chart()!)
    draw(NUTRITION_MONTH, { ...props, panel: <p>open</p> })
    expect(echarts.getInstanceByDom(chart()!)).toBe(before)
  })
})

it.each(Object.entries(PERIODS))('uses no toned class in any state: %s', (_name, data) => {
  draw(data, { comparing: true })
  expect(container.querySelector('.better, .worse, .is-out, .period-good')).toBeNull()
  expect(container.textContent).not.toContain('\u2726')
})
