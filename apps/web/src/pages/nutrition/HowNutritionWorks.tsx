import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { NutritionPeriodData } from '../../data/periodTypes.js'

/** "How this works", as on Weight: every number the read has (`method`) is its own. */
export function HowNutritionWorks({ method }: { method: NutritionPeriodData['method'] }) {
  const { t } = useTranslation()
  return (
    <Card span={12} label={t('nutrition.period.how.title')}>
      <div className="prose-measured">
        <p>{t('nutrition.period.how.complete')}</p>
        <p>{t('nutrition.period.how.partly', { share: Math.round(method.share * 100), days: method.windowDays, min: method.minDays })}</p>
        <p>{t('nutrition.period.how.oneApp')}</p>
        <p>{t('nutrition.period.how.shares')}</p>
        <p>{t('nutrition.period.how.yourself')}</p>
      </div>
    </Card>
  )
}
