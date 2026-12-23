import { useCallback } from 'react'
import { useTranslation } from '../../i18n/index.js'

// Every figure the health period read sends, by metric, to the words the pages that cover it already
// name it by (the terms table in PATTERNS.md): Recovery's for the heart, HRV and breathing, the night
// page's morning for oxygen and skin temperature. The last two are the readings under "Also measured".
const LABEL_KEYS: Readonly<Record<string, string>> = {
  resting_heart_rate: 'sleep.night.morning.restingHeartRate',
  daily_hrv: 'sleep.night.morning.hrv',
  respiratory_rate: 'recoveryIndex.input.respiratoryRate',
  sleep_respiratory_rate: 'sleep.night.morning.breathing',
  daily_spo2: 'sleep.night.morning.spo2',
  sleep_temperature: 'sleep.night.morning.skinTemperature',
  blood_glucose: 'health.period.glucose',
  core_body_temperature: 'health.period.bodyTemperature',
}

/** A figure's label, stable per language (PeriodFigureRows memoises on it); the metric id for one it does not know. */
export function useHealthLabel(): (metric: string) => string {
  const { t } = useTranslation()
  return useCallback((metric: string) => {
    const key = LABEL_KEYS[metric]
    return key === undefined ? metric : t(key)
  }, [t])
}
