// @vitest-environment happy-dom
//
// The hero's own lead and a figure row's link, as the Health page uses them, over that page's own
// captured read: its hero figure, `vitals_outside`, is no catalogue metric, so the chart here is the
// real one, wrapped only to read what it was handed.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentProps, ReactNode } from 'react'
import { I18nProvider } from '../src/i18n/index.js'
import type { Sparkline } from '../src/charts/Sparkline.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { PeriodFigure } from '../src/data/periodTypes.js'
import { PeriodHero } from '../src/pages/period/PeriodHero.js'
import type { HeroLead } from '../src/pages/period/PeriodHero.js'
import { PeriodFigureRows } from '../src/pages/period/PeriodFigureRows.js'
import { formatFigureDifference, formatFigureRange, formatFigureValue } from '../src/pages/detail/figureText.js'
import type { Emphasised } from '../src/pages/detail/periodText.js'
import { HEALTH_PERIOD_MONTH, HEALTH_PERIOD_YEAR } from './fixtures/healthPeriod.js'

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
// The options the mounted charts hand echarts, and every token a dot can take under its own value, so
// a colour names the token it came from.
type Dot = { itemStyle?: { color: string } } | null
let options: { series: { data?: Dot[] }[] }[] = []
vi.mock('echarts/core', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  init: () => ({ on: vi.fn(), setOption: (option: (typeof options)[number]) => { options.push(option) }, dispose: vi.fn(), resize: vi.fn(), getZr: () => ({ on: vi.fn() }) }),
}))
const [SERIES, PRIMARY, NEGATIVE, POSITIVE] = ['#000001', '#000002', '#000003', '#000004']
const TOKENS: Record<string, string> = { '--chart-series': SERIES!, '--text-primary': PRIMARY!, '--negative': NEGATIVE!, '--positive': POSITIVE! }
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, TOKENS[variable] ?? '#000000')

beforeEach(() => { strips = []; options = [] })

/** The colour of each dot of the one chart `node` mounts, null for a day without a reading, and its table's notes. */
function drawnDots(node: ReactNode): { colours: (string | null)[], notes: (string | null | undefined)[] } {
  options = []
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => { root.render(<I18nProvider lng="en">{node}</I18nProvider>) })
  const colours = options.at(-1)!.series.find((series) => series.data?.some((dot) => dot?.itemStyle?.color !== undefined))!
    .data!.map((dot) => dot?.itemStyle?.color ?? null)
  const notes = [...host.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].at(-1)?.textContent)
  act(() => { root.unmount() })
  return { colours, notes }
}

function draw(node: ReactNode, lng = 'en'): HTMLDivElement {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<I18nProvider lng={lng}>{node}</I18nProvider>)
  return host
}

const MONTH: PeriodFigure = HEALTH_PERIOD_MONTH.hero
const YEAR: PeriodFigure = HEALTH_PERIOD_YEAR.hero
const EMPTY: PeriodFigure = {
  ...MONTH, value: null, days: 0, usual: null, standing: null, reason: 'no-data',
  counts: { within: 0, above: 0, below: 0, unjudged: 0 }, daily: [], weekly: null,
}
const LEAD: HeroLead = {
  value: '2 of 4', verdict: 'outside your usual for a month, last 12 months',
  lines: [
    { text: 'Resting heart rate above your usual', tone: 'worse' },
    { text: 'HRV above your usual', tone: 'better' },
    { text: 'Skin temperature above your usual', tone: 'is-out' },
    { text: 'No usual yet: blood oxygen', tone: null },
  ],
}
const CHANGE: Emphasised = [{ text: '+1.0', strong: true }, { text: ' a day against July', strong: false }]

const hero = (figure: PeriodFigure, lead?: HeroLead) => (
  <PeriodHero label="Vitals outside your usual" figure={figure} noun="day" standout={[CHANGE]} lead={lead}
    caption="every day this month" panel={() => null} />
)
const texts = (host: Element, selector: string) => [...host.querySelectorAll(selector)].map((node) => node.textContent)

