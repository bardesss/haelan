// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as echarts from 'echarts'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { Sparkline } from '../src/charts/Sparkline.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { BodyFigure, PeriodHeader, PeriodRange, WeightPeriodData } from '../src/data/periodTypes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MadeOf } from '../src/pages/weight/MadeOf.js'
import { WeightHero } from '../src/pages/weight/WeightHero.js'
import { useBodyLabel } from '../src/pages/weight/labels.js'
import { weightPeriod } from './fixtures/weightPeriod.js'

let strips: ComponentProps<typeof Sparkline>[] = []
vi.mock('../src/charts/Sparkline.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/charts/Sparkline.js')>()
  return {
    ...actual,
    Sparkline: (props: ComponentProps<typeof Sparkline>) => {
      strips.push(props)
      return <actual.Sparkline {...props} />
    },
  }
})
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  strips = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

const NB = '\u00a0'
const seen = (text: string | null | undefined) => text?.replaceAll(NB, ' ')
const mount = (node: ReactNode, lng = 'en') => act(() => { root.render(<I18nProvider lng={lng}>{node}</I18nProvider>) })
const lines = () => [...container.querySelectorAll('.workout-hero-line')].map((line) => seen(line.textContent))
const bold = () => [...container.querySelectorAll('.workout-hero-line strong')].map((run) => seen(run.textContent))

const CHART = <div data-testid="chart" />
const hero = (overrides: Partial<WeightPeriodData> = {}, lng = 'en', chart: ReactNode = CHART, panel: ReactNode = null) =>
  mount(<WeightHero data={weightPeriod(overrides)} chart={chart} panel={panel} />, lng)

const MONTH = weightPeriod()
const RANGES: Record<PeriodRange, PeriodHeader> = {
  week: { ...MONTH.period, range: 'week', from: '2026-12-21', to: '2026-12-27', periodDays: 7, daysSoFar: 3 },
  month: MONTH.period,
  '3months': { ...MONTH.period, range: '3months', from: '2026-10-01', periodDays: 92, daysSoFar: 84 },
  year: { ...MONTH.period, range: 'year', from: '2026-01-01', periodDays: 365, daysSoFar: 357 },
}
const figure = (overrides: Partial<BodyFigure>): BodyFigure => ({ ...MONTH.weight!, ...overrides })
const EMPTY: Partial<WeightPeriodData> = {
  weight: null, usual: null, usualReason: null, parts: [], readings: [],
  yearAgo: { line: null, change: null, points: [] }, last: { localDate: '2025-11-03', value: 80800 },
}
const ONE: Partial<WeightPeriodData> = {
  weight: figure({ change: null, direction: null, reason: 'few-readings', points: MONTH.weight!.points.slice(-1) }),
}
const STALE: Partial<WeightPeriodData> = {
  period: RANGES.year, weight: figure({ lastDate: '2026-03-12', stale: true }), usual: null, usualReason: 'year',
  last: { localDate: '2026-03-12', value: 84400 },
}

