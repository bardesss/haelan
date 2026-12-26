// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as echarts from 'echarts'
import { createRoot } from 'react-dom/client'
import { dayMetricTarget } from '@haelan/core/target-key'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { Sparkline } from '../src/charts/Sparkline.js'
import type { WeightChart } from '../src/charts/WeightChart.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { BodyFigure, PeriodHeader, PeriodRange, WeightPeriodData } from '../src/data/periodTypes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { navigate } from '../src/router.js'
import { Weight } from '../src/pages/Weight.js'
import { MadeOf } from '../src/pages/weight/MadeOf.js'
import { WeightHero } from '../src/pages/weight/WeightHero.js'
import { useBodyLabel } from '../src/pages/weight/labels.js'
import { scaleParts, weightPeriod } from './fixtures/weightPeriod.js'
import { expectFocusRoundTrip, noteDialog } from './noteDialog.js'
import { flush } from './flush.js'
import { PERSON, WATCH, withQuery } from './sleepPageStub.js'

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
let charts: ComponentProps<typeof WeightChart>[] = []
vi.mock('../src/charts/WeightChart.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/charts/WeightChart.js')>()
  return {
    ...actual,
    WeightChart: (props: ComponentProps<typeof WeightChart>) => {
      charts.push(props)
      return <actual.WeightChart {...props} />
    },
  }
})
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  strips = []
  charts = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
