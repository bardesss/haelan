// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { ReactNode } from 'react'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { BodyFigure, WeightPeriodData } from '../src/data/periodTypes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MadeOf } from '../src/pages/weight/MadeOf.js'
import { WeightHero } from '../src/pages/weight/WeightHero.js'
import { weightPeriod } from './fixtures/weightPeriod.js'

for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

const MONTH = weightPeriod()
const YEAR = { ...MONTH.period, range: 'year', from: '2026-01-01', periodDays: 365, daysSoFar: 357 } as const
const weight = (overrides: Partial<BodyFigure>): BodyFigure => ({ ...MONTH.weight!, ...overrides })
const lines = () => [...container.querySelectorAll('.workout-hero-line')].map((line) => line.textContent?.replaceAll('\u00a0', ' '))

describe('the hero of someone whose only weigh-in is excluded', () => {
  const NEVER: Partial<WeightPeriodData> = { weight: null, usual: null, usualReason: null, last: null, months: [] }
  const draw = (panel: ReactNode) => act(() => {
    root.render(<I18nProvider lng="en"><WeightHero data={weightPeriod(NEVER)} chart={null} panel={panel} /></I18nProvider>)
  })

  it('keeps an open panel, which holds the way to put it back', () => {
    draw(<button type="button">Put back</button>)
    expect(container.querySelector('.period-hero-panel button')?.textContent).toBe('Put back')
    expect(lines()).toEqual(['No weigh-ins this month'])
  })

  it('draws nothing without one', () => {
    draw(null)
    expect(container.innerHTML).toBe('')
  })
})

it('does not say "so far" of a change that ends at an old weigh-in', () => {
  const data = weightPeriod({ period: YEAR, usual: null, usualReason: 'year', weight: weight({ stale: true, lastDate: '2026-03-12' }) })
  act(() => { root.render(<I18nProvider lng="en"><WeightHero data={data} chart={null} panel={null} /></I18nProvider>) })
  expect(lines().slice(0, 2)).toEqual(['as of March 12', 'Going down: 0.8 kg this year'])
})

describe('no good or bad', () => {
  it.each<[string, Partial<WeightPeriodData>]>([
    ['few surprises with a usual', { weight: weight({ direction: null, reason: 'few-surprises' }), usual: { ...MONTH.usual!, standing: null } }],
    ['few readings since a gap', {
      weight: weight({ change: null, direction: null, reason: 'few-readings', since: '2026-12-22' }), usual: null, usualReason: 'partial',
    }],
    ['a finished year', { period: { ...YEAR, partial: false, daysSoFar: 365 }, usual: null, usualReason: 'year' }],
    ['a stale year', { period: YEAR, weight: weight({ stale: true }), usual: null, usualReason: 'year',
      parts: MONTH.parts.map((part) => ({ ...part, stale: true })) }],
  ])('uses no toned class: %s', (_state, overrides) => {
    const data = weightPeriod(overrides)
    act(() => {
      root.render(<I18nProvider lng="en"><WeightHero data={data} chart={null} panel={null} />
        <MadeOf parts={data.parts} range={data.period.range} period={data.period} labelOf={(metric) => metric} /></I18nProvider>)
    })
    expect(container.querySelectorAll('.card')).toHaveLength(2)
    expect(container.querySelector('.better, .worse, .is-out, .period-good')).toBeNull()
    expect(container.textContent).not.toContain('\u2726')
  })
})
