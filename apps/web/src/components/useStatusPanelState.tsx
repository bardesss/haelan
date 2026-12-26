import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../i18n/index.js'
import { StatusPanel } from './StatusPanel.js'
import type { SyncOutcome } from './StatusPanel.js'
import { useSession } from '../auth/session.js'
import { localToday } from '../controls/range.js'
import { useStatusPanel, useRunSync, useRefreshOnSyncFinish, syncRefusal } from '../data/useStatusPanel.js'

export interface StatusPanelState {
  /** Whether there is an answer at all. Without one, nothing below may be said. */
  loaded: boolean
  /** The state in words, '' while there is no answer. */
  state: string
  problems: number
  /** "2 problems", null when there are none. Said apart from `state`, which is "syncing" during a run. */
  problemsText: string | null
  running: boolean
  /** The panel itself: a line saying so when it could not be read, null while it loads. */
  content: ReactNode
}

/**
 * Everything about the status panel that does not depend on where it is drawn: the rail's popover
 * (StatusControl) and the phone's sheet (PhoneNav) both read it.
 *
 * Mounted for the whole session, panel open or not, because it is also what turns a finished run
 * into fresh charts (useRefreshOnSyncFinish).
 */
export function useStatusPanelState(open: boolean): StatusPanelState {
  const { t } = useTranslation()
  const session = useSession()
  const status = useStatusPanel()
  const runSync = useRunSync()
  useRefreshOnSyncFinish(status.data)

  // A panel opened after sitting idle should show the current state, not whatever the five-minute
  // background poll last landed on - which can be stale by up to that whole interval.
  useEffect(() => { if (open) void status.refetch() }, [open])

  const sync = status.data?.sync ?? null
  const running = sync?.running === true
  const problems = status.data?.problems ?? 0

  // Whether the reader has watched a run, so the result line describes a sync they saw happen
  // rather than whichever one last finished - which could be the scheduler's, an hour ago. Set by
  // the status running while the panel is open (a run from anywhere, including one already going
  // when the panel opened) or by a press that succeeded (which covers the run so short it was over
  // before the status re-read could see it going). Cleared by the next press, so a refused one does
  // not inherit the last run's result, and by closing the panel, below.
  const [watched, setWatched] = useState(false)
  useEffect(() => { if (running && open) setWatched(true) }, [running, open])

  // A refused press first, worded by the rule the workout page's sync button shares (syncRefusal:
  // a 429 has no line, since the button says it); then the run this panel watched.
  const outcome: SyncOutcome | null = runSync.isError ? syncRefusal(runSync)
      : watched && sync !== null && !sync.running && sync.lastFinishedAtMs !== null
        ? (sync.lastFailed ?? 0) > 0 ? 'failed' : sync.lastRowsWritten === 0 ? 'nothingNew' : 'newData'
        : null

  function startSync() {
    setWatched(false)
    runSync.mutate(undefined, { onSuccess: () => setWatched(true) })
  }

  // An outcome belongs to the moment it was reported. Closing the panel forgets it - the mutation's
  // error and the watched flag both - so "A sync is already running." or "Nothing new." does not
  // greet a reader who opens the panel again an hour later. reset is stable across renders.
  const resetRun = runSync.reset
  useEffect(() => {
    if (open) return
    resetRun()
    setWatched(false)
  }, [open, resetRun])

  // The person's today, not the browser's, for "today" and "yesterday" on the device rows.
  // open is a dependency on purpose: a tab left open overnight re-reads the date when the panel
  // is opened, rather than calling yesterday "today" until a reload.
  const timezone = session.data?.effectiveTimezone
  const today = useMemo(() => localToday(timezone), [timezone, open])

  // "All sources up to date" about a household with nothing connected is a claim about nothing, so
  // that case gets its own neutral word.
  const loaded = status.data !== undefined
  const state = !loaded ? '' : running
    ? t('status.state.syncing')
    : problems > 0 ? t('status.state.problems', { count: problems })
      : status.data?.connections.length === 0 ? t('status.state.none') : t('status.state.ok')

  return {
    loaded,
    state,
    problems,
    problemsText: problems > 0 ? t('status.state.problems', { count: problems }) : null,
    running,
    content: status.data === undefined ? status.isError ? <p className="dash-caption">{t('settings.row.couldNotLoad')}</p> : null : (
      <StatusPanel status={status.data} today={today} syncPending={runSync.isPending}
        outcome={outcome} onSync={startSync} />
    ),
  }
}