let restore: () => void = () => {}
afterEach(() => {
  act(() => { root.unmount() })
  restore()
  restore = () => {}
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

  it.each([['en', ['Lean mass', 'Body water', 'Bone mass']], ['nl', ['Vetvrije massa', 'Lichaamswater', 'Botmassa']]])(
    "names the scale's own parts (%s)", (lng, names) => {
      made((['lean_mass', 'body_water', 'bone_mass'] as const).map((metric) => ({ ...MONTH.parts[1]!, metric })), 'month', lng)
      expect(texts('.figure-row-label')).toEqual(names)
    })

  it.each([
    ['en', ['Body fat', 'Body fat', 'Lean mass', 'Body water', 'Bone mass'],
      ['going up: 0.6 kg this month', 'going up: 0.4 kg this month', 'steady this month'],
      "Your scale estimates these figures. Lean mass is the scale's own figure, so it need not add up with fat."],
    ['nl', ['Vet', 'Vet', 'Vetvrije massa', 'Lichaamswater', 'Botmassa'],
      ['gaat omhoog: 0,6 kg deze maand', 'gaat omhoog: 0,4 kg deze maand', 'stabiel deze maand'],
      'Je weegschaal schat deze cijfers. Vetvrije massa is het cijfer van de weegschaal zelf en telt dus niet altijd op met het vet.'],
  ])("shows the scale's own masses in five columns, without the rest (%s)", (lng, names, directions, caption) => {
    made(scaleParts(), 'month', lng)
    expect(container.querySelector('.detail-rows')?.getAttribute('data-columns')).toBe('5')
    expect(texts('.figure-row-label')).toEqual(names)
    expect(texts('.figure-row-value').slice(2)).toEqual(['59.7 kg', '42.4 kg', '3.4 kg'].map((value) => (lng === 'nl' ? value.replace('.', ',') : value)))
    expect(texts('.figure-row-verdict').slice(2)).toEqual(directions)
    expect(texts('.dash-caption')).toEqual([caption])
  })

  it.each([['en', 'Your scale estimates these figures.'], ['nl', 'Je weegschaal schat deze cijfers.']])(
    'does not set lean mass against a fat in kg that is not shown (%s)', (lng, said) => {
      made(scaleParts().filter((part) => part.metric !== 'fat_mass'), 'month', lng)
      expect(texts('.figure-row-label')).toHaveLength(4)
      expect(texts('.dash-caption')).toEqual([said])
    })

  it('says nothing of lean mass beside water and bone alone', () => {
    made([...MONTH.parts, ...scaleParts().slice(3)])
    expect(texts('.figure-row-label')).toEqual(['Body fat', 'Body fat', 'The rest', 'Body water', 'Bone mass'])
    expect(texts('.dash-caption'))
      .toEqual(['Your scale estimates these figures. The rest is everything that is not fat: muscle, bone, water and organs.'])
  })

  it('hides the card without parts', () => {
    made([])
    expect(container.innerHTML).toBe('')
  })

  it('gives no kg rows for fat without weight', () => {
    made(MONTH.parts.slice(0, 1))
    expect(texts('.figure-row-value')).toEqual(['28.4 %'])
  })

  it.each([['en', 'Your scale estimates these figures.'], ['nl', 'Je weegschaal schat deze cijfers.']])(
    'explains the rest only beside its row (%s)', (lng, said) => {
      made(MONTH.parts.slice(0, 1), 'month', lng)
      expect(texts('.dash-caption')).toEqual([said])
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
    expect(tableRows(1)[0]).toEqual(['Dec 1, 2026', '25.3 kg', '25.5 kg', ''])
    expect(tableRows(1)).toHaveLength(MONTH.parts[1]!.points.length)
    made(MONTH.parts, 'year')
    expect(container.querySelectorAll('table')[1]!.querySelectorAll('th')[1]!.textContent).toBe('Body fat in kilograms, smoothed')
    expect(tableRows(1)[0]).toEqual(['Dec 1, 2026', '25.5 kg', ''])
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

interface Stub {
  period: WeightPeriodData | ((url: string) => WeightPeriodData)
  overrides?: () => unknown[]
  /** The answer to a write: its status and body. */
  write?: (call: Call) => [number, unknown]
}
interface Call { method: string, url: string, body?: unknown }

const URL_OF: Record<PeriodRange, string> = {
  week: '/weight?range=week&on=2026-12-23', month: '/weight?range=month&on=2026-12-15',
  '3months': '/weight?range=3months&on=2026-12-15', year: '/weight?range=year&on=2026-12-15',
}

/** Mounts the whole page at `path`, settled; returns every request it made and a way to settle again. */
async function page(stub: Stub, path = URL_OF.month, lng = 'en'): Promise<{ calls: Call[], settle: () => Promise<void> }> {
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
    const method = init?.method ?? 'GET'
    const call: Call = typeof init?.body === 'string' ? { method, url, body: JSON.parse(init.body) } : { method, url }
    calls.push(call)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (method !== 'GET') {
      const [status, body] = stub.write?.(call) ?? [500, { error: 'refused' }]
      return json(body, status)
    }
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/weight/period')) return json(typeof stub.period === 'function' ? stub.period(url) : stub.period)
    if (url.includes('/sources')) return json({ items: [WATCH] })
    if (url.includes('/overrides')) return json({ items: stub.overrides?.() ?? [] })
    if (url.includes('/api/sync/status')) {
      return json({ running: false, lastFinishedAtMs: null, rebuild: { quarantined: false, droppedPages: 0, lastError: null, drops: [] } })
    }
    return json({ items: [] })
  }) as typeof fetch
  const { client, tree } = withQuery(<Weight />)
  act(() => { root.render(<I18nProvider lng={lng}>{tree}</I18nProvider>) })
  const settle = () => flush(client, () => container.innerHTML)
  await settle()
  return { calls, settle }
}

const cardFor = (label: string) => [...container.querySelectorAll<HTMLElement>('section.card')]
  .find((card) => card.querySelector(':scope > .label')?.textContent === label)
const cardLabels = () => [...container.querySelectorAll('section.card > .label')].map((label) => label.textContent)
const spanOf = (label: string) => cardFor(label)?.getAttribute('data-span')
const rows = () => [...container.querySelectorAll<HTMLButtonElement>('button.weigh-in-row')]
const rowTexts = () => rows().map((row) => [...row.querySelectorAll('span')].map((cell) => seen(cell.textContent)))
const panels = () => [...container.querySelectorAll('.point-panel')]
const panelText = () => panels().map((panel) => ({
  title: panel.querySelector('.point-panel-title')?.textContent,
  rows: [...panel.querySelectorAll('.point-panel-row, .day-foods-line')].map((row) => [...row.children].map((cell) => seen(cell.textContent))),
  actions: [...panel.querySelectorAll('.point-panel-actions > *')].map((action) => action.textContent),
}))
const press = (element: Element | null | undefined) => {
  if (!(element instanceof HTMLElement)) throw new Error('nothing to press')
  act(() => {
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    element.click()
  })
}
const button = (text: string) => [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === text)
const chartCaption = () => container.querySelector('.period-hero-captions .dash-caption')?.textContent
const tapCircle = (localDate: string) => act(() => { charts.at(-1)!.onPointClick(localDate) })

const EXCLUDED_DAY = '2026-12-20'
const OVERRIDE = {
  id: 'o1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: EXCLUDED_DAY, metric: 'weight' }),
  action: 'exclude', correctedValue: null, reason: 'with shoes on',
}
/** The month with its weigh-in of 20 December excluded, as the server sends it. */
const EXCLUDED = weightPeriod({
  weight: figure({ points: MONTH.weight!.points.filter((point) => point.localDate !== EXCLUDED_DAY) }),
  readings: MONTH.readings.map((reading) => (
    reading.localDate === EXCLUDED_DAY ? { ...reading, weight: null, bodyFat: null, excludedBy: 'o1', bodyFatExcludedBy: null } : reading)),
})
const ONLY_FAT: Partial<WeightPeriodData> = {
  weight: null, usual: null, last: null, months: [], highest: null, lowest: null, parts: MONTH.parts.slice(0, 1),
  readings: MONTH.readings.map((reading) => ({ ...reading, weight: null })),
}
const APPLIED = { id: 'o1', affected: { from: EXCLUDED_DAY, to: EXCLUDED_DAY }, applied: true }

const HERO = 'Weight, smoothed'
const MADE_OF = 'What it is made of'
const ALL_YEARS = 'All years'
const WEIGH_INS = 'Weigh-ins'
const HOW = 'How this works'

describe('the page', () => {
  it('draws the sections in order, two of them side by side', async () => {
    await page({ period: weightPeriod() })
    expect(cardLabels()).toEqual([HERO, MADE_OF, ALL_YEARS, WEIGH_INS, HOW])
    expect(cardLabels().map((label) => spanOf(label!))).toEqual(['12', '12', '6', '6', '12'])
  })

  it('says the same in Dutch', async () => {
    await page({ period: weightPeriod() }, URL_OF.month, 'nl')
    expect(cardLabels()).toEqual(['Gewicht, afgevlakt', 'Waar het uit bestaat', 'Alle jaren', 'Wegingen', 'Hoe dit werkt'])
    expect(rowTexts()[0]).toEqual(['wo 23 dec', '84,4 kg', '27,9 % vet'])
    expect(button('Toon alle 13 wegingen')).toBeDefined()
    press(rows()[0])
    expect(panelText()[0]).toEqual({
      title: 'woensdag 23 december', rows: [['Gewicht', '84,4 kg'], ['Vet', '27,9 %']],
      actions: ['Bekijk dag', 'Weging uitsluiten of een notitie toevoegen'],
    })
  })

  it.each([
    ['en', 'What it is made of', ['Body fat', 'Body fat', 'The rest'], /lean mass|body water|bone mass/i],
    ['nl', 'Waar het uit bestaat', ['Vet', 'Vet', 'De rest'], /vetvrije massa|lichaamswater|botmassa/i],
  ])("is what it was without the scale's own masses (%s)", async (lng, card, names, added) => {
    await page({ period: weightPeriod() }, URL_OF.month, lng)
    const rows = cardFor(card)!.querySelector('.detail-rows')!
    expect(rows.getAttribute('data-columns')).toBe('3')
    expect(texts('.figure-row-label')).toEqual(names)
    expect(container.textContent).not.toMatch(added)
  })

  it('exports the last value of every measured figure of each day', async () => {
    await page({ period: weightPeriod() })
    const exported = new URLSearchParams(container.querySelector('a[href*="/export?"]')!.getAttribute('href')!.split('?')[1])
    expect(exported.getAll('metric')).toEqual(['weight', 'body_fat', 'lean_mass', 'body_water', 'bone_mass'])
    expect(exported.get('agg')).toBe('last')
  })

  it('asks for the chosen source', async () => {
    const { calls } = await page({ period: weightPeriod() }, `${URL_OF.month}&source=watch`)
    expect(calls.some(({ url }) => url.includes('/weight/period') && url.includes('source=watch'))).toBe(true)
  })

  it('says a chosen source has no weigh-ins, not that there is no weight yet', async () => {
    const none = weightPeriod({ ...EMPTY, last: null, months: [], highest: null, lowest: null, measured: true })
    await page({ period: none }, `${URL_OF.month}&source=watch`)
    expect(container.querySelector('.empty')).toBeNull()
    expect(cardLabels()).toEqual([HERO, HOW])
    expect(seen(cardFor(HERO)!.querySelector('.workout-hero-line')!.textContent)).toBe('No weigh-ins this month')
    // Its body fat alone stays a page without a hero.
    await page({ period: weightPeriod(ONLY_FAT) }, `${URL_OF.month}&source=watch`)
    expect(cardLabels()).toEqual([MADE_OF, HOW])
  })

  it('opens the same panel from a circle and from the list', async () => {
    await page({ period: weightPeriod() })
    tapCircle('2026-12-23')
    const fromChart = panelText()
    expect(fromChart).toEqual([{
      title: 'Wednesday, December 23', rows: [['Weight', '84.4 kg'], ['Body fat', '27.9 %']],
      actions: ['View day', 'Exclude the weigh-in or add a note'],
    }])
    expect(cardFor(HERO)!.querySelector('.period-hero-panel')).not.toBeNull()
    expect(container.querySelector('.point-panel-actions a')?.getAttribute('href')).toBe('/?day=2026-12-23')
    press(rows()[0])
    expect(panelText()).toEqual(fromChart)
    expect(rows()[0]!.nextElementSibling?.querySelector('.point-panel')).not.toBeNull()
    expect(cardFor(HERO)!.querySelector('.point-panel')).toBeNull()
  })

  it('opens the exclusion of that day\'s weight', async () => {
    await page({ period: weightPeriod() })
    press(rows()[1])
    press(button('Exclude the weigh-in or add a note'))
    expect(panels()).toHaveLength(0)
    expect(container.querySelector('.annotate-panel h2')?.textContent).toBe('Weight on Dec 22, 2026')
  })

  it('keeps one panel open, and none in a new period', async () => {
    const { settle } = await page({ period: weightPeriod() })
    act(() => { rows()[0]!.click() })
    act(() => { rows()[2]!.click() })
    expect(panelText().map(({ title }) => title)).toEqual(['Sunday, December 20'])
    act(() => { navigate(URL_OF.year) })
    await settle()
    expect(rows().length).toBeGreaterThan(0)
    expect(panels()).toHaveLength(0)
  })

  it.each([
    ['period', '/weight?range=month&on=2026-11-15'], ['source', `${URL_OF.month}&source=watch`],
  ])('closes its panel with a change of %s, and keeps it closed on the way back', async (_name, elsewhere) => {
    const { settle } = await page({ period: weightPeriod() })
    act(() => { rows()[1]!.click() })
    expect(panels()).toHaveLength(1)
    for (const path of [elsewhere, URL_OF.month]) {
      act(() => { navigate(path) })
      await settle()
      expect(rows().length).toBeGreaterThan(0)
      expect(panels(), path).toHaveLength(0)
    }
  })

  it('gives a row the focus back only once the dialog its panel led to closes', async () => {
    await page({ period: weightPeriod() })
    act(() => { rows()[1]!.click() })
    const annotate = button('Exclude the weigh-in or add a note')!
    act(() => { annotate.focus(); annotate.click() })
    expect(noteDialog()!.contains(document.activeElement)).toBe(true)
    const close = container.querySelector<HTMLButtonElement>('.annotate-panel [aria-label="Close"]')!
    act(() => { close.focus(); close.click() })
    expect(container.querySelector('.annotate-panel')).toBeNull()
    expect(document.activeElement).toBe(rows()[1])
  })

  it('gives the focus to the note dialog and back, from a row and from the chart', async () => {
    await page({ period: weightPeriod() })
    const annotate = () => act(() => { button('Exclude the weigh-in or add a note')!.click() })
    expectFocusRoundTrip(() => { act(() => { rows()[1]!.click() }); annotate() }, () => rows()[1])
    expectFocusRoundTrip(() => { act(() => { charts.at(-1)!.onPointClick!('2026-12-22') }); annotate() },
      () => cardFor(HERO)!.querySelector('[role="img"]'))
  })

  it('reaches every row by keyboard and gives the focus back when its panel closes', async () => {
    await page({ period: EXCLUDED })
    expect(rows().every((row) => row.tabIndex === 0 && !row.disabled)).toBe(true)
    act(() => { rows()[0]!.click() })
    expect(rows()[0]!.getAttribute('aria-expanded')).toBe('true')
    const close = container.querySelector<HTMLButtonElement>('.point-panel-close')!
    act(() => { close.focus(); close.click() })
    expect(panels()).toHaveLength(0)
    expect(document.activeElement).toBe(rows()[0])
  })

  it('closes a row\'s panel on Escape and gives the focus back', async () => {
    await page({ period: weightPeriod() })
    act(() => { rows()[1]!.click() })
    act(() => { container.querySelector<HTMLButtonElement>('.point-panel-close')!.focus() })
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(panels()).toHaveLength(0)
    expect(document.activeElement).toBe(rows()[1])
  })

  it('closes the panel on a second press of its row, by mouse, touch or keyboard', async () => {
    await page({ period: weightPeriod() })
    press(rows()[0])
    expect(panels()).toHaveLength(1)
    press(rows()[0])
    expect(panels()).toHaveLength(0)
    press(rows()[0])
    expect(panels()).toHaveLength(1)
    // A press that turns into a scroll closes it without a click; the next press opens it again.
    act(() => {
      rows()[0]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      rows()[0]!.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))
    })
    expect(panels()).toHaveLength(0)
    const byKey = () => act(() => {
      rows()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      rows()[0]!.click()
    })
    byKey()
    expect(panels()).toHaveLength(1)
    byKey()
    expect(panels()).toHaveLength(0)
    // A mouse press let go beside the row makes no click either.
    press(rows()[0])
    act(() => { rows()[0]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })) })
    byKey()
    expect(panels()).toHaveLength(1)
  })

  it('opens on the next click alone after a press dragged off the open row', async () => {
    await page({ period: weightPeriod() })
    press(rows()[0])
    act(() => {
      rows()[0]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    })
    expect(panels()).toHaveLength(0)
    // As assistive technology presses it: no pointer or key event before the click.
    act(() => { rows()[0]!.click() })
    expect(panels()).toHaveLength(1)
    // Let go on the row itself, the click that follows still only closes.
    act(() => {
      rows()[0]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      rows()[0]!.firstElementChild!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      rows()[0]!.click()
    })
    expect(panels()).toHaveLength(0)
  })

  it('puts an excluded weigh-in back', async () => {
    let back = false
    const { calls, settle } = await page({
      period: () => (back ? weightPeriod() : EXCLUDED), overrides: () => (back ? [] : [OVERRIDE]),
      write: () => { back = true; return [200, APPLIED] },
    })
    expect(rowTexts()[2]).toEqual(['Sun, Dec 20', 'excluded'])
    expect(charts.at(-1)!.excluded).toEqual([EXCLUDED_DAY])
    expect(charts.at(-1)!.annotations).toEqual([{ date: EXCLUDED_DAY, text: 'with shoes on' }])
    press(rows()[2])
    expect(panelText()[0]!.actions).toEqual(['View day', 'Put back'])
    expect(panels()[0]!.querySelector('.point-panel-subtitle')?.textContent).toBe('Excluded, so this page leaves the whole weigh-in out.')
    const asked = calls.filter(({ url }) => url.includes('/weight/period')).length
    press(button('Put back'))
    await settle()
    expect(calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)).toEqual(['/api/v1/p/p1/overrides/o1'])
    expect(calls.filter(({ url }) => url.includes('/weight/period'))).toHaveLength(asked + 1)
    expect(panels()).toHaveLength(0)
    expect(rowTexts()[2]).toEqual(['Sun, Dec 20', '84.4 kg', '28.0 % fat'])
  })

  it('offers the same from the mark on the chart', async () => {
    await page({ period: EXCLUDED, overrides: () => [OVERRIDE] })
    tapCircle(EXCLUDED_DAY)
    expect(cardFor(HERO)!.querySelector('.point-panel')).not.toBeNull()
    expect(panelText()[0]!.actions).toEqual(['View day', 'Put back'])
  })

  it('keeps the panel open with a message when putting back fails', async () => {
    const { settle } = await page({ period: EXCLUDED, overrides: () => [OVERRIDE], write: () => [500, { error: 'internal' }] })
    press(rows()[2])
    press(button('Put back'))
    await settle()
    expect(panels()[0]!.querySelector('[role="alert"]')?.textContent).toBe('This weigh-in was not put back. Try again.')
    expect(button('Put back')!.disabled).toBe(false)
    // The message is about that attempt, so a panel opened again starts without it.
    press(container.querySelector('.point-panel-close'))
    press(rows()[2])
    expect(panels()[0]!.querySelector('[role="alert"]')).toBeNull()
    expect(button('Put back')).toBeDefined()
  })

  it('says so when a weigh-in is put back but not applied yet', async () => {
    const { settle } = await page({ period: EXCLUDED, overrides: () => [], write: () => [200, { ...APPLIED, applied: false }] })
    press(rows()[2])
    press(button('Put back'))
    await settle()
    expect(panels()[0]!.querySelector('[role="status"]')?.textContent).toBe('Put back. The numbers behind it have not caught up yet.')
    // The exclusion is gone already, so there is nothing left to remove a second time.
    expect(button('Put back')).toBeUndefined()
    press(container.querySelector('.point-panel-close'))
    press(rows()[2])
    expect(panels()[0]!.querySelector('[role="status"]')).not.toBeNull()
    expect(button('Put back')).toBeUndefined()
  })

  it('takes an exclusion that is already gone as put back, not as failed', async () => {
    // Put back before, the page left and opened again while the read had not caught up.
    const { settle } = await page({ period: EXCLUDED, write: () => [404, { error: 'not_found' }] })
    press(rows()[2])
    press(button('Put back'))
    await settle()
    expect(panels()[0]!.querySelector('[role="alert"]')).toBeNull()
    expect(panels()[0]!.querySelector('[role="status"]')?.textContent).toBe('Put back. The numbers behind it have not caught up yet.')
    expect(button('Put back')).toBeUndefined()
  })

  it('says so when an exclusion is saved but not applied yet', async () => {
    const { settle } = await page({ period: weightPeriod(), write: () => [200, { ...APPLIED, applied: false }] })
    press(rows()[2])
    press(button('Exclude the weigh-in or add a note'))
    const reason = container.querySelector<HTMLInputElement>('.annotate-panel input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(reason, 'with shoes on')
      reason.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => { container.querySelector<HTMLButtonElement>('.annotate-panel [type="submit"]')!.click() })
    await settle()
    expect(container.querySelector('.annotate-panel')?.textContent).toContain('The exclusion is saved. The numbers behind it have not caught up yet.')
  })
})

