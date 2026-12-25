import { useMemo } from 'react'
import { RecordSteps } from '../../charts/RecordSteps.js'
import { dashboardLink, deepLink } from '../../controls/deepLink.js'
import { ALL_SOURCES } from '../../controls/source.js'
import type { RecordMark } from '../../data/useAllTime.js'
import { sourceLabel } from '../../data/useSourceNames.js'
import { formatLocalDate, formatNumber } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { Link } from '../../router.js'
import { workoutPath } from '../activity/workout/workoutText.js'
import { PointPanel } from '../period/PointPanel.js'
import { almostText, beatenText, isLower, perDayText, periodText, recordTitle, recordValueText, yearBestText } from './recordsText.js'
import type { AnyRecord, TextContext } from './recordsText.js'

const HEIGHT = 160

interface Best { value: number, date: string, to: string, link: string }

/** The best three, each with when it was and the way to it. */
function bestOf(of: AnyRecord, c: TextContext): Best[] {
  const { t, language } = c
  switch (of.of) {
    case 'day': return of.record.top.map(({ localDate, value }) =>
      ({ value, date: formatLocalDate(localDate, language), to: dashboardLink(localDate), link: t('records.panel.day') }))
    case 'session': return of.record.top.map(({ localDate, value, sessionId }) =>
      ({ value, date: formatLocalDate(localDate, language), to: workoutPath(sessionId), link: t('records.panel.workout') }))
    case 'period': {
      const { range, top } = of.record
      return top.map((sum) => ({
        value: sum.value, date: periodText(range, sum, c), to: deepLink('/activity', { tab: range, anchor: sum.from, source: ALL_SOURCES }),
        link: t(range === 'week' ? 'records.panel.week' : 'records.panel.month'),
      }))
    }
  }
}

/** How many days, weeks or months it was the best of, and a day's device where one can be named. Null for a workout. */
function basisOf(of: AnyRecord, { t, language, today }: TextContext): string | null {
  if (of.of === 'session') return null
  if (of.of === 'period') {
    const { range, periods, since } = of.record
    return t(range === 'week' ? 'records.panel.outOfWeeks' : 'records.panel.outOfMonths', { count: periods, from: formatLocalDate(since, language) })
  }
  const { days, from, sourceName, sourceDefaultName } = of.record
  return [
    t('records.panel.outOf', { count: days, days: formatNumber(days, 0, language, ''), from: formatLocalDate(from, language) }),
    ...(sourceName === null ? [] : [sourceLabel({ name: sourceName, defaultName: sourceDefaultName }, t, language, today)]),
  ].join(' · ')
}

/** What a record's tile opens: its history, the best three with a way to each, what stands beside it, and what it was the best of. */
export function RecordPanel({ of, today, onClose }: { of: AnyRecord, today: string, onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const c = { t, language, today }
  const history = useMemo((): RecordMark[] =>
    (of.of === 'period' ? of.record.history.map(({ from, value }) => ({ localDate: from, value })) : of.record.history), [of.of, of.record.history])
  const dateText = of.of !== 'period' ? undefined : (localDate: string) =>
    periodText(of.record.range, of.record.history.find(({ from }) => from === localDate) ?? of.record, c)
  const title = recordTitle(of, c)
  const beaten = beatenText(of, c)
  const best = bestOf(of, c)
  const lines = (of.of === 'period' ? [perDayText(of.record, c)] : [almostText(of, c), yearBestText(of, c)]).filter((line) => line !== null)
  const basis = basisOf(of, c)
  return (
    <PointPanel title={title} rows={[]} open={null} onAnnotate={null} onClose={onClose}>
      <div className="record-panel">
        <RecordSteps history={history} lower={isLower(of)} today={today} label={t('records.chart.steps', { record: title })}
          format={(value) => recordValueText(of, value, c)} dateText={dateText} height={HEIGHT} />
        <p className="dash-caption">{beaten === null ? t('records.notBeaten') : `${t('records.stepsCaption')} · ${beaten}`}</p>
        <h3 className="label record-panel-label">{t('records.panel.top', { count: best.length })}</h3>
        <ol className="record-top" data-of={of.of}>
          {best.map(({ value, date, to, link }, index) => (
            <li key={index}>
              <span className="record-top-rank">{index + 1}</span>
              <span className="record-top-value">{recordValueText(of, value, c)}{index === 0 && ' ✦'}</span>
              <span className="record-top-date">{date}</span>
              <Link to={to} className="card-link">{link}</Link>
            </li>
          ))}
        </ol>
        {lines.map((line) => <p key={line} className="record-panel-line">{line}</p>)}
        {basis !== null && <p className="dash-caption record-panel-basis">{basis}</p>}
      </div>
    </PointPanel>
  )
}
