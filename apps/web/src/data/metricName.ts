import type { Translate } from '../format.js'

// The readings a page opens AnnotatePanel for and records.metric has no name for, by the words those
// pages show beside them (the terms table in PATTERNS.md).
const READING_KEYS: Readonly<Record<string, string>> = {
  sleep_asleep_minutes: 'sleep.night.hero.label',
  weight: 'weight.title',
  hydration: 'nutrition.period.drinks.label',
  heart_rate: 'sleep.night.traces.heart_rate',
  resting_heart_rate: 'sleep.night.morning.restingHeartRate',
  daily_hrv: 'sleep.night.morning.hrv',
  respiratory_rate: 'recoveryIndex.input.respiratoryRate',
  sleep_respiratory_rate: 'sleep.night.morning.breathing',
  daily_spo2: 'sleep.night.morning.spo2',
  // The readings through the day, behind Health's oxygen range; the line above is the night's one figure.
  spo2: 'sleep.night.traces.spo2',
  sleep_temperature: 'sleep.night.morning.skinTemperature',
}

/** What a reader calls a metric, or the metric itself while it has no name (dataTypeName.ts's fallback). */
export function metricName(t: Translate, metric: string): string {
  const key = READING_KEYS[metric] ?? `records.metric.${metric}`
  const name = t(key)
  return name === key ? metric : name
}