describe('the body fat of a weigh-in', () => {
  const DAY = '2026-12-22'
  const without = (by: string) => weightPeriod({
    readings: MONTH.readings.map((reading) => (reading.localDate === DAY ? { ...reading, bodyFat: null, bodyFatExcludedBy: by } : reading)),
  })
  const line = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('button.day-foods-line')]
    .find((one) => one.querySelector('.day-foods-name')?.textContent === name)
  const alert = () => panels()[0]?.querySelector('[role="alert"]')?.textContent

  it.each([
    ['en', 'Body fat', '27.7 %', 'Exclude', 'Put back', 'excluded', 'Tap the body fat to exclude only that', 'Body fat, excluded on the Weight page', ['Weight', '84.3 kg']],
    ['nl', 'Vet', '27,7 %', 'Uitsluiten', 'Terugzetten', 'uitgesloten', 'Tik op het vet om alleen dat uit te sluiten', 'Vet, uitgesloten op de pagina Gewicht', ['Gewicht', '84,3 kg']],
  ])('is excluded in its place while the weight stays, and is put back (%s)', async (lng, name, amount, exclude, putBack, excluded, hint, reason, weight) => {
    let by: string | null = null
    const { calls, settle } = await page({
      period: () => (by === null ? weightPeriod() : without(by)),
      write: ({ method }) => { by = method === 'POST' ? 'fat-1' : null; return [200, { ...APPLIED, id: 'fat-1' }] },
    }, URL_OF.month, lng)
    press(rows()[1])
    expect(panelText()[0]!.rows).toEqual([weight, [name, amount]])
    expect(panels()[0]!.querySelector('.day-foods-hint')?.textContent).toBe(hint)
    // The weight has its own way out, in the dialog.
    expect(container.querySelectorAll('button.day-foods-line')).toHaveLength(1)
    press(line(name))
    button(exclude)!.focus()
    press(button(exclude))
    await settle()
    expect(calls.filter(({ method }) => method === 'POST').map(({ body }) => body)).toEqual([{
      scope: 'day_metric', targetKey: dayMetricTarget({ localDate: DAY, metric: 'body_fat' }), action: 'exclude', reason, replaces: null,
    }])
    expect(panelText()[0]!.rows).toEqual([weight, [name, excluded]])
    expect(panels()[0]!.querySelector('.day-foods-hint')).toBeNull()
    expect(rowTexts()[1]).toHaveLength(2)
    expect(document.activeElement).toBe(button(putBack))
    press(button(putBack))
    await settle()
    expect(calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)).toEqual(['/api/v1/p/p1/overrides/fat-1'])
    expect(panelText()[0]!.rows).toEqual([weight, [name, amount]])
  })

  it('says when that did not save, and forgets it once the panel is opened again', async () => {
    const { settle } = await page({ period: weightPeriod(), write: () => [500, { error: 'internal' }] })
    press(rows()[1])
    press(line('Body fat'))
    press(button('Exclude'))
    await settle()
    expect(alert()).toBe('That did not save. Try again.')
    press(container.querySelector('.point-panel-close'))
    press(rows()[1])
    expect(alert()).toBeUndefined()
  })

  it('says when it was already excluded elsewhere, and shows that', async () => {
    let by: string | null = null
    const { settle } = await page({
      period: () => (by === null ? weightPeriod() : without(by)),
      write: () => { by = 'other-1'; return [409, { error: { kind: 'conflict', code: 'override_changed', message: 'changed' } }] },
    })
    press(rows()[1])
    press(line('Body fat'))
    press(button('Exclude'))
    await settle()
    expect(alert()).toBe('That did not save: it was already changed, here or on another device.')
    expect(panelText()[0]!.rows).toEqual([['Weight', '84.3 kg'], ['Body fat', 'excluded']])
  })

  it('is not offered twice while the numbers have not caught up', async () => {
    const { settle } = await page({ period: weightPeriod(), write: () => [200, { ...APPLIED, applied: false }] })
    press(rows()[1])
    press(line('Body fat'))
    press(button('Exclude'))
    await settle()
    expect(panels()[0]!.querySelector('[role="status"]')?.textContent).toBe('Saved. The numbers behind it have not caught up yet.')
    expect(button('Exclude')).toBeUndefined()
  })

  it('has no line on a weigh-in without it', async () => {
    await page({ period: weightPeriod({ readings: MONTH.readings.map((reading) => ({ ...reading, bodyFat: null })) }) })
    press(rows()[1])
    expect(panelText()[0]!.rows).toEqual([['Weight', '84.3 kg']])
    expect(container.querySelector('button.day-foods-line')).toBeNull()
    expect(panels()[0]!.querySelector('.day-foods-hint')).toBeNull()
  })
})

