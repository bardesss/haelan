import { useCallback } from 'react'
import { useTranslation } from '../../i18n/index.js'
import type { BodyMetric } from '../../data/periodTypes.js'

const LABEL_KEYS: Readonly<Record<BodyMetric, string>> = {
  weight: 'weight.title',
  body_fat: 'weight.period.madeOf.bodyFat',
  fat_mass: 'weight.period.madeOf.bodyFat',
  rest_mass: 'weight.period.madeOf.rest',
}

/** A part's label, stable per language, since MadeOf memoises its strips on it. */
export function useBodyLabel(): (metric: BodyMetric) => string {
  const { t } = useTranslation()
  return useCallback((metric: BodyMetric) => t(LABEL_KEYS[metric]), [t])
}
