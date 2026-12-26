import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { WeightPeriodData } from '../../data/periodTypes.js'

/** "How this works", as on Recovery and Health: every number in it is the read's own (`method`). */
export function HowWeightWorks({ method }: { method: WeightPeriodData['method'] }) {
  const { t } = useTranslation()
  return (
    <Card span={12} label={t('weight.period.how.title')}>
      <div className="prose-measured">
        <p>{t('weight.period.how.swings')}</p>
        <p>{t('weight.period.how.line', { smoothing: method.smoothingDays, gap: method.gapDays })}</p>
        <p>{t('weight.period.how.steady', { swing: method.swingDays, min: method.minSurprises })}</p>
        {method.minMonthReadings !== undefined && <p>{t('weight.period.how.months', { min: method.minMonthReadings })}</p>}
        <p>{t('weight.period.how.yourself')}</p>
      </div>
    </Card>
  )
}