describe('the weigh-ins', () => {
  it('lists 7 weigh-ins and shows all 13', async () => {
    await page({ period: weightPeriod() })
    expect(cardFor(WEIGH_INS)!.querySelector('.dash-caption')?.textContent).toBe('newest first · tap a weigh-in to exclude it or add a note')
    expect(rowTexts()).toHaveLength(7)
    expect(rowTexts()[0]).toEqual(['Wed, Dec 23', '84.4 kg', '27.9 % fat'])
    press(button('Show all 13 weigh-ins'))
    expect(rows()).toHaveLength(13)
    // Open, the list takes the row and the card beside it widens with it.
    expect([spanOf(ALL_YEARS), spanOf(WEIGH_INS)]).toEqual(['12', '12'])
  })

  it('leaves out and does not count a day with only body fat', async () => {
    const readings = MONTH.readings.map((reading, index) => (index === 0 ? { ...reading, weight: null } : reading))
    await page({ period: weightPeriod({ readings }) })
    expect(rowTexts()[0]![0]).toBe('Tue, Dec 22')
    expect(button('Show all 12 weigh-ins')).toBeDefined()
  })

  it('stays with an excluded only weigh-in', async () => {
    await page({ period: weightPeriod({ ...EMPTY, readings: [{ localDate: EXCLUDED_DAY, weight: null, bodyFat: null, excludedBy: 'o1', bodyFatExcludedBy: null }] }) })
    expect(charts).toHaveLength(0)
    press(rows()[0])
    expect(panelText()[0]!.actions).toEqual(['View day', 'Put back'])
  })

  it('groups the list by month on 3 months and year', async () => {
    const readings = [...MONTH.readings.slice(0, 3), { localDate: '2026-11-30', weight: 85600, bodyFat: null, excludedBy: null, bodyFatExcludedBy: null }]
    for (const range of ['3months', 'year'] as const) {
      await page({ period: weightPeriod({ period: RANGES[range], readings }) }, URL_OF[range])
      expect([...container.querySelectorAll('.period-list-name')].map((name) => name.textContent)).toEqual(['December', 'November'])
      expect(rowTexts().at(-1)).toEqual(['Mon, Nov 30', '85.6 kg'])
    }
    await page({ period: weightPeriod() })
    expect(container.querySelector('.period-list-name')).toBeNull()
  })

  it('opens a panel at its row in the whole list by month', async () => {
    const readings = [...MONTH.readings, { localDate: '2026-11-30', weight: 85600, bodyFat: null, excludedBy: null, bodyFatExcludedBy: null }]
    await page({ period: weightPeriod({ period: RANGES['3months'], readings }) }, URL_OF['3months'])
    press(button('Show all 14 weigh-ins'))
    press(rows()[13])
    expect(panelText().map(({ title }) => title)).toEqual(['Monday, November 30'])
    expect(rows()[13]!.nextElementSibling?.querySelector('.point-panel')).not.toBeNull()
    expect(rows()[13]!.closest('.period-list-expanded')).not.toBeNull()
  })
})

