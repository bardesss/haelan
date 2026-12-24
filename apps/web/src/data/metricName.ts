import type { Translate } from '../format.js'

// The readings records.metric has no name for: first those a page opens AnnotatePanel for, by the words
// it shows beside them (the terms table in PATTERNS.md), then those only the API can write a correction for.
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
  hrv: 'dataTypes.heart-rate-variability',
  body_fat: 'dataTypes.body-fat',
  lean_mass: 'dataTypes.lean-body-mass',
  bone_mass: 'dataTypes.bone-mass',
  body_water: 'dataTypes.body-water-mass',
  height: 'dataTypes.height',
  core_body_temperature: 'dataTypes.core-body-temperature',
  blood_glucose: 'dataTypes.blood-glucose',
  run_vo2_max: 'dataTypes.run-vo2-max',
  vo2_max: 'dataTypes.vo2-max',
  daily_vo2_max: 'dataTypes.daily-vo2-max',
  altitude_gain: 'dataTypes.altitude',
  basal_energy: 'dataTypes.basal-energy-burned',
  sedentary_minutes: 'activity.period.sedentary',
  sleep_awake_minutes: 'sleep.night.more.awake',
  sleep_in_bed_minutes: 'sleep.night.more.inBed',
  sleep_deep_minutes: 'sleep.night.minis.deep',
  sleep_light_minutes: 'sleep.night.more.light',
  sleep_rem_minutes: 'sleep.night.minis.rem',
  sleep_bedtime_minutes: 'sleep.night.minis.bedtime',
  sleep_waketime_minutes: 'sleep.night.more.waketime',
  sleep_nap_count: 'sleep.night.more.naps',
  workout_count: 'activity.period.workouts.label',
  workout_minutes: 'activity.period.workoutTime',
  cardio_load_edwards: 'activity.workout.page.figures.cardioLoad',
}

/** What a reader calls a metric, or the metric itself while it has no name (dataTypeName.ts's fallback). */
export function metricName(t: Translate, metric: string): string {
  const key = READING_KEYS[metric] ?? `records.metric.${metric}`
  const name = t(key)
  return name === key ? metric : name
}
