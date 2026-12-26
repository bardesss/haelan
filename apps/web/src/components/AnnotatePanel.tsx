import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { dayMetricTarget, sampleTarget, sessionTarget } from '@haelan/core/target-key'
import { FIRST_ENTRY_DAY, LAST_ENTRY_DAY } from '@haelan/core/event-kinds'
import { useTranslation } from '../i18n/index.js'
import { isOverrideChanged, useDayNote, useOnceClosed, useWriteEvent, useWriteNote, useWriteOverride } from '../data/useAnnotations.js'
import { usePresets } from '../data/useQuickLog.js'
import { SEED_KINDS, kindLabel } from '../data/eventKinds.js'
import { metricName } from '../data/metricName.js'
import { formatLocalDate } from '../format.js'
import { rememberOpener } from '../ui/focusReturn.js'

/**
 * What a clicked point (or, for `session`, a whole workout) hands the panel, tagged by where it
 * came from. A by-day chart names a day and a metric, nothing else, and the target key for that
 * shape is built by dayMetricTarget. An intraday chart names one plotted (source, minute) bucket
 * instead, carrying the `n` stored rows behind it (readIntraday's own reason `n` exists at all),
 * and its target key is built by sampleTarget. The workout page names a session directly - there
 * is no point to click, the target is the page itself - and its key is built by sessionTarget.
 * All three keep `localDate`: the note action below writes against a day whatever the target
 * named, so it needs one regardless of which builder wins.
 *
 * Either way the target key is built from these fields alone, by dayMetricTarget, sampleTarget or
 * sessionTarget, the same encoders the store and the route read back with, so this component
 * never types a key of its own. A reader never sees or edits a target key at all; the click (or,
 * for a workout, opening the panel at all) is the only place one is ever named.
 */
export type AnnotateTarget =
  // `replaces` is the override the page showed on a day of nutrition, the one target on which a new
  // override takes the place of the last (OverrideStore.put). Anywhere else there is none to name.
  | { scope: 'day_metric', localDate: string, metric: string, replaces?: string | null }
  | { scope: 'sample', localDate: string, metric: string, sourceId: string, utcMs: number, n: number }
  // The workout page's own target. It carries localDate because the note action writes against a
  // day whatever the target named, exactly as the other two variants do, and sessionId because
  // that is what an exclusion at this scope actually names: a recorded session, not a derived day.
  //
  // alsoSessionIds are the other copies of the same workout, the ones the server merged into
  // sessionId (packages/core/src/query/mergedWorkouts.ts). An exclusion writes one override per
  // copy: the server calls a merged workout excluded only once every copy is, because that is when
  // workout_count stops counting it - derivation drops an excluded session before it groups, so
  // excluding the primary alone would hand the event to the phone's copy and the workout would
  // stay on the list under a different id.
  | { scope: 'session', localDate: string, sessionId: string, alsoSessionIds?: readonly string[] }
  // A day itself, for a point that stands for a figure worked out rather than stored (the
  // Recovery overview's index): there is no reading behind it to exclude or correct, and an
  // exclusion aimed at one of its inputs instead would quietly remove that input everywhere. So it
  // names the day alone and is offered only what a day carries, a note and an event.
  | { scope: 'day', localDate: string }

// The browser says which times fit, in the reader's language, when one outside them is submitted.
const EVENT_TIMES = { min: `${FIRST_ENTRY_DAY}T00:00`, max: `${LAST_ENTRY_DAY}T23:59` }
/** Compared as instants: as text, a year of five digits would sort among the others. */
const isEventTime = (value: string): boolean => {
  const at = new Date(value).getTime()
  return at >= new Date(EVENT_TIMES.min).getTime() && at <= new Date(EVENT_TIMES.max).getTime()
}

type Action = 'exclude' | 'correct' | 'note' | 'event'

/**
 * Four actions, three, two, or three with a reason. `correct` is valid only at sample scope
 * (OverrideStore.validate), and a sample override names one exact instant, so it is offered only
 * when the clicked point stands for exactly one stored row. Heart rate is stored downsampled to
 * the minute, so on the chart this ships from, n is always 1; the guard is what keeps a future
 * chart over raw readings from writing a correction against an instant that stands for six.
 *
 * `day` offers only note and event: it names a computed figure's day, which has no stored reading
 * for an override to act on (the variant's own comment).
 *
 * `session` offers only exclude and note: correct is sample scope only, which OverrideStore.validate
 * already enforces, and an event belongs to a day rather than to one workout, so offering one here
 * would write it against the day the workout happens to fall on, which is a different claim from
 * the one the reader made.
 */
