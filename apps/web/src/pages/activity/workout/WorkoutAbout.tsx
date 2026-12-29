import { Fragment, useEffect, useRef, useState } from 'react'
import { useIsFetching } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from '../../../i18n/index.js'
import type { WorkoutDetail } from '@haelan/core/workout-summary'
import { Card } from '../../../components/Card.js'
import { useSourceNames } from '../../../data/useSourceNames.js'
import { workoutTitle } from '../../../data/exerciseTypeLabel.js'
import { syncButtonState, syncRefusal, useRunSync, useStatusSnapshot } from '../../../data/useStatusPanel.js'
import type { WorkoutSessionDetail } from '../../../data/useSessions.js'
import { useStrengthMarks } from '../../../data/useAnnotations.js'
import { countsAsWorkout, exerciseCategory, isGeneralWorkout } from '@haelan/core/exercise-category'
import { useHashArrival } from '../../../ui/hashArrival.js'
import { StrengthMark, StrengthQuestion } from './StrengthAnswer.js'
import { WorkoutMerge } from './WorkoutMerge.js'
import { gpsSentenceKey, wordsFor } from './workoutText.js'

/** What a link to this card names after its #. */
export const WORKOUT_ABOUT_ID = 'about'

/**
 * The workout page's last card, folded shut by default (the mockup's "Over deze training"), the
 * night page's NightAbout for a workout: which sources recorded it and whether copies were merged,
 * whether it is excluded, what can be said about its route, and the control to exclude it or add a
 * note. The header used to carry the first three; a reader who never excludes a workout never needs
 * them, and one who does finds them beside the button that acts on them.
 *
 * Above the fold, one line saying what is behind it: who recorded it, merged with which other
 * sources, the provider's name for it when that says something the type (the page's title) does
 * not ("Morning run"), "excluded" when it is (a fact worth seeing without opening anything), and what can be
 * done there. `<details>` rather than a state toggle, as NightAbout: the fold needs no data of its
 * own to open.
 *
 * A workout the watch has not summarised yet (the server's `pending`: a phone-only workout with no
 * Google copy) says so in the line, "your watch's figures arrive with the next sync", beside a
 * button that starts one (PendingSync). A state line, as PATTERNS.md puts every state, not a hero line.
 *
 * A workout nothing says the kind of asks whether it was strength training, above the fold: a question
 * behind a fold is not asked, and the body age's own question leads here (StrengthQuestion).
 *
 * The button only asks the page to open the annotate panel (`onAnnotate`): the panel is an overlay
 * over the whole page, so it is rendered there rather than inside a card inside a fold. It keeps its
 * `.workout-actions` row, which scripts/layout-check.mjs clicks by name once it has opened the fold.
 */
