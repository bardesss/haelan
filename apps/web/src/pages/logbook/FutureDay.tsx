import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { LogBody } from '../../components/logPanel/LogBody.js'
import { LogTop } from '../../components/logPanel/LogTop.js'
import { useDayNote } from '../../data/useAnnotations.js'

/**
 * A day after today in the window: what is already written for it, to change or remove. Its note comes
 * from the notes themselves, since the day log answers no day that has not begun.
 */
export function FutureDay({ day, today, titleId, onStep, onClose }: {
  day: string
  today: string
  titleId: string
  onStep: (day: string) => void
  onClose: () => void
}) {
  const note = useDayNote(day)
  return (
    <div className="log-panel">
      <LogTop day={day} today={today} titleId={titleId} onStep={onStep} onClose={onClose} />
      {note.data !== undefined
        ? <LogBody key={day} day={day} today={today} log={{ presets: [], mood: null, counts: {}, note: note.data?.body ?? null, today }} />
        : note.isError ? <ErrorState onRetry={() => { void note.refetch() }} error={note.error} /> : <Loading />}
    </div>
  )
}
