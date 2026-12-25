import { useTranslation } from '../../i18n/index.js'
import { Icon } from '../icons.js'
import { Loading } from '../Loading.js'
import { ErrorState } from '../ErrorState.js'
import { LogBody } from './LogBody.js'
import type { GlanceLog } from '../../data/useGlance.js'
import { useDayLog } from '../../data/useQuickLog.js'
import { formatHeaderDate, formatLongDate, nextDayOf, yesterdayOf } from '../../pages/dashboard/glanceText.js'

/**
 * The log panel's contents (M9c, "The log panel"): the day it logs for with ‹ › to step and ✕ to
 * close, how the day felt, a chip per preset counting the day's taps, and the day's note. Only the
 * contents: where it sits (a popover on a desktop, a sheet on a phone) is its container's business,
 * and `titleId` is how that container names its dialog after the heading here.
 *
 * `initial` is the day's log when the caller already has it (the glance carries today's), so the
 * panel opens drawn rather than loading. A stepped day has none and loads with the title already
 * in place, since the title needs nothing but the date.
 *
 * › is aria-disabled rather than removed on today, so the row keeps its shape and the button its
 * place in the tab order: there is no tomorrow to log for yet.
 */
export function LogPanel({ day, today, initial, onStep, onClose, titleId }: {
  day: string
  today: string
  initial?: GlanceLog
  onStep: (day: string) => void
  onClose: () => void
  titleId: string
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const log = useDayLog(day, initial)
  const isToday = day === today
  // The title's date is the short one: the full one is the line beneath it, and saying it twice
  // in two sizes told the reader nothing the second time.
  const title = isToday ? t('logPanel.titleToday')
    : day === yesterdayOf(today) ? t('logPanel.titleYesterday')
      : t('logPanel.titleDay', { day: formatHeaderDate(day, language, true) })

  return (
    <div className="log-panel">
      <div className="log-top">
        <button type="button" className="icon-button" aria-label={t('logPanel.previousDay')}
          onClick={() => onStep(yesterdayOf(day))}><Icon name="chevronLeft" /></button>
        <div className="log-title">
          <h2 id={titleId}>{title}</h2>
          <small>{formatLongDate(day, language)}</small>
        </div>
        <button type="button" className="icon-button" aria-label={t('logPanel.nextDay')}
          aria-disabled={isToday ? true : undefined}
          onClick={() => { if (!isToday) onStep(nextDayOf(day)) }}><Icon name="chevronRight" /></button>
        <button type="button" className="icon-button" aria-label={t('controlRow.close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {log.data !== undefined
        // Keyed on the day, so every piece of local state below (a mark not yet confirmed, counts
        // in flight, the undo line, a half-typed note) belongs to the day it was made on and is
        // gone when the reader steps to another.
        ? <LogBody key={day} day={day} today={today} log={log.data} />
        : log.isError ? <ErrorState onRetry={() => { void log.refetch() }} error={log.error} /> : <Loading />}
    </div>
  )
}
