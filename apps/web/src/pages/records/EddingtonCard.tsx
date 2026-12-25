import { BusiestDays } from '../../charts/BusiestDays.js'
import { Card } from '../../components/Card.js'
import type { Eddington } from '../../data/useAllTime.js'
import { formatLocalDate, formatNumber } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { emphasise } from '../detail/periodText.js'
import { EmphasisedText } from '../period/EmphasisedText.js'

const HEIGHT = 170

/** As many days as the number of at least that many thousand steps, over the busiest days that make it. */
export function EddingtonCard({ eddington: { e, from, days, nextNeeds, busiest }, span }: { eddington: Eddington, span: 6 | 12 }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const grouped = (value: number) => formatNumber(value, 0, language, '')
  const chart = t('records.eddington.busiest', { count: busiest.length })
  return (
    <Card span={span} label={t('records.eddington.label')}>
      <div className="records-eddington">
        <div>
          <p className="dash-headline">{grouped(e)}</p>
          <p className="workout-hero-line">
            <EmphasisedText line={emphasise(t, 'records.eddington.meaning', { e, days: t('records.eddington.days', { count: e, e }) }, ['days'])} />
          </p>
          <p className="workout-hero-line">
            <EmphasisedText line={emphasise(t, 'records.eddington.next', {
              next: e + 1, days: t('records.eddington.more', { count: nextNeeds, days: grouped(nextNeeds) }),
            }, ['days'])} />
          </p>
        </div>
        <div>
          <BusiestDays values={busiest} e={e} label={chart} height={HEIGHT} />
          <p className="dash-caption">{chart}</p>
        </div>
      </div>
      {/* Its own days, not the page's: steps can begin long after the first of the archive. */}
      <p className="dash-caption">{t('records.eddington.window', { count: days, days: grouped(days), from: formatLocalDate(from, language) })}</p>
    </Card>
  )
}
