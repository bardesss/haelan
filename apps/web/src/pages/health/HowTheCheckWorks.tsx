import { useTranslation } from '../../i18n/index.js'
import { Link } from '../../router.js'
import { Card } from '../../components/Card.js'
import type { HealthPeriodData } from '../../data/periodTypes.js'

/**
 * "How this check works", HowTheIndexWorks's card for the vitals: what is counted and against what,
 * that a reading outside its usual is common, and that none of it is a medical assessment, then the
 * way to Body age. Both numbers are the server's (`method`), never typed into a sentence.
 */
export function HowTheCheckWorks({ method }: { method: HealthPeriodData['method'] }) {
  const { t } = useTranslation()
  return (
    <Card span={12} label={t('health.period.how.title')}>
      <div className="prose-measured">
        <p>{t('health.period.how.counts', { days: method.baselineDays, min: method.minVitals })}</p>
        <p>{t('health.period.how.common')}</p>
        <p>{t('health.period.how.medical')}</p>
      </div>
      <Link to="/body-age" className="card-link">{t('health.period.how.bodyAge')}</Link>
    </Card>
  )
}
