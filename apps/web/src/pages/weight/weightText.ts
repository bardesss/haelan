import type { BodyFigure, ChangeUsual, PeriodHeader, PeriodRange, WeightPeriodData } from '../../data/periodTypes.js'
import { formatNumber, formatShortDate, formatWeekdayDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { emphasise, plainText, thisPeriod } from '../detail/periodText.js'
import type { Emphasised } from '../detail/periodText.js'

// The words of the Weight page. The server has picked every direction and standing and measured every
// change; this only says them, and never as good or bad.

const NBSP = '\u00a0'

const oneDecimal = (value: number, language: string) => formatNumber(value, 1, language, '')

/** Grams as they are printed: "80.9 kg", "80,9 kg". */
export function kg(grams: number, language: string): string {
  return `${oneDecimal(grams / 1000, language)}${NBSP}kg`
}

/** A weight or a part of it, by the unit it came in: "24.1 kg", "28.4 %". */
export function bodyValue(unit: BodyFigure['unit'], value: number, language: string, t: Translate): string {
  return unit === 'grams' ? kg(value, language) : `${oneDecimal(value, language)}${NBSP}${t('charts.units.percent')}`
}

/**
 * How large a change is, without its sign. One in percent is said in percentage points: "1.4 %" down
 * would read as 1.4 % of the fat itself.
 */
function amountOf(unit: BodyFigure['unit'], change: number, language: string, t: Translate): string {
  const size = Math.abs(change)
  return unit === 'grams' ? kg(size, language) : `${oneDecimal(size, language)}${NBSP}${t('weight.period.points')}`
}

/** "0.8 kg down". Never for a change of 0, which has no side. */
function moved(unit: BodyFigure['unit'], change: number, language: string, t: Translate): string {
  return t(`weight.period.${change < 0 ? 'down' : 'up'}`, { amount: amountOf(unit, change, language, t) })
}

/** "March 12", "12 maart", with its year when that is not this one. */
const dayAndMonth = (date: string, period: PeriodHeader, language: string) => formatShortDate(date, period.today, language, 'long')

/**
 * Whether the figure is changing, in one line: the hero's for the weight, a row's for a part of it,
 * lower case and without "so far".
 */
export function changeLine(figure: BodyFigure, period: PeriodHeader, language: string, t: Translate): Emphasised {
  const { unit, change, since, direction, reason } = figure
  const isWeight = figure.metric === 'weight'
  const say = (key: string, params: Record<string, string>) =>
    emphasise(t, `weight.period.${isWeight ? 'change' : 'part'}.${key}`, params, 'change' in params ? ['change'] : [])
  const when = since === null ? thisPeriod(period.range, t) : t('weight.period.since', { date: dayAndMonth(since, period, language) })

  if (reason === 'few-readings' || change === null) return say('fewReadings', { when })
  if (direction === null) {
    if (change === 0) return say('fewSurprisesFlat', {})
    return say(isWeight && since !== null ? 'fewSurprisesSince' : 'fewSurprises', { change: moved(unit, change, language, t), when })
  }
  if (direction === 'steady') {
    return change === 0 ? say('steady', { when }) : say('steadyBy', { change: moved(unit, change, language, t), when })
  }
  // A stale change runs to its last reading, not to today, and the value above it says so.
  const soFar = isWeight && period.partial && since === null && !figure.stale
  return say(soFar ? `${direction}SoFar` : direction, { change: amountOf(unit, change, language, t), when })
}

export function changeWords(figure: BodyFigure, period: PeriodHeader, language: string, t: Translate): string {
  return plainText(changeLine(figure, period, language, t))
}

/** A usual's two edges: "0.2 kg down to 0.3 kg up", "0.2 to 0.5 kg down" on one side of zero, one value for two equal ones. */
function usualRange({ low, high }: ChangeUsual, language: string, t: Translate): string {
  const edge = (value: number) => (value === 0 ? kg(0, language) : moved('grams', value, language, t))
  if (low === high) return edge(low)
  if (low * high > 0) {
    const [near, far] = low > 0 ? [low, high] : [high, low]
    return t('weight.period.usual.range', { low: oneDecimal(Math.abs(near) / 1000, language), high: edge(far) })
  }
  return t('weight.period.usual.range', { low: edge(low), high: edge(high) })
}

const LENGTHS = { week: 'week', month: 'month', '3months': 'quarter', year: 'year' } as const satisfies Record<PeriodRange, string>

/**
 * What the change is set against: the usual change over a period this long, which while it runs is the
 * one by the same day; on a year, last year's own change. Null where nothing compares: too few
 * weigh-ins, or a change that starts later than the period does.
 */
export function usualLine(data: WeightPeriodData, language: string, t: Translate): Emphasised | null {
  const { period, weight, usual, usualReason, yearAgo } = data
  if (weight === null || weight.reason === 'few-readings' || weight.since !== null) return null
  if (usualReason === 'year') {
    if (yearAgo.change === null) return null
    const change = yearAgo.change === 0 ? t('weight.period.lastYear.flat') : moved('grams', yearAgo.change, language, t)
    return emphasise(t, `weight.period.lastYear.${period.partial ? 'soFar' : 'whole'}`, { change }, ['change'])
  }
  const plain = (text: string): Emphasised => [{ text, strong: false }]
  const length = LENGTHS[period.range]
  const byDay = period.partial ? t(`weight.period.usual.byDay.${length}`, { day: period.daysSoFar }) : null
  if (usualReason === 'thin') return plain(t('weight.period.usual.thin', { span: byDay ?? t(`period.for.${length}`) }))
  if (usual === null) return null
  const range = usualRange(usual, language, t)
  if (usual.standing === null) {
    return plain(byDay === null ? t(`weight.period.usual.plain.${length}`, { range }) : t('weight.period.usual.plain.byDay', { span: byDay, range }))
  }
  return plain(t(`weight.period.usual.${usual.standing}`, {
    span: byDay ?? t(`weight.period.usual.whole.${length}`), range,
    window: t(`weight.period.usual.window.${usual.window.unit}`, { count: usual.window.count }),
  }))
}

export function usualWords(data: WeightPeriodData, language: string, t: Translate): string | null {
  const line = usualLine(data, language, t)
  return line === null ? null : plainText(line)
}

/** The last weigh-in as the scale read it, unlike the smoothed value above it. */
export function lastLine({ last, period }: WeightPeriodData, language: string, t: Translate): Emphasised | null {
  if (last === null) return null
  return emphasise(t, 'weight.period.last',
    { weight: kg(last.value, language), date: formatWeekdayDate(last.localDate, language, period.today) }, ['weight'])
}

/** The smoothed weight against the one a year earlier, the difference taken between the two as printed. */
export function yearAgoLine({ weight, yearAgo }: WeightPeriodData, language: string, t: Translate): Emphasised | null {
  if (weight === null || yearAgo.line === null) return null
  const difference = weight.value - yearAgo.line
  if (difference === 0) return [{ text: t('weight.period.yearAgo.same'), strong: false }]
  return emphasise(t, 'weight.period.yearAgo.line', {
    difference: t(`weight.period.yearAgo.${difference < 0 ? 'lower' : 'higher'}`, { amount: amountOf('grams', difference, language, t) }),
  }, ['difference'])
}

/** The date of a value whose last reading is too old to stand for the period's end: "as of March 12". */
export function asOfWords(figure: BodyFigure, period: PeriodHeader, language: string, t: Translate): string | null {
  return figure.stale ? t('weight.period.asOf', { date: dayAndMonth(figure.lastDate, period, language) }) : null
}