describe('the hero', () => {
  it('prints the smoothed weight and a line for each thing it says', () => {
    hero()
    expect(container.querySelector('h2.label')?.textContent).toBe('Weight, smoothed')
    expect(container.querySelector('.dash-headline')?.textContent).toBe(`84.7${NB}kg`)
    expect(lines()).toEqual([
      'Going down: 0.8 kg so far this month',
      'more than your usual by day 23 of a month, 0.2 kg down to 0.3 kg up, last 12 months',
      'Last weigh-in: 84.4 kg on Wed, Dec 23',
      '0.4 kg lower than a year ago',
    ])
  })

  it('says the same in Dutch', () => {
    hero({}, 'nl')
    expect(container.querySelector('h2.label')?.textContent).toBe('Gewicht, afgevlakt')
    expect(container.querySelector('.dash-headline')?.textContent).toBe(`84,7${NB}kg`)
    expect(lines()).toEqual([
      'Gaat omlaag: tot nu toe 0,8 kg deze maand',
      'meer dan gebruikelijk voor jou op dag 23 van een maand, 0,2 kg omlaag tot 0,3 kg omhoog, afgelopen 12 maanden',
      'Laatste weging: 84,4 kg op wo 23 dec',
      '0,4 kg lager dan een jaar geleden',
    ])
    expect([...container.querySelectorAll('.dash-caption')].map((caption) => caption.textContent))
      .toEqual(['cirkels = wegingen · lijn = je afgevlakte gewicht', 'tik op een weging voor de details'])
  })

  it('sets the figure each line turns on in bold', () => {
    hero()
    expect(bold()).toEqual(['0.8 kg', '84.4 kg', '0.4 kg lower'])
  })

  it('draws the chart under the words across the card, not beside them, with its captions', () => {
    hero()
    const chart = container.querySelector('[data-testid="chart"]')!
    expect(chart.closest('.dash-lead')).toBeNull()
    expect(chart.closest('.period-hero-strip')?.previousElementSibling?.className).toContain('dash-lead')
    const [caption, hint] = container.querySelectorAll('.period-hero-captions .dash-caption')
    expect(caption!.textContent).toBe('circles = weigh-ins · line = your smoothed weight')
    expect(hint!.textContent).toBe('tap a weigh-in for its details')
    // The class a phone hides, where the chart's own tap control says it.
    expect(hint!.className).toContain('period-hero-hint')
  })

  it('draws neither a chart nor its captions without one', () => {
    hero(EMPTY, 'en', null)
    expect(container.querySelector('.period-hero-strip')).toBeNull()
    expect(container.querySelector('.period-hero-captions')).toBeNull()
  })

  it('anchors the panel under the chart, and keeps it without one', () => {
    hero({}, 'en', CHART, <p>panel</p>)
    expect(container.querySelector('.period-hero-strip > .period-hero-panel')?.textContent).toBe('panel')
    hero(EMPTY, 'en', null, <p>panel</p>)
    expect(container.querySelector('.period-hero-strip > .period-hero-panel')?.textContent).toBe('panel')
    expect(container.querySelector('.period-hero-captions')).toBeNull()
  })

  it.each([
    ['en', 'No weigh-ins this month', 'Last weigh-in: 80.8 kg on Mon, Nov 3, 2025'],
    ['nl', 'Geen wegingen deze maand', 'Laatste weging: 80,8 kg op ma 3 nov 2025'],
  ])('says there were no weigh-ins, and when the last one was (%s)', (lng, none, last) => {
    hero(EMPTY, lng, null)
    expect(container.querySelector('.dash-headline')).toBeNull()
    expect(lines()).toEqual([none, last])
  })

  it('says a period before the first weigh-in has none, and draws nothing for someone who was never weighed', () => {
    hero({ ...EMPTY, last: null }, 'en', null)
    expect(lines()).toEqual(['No weigh-ins this month'])
    hero({ ...EMPTY, last: null, months: [] }, 'en', null)
    expect(container.innerHTML).toBe('')
  })

  it('gives one reading its value and no direction, usual or range', () => {
    hero(ONE)
    expect(container.querySelector('.dash-headline')?.textContent).toBe(`84.7${NB}kg`)
    expect(lines()).toEqual(['Too few weigh-ins this month for a direction', 'Last weigh-in: 84.4 kg on Wed, Dec 23',
      '0.4 kg lower than a year ago'])
  })

  it.each([
    ['en', '2026-03-12', 'as of March 12'], ['nl', '2026-03-12', 'per 12 maart'],
    ['en', '2025-03-12', 'as of March 12, 2025'], ['nl', '2025-03-12', 'per 12 maart 2025'],
  ])('dates a stale value beside it (%s, %s)', (lng, lastDate, said) => {
    hero({ ...STALE, weight: figure({ lastDate, stale: true }) }, lng)
    expect(container.querySelector('.dash-headline')?.nextElementSibling?.textContent).toBe(said)
  })
})

