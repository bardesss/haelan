import { Card } from '../../components/Card.js'
import type { MetricRecord, PeriodTotal } from '../../data/useAllTime.js'
import { formatNumber } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import type { PanelProps } from './opened.js'
import { RecordTiles } from './RecordTiles.js'

const ACROSS = { least: 3, most: 5 }
const TOTALS_ACROSS = { least: 3, most: 4 }

/** The best day of each daily figure over every day it was the best of, then the best weeks and months. */
export function BestDays({ records, totals, ...panels }: { records: MetricRecord[], totals: PeriodTotal[] } & PanelProps) {
  const { t, i18n } = useTranslation()
  // Past a few hundred days the server joins some in a row, each figure over its own days.
  const joined = Math.max(...records.map(({ bars }) => bars.size))
  return (
    <Card span={12} label={t(totals.length > 0 ? 'records.days.labelPeriods' : 'records.days.label')}>
      <RecordTiles records={records.map((record) => ({ of: 'day', record }))} {...ACROSS} {...panels} />
      <div className="period-hero-captions">
        <p className="dash-caption">
          {joined > 1 ? t('records.days.captionJoined', { days: formatNumber(joined, 0, i18n.language, '') }) : t('records.days.caption')}
        </p>
        <p className="dash-caption period-hero-hint">{t('records.hint')}</p>
      </div>
      {totals.length > 0 && (
        <>
          <RecordTiles records={totals.map((record) => ({ of: 'period', record }))} {...TOTALS_ACROSS} {...panels} />
          <p className="dash-caption record-periods-caption">
            {t(totals.some(({ bars }) => bars.size > 1) ? 'records.days.captionPeriodsJoined' : 'records.days.captionPeriods')}
          </p>
        </>
      )}
    </Card>
  )
}