export function WorkoutAbout({ session, detail, exerciseType, pending = false, onAnnotate }: {
  session: WorkoutSessionDetail
  detail: WorkoutDetail
  /** The page's own type, which mostly names the page (workoutTitle). */
  exerciseType: string | null
  /** Whether the watch's figures are still to come (the page's `pending`). */
  pending?: boolean
  onAnnotate: () => void
}): ReactNode {
  const { t, i18n } = useTranslation()
  const { namesOf } = useSourceNames()
  const marks = useStrengthMarks([session.id, ...(session.alternateIds ?? [])])
  const answer = marks?.[0]?.action
  const countsBySets = session.strengthBySets === true
  const countsByItself = countsBySets || (countsAsWorkout(exerciseType) && exerciseCategory(exerciseType) === 'strength')
  const isStrength = answer === undefined ? countsByItself : answer === 'confirm'
  // Nothing says what this one was, so only the person can. The rule of core's `generalWorkouts`.
  const isOpen = isGeneralWorkout(exerciseType) && !countsByItself
  const asksStrength = marks !== undefined && !session.excluded && isOpen && answer === undefined
  // An excluded workout counts nowhere, so there is nothing to say or to choose until it is back.
  const offersStrength = marks !== undefined && !session.excluded && !asksStrength
    && (answer !== undefined || isStrength || canBeStrength(exerciseType, session.hasWorkSets === true))
  // The pressed button goes with what it did, and this one stays (WorkoutMerge's own rule).
  const fold = useRef<HTMLElement>(null)
  const [answeredHere, setAnsweredHere] = useState(false)
  const onAnswered = () => { setAnsweredHere(true); fold.current?.focus() }
  // The last card, so everything above it has to have its height first: whatever still loads for the first time.
  const loading = useIsFetching({ predicate: (query) => query.state.status === 'pending' })
  useHashArrival(WORKOUT_ABOUT_ID, marks !== undefined && loading === 0)
  const canMerge = session.mergeId !== undefined && !session.excluded && countsAsWorkout(exerciseType)
  // The other sources, filtered on the primary's id rather than sliced off the front, so a
  // response that lists the primary anywhere still reads right (the old header's own rule).
  const others = (session.sources ?? []).filter((id) => id !== session.sourceId)
  const nameOf = namesOf([session.sourceId, ...others])
  const othersList = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(others.map(nameOf))
  // Possibly undefined on an older cached response (WorkoutRoute.tsx's own comment on its prop).
  const gpsKey = gpsSentenceKey(detail, (session.route ?? []).length)
  const source = nameOf(session.sourceId)
  // The name the provider gave the session, only when the page's title does not say it already (on nearly
  // every workout it is the type again). The provider names it in English whatever
  // the reader's language ("Running" under "Hardlopen"), so the type's own id counts as the type too.
  const bare = (text: string) => text.toLocaleLowerCase(i18n.language).replace(/[\s_]/g, '')
  const given = detail.displayName?.trim() ?? ''
  const title = workoutTitle(t, exerciseType, given)
  const name = given !== '' && bare(given) !== bare(title) && bare(given) !== bare(exerciseType ?? '') ? given : null
  const said = answer === undefined ? null : t(`activity.workout.page.about.strength.${isStrength ? 'marked' : 'unmarked'}`)
  const parts: ReactNode[] = [
    others.length > 0
      ? t('activity.workout.page.about.merged', { source, others: othersList })
      : t('activity.workout.page.about.recordedBy', { source }),
    ...(typeof session.mergeId === 'string' ? [t('activity.workout.page.about.merge.byHand')] : []),
    ...(pending ? [<PendingSync key="pending" />] : []),
    ...(name === null ? [] : [t('activity.workout.page.about.named', { name })]),
    ...(session.excluded ? [t('activity.workout.page.about.excluded')] : []),
    ...(session.excluded ? []
      : said !== null ? [said]
      : countsBySets ? [t('activity.workout.page.about.strength.bySets')] : []),
    t(`activity.workout.page.about.${canMerge ? 'actionMerge' : 'action'}`),
  ]

  return (
    <Card span={12} id={WORKOUT_ABOUT_ID} label={t('activity.workout.page.about.label', wordsFor(exerciseType))}>
      <p className="detail-about-line">
        {parts.map((part, i) => <Fragment key={i}>{i > 0 && ' · '}{part}</Fragment>)}
      </p>
      {/* The line above changes away from the focus, so an answer given here is also said. */}
      <p className="sr-only" role="status">{answeredHere ? said : null}</p>
      {asksStrength && <StrengthQuestion sessionId={session.id} onAnswered={onAnswered} />}
      <details className="detail-about">
        <summary ref={fold}>{t('activity.workout.page.about.details')}</summary>
        <div className="workout-about-body">
          {others.length > 0 && (
            <p className="workout-also basis">{t('activity.workout.alsoRecordedBy', { sources: othersList })}</p>
          )}
          {session.excluded && (
            <p className="workout-excluded">
              {session.excludeReason !== null
                ? t('activity.sessions.excluded', { reason: session.excludeReason })
                : t('activity.sessions.excludedNoReason')}
            </p>
          )}
          {gpsKey !== null && <p className="workout-gps basis">{t(gpsKey, wordsFor(exerciseType))}</p>}
          <div className="workout-actions">
            <button type="button" className="button" onClick={onAnnotate}>{t('common.annotate')}</button>
            {offersStrength && (
              <StrengthMark sessionId={session.id} marks={marks} isStrength={isStrength} countsByItself={countsByItself} isOpen={isOpen} onTakenBack={onAnswered} />
            )}
            {session.mergeId !== undefined && (
              <WorkoutMerge sessionId={session.id} mergeId={session.mergeId} canMerge={canMerge} />
            )}
          </div>
        </div>
      </details>
    </Card>
  )
}

/**
 * A workout whose type leaves room for it, or a run, walk, ride or swim with work sets, which do not
 * count it by themselves. One typed as strength counts by itself.
 */
function canBeStrength(exerciseType: string | null, hasWorkSets: boolean): boolean {
  const category = exerciseCategory(exerciseType)
  return countsAsWorkout(exerciseType) && category !== 'strength' && (hasWorkSets || ['cardio', 'other'].includes(category))
}

/**
 * "Your watch's figures arrive with the next sync", and a button that starts one now: the status
 * panel's own sync (useRunSync), by the panel's own rules (syncButtonState, syncRefusal). The
 * button says "Syncing…" while a run goes and "Synced just now" through the server's minute of
 * cooldown after one, both disabled; a run already going (409) or any other refusal gets the
 * panel's line beside it. The status is the shell's (useStatusSnapshot), read with no poll of its
 * own. A refusal belongs to the moment it was said: a run starting or finishing forgets it, so a
 * "A sync is already running." never outlives that run.
 *
 * Nothing here waits for the run: a finished run refreshes this person's data, this page with it
 * (useRunSync for a run over before the status is re-read, the shell's useRefreshOnSyncFinish for
 * one it watches end), and a page the watch has summarised by then drops this clause.
 */
function PendingSync(): ReactNode {
  const { t } = useTranslation()
  const status = useStatusSnapshot()
  const runSync = useRunSync()
  const sync = status.data?.sync ?? null
  const { label, disabled } = syncButtonState(sync, runSync.isPending)
  const refusal = syncRefusal(runSync)
  const outcome = refusal === null ? '' : t(`status.sync.${refusal}`)
  // Forget the press's result when a run starts or one finishes. Keyed on what the status says,
  // so the first read is a baseline and never a change.
  const resetRun = runSync.reset
  const running = sync?.running === true
  const finishedAt = sync?.lastFinishedAtMs ?? null
  const seen = useRef<{ running: boolean, finishedAt: number | null } | null>(null)
  useEffect(() => {
    const was = seen.current
    seen.current = { running, finishedAt }
    if (was !== null && ((running && !was.running) || finishedAt !== was.finishedAt)) resetRun()
  }, [running, finishedAt, resetRun])
  return (
    <>
      {t('activity.workout.page.about.pending')}{' '}
      <button type="button" className="button workout-sync-now" disabled={disabled} onClick={() => runSync.mutate()}>
        {t(`status.sync.${label}`)}
      </button>
      {outcome !== '' && ' '}
      <span className="workout-sync-outcome" role="status">{outcome}</span>
    </>
  )
}