function actionsFor(target: AnnotateTarget): readonly Action[] {
  if (target.scope === 'day') return ['note', 'event']
  if (target.scope === 'day_metric') return ['exclude', 'note', 'event']
  if (target.scope === 'session') return ['exclude', 'note']
  return target.n === 1 ? ['exclude', 'correct', 'note', 'event'] : ['exclude', 'note', 'event']
}

/**
 * The panel a reader opens by clicking a plotted point: exclude the reading, correct it (sample
 * scope only, see actionsFor), add a note or add an event, every action scoped to whatever the
 * click named.
 *
 * A save closes the panel only when nothing typed under another action would be lost with it.
 * Otherwise it goes to that action, says that its text is not saved yet, and closes after the last.
 *
 * `applied` decides what else happens after an override write, and only after one: a note or an
 * event carries no drain (useAnnotations.ts's own comment on invalidateResource says why). An override's `applied: true` means the numbers
 * behind the panel have already changed, so it closes the same way. `applied: false` means the
 * write saved but the re-derive has not caught up yet, the one state where closing would let a
 * reader walk away believing a number that has not moved. The panel stays open and says so
 * instead of closing on a write that only half finished.
 *
 * A <dialog> for the reasons PeriodSheet gives, opened as it mounts. The heading takes the focus, not
 * the first field: a phone would lay its keyboard over the dialog, and the actions come before the
 * fields. Closed by its own button or after a save it only unmounts, and the focus goes back once it
 * has gone, since everything outside an open modal dialog is inert.
 */
