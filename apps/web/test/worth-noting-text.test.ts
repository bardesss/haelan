import { describe, expect, it } from 'vitest'
import { initI18n } from '../src/i18n/index.js'
import type { Translate } from '../src/format.js'
import type { WorthNoting } from '../src/data/useGlance.js'
import { worthNotingLines } from '../src/pages/dashboard/worthNotingText.js'

const DAY = '2026-09-02'
function linesOf(items: readonly WorthNoting[] | undefined, language: 'en' | 'nl') {
  const i18n = initI18n(language)
  return worthNotingLines(items, { t: i18n.t as unknown as Translate, language, today: DAY }, (key) => i18n.exists(key))
}
/** Name, value and note as they read, with the no-break spaces inside a value made plain. */
const said = (item: WorthNoting, language: 'en' | 'nl') =>
  linesOf([item], language).map(({ name, value, note }) => [name, value, note].join(' / ').replaceAll('\u00a0', ' '))

const temperature: WorthNoting = { kind: 'vital', metric: 'sleep_temperature', value: 34.6, standing: 'above' }
const oxygen: WorthNoting = { kind: 'vital', metric: 'daily_spo2', value: 91.2, standing: 'below' }
const steps: WorthNoting = { kind: 'record', of: 'day', metric: 'steps', value: 21_304, more: 0 }
const distance: WorthNoting = { kind: 'record', of: 'day', metric: 'distance', value: 14_200_000, more: 1 }
const climb: WorthNoting = { kind: 'record', of: 'session', category: 'run', record: 'most-climb', value: 309, more: 3 }
const weight = (direction: 'up' | 'down' | null, gapDays: number | null): WorthNoting => ({ kind: 'weight', value: 85_100, direction, gapDays })

describe('the words of what is worth noting', () => {
  it.each<[string, WorthNoting, string, string]>([
    ['a warm skin', temperature, 'Skin temperature / 34.6 °C / well above your usual', 'Huidtemperatuur / 34,6 °C / ruim boven je gebruikelijke bereik'],
    ['low oxygen', oxygen, 'Oxygen / 91.2 % / well below your usual', 'Zuurstof / 91,2 % / ruim onder je gebruikelijke bereik'],
    ['steps', steps, 'New record / 21,304 steps / best day', 'Nieuw record / 21.304 stappen / beste dag'],
    ['one more record', distance, 'New record / 14.2 km / distance, best day, and 1 more record', 'Nieuw record / 14,2 km / afstand, beste dag, en nog 1 record'],
    ['three more', climb, 'New record / 309 m / most climb, running, and 3 more records', 'Nieuw record / 309 m / meeste klim, hardlopen, en nog 3 records'],
    ['a weight that turned', weight('down', null), 'Weight / 85.1 kg / down over the last 30 days', 'Gewicht / 85,1 kg / omlaag in de laatste 30 dagen'],
    ['a weight that turned up', weight('up', null), 'Weight / 85.1 kg / up over the last 30 days', 'Gewicht / 85,1 kg / omhoog in de laatste 30 dagen'],
    ['a weight after a gap', weight(null, 9), 'Weight / 85.1 kg / first weigh-in in 9 days', 'Gewicht / 85,1 kg / eerste weging in 9 dagen'],
    ['both', weight('down', 9), 'Weight / 85.1 kg / first weigh-in in 9 days, down over the last 30 days', 'Gewicht / 85,1 kg / eerste weging in 9 dagen, omlaag in de laatste 30 dagen'],
  ])('%s', (_, item, english, dutch) => {
    expect(said(item, 'en')).toEqual([english])
    expect(said(item, 'nl')).toEqual([dutch])
  })

  it('never breaks a line inside a value', () => {
    for (const { value } of linesOf([temperature, oxygen, steps, distance, climb, weight('up', 9)], 'nl')) expect(value).not.toContain(' ')
  })

  it('opens the page that says more, on the day of the glance', () => {
    expect(linesOf([oxygen, temperature, steps, climb, weight('up', null)], 'en').map(({ to }) => to)).toEqual([
      `/health?range=week&on=${DAY}`, `/health?range=week&on=${DAY}`, '/records', '/records#run', `/weight?range=month&on=${DAY}`,
    ])
  })

  it('has no lines without the field, which an older server does not send', () => {
    expect(linesOf(undefined, 'en')).toEqual([])
  })

  it.each<[string, object]>([
    ['kind', { kind: 'mood', value: 3 }],
    ['vital', { ...temperature, metric: 'blood_glucose' }],
    ['standing', { ...temperature, standing: 'sideways' }],
    ['span of a record', { ...steps, of: 'decade' }],
    ['day metric', { ...steps, metric: 'cartwheels' }],
    ['category', { ...climb, category: 'curling' }],
    ['record kind', { ...climb, record: 'most-turns' }],
    ['direction', { ...weight('down', 9), direction: 'sideways' }],
  ])('drops only the item with a %s it does not know', (_, unknown) => {
    expect(linesOf([oxygen, unknown as WorthNoting, steps], 'en').map(({ name }) => name)).toEqual(['Oxygen', 'New record'])
  })

  it('gives every line a key of its own', () => {
    const keys = linesOf([oxygen, temperature, steps, weight('up', null)], 'en').map(({ key }) => key)
    expect(new Set(keys).size).toBe(4)
  })
})
