// @vitest-environment happy-dom
//
// A day filled from the intraday average says so on the strip that draws it, in the tooltip and in
// the accessible table, and nowhere else. Over the Health page's own captured read, with real strips.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../src/i18n/index.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { PeriodFigure } from '../src/data/periodTypes.js'
import { PeriodFigureRows } from '../src/pages/period/PeriodFigureRows.js'
import { HEALTH_PERIOD_MONTH, HEALTH_PERIOD_YEAR } from './fixtures/healthPeriod.js'

interface Option { tooltip: { formatter: (params: unknown) => string }, series: unknown[] }
let options: Option[] = []
vi.mock('echarts/core', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  init: () => ({ on: vi.fn(), setOption: (option: Option) => { options.push(option) }, dispose: vi.fn(), resize: vi.fn(), getZr: () => ({ on: vi.fn() }) }),
}))
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
beforeEach(() => { options = [] })

const EN = "Estimated from the intraday average, not the device's own daily summary"
const NL = 'Geschat op basis van het gemiddelde over de dag, niet het eigen dagoverzicht van het apparaat'

const hrvOf = (vitals: readonly PeriodFigure[]) => vitals.find((f) => f.metric === 'daily_hrv')!
const MONTH = hrvOf(HEALTH_PERIOD_MONTH.vitals)
const YEAR = hrvOf(HEALTH_PERIOD_YEAR.vitals)
// The first day with a value, and the first week.
const DAY = MONTH.daily.findIndex((p) => p.value !== null)
const WEEK = YEAR.weekly!.findIndex((p) => p.value !== null)
const marked = (points: PeriodFigure['daily'], index: number, filledDays: number) =>
  points.map((p, i) => (i === index ? { ...p, filledDays } : p))

/** The strip's option, its markup, each table row's note, and the tooltip of a point as plain text. */
function draw(figure: PeriodFigure, lng = 'en') {
  options = []
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => { root.render(<I18nProvider lng={lng}><PeriodFigureRows figures={[figure]} labelOf={() => 'HRV'} noun="day" /></I18nProvider>) })
  const option = options.at(-1)!
  const notes = [...host.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].at(-1)!.textContent!)
  const tooltip = (dataIndex: number) => {
    const box = document.createElement('div')
    box.innerHTML = option.tooltip.formatter([{ componentType: 'series', dataIndex }]).replaceAll('<br/>', '\n')
    return box.textContent!
  }
  const drawn = { series: JSON.stringify(option.series), notes, tooltips: figure.daily.map((_, i) => tooltip(i)), html: host.innerHTML, tooltip }
  act(() => { root.unmount() })
  return drawn
}

describe('a filled day on a strip', () => {
  it.each([['en', EN], ['nl', NL]])('says so in its tooltip and its table row alone (%s)', (lng, words) => {
    const { notes, tooltips } = draw({ ...MONTH, daily: marked(MONTH.daily, DAY, 1) }, lng)
    expect(notes.flatMap((note, i) => (note.includes(words) ? [i] : []))).toEqual([DAY])
    expect(tooltips.flatMap((text, i) => (text.includes(words) ? [i] : []))).toEqual([DAY])
    expect(tooltips[DAY]!.split('\n')).toHaveLength(3)
  })

  it('keeps the verdict in the table beside it', () => {
    const outside = MONTH.daily.findIndex((p) => p.standing === 'below')
    const plain = draw(MONTH).notes[outside]!
    expect(plain).not.toBe('')
    expect(draw({ ...MONTH, daily: marked(MONTH.daily, outside, 1) }).notes[outside]).toBe(`${plain}, ${EN}`)
  })

  it('draws the same chart with and without a filled day', () => {
    expect(draw({ ...MONTH, daily: marked(MONTH.daily, DAY, 1) }).series).toBe(draw(MONTH).series)
  })

  it('says how many days of a week were estimated, not that the week was', () => {
    const { days } = YEAR.weekly![WEEK]!
    const weekly = (filledDays: number) => ({ ...YEAR, weekly: marked(YEAR.weekly!, WEEK, filledDays) })
    expect(draw(weekly(2)).notes[WEEK]).toContain(`2 of ${days} days estimated from the intraday average`)
    expect(draw(weekly(2)).tooltip(WEEK)).toContain(`2 of ${days} days estimated from the intraday average`)
    expect(draw(weekly(1), 'nl').notes[WEEK]).toContain(`1 van ${days} dagen geschat op basis van het gemiddelde over de dag`)
    expect(draw(weekly(2)).notes.filter((note) => note.includes('estimated'))).toHaveLength(1)
  })

  it('says nothing in a period without one', () => {
    for (const figure of [MONTH, YEAR]) expect(draw(figure).html).not.toMatch(/estimated/i)
  })
})
