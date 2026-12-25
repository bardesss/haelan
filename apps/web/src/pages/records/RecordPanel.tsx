import { RecordSteps } from '../../charts/RecordSteps.js'
import { dashboardLink } from '../../controls/deepLink.js'
import { sourceLabel } from '../../data/useSourceNames.js'
import { formatLocalDate, formatNumber } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { Link } from '../../router.js'
import { workoutPath } from '../activity/workout/workoutText.js'
import { PointPanel } from '../period/PointPanel.js'
import { beatenText, isLower, recordTitle, recordValueText } from './recordsText.js'
import type { AnyRecord } from './recordsText.js'

const HEIGHT = 160

/** What a record's tile opens: its history, the best three with a way to each, and what a best day was the best of. */
export function RecordPanel({ of, today, onClose }: { of: AnyRecord, today: string, onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const c = { t, language, today }
  const { record } = of
  const title = recordTitle(of, c)
  const beaten = beatenText(of, c)
  const best = of.of === 'day'
    ? of.record.top.map((mark) => ({ ...mark, to: dashboardLink(mark.localDate) }))
    : of.record.top.map((mark) => ({ ...mark, to: workoutPath(mark.sessionId) }))
  return (
    <PointPanel title={title} rows={[]} open={null} onAnnotate={null} onClose={onClose}>
      <div className="record-panel">
        <RecordSteps history={record.history} lower={isLower(of)} today={today} label={t('records.chart.steps', { record: title })}
          format={(value) => recordValueText(of, value, c)} height={HEIGHT} />
        <p className="dash-caption">{beaten === null ? t('records.notBeaten') : `${t('records.stepsCaption')} · ${beaten}`}</p>
        <h3 className="label record-panel-label">{t('records.panel.top', { count: best.length })}</h3>
        <ol className="record-top">
          {best.map(({ localDate, value, to }, index) => (
            <li key={index}>
              <span className="record-top-rank">{index + 1}</span>
              <span className="record-top-value">{recordValueText(of, value, c)}{index === 0 && ' ✦'}</span>
              <span className="record-top-date">{formatLocalDate(localDate, language)}</span>
              <Link to={to} className="card-link">{t(of.of === 'day' ? 'records.panel.day' : 'records.panel.workout')}</Link>
            </li>
          ))}
        </ol>
        {of.of === 'day' && (
          <p className="dash-caption record-panel-basis">
            {[
              t('records.panel.outOf', { count: of.record.days, days: formatNumber(of.record.days, 0, language, ''), from: formatLocalDate(of.record.from, language) }),
              ...(of.record.sourceName === null ? [] : [sourceLabel({ name: of.record.sourceName, defaultName: of.record.sourceDefaultName }, t, language, today)]),
            ].join(' · ')}
          </p>
        )}
      </div>
    </PointPanel>
  )
}
