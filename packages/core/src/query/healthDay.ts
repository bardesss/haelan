// One day of the Health page: its five vitals, each against its own usual, how many are outside it,
// and the newest events and readings taken by hand. Computed on read from existing rows, by the rules
// of the Health overview (healthPeriod.ts), so a day here counts what that day counts there. One
// difference is left: which breathing rate is read is chosen over 30 days here and over the period
// there, so the two can part around the day somebody's watch changes from the one to the other.
//
// - Session kinds: none. The events come from observations, as healthEvents lists them.
// - Override actions: those the daily rows and healthEvents already honour.
// - Thinned: no.
import type { PersonQuery } from './personQuery.ts'
import { METRICS } from '../derive/metrics.ts'
import { shiftLocalDate } from '../derive/localDay.ts'
import { baselinesOver, baselineWindow } from './baseline.ts'
import { figureDirection, judge, standingOf, toGlanceBaseline } from './glance.ts'
import type { HealthEvent } from './healthEvents.ts'
import { otherReading } from './healthPeriod.ts'
import type { OtherReading } from './healthPeriod.ts'
import type { PageFigure } from './pageFigure.ts'
import { readPoints } from './periodRead.ts'
import { VITALS_MIN_JUDGED } from './vitalsCount.ts'
import type { VitalsSummary } from './vitalsCount.ts'

export interface HealthDayInput { localDate: string, today: string }
export interface LatestReading { localDate: string, value: number, unit: string, precision: number }
export interface HealthDay {
  localDate: string
  today: string
  /**
   * How many of the day's vitals are outside their usual, as the day is counted in `healthPeriod`.
   * With fewer than three judged there is no count: 0 of 0, and `reason` says whether readings
   * are missing ('no-data') or their usual is still too thin ('thin-usual').
   */
  summary: VitalsSummary
  /**
   * The vitals the day has, those outside their usual first, then in the website's order. Rounded to
   * their precision already, value and band, because the count and the order rest on it. No strip.
   */
  vitals: PageFigure[]
  /** Skin temperature against the middle of its usual; null without a usual to stand on. */
  skinTemperatureDeviation: number | null
  /** The newest of each in the 30 days up to `localDate`, null without one. */
  latest: { ecg: HealthEvent | null, rhythm: HealthEvent | null, bloodGlucose: LatestReading | null, bodyTemperature: LatestReading | null }
}

/** How far back `latest` and the choice of breathing rate look, the day itself included. */
export const HEALTH_LATEST_DAYS = 30

export interface DayVitals { summary: VitalsSummary, vitals: PageFigure[] }

export function readHealthDay(q: PersonQuery, input: HealthDayInput): HealthDay {
  const { localDate, today } = input
  const { summary, vitals } = readDayVitals(q, localDate)
  const recent = { from: shiftLocalDate(localDate, 1 - HEALTH_LATEST_DAYS), to: localDate }
  // Newest first.
  const events = q.healthEvents(recent)
  const eventOf = (kind: HealthEvent['kind']) => events.find((event) => event.kind === kind) ?? null
  const readingOf = (metric: OtherReading['metric']): LatestReading | null => {
    const [reading] = otherReading(q, metric, recent)
    return reading === undefined ? null : { ...reading.latest, unit: reading.unit, precision: reading.precision }
  }
  return {
    localDate, today, summary, vitals,
    skinTemperatureDeviation: deviationOf(vitals.find((f) => f.metric === 'sleep_temperature')),
    latest: {
      ecg: eventOf('ecg'), rhythm: eventOf('irregular_rhythm'),
      bloodGlucose: readingOf('blood_glucose'), bodyTemperature: readingOf('core_body_temperature'),
    },
  }
}

/** The day's vitals and their count alone, for a read that lists nothing else of the day. */
export function readDayVitals(q: PersonQuery, localDate: string): DayVitals {
  const read = (metric: string) => vitalOn(q, metric, localDate)
  const found = [
    read('resting_heart_rate'), read('daily_hrv'),
    read(breathingMetric(q, localDate)),
    read('daily_spo2'), read('sleep_temperature'),
  ].filter((figure) => figure !== null)
  const outside = found.filter((f) => f.standing === 'above' || f.standing === 'below')
  const judged = found.filter((f) => f.standing !== null).length
  return {
    summary: judged < VITALS_MIN_JUDGED
      ? { outside: 0, of: 0, reason: found.length < VITALS_MIN_JUDGED ? 'no-data' : 'thin-usual' }
      : { outside: outside.length, of: judged, reason: null },
    vitals: [...outside, ...found.filter((f) => !outside.includes(f))],
  }
}

/**
 * The daily rate when the 30 days up to the day have one, else the rate during sleep: breathingRead's
 * rule over 30 days. Chosen per day instead, a day that only misses its daily rate would count a
 * vital the overview leaves out of that day.
 */
function breathingMetric(q: PersonQuery, localDate: string): string {
  const span = { from: shiftLocalDate(localDate, 1 - HEALTH_LATEST_DAYS), to: localDate }
  return readPoints(q, { metric: 'respiratory_rate', agg: 'last', span }).length > 0 ? 'respiratory_rate' : 'sleep_respiratory_rate'
}

function vitalOn(q: PersonQuery, metric: string, localDate: string): PageFigure | null {
  const span = { from: baselineWindow(localDate).from, to: localDate }
  const values = new Map(readPoints(q, { metric, agg: 'last', span }).map((p) => [p.localDate, p.value]))
  const raw = values.get(localDate)
  if (raw === undefined) return null
  const { unit, precision } = METRICS[metric]!
  // Rounded before it is judged, as vitalsDaysOf does, so the count here is that day's count there.
  const round = (x: number) => Number(x.toFixed(precision))
  const value = round(raw)
  const band = toGlanceBaseline(baselinesOver(values, [localDate]).get(localDate) ?? null)
  const baseline = band === null ? null : { ...band, center: round(band.center), low: round(band.low), high: round(band.high) }
  const direction = figureDirection(metric)
  const standing = standingOf(value, baseline, false)
  return { metric, value, unit, precision, direction, baseline, standing, judged: judge(standing, direction), strip: null }
}

function deviationOf(figure: PageFigure | undefined): number | null {
  if (figure === undefined || figure.value === null || figure.baseline === null || figure.baseline.thin) return null
  // Adding 0 turns a -0 into 0.
  return Number((figure.value - figure.baseline.center).toFixed(figure.precision)) + 0
}
