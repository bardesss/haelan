import { RecordSteps } from '../../charts/RecordSteps.js'
import { Card } from '../../components/Card.js'
import { dashboardLink } from '../../controls/deepLink.js'
import { formatLocalDate } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { Link } from '../../router.js'
import { useIsPhone } from '../../ui/breakpoint.js'
import { workoutPath } from '../activity/workout/workoutText.js'
import { EmphasisedText } from '../period/EmphasisedText.js'
import { CategoryIcon } from './CategoryIcon.js'
import { agoText, beatenText, heroGain, isLower, recordRateText, recordTitle, recordTypeText, recordValueText } from './recordsText.js'
import type { ComparedRecord } from './recordsText.js'

const HEIGHT = 200
const PHONE_HEIGHT = 140

/** The newest clear record: what it is, by how much, and how it was built up. The page's one coloured card. */
export function NewestRecord({ of, today }: { of: ComparedRecord, today: string }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const isPhone = useIsPhone()
  const c = { t, language, today }
  const { record } = of
  const title = recordTitle(of, c)
  const gain = heroGain(of, c)
  const beaten = beatenText(of, c)
  const more = of.of === 'day' ? null : recordRateText(of.record, c) ?? recordTypeText(of.record, c)
  return (
    <Card span={12} label={t('records.newest.label')}>
      <div className="records-newest">
        <div>
          <p className="records-newest-title">{of.of === 'session' && <CategoryIcon category={of.record.category} />}{title}</p>
          <p className="dash-headline">{recordValueText(of, record.value, c)}</p>
          <p className="workout-hero-line">
            {[`${formatLocalDate(record.localDate, language)}, ${agoText(record.localDate, c)}`, more].filter((said) => said !== null).join(' · ')}
          </p>
          {gain !== null && <p className="workout-hero-line"><EmphasisedText line={gain} /></p>}
          {beaten !== null && <p className="workout-hero-line">{beaten}</p>}
          {of.of === 'day'
            ? <Link to={dashboardLink(record.localDate)} className="card-link">{t('records.panel.day')}</Link>
            : <Link to={workoutPath(of.record.sessionId)} className="card-link">{t('records.panel.workout')}</Link>}
        </div>
        <div>
          <RecordSteps history={record.history} lower={isLower(of)} today={today} label={t('records.chart.steps', { record: title })}
            format={(value) => recordValueText(of, value, c)} height={isPhone ? PHONE_HEIGHT : HEIGHT} />
          <p className="dash-caption">{t('records.stepsCaption')}</p>
        </div>
      </div>
    </Card>
  )
}