describe('all years', () => {
  it('says what a point is, and the highest and lowest month', async () => {
    await page({ period: weightPeriod() })
    const card = cardFor(ALL_YEARS)!
    expect(card.querySelector('.dash-caption')?.textContent).toBe('each point: a month\'s average')
    expect([...card.querySelectorAll('.workout-hero-line')].map((line) => seen(line.textContent)))
      .toEqual(['Highest finished month: 85.6 kg in Nov 2026', 'Lowest finished month: 84.2 kg in Mar 2025'])
    await page({ period: weightPeriod({ lowest: null }) }, URL_OF.month, 'nl')
    expect([...cardFor('Alle jaren')!.querySelectorAll('.workout-hero-line')].map((line) => seen(line.textContent)))
      .toEqual(['Hoogste hele maand: 85,6 kg in nov 2026'])
  })

  it('hides all years under 3 months with readings', async () => {
    await page({ period: weightPeriod({ months: MONTH.months.slice(-2) }) })
    expect(cardFor(ALL_YEARS)).toBeUndefined()
    await page({ period: weightPeriod({ months: MONTH.months.slice(-3) }) })
    expect(cardFor(ALL_YEARS)).toBeDefined()
  })

  it('gives the list the full row when all years is hidden, and the other way round', async () => {
    await page({ period: weightPeriod({ months: MONTH.months.slice(-2) }) })
    expect(spanOf(WEIGH_INS)).toBe('12')
    await page({ period: weightPeriod(EMPTY) })
    expect(cardFor(WEIGH_INS)).toBeUndefined()
    expect(spanOf(ALL_YEARS)).toBe('12')
  })
})

