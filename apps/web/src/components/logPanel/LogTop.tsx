import { useTranslation } from '../../i18n/index.js'
import { Icon } from '../icons.js'
import { formatHeaderDate, formatLongDate, nextDayOf, yesterdayOf } from '../../pages/dashboard/glanceText.js'

/**
 * The log panel's title row: the day it logs for, ‹ › to step and ✕ to close. `titleId` is how the
 * container names its dialog after the heading here.
 *
 * › is aria-disabled rather than removed from today on, so the row keeps its shape and the button its
 * place in the tab order: there is no tomorrow to log for yet.
 */
export function LogTop({ day, today, named = true, titleId, onStep, onClose }: {
  day: string
  today: string
  /** False while it is not certain which day is today: no day is then called so. */
  named?: boolean
  titleId: string
  onStep: (day: string) => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const isLast = day >= today
  // The title's date is the short one: the full one is the line beneath it, and saying it twice
  // in two sizes told the reader nothing the second time.
  const title = named && day === today ? t('logPanel.titleToday')
    : named && day === yesterdayOf(today) ? t('logPanel.titleYesterday')
      : t('logPanel.titleDay', { day: formatHeaderDate(day, language, true) })

  return (
    <div className="log-top">
      <button type="button" className="icon-button" aria-label={t('logPanel.previousDay')}
        onClick={() => onStep(yesterdayOf(day))}><Icon name="chevronLeft" /></button>
      <div className="log-title">
        <h2 id={titleId}>{title}</h2>
        <small>{formatLongDate(day, language, today)}</small>
      </div>
      <button type="button" className="icon-button" aria-label={t('logPanel.nextDay')}
        aria-disabled={isLast ? true : undefined}
        onClick={() => { if (!isLast) onStep(nextDayOf(day)) }}><Icon name="chevronRight" /></button>
      <button type="button" className="icon-button" aria-label={t('controlRow.close')} onClick={onClose}>
        <Icon name="close" />
      </button>
    </div>
  )
}