function Made({ parts, range = 'month' }: { parts: BodyFigure[], range?: PeriodRange }) {
  const labelOf = useBodyLabel()
  return <MadeOf parts={parts} range={range} period={RANGES[range]} labelOf={labelOf} />
}
const made = (parts = MONTH.parts, range: PeriodRange = 'month', lng = 'en') => {
  strips = []
  mount(<Made parts={parts} range={range} />, lng)
}
const texts = (selector: string) => [...container.querySelectorAll(selector)].map((node) => seen(node.textContent))
const tableRows = (index: number) => [...container.querySelectorAll('table')[index]!.querySelectorAll('tbody tr')]
  .map((row) => [...row.children].map((cell) => seen(cell.textContent)))

describe('what it is made of', () => {
  it('gives each part its label, value and direction', () => {
    made()
    expect(container.querySelector('h2.label')?.textContent).toBe('What it is made of')
    expect(texts('.figure-row-label')).toEqual(['Body fat', 'Body fat', 'The rest'])
    expect(texts('.figure-row-value')).toEqual(['28.4 %', '24.1 kg', '60.6 kg'])
    expect(texts('.figure-row-verdict')).toEqual(['going down: 1.4 percentage points this month',
      'going down: 1.4 kg this month', 'going up: 0.6 kg this month'])
    expect(container.querySelector('.dash-caption')?.textContent)
      .toBe('Your scale estimates these figures. The rest is everything that is not fat: muscle, bone, water and organs.')
  })

  it('says the same in Dutch', () => {
    made(MONTH.parts, 'month', 'nl')
    expect(container.querySelector('h2.label')?.textContent).toBe('Waar het uit bestaat')
    expect(texts('.figure-row-label')).toEqual(['Vet', 'Vet', 'De rest'])
    expect(texts('.figure-row-value')).toEqual(['28,4 %', '24,1 kg', '60,6 kg'])
    expect(texts('.figure-row-verdict')).toEqual(['gaat omlaag: 1,4 procentpunt deze maand',
      'gaat omlaag: 1,4 kg deze maand', 'gaat omhoog: 0,6 kg deze maand'])
    expect(container.querySelector('.dash-caption')?.textContent)
      .toBe('Je weegschaal schat deze cijfers. De rest is alles wat geen vet is: spieren, botten, water en organen.')
  })

  it('hides the card without parts', () => {
    made([])
    expect(container.innerHTML).toBe('')
  })

  it('gives no kg rows for fat without weight', () => {
    made(MONTH.parts.slice(0, 1))
    expect(texts('.figure-row-value')).toEqual(['28.4 %'])
  })

  it('lets five rows stand side by side', () => {
    made([...MONTH.parts, ...MONTH.parts].slice(0, 5).map((part, i) => ({ ...part, metric: `m${i}` as BodyFigure['metric'] })))
    expect(container.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('5')
  })

  it.each([['en', ['Body fat in percent', 'Body fat in kilograms', 'The rest in kilograms']],
    ['nl', ['Vet in procenten', 'Vet in kilogram', 'De rest in kilogram']]])('names each strip apart (%s)', (lng, names) => {
    made(MONTH.parts, 'month', lng)
    expect([...container.querySelectorAll('[role="img"]')].map((chart) => chart.getAttribute('aria-label'))).toEqual(names)
  })

  it.each(['week', 'month'] as const)('draws circles and a line on %s', (range) => {
    made(MONTH.parts, range)
    const [strip] = strips
    const points = MONTH.parts[0]!.points.filter((point) => point.localDate >= RANGES[range].from)
    expect(strip!.labels).toHaveLength(RANGES[range].periodDays)
    expect(strip!.values.filter((value) => value !== null)).toEqual(points.map((point) => point.reading))
    expect(strip!.trend?.filter((value) => value !== null)).toEqual(points.map((point) => point.line))
    expect(strip).toMatchObject({ dots: true, episodic: true, height: 30 })
  })

  // A line series drops symbols once its axis is crowded, which a month in a phone's column is.
  it('keeps every circle in a narrow column', () => {
    made()
    const chart = echarts.getInstanceByDom(container.querySelector<HTMLDivElement>('[role="img"]')!)!
    const drawn = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 120, height: 30 })
    drawn.setOption({ ...chart.getOption(), animation: false } as unknown as echarts.EChartsOption)
    const circles = drawn.renderToSVGString().match(/<path [^>]*transform="matrix/g) ?? []
    drawn.dispose()
    expect(circles).toHaveLength(MONTH.parts[0]!.points.length)
  })

  it.each(['3months', 'year'] as const)('draws the line alone on %s', (range) => {
    made(MONTH.parts, range)
    const [strip] = strips
    expect(strip!.values.filter((value) => value !== null)).toEqual(MONTH.parts[0]!.points.map((point) => point.line))
    expect(strip!.trend).toBeUndefined()
    expect(strip).toMatchObject({ dots: false, episodic: true })
  })

  it('prints its table in kg, and says on a long range that the values are smoothed', () => {
    made()
    expect(tableRows(1)[0]).toEqual(['2026-12-01', '25.3 kg', '25.5 kg', ''])
    expect(tableRows(1)).toHaveLength(MONTH.parts[1]!.points.length)
    made(MONTH.parts, 'year')
    expect(container.querySelectorAll('table')[1]!.querySelectorAll('th')[1]!.textContent).toBe('Body fat in kilograms, smoothed')
    expect(tableRows(1)[0]).toEqual(['2026-12-01', '25.5 kg', ''])
  })

  it('keeps the readings from before a gap, and breaks the line there', () => {
    const point = (localDate: string, line: number, restart = false) => ({ localDate, reading: line, line, restart })
    made([{ ...MONTH.parts[1]!, since: '2026-06-01', points: [point('2026-01-05', 25000), point('2026-01-20', 24900),
      point('2026-06-01', 24000, true), point('2026-06-11', 23800)] }], 'year')
    expect(strips[0]!.values.filter((value) => value !== null)).toEqual([25000, 24900, 24000, 23800])
    expect(strips[0]!.breaks?.map((index) => strips[0]!.labels[index])).toEqual(['2026-06-01'])
  })

  it('keeps every strip\'s arrays while nothing it draws has changed', () => {
    const labelOf = (metric: string) => metric
    const draw = () => mount(<MadeOf parts={MONTH.parts} range="month" period={MONTH.period} labelOf={labelOf} />)
    draw()
    const before = strips.at(-1)!
    draw()
    expect(strips.at(-1)!.values).toBe(before.values)
    expect(strips.at(-1)!.labels).toBe(before.labels)
    expect(strips.at(-1)!.trend).toBe(before.trend)
  })
})