describe('the states', () => {
  it('shows the last weigh-in, all years and how it works in an empty period', async () => {
    await page({ period: weightPeriod(EMPTY) })
    expect(cardLabels()).toEqual([HERO, ALL_YEARS, HOW])
    expect([...cardFor(HERO)!.querySelectorAll('.workout-hero-line')].map((line) => seen(line.textContent)))
      .toEqual(['No weigh-ins this month', 'Last weigh-in: 80.8 kg on Mon, Nov 3, 2025'])
    expect(charts).toHaveLength(0)
  })

  it('shows the empty state only when nothing was ever measured', async () => {
    const nothing = { ...EMPTY, last: null, months: [], highest: null, lowest: null }
    await page({ period: weightPeriod({ ...nothing, measured: false }) })
    expect(container.querySelector('.empty')?.textContent)
      .toBe('No weight yetThis page fills in once a scale, Google Health or the phone app sends your weight or body fat.')
    expect(container.querySelectorAll('section.card')).toHaveLength(1)
    await page({ period: weightPeriod({ ...nothing, measured: false }) }, URL_OF.month, 'nl')
    expect(container.querySelector('.empty')?.textContent)
      .toBe('Nog geen gewichtDeze pagina vult zich zodra een weegschaal, Google Health of de telefoon-app je gewicht of vetpercentage doorgeeft.')
    // Someone with body fat alone, in a period without any.
    await page({ period: weightPeriod({ ...nothing, measured: true }) })
    expect(container.querySelector('.empty')).toBeNull()
    expect(cardLabels()).toEqual([HOW])
  })

  it('shows body fat without a weight', async () => {
    await page({ period: weightPeriod(ONLY_FAT) })
    expect(cardLabels()).toEqual([MADE_OF, HOW])
  })

  it('sends the Day tab to the dashboard', async () => {
    const { calls } = await page({ period: weightPeriod() }, '/weight?range=day&on=2026-12-15&source=watch')
    expect(window.location.pathname + window.location.search).toBe('/?day=2026-12-15')
    expect(calls.some(({ url }) => url.includes('/weight/period') && url.includes('range=day'))).toBe(false)
  })

  it('draws last year only while Compare with last year is on', async () => {
    await page({ period: weightPeriod() })
    expect(charts.at(-1)!.lastYear).toBeNull()
    await page({ period: weightPeriod() }, `${URL_OF.month}&compare=year`)
    expect(charts.at(-1)!.lastYear).toEqual(MONTH.yearAgo.points)
    for (const range of ['3months', 'year'] as const) {
      await page({ period: weightPeriod({ period: RANGES[range] }) }, `${URL_OF[range]}&compare=year`)
      expect(charts.at(-1)!.lastYear, range).toBeNull()
      expect(chartCaption(), range).not.toContain('dashed')
    }
  })

  it('offers Compare with last year only where the chart can draw it, and keeps the choice', async () => {
    for (const range of ['week', 'month', '3months', 'year'] as const) {
      await page({ period: weightPeriod({ period: RANGES[range] }) }, `${URL_OF[range]}&compare=year`)
      expect(button('Compare with last year') !== undefined, range).toBe(range === 'week' || range === 'month')
    }
    act(() => { navigate(`${URL_OF.month}&compare=year`) })
    expect(button('Compare with last year')?.getAttribute('aria-pressed')).toBe('true')
  })

  it.each([
    ['en', 'circles = weigh-ins · line = your smoothed weight', 'dashed = last year'],
    ['nl', 'cirkels = wegingen · lijn = je afgevlakte gewicht', 'gestippeld = vorig jaar'],
  ])('names the dashed line only while it is drawn (%s)', async (lng, caption, dashed) => {
    await page({ period: weightPeriod() }, URL_OF.month, lng)
    expect(chartCaption()).toBe(caption)
    await page({ period: weightPeriod() }, `${URL_OF.month}&compare=year`, lng)
    expect(chartCaption()).toBe(`${caption} · ${dashed}`)
    await page({ period: weightPeriod({ yearAgo: { line: null, change: null, points: [] } }) }, `${URL_OF.month}&compare=year`, lng)
    expect(chartCaption()).toBe(caption)
  })

  it('takes every number of how it works from the method', async () => {
    const method = { smoothingDays: 11, gapDays: 32, swingDays: 93, minSurprises: 14, minMonthReadings: 5 }
    for (const lng of ['en', 'nl']) {
      await page({ period: weightPeriod({ method }) }, URL_OF.month, lng)
      const prose = [...container.querySelectorAll('.prose-measured p')].map((paragraph) => paragraph.textContent ?? '')
      expect(prose).toHaveLength(5)
      expect([...new Set(prose.join(' ').match(/\d+/g))].sort()).toEqual(['11', '14', '32', '5', '93'])
    }
  })

  it.each([
    ['en', 'The highest and lowest month are picked from finished months with at least 5 weigh-ins.'],
    ['nl', 'De hoogste en laagste maand komen uit hele maanden met minstens 5 wegingen.'],
  ])('says which months count for highest and lowest, and nothing on an answer without the number (%s)', async (lng, sentence) => {
    const { minMonthReadings: _, ...older } = MONTH.method
    await page({ period: weightPeriod({ method: { ...older, minMonthReadings: 5 } }) }, URL_OF.month, lng)
    expect(container.querySelector('.prose-measured')!.textContent).toContain(sentence)
    await page({ period: weightPeriod({ method: older }) }, URL_OF.month, lng)
    expect(container.querySelectorAll('.prose-measured p')).toHaveLength(4)
    expect(container.querySelector('.prose-measured')!.textContent).not.toContain('{{')
  })

  it('hands the chart the same arrays when a panel opens', async () => {
    await page({ period: EXCLUDED, overrides: () => [OVERRIDE] })
    const before = charts.at(-1)!
    press(rows()[0])
    const after = charts.at(-1)!
    expect(after).not.toBe(before)
    for (const key of ['dates', 'points', 'lastYear', 'annotations', 'excluded', 'axis', 'onPointClick'] as const) {
      expect(after[key], key).toBe(before[key])
    }
  })
})

describe('no good or bad', () => {
  const STATES: Record<string, Partial<WeightPeriodData>> = {
    running: {}, scaleMasses: { parts: scaleParts() }, empty: EMPTY, one: ONE, stale: STALE,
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

  it.each([...Object.keys(STATES), 'excluded', 'onlyFat', 'neverMeasured'])('nor anywhere on the whole page: %s', async (state) => {
    const extra: Record<string, WeightPeriodData> = {
      excluded: EXCLUDED, onlyFat: weightPeriod(ONLY_FAT), neverMeasured: weightPeriod({ ...EMPTY, last: null, months: [], measured: false }),
    }
    await page({ period: extra[state] ?? weightPeriod(STATES[state]), overrides: () => [OVERRIDE] }, `${URL_OF.month}&compare=year`)
    const plain = () => {
      expect(container.querySelector('.card')).not.toBeNull()
      expect(container.querySelector('.better, .worse, .is-out, .period-good, .night-row-dot')).toBeNull()
      expect(container.textContent).not.toContain('✦')
    }
    plain()
    for (const index of rows().keys()) {
      press(rows()[index])
      expect(panels()).toHaveLength(1)
      plain()
    }
  })
})
