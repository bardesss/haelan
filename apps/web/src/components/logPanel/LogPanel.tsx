import { Loading } from '../Loading.js'
import { ErrorState } from '../ErrorState.js'
import { LogBody } from './LogBody.js'
import { LogTop } from './LogTop.js'
import type { GlanceLog } from '../../data/useGlance.js'
import { useDayLog } from '../../data/useQuickLog.js'

/**
 * The log panel's contents (M9c, "The log panel"): the day it logs for with ‹ › to step and ✕ to
 * close, how the day felt, a chip per preset counting the day's taps, and the day's note. Only the
 * contents: where it sits (a popover on the dashboard, a dialog on a phone and on the Logbook page)
 * is its container's business.
 *
 * `initial` is the day's log when the caller already has it (the glance carries today's), so the
 * panel opens drawn rather than loading. A stepped day has none and loads with the title already
 * in place, since the title needs nothing but the date.
 */
export function LogPanel({ day, today, named = true, initial, onStep, onClose, titleId }: {
  day: string
  today: string
  named?: boolean
  initial?: GlanceLog
  onStep: (day: string) => void
  onClose: () => void
  titleId: string
}) {
  const log = useDayLog(day, initial)
  return (
    <div className="log-panel">
      <LogTop day={day} today={today} named={named} titleId={titleId} onStep={onStep} onClose={onClose} />
      {log.data !== undefined
        // Keyed on the day, so every piece of local state below (a mark not yet confirmed, counts
        // in flight, the undo line, a half-typed note) belongs to the day it was made on and is
        // gone when the reader steps to another.
        ? <LogBody key={day} day={day} today={today} named={named} log={log.data} />
        : log.isError ? <ErrorState onRetry={() => { void log.refetch() }} error={log.error} /> : <Loading />}
    </div>
  )
}