describe('PeriodHero with a lead', () => {
  it("draws the lead in place of the figure's own value, verdict and counts", () => {
    const host = draw(hero(MONTH, LEAD))
    expect(texts(host, '.detail-hero-value')).toEqual(['2 of 4'])
    expect(texts(host, '.detail-verdict')).toEqual([LEAD.verdict])
    // The lead's lines, then what stood out; the figure's day counts are gone.
    expect(texts(host, '.workout-hero-line')).toEqual([...LEAD.lines.map((line) => line.text), '+1.0 a day against July'])
    expect(strips).toHaveLength(1)
  })

  it('keeps the lead when the figure has no value, without a strip', () => {
    const host = draw(hero(EMPTY, { ...LEAD, value: null }))
    expect(host.querySelector('.detail-hero-value')).toBeNull()
    expect(texts(host, '.detail-verdict')).toEqual([LEAD.verdict])
    expect(texts(host, '.workout-hero-line')[0]).toBe('Resting heart rate above your usual')
    expect(strips).toHaveLength(0)
    expect(host.querySelector('.period-hero-strip')).toBeNull()
  })

  it('draws nothing without a lead when the figure has no value', () => {
    expect(draw(hero(EMPTY)).innerHTML).toBe('')
  })

  it('leaves the verdict untoned and tones each line', () => {
    // The figure itself stands above its usual, so its own verdict would take a tone.
    expect(draw(hero(MONTH)).querySelector('.detail-verdict')?.className).toBe('detail-verdict is-out')
    const host = draw(hero(MONTH, LEAD))
    expect(host.querySelector('.detail-verdict')?.className).toBe('detail-verdict')
    expect([...host.querySelectorAll('.workout-hero-line')].map((line) => line.className)).toEqual([
      'workout-hero-line worse', 'workout-hero-line better', 'workout-hero-line is-out', 'workout-hero-line', 'workout-hero-line',
    ])
  })

  // Fewer outside than usual is not worse, and more can be the better side: the count judges no day.
  it('draws a day outside its usual count in the plain dot colour, either side, and still says so in words', () => {
    const band = { center: 1.6, low: 0.6, high: 2.6, thin: false }
    const day = (date: string, value: number, standing: 'within' | 'above' | 'below') =>
      ({ from: date, to: date, value, band, standing, judged: null, days: 1 })
    const figure: PeriodFigure = {
      ...MONTH, daily: [day('2026-08-01', 0, 'below'), day('2026-08-02', 4, 'above'), day('2026-08-03', 2, 'within'), day('2026-08-04', 0, 'below')],
    }
    const led = drawnDots(hero(figure, LEAD))
    expect(led.colours).toEqual([SERIES, SERIES, SERIES, PRIMARY])
    expect(led.notes).toEqual(['below your usual', 'above your usual', '', 'below your usual'])
    expect(strips.at(-1)!.bands).toEqual([band, band, band, band].map(({ low, high }) => ({ low, high })))
    // A hero that leads with its own figure, as every sibling's does, keeps its days' tones.
    expect(drawnDots(hero(figure)).colours).toEqual([NEGATIVE, NEGATIVE, SERIES, NEGATIVE])
  })

  it("keeps the tones on a vital's own strip", () => {
    const heart = HEALTH_PERIOD_MONTH.vitals.filter((vital) => vital.metric === 'resting_heart_rate')
    const { colours } = drawnDots(<PeriodFigureRows figures={heart} labelOf={(metric) => metric} noun="day" />)
    expect(colours[heart[0]!.daily.findIndex((point) => point.from === '2026-08-13')]).toBe(NEGATIVE)
    expect(colours).toContain(SERIES)
  })

  // A lead's verdict only finishes its value ("2 of 4", "outside your usual ..."), so on its own it
  // would say something is outside even at 0 of 5.
  it("describes a lead's strip by its caption, and a figure's own strip by its printed verdict", () => {
    const describedBy = (lead?: HeroLead) => {
      const host = draw(hero(MONTH, lead))
      const id = host.querySelector('[role="img"]')?.getAttribute('aria-describedby')
      expect(id).toBeTruthy()
      return [...host.querySelectorAll('[id]')].find((node) => node.id === id)
    }
    expect(describedBy(LEAD)?.textContent).toBe('every day this month')
    expect(describedBy({ ...LEAD, value: '0 of 5', lines: [] })?.textContent).toBe('every day this month')
    expect(describedBy()?.className).toMatch(/^detail-verdict/)
  })
})