describe('no good or bad', () => {
  const STATES: Record<string, Partial<WeightPeriodData>> = {
    running: {}, empty: EMPTY, one: ONE, stale: STALE,
    finished: { period: { ...MONTH.period, partial: false, daysSoFar: 31 } },
    up: { weight: figure({ change: 800, direction: 'up' }) },
    steady: { weight: figure({ change: 100, direction: 'steady' }), usual: { ...MONTH.usual!, standing: null } },
    fewSurprises: { weight: figure({ direction: null, reason: 'few-surprises' }), usual: null, usualReason: 'thin' },
    since: { weight: figure({ since: '2026-12-08' }), usual: null, usualReason: 'partial' },
    ...Object.fromEntries((['within', 'more', 'less', 'other'] as const).map((standing) => [standing, { usual: { ...MONTH.usual!, standing } }])),
  }

  it.each(Object.keys(STATES))('uses no toned class in any state: %s', (state) => {
    const data = weightPeriod(STATES[state])
    mount(<><WeightHero data={data} chart={CHART} panel={null} /><Made parts={data.parts} range={data.period.range} /></>)
    expect(container.querySelector('.card')).not.toBeNull()
    expect(container.querySelector('.better, .worse, .is-out, .period-good')).toBeNull()
    expect(container.textContent).not.toContain('✦')
  })
})
