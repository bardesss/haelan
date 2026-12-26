import { METRICS } from '@haelan/core/metrics'
import { kg } from '../../format.js'
import type { WorthNoting } from '../../data/useGlance.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { recordTitle, recordValueText } from '../records/recordsText.js'
import type { NamedRecord, TextContext } from '../records/recordsText.js'

/** One item of the strip: "Skin temperature", "34.6 °C", "well above your usual", and the page that says more. */
export interface WorthNotingLine { key: string, name: string, value: string, note: string, to: string }

const VITAL_NAMES: Readonly<Record<string, string>> = { daily_spo2: 'oxygen', sleep_temperature: 'skinTemperature' }
const VITAL_NOTES: Readonly<Record<string, string>> = { above: 'wellAbove', below: 'wellBelow' }
const WEIGHT_NOTES: Readonly<Record<string, string>> = { up: 'up', down: 'down' }

/**
 * The server's items in words, in its order: which there are is its decision alone (core's
 * worthNoting.ts). One this page has no words for, from a newer server, is left out by itself.
 * `c.today` is the glance's own day, which the links open. `exists` is whether the catalogue has a key.
 */
export function worthNotingLines(items: readonly WorthNoting[] | undefined, c: TextContext, exists: (key: string) => boolean): WorthNotingLine[] {
  return (items ?? []).flatMap((item) => lineOf(item, c, exists) ?? [])
}

function lineOf(item: WorthNoting, c: TextContext, exists: (key: string) => boolean): WorthNotingLine | null {
  switch (item.kind) {
    case 'vital': return vitalLine(item, c)
    case 'record': return recordLine(item, c, exists)
    case 'weight': return weightLine(item, c)
    default: return null
  }
}

type Item<K extends WorthNoting['kind']> = Extract<WorthNoting, { kind: K }>

function vitalLine({ metric, value, standing }: Item<'vital'>, { t, language, today }: TextContext): WorthNotingLine | null {
  const name = VITAL_NAMES[metric]
  const note = VITAL_NOTES[standing]
  const spec = METRICS[metric]
  if (name === undefined || note === undefined || spec === undefined) return null
  return {
    key: metric,
    name: t(`glance.worthNoting.${name}`),
    value: formatFigureValue(figureAs(metric, spec.unit, spec.precision), value, language, t),
    note: t(`glance.worthNoting.${note}`),
    to: `/health?range=week&on=${today}`,
  }
}

function recordLine(item: Item<'record'>, c: TextContext, exists: (key: string) => boolean): WorthNotingLine | null {
  const { t, language } = c
  const of = namedRecord(item, exists)
  if (of === null) return null
  // The value of a steps record already says "steps".
  const note = of.of === 'day' && of.record.metric === 'steps' ? t('glance.worthNoting.bestDay') : lowerFirst(recordTitle(of, c), language)
  return {
    key: 'record',
    name: t('glance.worthNoting.record'),
    value: recordValueText(of, item.value, c),
    note: item.more > 0 ? t('glance.worthNoting.more', { note, count: item.more }) : note,
    to: of.of === 'day' ? '/records' : `/records#${of.record.category}`,
  }
}

function namedRecord(item: Item<'record'>, exists: (key: string) => boolean): Exclude<NamedRecord, { of: 'period' }> | null {
  if (item.of === 'day') return exists(`records.metric.${item.metric}`) ? { of: 'day', record: { metric: item.metric } } : null
  if (item.of !== 'session' || !exists(`records.categories.${item.category}`) || !exists(`records.sessions.${item.record}`)) return null
  return { of: 'session', record: { category: item.category, kind: item.record } }
}

function weightLine({ value, direction, gapDays }: Item<'weight'>, { t, language, today }: TextContext): WorthNotingLine | null {
  const moved = direction === null ? null : WEIGHT_NOTES[direction]
  if (moved === undefined) return null
  const notes = [
    ...(gapDays === null ? [] : [t('glance.worthNoting.firstIn', { days: gapDays })]),
    ...(moved === null ? [] : [t(`glance.worthNoting.${moved}`)]),
  ]
  return { key: 'weight', name: t('glance.worthNoting.weight'), value: kg(value, language), note: notes.join(', '), to: `/weight?range=month&on=${today}` }
}

const lowerFirst = (text: string, language: string) => text.slice(0, 1).toLocaleLowerCase(language) + text.slice(1)