export function AnnotatePanel({ target, words, onClose }: {
  target: AnnotateTarget
  /** The page's own word for a session target (workoutText.ts's wordsFor): a workout, unless told otherwise. */
  words?: { context?: 'activity' | 'recording' }
  onClose: () => void
}): ReactNode {
  const { t, i18n } = useTranslation()
  const titleId = useId()
  const date = formatLocalDate(target.localDate, i18n.language)

  const actions = actionsFor(target)

  // The first action the target is offered: exclude wherever there is a reading, a note on a day.
  const [action, setAction] = useState<Action>(actions[0]!)
  const [reason, setReason] = useState('')
  const [correctedValue, setCorrectedValue] = useState('')
  // null until the reader types, so the day's stored note shows through once it loads without ever
  // overwriting words typed before it arrived; any draft, even an emptied field, wins over it.
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const [kind, setKind] = useState('')
  const noon = `${target.localDate}T12:00`
  const [startedAt, setStartedAt] = useState(noon)
  const [endedAt, setEndedAt] = useState('')
  const [eventValue, setEventValue] = useState('')
  const [eventNote, setEventNote] = useState('')

  const [savedNote, setSavedNote] = useState<string | null>(null)
  const dayNote = useDayNote(target.localDate)
  const existingNote = dayNote.data ?? null
  const noteBody = noteDraft ?? existingNote?.body ?? ''
  const actionLabel = (candidate: Action): string =>
    candidate === 'note' && (existingNote !== null || savedNote !== null) ? t('annotate.actions.editNote') : t(`annotate.actions.${candidate}`)

  const onceClosed = useOnceClosed()
  const writeOverride = useWriteOverride(onceClosed)
  const writeNote = useWriteNote(onceClosed)
  const writeEvent = useWriteEvent(onceClosed)
  // The person's own chips (M9c), offered as suggestions ahead of the seed set once they have
  // loaded; SEED_KINDS covers the field while the request is pending or has failed, the same
  // fallback the panel gave every reader before presets existed at all.
  const presets = usePresets()

  // Built here, from exactly the fields the click (or, for a workout, the page) carried, and
  // nowhere else in this component. No reason for a target key to appear as a field a reader could
  // edit: the point they clicked already said which day and metric, or which source and instant,
  // or the page they opened already said which session, this panel is about.
  // A day target names no reading, so it has no override key at all (actionsFor never offers it an
  // override to write).
  const targetKey = target.scope === 'day' ? null
    : target.scope === 'day_metric'
      ? dayMetricTarget({ localDate: target.localDate, metric: target.metric })
      : target.scope === 'session'
        ? sessionTarget(target.sessionId)
        : sampleTarget({ source: target.sourceId, metric: target.metric, utcMs: target.utcMs })

  // A day of nutrition alone takes a second override in place of the first.
  const isReplaceable = target.scope === 'day_metric' && target.metric === 'nutrition'
  const [expected, setExpected] = useState(target.scope === 'day_metric' ? target.replaces ?? null : null)
  // The exclusion or correction that is saved.
  const [saved, setSaved] = useState<{ action: 'exclude' | 'correct', reason: string, value: string | null } | null>(null)
  // Saved, with numbers that have not caught up.
  const [isLate, setIsLate] = useState(false)
  const [isRefused, setIsRefused] = useState(false)
  // What was written of a workout's copies, over every try.
  const copies = useRef({ any: false, applied: true })
  const isDone = isRefused || (saved !== null && !isReplaceable)

  const canSubmit =
    action === 'exclude' ? !isDone && reason.trim() !== '' :
    action === 'correct' ? !isDone && reason.trim() !== '' && correctedValue.trim() !== '' :
    // Held until the stored note is known: while it is loading or failed the field shows empty, and
    // a submit would PUT over a note the reader has not seen.
    action === 'note' ? noteBody.trim() !== '' && !dayNote.isPending && !dayNote.isError :
    kind.trim() !== '' && startedAt !== ''

  const mutation = action === 'note' ? writeNote : action === 'event' ? writeEvent : writeOverride
  const busy = mutation.isPending
  const isFailed = mutation.isError && !isOverrideChanged(mutation.error)

  const refuse = (error: unknown): void => {
    // Another text can have been saved meanwhile, and its message hides an earlier failure.
    setHasMore(null)
    if (isOverrideChanged(error)) setIsRefused(true)
  }
  const finish = (action: 'exclude' | 'correct', applied: boolean): void => {
    setSaved({ action, reason, value: action === 'correct' ? correctedValue : null })
    setIsLate(!applied)
    setJustSaved({ closes: applied })
  }

  // What a close would lose, and could still be saved. A reason belongs to an exclusion and to a
  // correction, a value to a correction alone.
  const isReasonLeft = reason.trim() !== '' && reason !== saved?.reason
  const isValueLeft = correctedValue.trim() !== ''
  const isLeft: Record<Action, boolean> = {
    exclude: !isDone && isReasonLeft && !isValueLeft,
    correct: !isDone && isValueLeft,
    note: noteDraft !== null && noteDraft.trim() !== '' && noteDraft !== savedNote && noteDraft !== existingNote?.body,
    // Not its times: they are no event without a kind.
    event: `${kind}${eventValue}${eventNote}`.trim() !== '',
  }

  const segments = useRef<HTMLDivElement>(null)
  const [saysUnsaved, setSaysUnsaved] = useState(false)
  const [justSaved, setJustSaved] = useState<{ closes: boolean } | null>(null)
  // Set once a save left text behind.
  const [hasMore, setHasMore] = useState<{ moved: boolean } | null>(null)
  // An effect and not the save's own callback, which knows only what was typed before it was sent.
  useEffect(() => {
    if (justSaved === null) return
    setJustSaved(null)
    setSaysUnsaved(false)
    const next = [action, ...actions].find((candidate) => isLeft[candidate])
    if (next !== undefined) {
      setAction(next)
      setHasMore({ moved: next !== action })
    } else if (justSaved.closes) onClose()
  })
  // The pressed action takes the focus: left on the save button, a second press would save the text that
  // has just come into view, and in the field a phone would open its keyboard.
  useEffect(() => {
    if (hasMore === null) return
    const isLost = document.activeElement === null || document.activeElement === document.body
    if (hasMore.moved || isLost) segments.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
  }, [hasMore])

  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [giveFocusBack] = useState(rememberOpener)
  // Before the page's own effects, so none of them finds the focus on nothing meanwhile.
  useLayoutEffect(() => {
    const page = document.documentElement
    // Opening stops the page's scrolling (app.css). Without the room its scrollbar took, everything
    // behind would move sideways; a page that has none must not get that room either.
    if (window.innerWidth > page.clientWidth) page.style.setProperty('scrollbar-gutter', 'stable')
    if (dialog.current?.open === false) dialog.current.showModal()
    heading.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const element = dialog.current
    return () => {
      // Still on the page only when StrictMode runs its effects twice.
      if (element?.isConnected === true) return
      document.documentElement.style.removeProperty('scrollbar-gutter')
      giveFocusBack()
    }
  }, [giveFocusBack])

  // Text that closing the dialog without a save would lose, so also what can no longer be saved, and an
  // event's times. Not what is stored already.
  const isValueUnsaved = correctedValue !== '' && correctedValue !== saved?.value
  const holdsText: Record<Action, boolean> = {
    // The reason belongs to both, a value only to a correction.
    exclude: isReasonLeft && !isValueUnsaved,
    correct: isReasonLeft || isValueUnsaved,
    note: noteDraft !== null && noteDraft.trim() !== '' && noteDraft !== savedNote && noteDraft !== existingNote?.body,
    event: `${kind}${endedAt}${eventValue}${eventNote}`.trim() !== '' || startedAt !== noon,
  }
  const lastTypedIn = useRef(action)
  const hasUnsavedText = actions.some((candidate) => holdsText[candidate])

  // Escape and a press outside belong to the text first, as in PresetEditor, but leave it as it is:
  // this can be sentences, not one word. The focus stays put too: on the close button, the next space
  // would lose the text after all.
  const keepOpen = () => {
    // Where the text is, since the line about it speaks of the button below. The action in view first.
    const textAt = [action, lastTypedIn.current, ...actions].find((candidate) => holdsText[candidate])
    // At once, as the field that has the focus can go with the action it belongs to.
    flushSync(() => {
      setSaysUnsaved(true)
      if (textAt !== undefined) setAction(textAt)
    })
    if (document.activeElement === dialog.current || dialog.current?.contains(document.activeElement) !== true) heading.current?.focus({ preventScroll: true })
  }
  // On the document, as a press on the dialog's own ground can leave the focus on nothing. The key and not
  // only the cancel it leads to: a browser lets a page refuse one cancel, and closes on the next.
  useEffect(() => {
    if (!hasUnsavedText) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      keepOpen()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const saysHeld = saysUnsaved && hasUnsavedText && !busy

  const pressedOutside = useRef(false)

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!canSubmit || busy) return
    if (action === 'event' && !(isEventTime(startedAt) && (endedAt === '' || isEventTime(endedAt)))) return
    setHasMore(null)

    // A day target is never offered either (actionsFor); the guard keeps one from writing anything.
    if ((action === 'exclude' || action === 'correct') && (target.scope === 'day' || targetKey === null)) return
    if (action === 'exclude' && target.scope !== 'day' && targetKey !== null) {
      // One key everywhere but a merged workout, which excludes each of its copies in turn (the
      // comment on AnnotateTarget's session variant says why). In turn rather than at once: each
      // write drains the derive queue before it answers, and the panel closes only once every one
      // of them says it applied, so a reader is never told the count moved while one copy still
      // holds it up.
      const keys = [
        targetKey,
        ...(target.scope === 'session' ? (target.alsoSessionIds ?? []).map((id) => sessionTarget(id)) : []),
      ]
      const writeFrom = (at: number): void => {
        const next = (): void => {
          if (at + 1 < keys.length) writeFrom(at + 1)
          else finish('exclude', copies.current.applied)
        }
        writeOverride.mutate({ scope: target.scope, targetKey: keys[at]!, action: 'exclude', reason, replaces: expected }, {
          onSuccess: (result) => {
            copies.current = { any: true, applied: copies.current.applied && result.applied }
            if (isReplaceable) setExpected(result.id)
            next()
          },
          onError: (error) => {
            // A session holds nothing but an exclusion, so a copy that has one is done. By what the
            // server holds and not by position: the copies come in another order once one is written.
            const isLast = at + 1 === keys.length
            if (keys.length > 1 && isOverrideChanged(error) && (!isLast || copies.current.any)) next()
            else refuse(error)
          },
        })
      }
      writeFrom(0)
    } else if (action === 'correct' && target.scope !== 'day' && targetKey !== null) {
      // Reachable only when actionsFor offered this segment, which only happens at sample scope
      // (target.n === 1), so target.scope is always 'sample' here; OverrideStore.validate would
      // 400 a correct write at any other scope regardless.
      writeOverride.mutate(
        { scope: target.scope, targetKey, action: 'correct', correctedValue: Number(correctedValue), reason, replaces: null },
        { onSuccess: (result) => finish('correct', result.applied), onError: refuse },
      )
    } else if (action === 'note') {
      writeNote.mutate({ localDate: target.localDate, body: noteBody }, {
        onSuccess: () => {
          setSavedNote(noteBody)
          setJustSaved({ closes: true })
        },
      })
    } else {
      const started = new Date(startedAt)
      const ended = endedAt === '' ? null : new Date(endedAt)
      writeEvent.mutate({
        kind: kind.trim(),
        startedAtMs: started.getTime(),
        // Minutes east of UTC, the same convention localDateOf reads (packages/core's
        // derive/localDay.ts): getTimezoneOffset reports the opposite sign, minutes to add to
        // local time to reach UTC, so it is negated here rather than passed straight through.
        startedAtOffsetMinutes: -started.getTimezoneOffset(),
        endedAtMs: ended === null ? undefined : ended.getTime(),
        endedAtOffsetMinutes: ended === null ? undefined : -ended.getTimezoneOffset(),
        value: eventValue.trim() === '' ? undefined : Number(eventValue),
        note: eventNote.trim() === '' ? undefined : eventNote,
      }, {
        // Emptied, or the same event could be added again. What was typed since it was sent stays.
        onSuccess: () => {
          setKind((now) => (now === kind ? '' : now))
          setStartedAt((now) => (now === startedAt ? noon : now))
          setEndedAt((now) => (now === endedAt ? '' : now))
          setEventValue((now) => (now === eventValue ? '' : now))
          setEventNote((now) => (now === eventNote ? '' : now))
          setJustSaved({ closes: true })
        },
      })
    }
  }

  return (
    <dialog
      ref={dialog}
      className="annotate-panel"
      aria-labelledby={titleId}
      onClose={onClose}
      // A phone's back gesture, which comes without a key. The second in a row closes regardless.
      onCancel={(event) => {
        if (!hasUnsavedText) return
        event.preventDefault()
        keepOpen()
      }}
      // A press outside does not take the focus out of the field.
      onMouseDown={(event) => {
        pressedOutside.current = event.target === dialog.current
        if (pressedOutside.current) event.preventDefault()
      }}
      // Text selected by dragging past the edge ends in a click on the dialog too.
      onMouseUp={(event) => { if (event.target !== dialog.current) pressedOutside.current = false }}
      onClick={(event) => {
        if (event.target !== dialog.current || !pressedOutside.current) return
        if (hasUnsavedText) keepOpen()
        else onClose()
      }}
    >
      <div className="annotate-body">
        <div className="annotate-header">
          {/* A session target carries no metric to name - the workout page opens this panel for
              the session as a whole, not for one chart's reading - so annotate.title's own
              "{{metric}} on {{date}}" has nothing to fill its first slot with. sessionTitle is the
              separate copy that shape needs rather than a blank or a made-up metric name. */}
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            {target.scope === 'session'
              ? t('annotate.sessionTitle', { date, ...words })
              : target.scope === 'day'
                ? t('annotate.dayTitle', { date })
                : t('annotate.title', { metric: metricName(t, target.metric), date })}
          </h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t('annotate.close')}>
            {'×'}
          </button>
        </div>

        <div ref={segments} className="segmented" role="group" aria-label={t('annotate.actionLabel')}>
          {actions.map((candidate) => (
            <button
              key={candidate}
              type="button"
              className="segment"
              aria-pressed={candidate === action}
              onClick={() => { setAction(candidate); setHasMore(null); setSaysUnsaved(false) }}
            >
              {actionLabel(candidate)}
            </button>
          ))}
        </div>

        {/* Only reachable at sample scope: actionsFor never withholds correct at day_metric scope
            because it never offers correct there at all, so there is nothing to explain the
            absence of. */}
        {target.scope === 'sample' && target.n !== 1 && (
          <p className="annotate-note annotate-note-withheld">
            {t('annotate.correctWithheld', { count: target.n })}
          </p>
        )}

        <form onSubmit={submit} onChange={() => { lastTypedIn.current = action; setSaysUnsaved(false) }}>
          {(action === 'exclude' || action === 'correct') && (
            <label className="field">
              <span className="label">{t('annotate.reasonLabel')}</span>
              <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} />
              {/* Unconditional, not gated on a flag: this field only ever renders on the exclude
                  and correct actions, and the schema makes reason notNull for both, so there is no
                  branch here in which the hint would not apply. */}
              <span className="field-hint">{t('annotate.reasonHint')}</span>
            </label>
          )}

          {action === 'correct' && (
            <label className="field">
              <span className="label">{t('annotate.correctedValueLabel')}</span>
              <input className="input" type="number" inputMode="decimal" value={correctedValue}
                onChange={(event) => setCorrectedValue(event.target.value)} />
            </label>
          )}

          {action === 'note' && (
            <label className="field">
              <span className="label">{t('annotate.noteLabel')}</span>
              <input className="input" value={noteBody} onChange={(event) => setNoteDraft(event.target.value)} />
            </label>
          )}

          {action === 'event' && (
            <>
              <label className="field">
                <span className="label">{t('annotate.kindLabel')}</span>
                <input className="input" value={kind} list={`${titleId}-kinds`}
                  onChange={(event) => setKind(event.target.value)} />
                <datalist id={`${titleId}-kinds`}>
                  {(presets.data?.kinds ?? SEED_KINDS).map((preset) => (
                    <option key={preset} value={preset}
                      label={kindLabel(t, preset)} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span className="label">{t('annotate.startedAtLabel')}</span>
                <input className="input" type="datetime-local" {...EVENT_TIMES} value={startedAt}
                  onChange={(event) => setStartedAt(event.target.value)} />
              </label>
              <label className="field">
                <span className="label">{t('annotate.endedAtLabel')}</span>
                <input className="input" type="datetime-local" {...EVENT_TIMES} value={endedAt}
                  onChange={(event) => setEndedAt(event.target.value)} />
              </label>
              <label className="field">
                <span className="label">{t('annotate.eventValueLabel')}</span>
                <input className="input" type="number" inputMode="decimal" value={eventValue}
                  onChange={(event) => setEventValue(event.target.value)} />
              </label>
              <label className="field">
                <span className="label">{t('annotate.eventNoteLabel')}</span>
                <input className="input" value={eventNote} onChange={(event) => setEventNote(event.target.value)} />
              </label>
            </>
          )}

          {((isFailed && hasMore === null) || (mutation === writeOverride && isRefused)) && (
            <p className="form-error" role="alert">
              {isFailed ? t('annotate.saveFailed')
                : isReplaceable ? t('annotate.dayChanged')
                  : t('annotate.alreadyCorrected', { page: t('settings.title'), list: t('settings.overrides.page') })}
            </p>
          )}

          <div role="status">
            {saysHeld
              ? <p className="annotate-note">{isDone && (action === 'exclude' || action === 'correct') ? t('annotate.notSavedClose') : t('annotate.notSaved')}</p>
              : hasMore !== null && isLeft[action] && <p className="annotate-note">{t('annotate.notYetSaved')}</p>}
            {saved !== null && isDone && !isRefused && !isLate && (action === 'exclude' || action === 'correct') && (
              <p className="annotate-note">{t(`annotate.saved.${saved.action}`)}</p>
            )}
          </div>

          <div className="form-actions">
            {/* Not disabled while busy: that takes the focus off it, and a save that fails would leave it on nothing. */}
            <button type="submit" className="button button-primary" disabled={!canSubmit} aria-disabled={busy}>
              {busy ? t('annotate.saving') : actionLabel(action)}
            </button>
          </div>
        </form>

        {isLate && !isRefused && !(isFailed && mutation === writeOverride) && <p className="annotate-note">{t('annotate.notYetApplied')}</p>}
      </div>
    </dialog>
  )
}
