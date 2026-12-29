import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../../i18n/index.js'
import { workoutTitle } from '../../../data/exerciseTypeLabel.js'
import { useMergeCandidates, useMergeWorkouts, useUndoMerge } from '../../../data/useWorkoutMerges.js'
import type { MergeCandidate } from '../../../data/useWorkoutMerges.js'
import { useSourceNames } from '../../../data/useSourceNames.js'
import { formatRecordedClock, formatWeekdayDate } from '../../../format.js'

/**
 * "Merge with another workout", which opens the workouts near this one to choose from, and "Undo
 * merge" on a workout that was merged by hand. Choosing one merges at once: undoing it is one press.
 * A workout merged more than once is taken apart one merge at a time, the newest first.
 */
export function WorkoutMerge({ sessionId, mergeId, canMerge }: {
  sessionId: string
  /** The merge that undoing takes away, or null. */
  mergeId: string | null
  canMerge: boolean
}): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const merge = useMergeWorkouts()
  const undo = useUndoMerge()
  const isPending = merge.isPending || undo.isPending
  // The pressed button goes with what it did, so the focus goes to the one that stays. That one is
  // never disabled: a disabled button takes no focus, and this runs before the next render.
  const choose = (withSessionId: string) => {
    undo.reset()
    merge.mutate({ sessionId, withSessionId }, { onSuccess: () => { setOpen(false); opener.current?.focus() } })
  }
  const takeBack = (id: string) => {
    merge.reset()
    undo.mutate(id, { onSuccess: () => opener.current?.focus() })
  }
  return (
    <>
      {canMerge && (
        <button ref={opener} type="button" className="button" aria-expanded={open} aria-controls={open ? listId : undefined}
          onClick={() => { merge.reset(); setOpen(!open) }}>
          {t('activity.workout.page.about.merge.open')}
        </button>
      )}
      {mergeId !== null && (
        <button type="button" className="button" disabled={isPending} onClick={() => takeBack(mergeId)}>
          {t('activity.workout.page.about.merge.undo')}
        </button>
      )}
      {(merge.isError || undo.isError) && (
        <p className="form-error" role="alert">{t('activity.workout.page.about.merge.failed')}</p>
      )}
      {canMerge && open && <Candidates id={listId} sessionId={sessionId} disabled={isPending} onChoose={choose} />}
    </>
  )
}

function Candidates({ id, sessionId, disabled, onChoose }: {
  id: string, sessionId: string, disabled: boolean, onChoose: (sessionId: string) => void
}): ReactNode {
  const { t } = useTranslation()
  const { data, isError } = useMergeCandidates(sessionId, true)
  const say = (key: string) => <p className="basis">{t(`activity.workout.page.about.merge.${key}`)}</p>
  return (
    <div id={id} className="workout-merge">
      {isError ? say('notLoaded') : data === undefined ? say('loading') : data.length === 0 ? say('none') : (
        <>
          {say('choose')}
          <ul className="workout-merge-list">
            {data.map((one) => (
              <li key={one.id}>
                <button type="button" className="button" disabled={disabled} onClick={() => onChoose(one.id)}>
                  <CandidateText workout={one} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function CandidateText({ workout }: { workout: MergeCandidate }): ReactNode {
  const { t, i18n } = useTranslation()
  const { namesOf } = useSourceNames()
  const from = formatRecordedClock(workout.startMs, workout.startOffsetMinutes)
  const to = formatRecordedClock(workout.endMs, workout.endOffsetMinutes)
  const sources = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(workout.sources.map(namesOf(workout.sources)))
  return (
    <>
      <span className="workout-merge-type">{workoutTitle(t, workout.exerciseType, workout.name)}</span>
      <span className="workout-merge-when">
        {t('activity.workout.page.about.merge.when', { date: formatWeekdayDate(workout.localDate, i18n.language), from, to })}{' · '}{sources}
      </span>
    </>
  )
}
