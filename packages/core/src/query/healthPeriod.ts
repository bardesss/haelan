// The Health overview: how many of five vitals are outside their usual over a period
// (periodBounds.ts), and on each of its days. Computed on read from existing rows, as Recovery's.
import type { PersonQuery } from './personQuery.ts'
import { METRICS } from '../derive/metrics.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { BASELINE_WINDOW_DAYS } from './baseline.ts'
import { datesIn, minDate, periodBounds } from './periodBounds.ts'
import type { DateSpan, PeriodRange } from './periodBounds.ts'
import type { HealthEvent } from './healthEvents.ts'
import { figureDirection, judge } from './glance.ts'
import type { GlanceStanding, Judged } from './glance.ts'
import type { PeriodChange, PeriodFigure, PeriodHeader } from './periodFigure.ts'
import { breathingRead, catalogueRead, periodChanges, periodHeader, readPoints, readSpan, shown, valuesFigure } from './periodRead.ts'
import { mostOutside, skinDeviationOf, vitalReadingOn, VITALS_MIN_JUDGED, vitalsDaysOf, vitalsSummaryOf } from './vitalsCount.ts'
import type { VitalSeries, VitalsDay, VitalsHigh, VitalsSummary } from './vitalsCount.ts'

export interface HealthPeriodInput { range: PeriodRange, anchor: string, today: string, source?: string }
/** A reading taken by hand now and then: its latest in the period and how many days have one. Never judged. */
export interface OtherReading {
  metric: 'blood_glucose' | 'core_body_temperature', unit: string, precision: number
  latest: { localDate: string, value: number }, days: number
}
/** The rate asleep on a day that counts it where the row shows the daily one, rounded and judged as it was counted. */
export interface DayBreathing { metric: 'sleep_respiratory_rate', value: number, standing: GlanceStanding | null, judged: Judged }
export interface HealthPeriodDay extends VitalsDay {
  /**
   * Only on a day whose breathing rate is not the one its row shows: the rate it counts, or null when
   * it counts none, its daily rate thrown out, though the row has a point there.
   */
  breathing?: DayBreathing | null
}
export interface HealthPeriod {
  period: PeriodHeader
  /** The vitals' own period verdicts, counted. */
  summary: VitalsSummary
  /** The number of vitals outside per day, against the person's own usual count. */
  hero: PeriodFigure
  high: VitalsHigh | null
  previous: PeriodChange
  yearEarlier: PeriodChange
  /** Resting heart rate, HRV, breathing rate, SpO2, skin temperature, those with days. */
  vitals: PeriodFigure[]
  /** The average skin temperature against the middle of its usual; null without a verdict on it. */
  skinTemperatureDeviation: number | null
  /** Every counted day, oldest first. */
  days: HealthPeriodDay[]
  other: OtherReading[]
  /** ECG results and rhythm alerts, newest local day first. Listed only: no count or verdict above includes them. */
  events: HealthEvent[]
  method: { baselineDays: number, minVitals: number }
}

export function readHealthPeriod(q: PersonQuery, input: HealthPeriodInput): HealthPeriod {
  const { range, anchor, source } = input
  const bounds = periodBounds(range, anchor)
  // A morning's readings count on their own day, so today counts.
  const lastDay = minDate(input.today, bounds.to)
  const counted = readSpan(range, bounds)
  // The count is taken for every day of the read span, since its usual and last year's change come
  // from earlier counts, so the first of those days needs its own baseline window before it.
  const span = { from: shiftLocalDate(counted.from, -BASELINE_WINDOW_DAYS), to: counted.to }
  const base = { range, anchor, bounds, span, lastDay, source }
  const read = (metric: string) => catalogueRead(q, { ...base, metric, agg: 'last' })

  // The row shows one of the two breathing rates, and a day is counted by its own (takenOf), as
  // readDayVitals counts it.
  const breathing = breathingRead(q, base)
  const asleep = new Map(breathing.asleep?.values
    ?? readPoints(q, { metric: 'sleep_respiratory_rate', agg: 'last', span: { from: span.from, to: lastDay }, source }).map((p) => [p.localDate, p.value] as const))
  const reads: { figure: PeriodFigure, series: Pick<VitalSeries, 'values'>, otherwise?: VitalSeries['otherwise'] }[] = [
    read('resting_heart_rate'), read('daily_hrv'),
    { figure: breathing.figure, series: breathing.daily, otherwise: { values: asleep, notOn: q.exclusionsOf('respiratory_rate') } },
    read('daily_spo2'), read('sleep_temperature'),
  ].filter((r) => shown(r.figure))
  const vitals = reads.map((r) => r.figure)

  // Counted from the very values and precision the rows are drawn with, so the two part only on a day
  // whose breathing rate is not the row's.
  const seriesOf = (r: typeof reads[number]): VitalSeries => ({ precision: r.figure.precision, values: r.series.values, otherwise: r.otherwise })
  const allDays = vitalsDaysOf(reads.map(seriesOf), datesIn({ from: counted.from, to: lastDay }))
  const values = new Map(allDays.map((d) => [d.localDate, d.outside] as const))
  const breathingRow = reads.find((r) => r.otherwise !== undefined)
  const days = allDays.filter((d) => d.localDate >= bounds.from).map((day): HealthPeriodDay => {
    if (breathingRow === undefined) return day
    const reading = vitalReadingOn(seriesOf(breathingRow), day.localDate)
    if (breathing.asleep !== null) return reading === null && asleep.has(day.localDate) ? { ...day, breathing: null } : day
    if (reading === null || !reading.other) return day
    const { value, standing } = reading
    return { ...day, breathing: { metric: 'sleep_respiratory_rate', value, standing, judged: judge(standing, figureDirection('sleep_respiratory_rate')) } }
  })
  const hero = valuesFigure({
    metric: 'vitals_outside', unit: 'count', precision: 1, direction: 'neutral', range, anchor, bounds, lastDay, values, additive: false,
  })

  return {
    period: periodHeader(range, bounds, input.today, lastDay),
    summary: vitalsSummaryOf(vitals),
    hero,
    high: mostOutside(hero, days),
    ...periodChanges(values, range, anchor, bounds, hero.value, lastDay),
    vitals,
    skinTemperatureDeviation: skinDeviationOf(vitals),
    days,
    other: (['blood_glucose', 'core_body_temperature'] as const).flatMap((metric) => otherReading(q, metric, { from: bounds.from, to: lastDay }, source)),
    events: q.healthEvents({ from: bounds.from, to: lastDay, source }),
    method: { baselineDays: BASELINE_WINDOW_DAYS, minVitals: VITALS_MIN_JUDGED },
  }
}

/** The latest reading in the span, in a list that is empty without one. */
export function otherReading(q: PersonQuery, metric: OtherReading['metric'], span: DateSpan, source?: string): OtherReading[] {
  const { points } = q.series({ metric, agg: 'last', ...span, source })
  const latest = points.at(-1)
  if (latest === undefined) return []
  const { unit, precision } = METRICS[metric]!
  return [{ metric, unit, precision, latest: { localDate: latest.localDate, value: latest.value }, days: points.length }]
}