describe('a figure row with a link', () => {
  const names: Record<string, { en: string, nl: string }> = {
    resting_heart_rate: { en: 'Resting heart rate', nl: 'Rusthartslag' }, daily_spo2: { en: 'Blood oxygen', nl: 'Zuurstof' },
  }
  const figures = HEALTH_PERIOD_MONTH.vitals.filter((vital) => vital.metric in names)
  const rows = (lng: 'en' | 'nl', page: string) => draw(
    <PeriodFigureRows figures={figures} labelOf={(metric) => names[metric]![lng]} noun="day"
      linkOf={(metric) => (metric === 'resting_heart_rate' ? { to: '/recovery?range=month&on=2026-08-15', text: page } : null)} />, lng)

  it('links a row that has a link and no other', () => {
    const host = rows('en', 'Recovery')
    expect(host.querySelectorAll('.figure-row')).toHaveLength(2)
    const links = [...host.querySelectorAll('a')]
    expect(links).toHaveLength(1)
    const link = links[0]!
    expect(link.className).toBe('card-link')
    expect(link.getAttribute('href')).toBe('/recovery?range=month&on=2026-08-15')
    expect(link.textContent).toBe('Recovery')
    expect(link.getAttribute('aria-label')).toBe('Resting heart rate, on Recovery')
    // Last in its row, under the note.
    expect(link.closest('.figure-row')?.querySelector('.figure-row-label')?.textContent).toBe('Resting heart rate')
    expect(link.previousElementSibling?.className).toBe('figure-row-note')
    expect(rows('nl', 'Herstel').querySelector('a')?.getAttribute('aria-label')).toBe('Rusthartslag, op Herstel')
  })
})

describe('the count of vitals outside', () => {
  // Only the language is read for a plain count.
  const t = (key: string) => key

  it('prints a whole count without a decimal and an average with one', () => {
    expect(formatFigureValue(MONTH, 3, 'en', t)).toBe('3')
    expect(formatFigureValue(MONTH, 0, 'en', t)).toBe('0')
    expect(formatFigureValue(MONTH, 1.3, 'en', t)).toBe('1.3')
    expect(formatFigureValue(MONTH, 1.3, 'nl', t)).toBe('1,3')
    // Whole as printed: a value that rounds to a whole number at one decimal.
    expect(formatFigureValue(MONTH, 2.96, 'en', t)).toBe('3')
    // This metric alone: another count at the same precision keeps its decimal.
    expect(formatFigureValue({ ...MONTH, metric: 'recovery_index' }, 3, 'en', t)).toBe('3.0')
  })

  it('carries no unit in a range, a difference or its strip, though it is no catalogue metric', () => {
    expect(formatFigureRange(MONTH, 0.9, 1.4, 'en', t)).toEqual({ low: '0.9', high: '1.4' })
    expect(formatFigureDifference(MONTH, 2.6, 1.6, 'en', t)).toBe('+1.0')
    for (const figure of [MONTH, YEAR]) {
      strips = []
      draw(hero(figure, LEAD))
      const strip = strips[0]!
      expect(strip.metric).toBe('vitals_outside')
      expect(strip.formatValue?.(2, '-')).toBe('2')
      for (const edge of [strip.bandLabels?.low, strip.bandLabels?.high]) expect(edge).toMatch(/^\d+(\.\d)?$/)
    }
  })
})
