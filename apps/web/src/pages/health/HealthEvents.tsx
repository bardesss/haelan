import { useCallback } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { HealthEvent, PeriodRange } from '../../data/periodTypes.js'
import { formatNumber, formatRecordedClock, formatWeekdayDate, recordedLocalDate } from '../../format.js'
import { noBreak } from '../detail/figureText.js'
import { monthName } from '../detail/periodText.js'
import { ExpandableList } from '../period/ExpandableList.js'

// The results Google's v4 discovery document lists, each a key under `health.events.result`. A Set,
// so a value it does not hold reads as not recognised and never reaches the catalogue.
const RESULTS: ReadonlySet<string | null> = new Set([
  'NORMAL_SINUS_RHYTHM', 'ATRIAL_FIBRILLATION', 'INCONCLUSIVE', 'INCONCLUSIVE_HIGH_HEART_RATE',
  'INCONCLUSIVE_LOW_HEART_RATE', 'UNREADABLE', 'NOT_ANALYZED', 'RESULT_CLASSIFICATION_UNSPECIFIED',
])

// The product's display spelling, which stays out of the catalogues (CONTRIBUTING.md).
const DISPLAY_NAME = 'Hælan'

const keyOf = (event: HealthEvent) => event.id
const monthOf = (event: HealthEvent) => event.localDate.slice(0, 7)
const render = (event: HealthEvent): ReactNode => <EventRow event={event} />

/**
 * "ECG and rhythm alerts": what the device recorded in the period, newest first as the server sends
 * it, the seven most recent and the rest behind a button (ExpandableList), grouped by month on
 * 3 months and Year as the nights and workouts are. Each recorded result is shown and never
 * judged: no verdict, tone or mark on a row, and a month's heading names the month alone.
 * Nothing at all without an event. The page owns `expanded`, as on Sleep and Activity.
 */
export function HealthEvents({ events, range, expanded, onToggle }: {
  events: HealthEvent[]
  range: PeriodRange
  expanded: boolean
  onToggle: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const monthLabel = useCallback((month: string) => monthName(month, language), [language])
  const showAll = useCallback((count: number) => t('health.events.showAll', { count }), [t])
  if (events.length === 0) return null
  const grouped = range === '3months' || range === 'year'
  return (
    <Card span={12} label={t('health.events.title')}>
      <ExpandableList items={events} keyOf={keyOf} render={render} expanded={expanded} onToggle={onToggle} showAll={showAll}
        groupOf={grouped ? monthOf : undefined} groupLabel={grouped ? monthLabel : undefined} groupCollapsed={grouped} />
      <p className="dash-caption">{t('health.events.foot', { name: DISPLAY_NAME })}</p>
    </Card>
  )
}

/**
 * One event: its date, its time, what was recorded, and an ECG's heart rate where it has one. The
 * parts wrap whole on a phone (.night-row-main).
 */
function EventRow({ event }: { event: HealthEvent }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const time = event.kind === 'ecg'
    ? formatRecordedClock(event.startedAtMs, event.startedAtOffsetMinutes)
    : alertInterval(event, language)
  return (
    <div className="night-row">
      <div className="night-row-main">
        <span className="night-row-date">{formatWeekdayDate(event.localDate, language)}</span>
        {time !== null && <span className="night-row-clock">{time}</span>}
        <span className="session-row-type">
          {event.kind === 'irregular_rhythm' ? t('health.events.alert')
            : RESULTS.has(event.result) ? t(`health.events.result.${event.result}`) : t('health.events.notRecognised')}
        </span>
        {event.heartRateBpm !== null && (
          <span className="session-row-stats">{noBreak(`${formatNumber(event.heartRateBpm, 0, language, '')} ${t('activity.units.bpm')}`)}</span>
        )}
      </div>
    </div>
  )
}

/**
 * An alert's recorded interval, "13:10 – 15:40", each end on the clock it was recorded by, the
 * second with its date where it is another day ("23:40 – Wed, May 6 02:25"). The alert covers a
 * stretch, so without a stored end there is no time to print rather than its start alone.
 */
function alertInterval(event: HealthEvent, language: string): string | null {
  const { startedAtMs, startedAtOffsetMinutes, endedAtMs, endedAtOffsetMinutes } = event
  if (endedAtMs === null || endedAtOffsetMinutes === null) return null
  const endDate = recordedLocalDate(endedAtMs, endedAtOffsetMinutes)
  const end = formatRecordedClock(endedAtMs, endedAtOffsetMinutes)
  return `${formatRecordedClock(startedAtMs, startedAtOffsetMinutes)} – ${endDate === event.localDate ? end : `${formatWeekdayDate(endDate, language)} ${end}`}`
}
