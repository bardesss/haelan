import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../../i18n/index.js'
import { useRemoveOverride, useWriteOverride } from '../../../data/useAnnotations.js'
import type { StoredOverride } from '../../../data/useAnnotations.js'
import { useHashArrival } from '../../../ui/hashArrival.js'
import { parseSessionTarget, sessionTarget } from '@haelan/core/target-key'

/** What the body age page's link names after its #. */
export const STRENGTH_QUESTION_ID = 'strength'

/**
 * Stores that a workout was strength training (true) or was not (false), or takes every answer away
 * (null), for the body age. The type it was recorded with stays as it is.
 *
 * An answer is stored on the best ranked copy, whose answer decides. Those of the other copies go
 * first, the lowest ranked before the rest, so that removing the new one later does not bring an older
 * one back. A caller stores an answer only against how the workout counts by itself, or with none
 * stored, so nothing changes until the last request, and a failure on the way really did not save.
 */
function useStrengthAnswer(sessionId: string, marks: readonly StoredOverride[], onDone?: () => void) {
  const { t } = useTranslation()
  const write = useWriteOverride()
  const remove = useRemoveOverride()
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const say = async (answer: boolean | null) => {
    const own = marks.find((mark) => parseSessionTarget(mark.targetKey) === sessionId)
    setState('busy')
    try {
      for (const mark of [...marks].reverse()) {
        if (answer === null || mark !== own) await remove.mutateAsync({ overrideId: mark.id })
      }
      if (answer !== null) {
        await write.mutateAsync({
          scope: 'session_strength', targetKey: sessionTarget(sessionId), action: answer ? 'confirm' : 'exclude',
          reason: t(`activity.workout.page.about.strength.${answer ? 'reason' : 'reasonNot'}`),
          replaces: own?.id ?? null,
        })
      }
      setState('idle')
      onDone?.()
    } catch {
      setState('failed')
    }
  }
  return { say, isBusy: state === 'busy', failed: state === 'failed' ? <Failed /> : null }
}

function Failed(): ReactNode {
  const { t } = useTranslation()
  return <p className="form-error" role="alert">{t('activity.workout.page.about.strength.failed')}</p>
}

/**
 * "Was this strength training?", on a workout whose type leaves it open, that no sets count and that
 * nobody answered for: the ones the body age says it does not count (core's `generalWorkouts`).
 */
export function StrengthQuestion({ sessionId, onAnswered }: { sessionId: string, onAnswered: () => void }): ReactNode {
  const { t } = useTranslation()
  const questionId = useId()
  const { say, isBusy, failed } = useStrengthAnswer(sessionId, [], onAnswered)
  useHashArrival(STRENGTH_QUESTION_ID, true)
  return (
    <div id={STRENGTH_QUESTION_ID} className="workout-question" role="group" aria-labelledby={questionId}>
      <span id={questionId}>{t('activity.workout.page.about.strength.question')}</span>
      {[true, false].map((answer) => (
        <button key={String(answer)} type="button" className="button" disabled={isBusy} onClick={() => { void say(answer) }}>
          {t(`activity.workout.page.about.strength.${answer ? 'yes' : 'no'}`)}
        </button>
      ))}
      {failed}
    </div>
  )
}

/**
 * The button that changes how a workout counts, and does what it says. Where the workout would count
 * that way by itself, by its type or its sets, taking the stored answers away is enough. On one that
 * was asked about (`isOpen`) it takes the answer back, and the question returns.
 */
export function StrengthMark({ sessionId, marks, isStrength, countsByItself, isOpen, onTakenBack }: {
  sessionId: string
  /** The answers stored on its copies, the deciding one first. */
  marks: readonly StoredOverride[]
  isStrength: boolean
  countsByItself: boolean
  isOpen: boolean
  onTakenBack: () => void
}): ReactNode {
  const { t } = useTranslation()
  const { say, isBusy, failed } = useStrengthAnswer(sessionId, marks, isOpen ? onTakenBack : undefined)
  return (
    <>
      <button type="button" className="button" disabled={isBusy}
        onClick={() => { void say(isOpen || countsByItself !== isStrength ? null : !isStrength) }}>
        {t(`activity.workout.page.about.strength.${isOpen ? 'takeBack' : isStrength ? 'unmark' : 'mark'}`)}
      </button>
      {failed}
    </>
  )
}
