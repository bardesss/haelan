import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { kindMatcher } from '@haelan/core/event-kinds'
import { useTranslation } from '../../i18n/index.js'
import { DayEvents } from './DayEvents.js'
import { MoodFaces } from './MoodFaces.js'
import { PresetEditor } from './PresetEditor.js'
import { failureText } from './failureText.js'
import { useSession } from '../../auth/session.js'
import type { GlanceLog } from '../../data/useGlance.js'
import { SEED_KINDS, kindLabel as sharedKindLabel } from '../../data/eventKinds.js'
import { useRemoveEvent } from '../../data/useAnnotations.js'
import type { StoredEvent } from '../../data/useAnnotations.js'
import { dayEventsKey, useDayEvents } from '../../data/useLogbook.js'
import {
  dayLogKey, useQuickLogTap, useRestoreEvent, useSaveNote, useSetMood, useUndoTap,
} from '../../data/useQuickLog.js'
import { formatLongDate, yesterdayOf } from '../../pages/dashboard/glanceText.js'

/** How long the undo line stays after a tap (spec M9c, "Undo"). */
const UNDO_MS = 10_000
/** How long × does nothing after a removal: the second press of a double one lands on the next row's. */
const REMOVE_PAUSE_MS = 500

// Looked up rather than assembled, so css-classes.test.ts reads both names as written.
const CHIP_CLASS = { on: 'log-chip is-on', off: 'log-chip' } as const

const BODY_CLASS = { wide: 'log-body log-body-wide', narrow: 'log-body' } as const

/** Whether a note needs no save: the text the server holds, or blank where it holds nothing. */
function unchanged(body: string, held: string): boolean {
  return body === held || (body.trim() === '' && held.trim() === '')
}

/** What the one Undo line can take back: the tap just made, or the event just removed. */
type Undoable = { was: 'logged', kind: string, eventId: string } | { was: 'removed', event: StoredEvent }

/** A chip's number as the record's own entry: a chip may be called `constructor`. */
function own(numbers: Readonly<Record<string, number>>, kind: string): number {
  return Object.hasOwn(numbers, kind) ? numbers[kind]! : 0
}

/**
 * The log form for one day: how it felt, a chip per kind with the day's events under them, and its
 * note. The log panel holds it under its title, the Logbook page in its first card, where `wide`
 * lays the three parts beside each other. Key it on the day: what is typed or in flight belongs to
 * the day it was made on.
 *
 * A day after today has its events and its note only: a mood and a tap are for a day that has begun.
 */
export function LogBody({ day, today, named = true, log, wide = false }: {
  day: string
  today: string
  /** False while it is not certain which day is today: no day is then called so. */
  named?: boolean
  log: GlanceLog
  wide?: boolean
}) {
  const { t, i18n } = useTranslation()
  const isToday = named && day === today
  const isYesterday = named && day === yesterdayOf(today)
  const isAhead = day > today
  const queryClient = useQueryClient()
  const personId = useSession().data?.personId
  const setMood = useSetMood()
  const tap = useQuickLogTap()
  const undo = useUndoTap()
  const removeEvent = useRemoveEvent()
  const restoreEvent = useRestoreEvent()
  const events = useDayEvents(day)
  const saveNote = useSaveNote()
  const moodLabelId = useId()
  const noteId = useId()
  // Edit mode swaps the chips row for the editor and nothing else: the mood, the undo line and the
  // note stay where they are and keep working.
  const [editing, setEditing] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  // Whether focus goes back to Edit on the next render: only on leaving edit mode, never on mount.
  const returnFocus = useRef(false)
  useEffect(() => {
    if (editing || !returnFocus.current) return
    returnFocus.current = false
    editButton.current?.focus()
  }, [editing])
  function leaveEditing() {
    returnFocus.current = true
    setEditing(false)
  }
  // What the add field offers: the kinds this day already has events under (a kind typed into the
  // chart panel, say), then the seed set. The editor drops the ones already on the list.
  const suggestions = [...new Set([...Object.keys(log.counts), ...SEED_KINDS])]

  /** Resolves once the day log and the list of events hold the server's answer again: the refetches the
   *  hook's own invalidation already started, joined rather than repeated (cancelRefetch: false). An optimistic
   *  copy is dropped only then, so the screen never falls back to the old answer in between, and
   *  never counts a tap twice by adding it to an answer that already includes it. */
  function refreshed(): Promise<unknown> {
    if (personId === undefined) return Promise.resolve()
    return Promise.all([dayLogKey(personId, day), dayEventsKey(personId, day)]
      .map((queryKey) => queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false })))
  }

  // Mood: `undefined` while nothing is in flight, otherwise the mark the reader just made.
  const [pendingMood, setPendingMood] = useState<number | null | undefined>(undefined)
  const [moodError, setMoodError] = useState<string | null>(null)
  const mood = pendingMood === undefined ? log.mood : pendingMood
  // Which mark is the latest, so an earlier one settling late cannot drop the mark made after it.
  const moodSeq = useRef(0)

  function changeMood(score: number | null) {
    const seq = ++moodSeq.current
    setPendingMood(score)
    setMoodError(null)
    const settle = () => { if (seq === moodSeq.current) setPendingMood(undefined) }
    setMood.mutateAsync({ day, score }).then(
      () => refreshed().finally(settle),
      (error: unknown) => { settle(); setMoodError(failureText(error)) },
    )
  }

  // Chips: taps in flight per kind, added to the loaded counts, so a tap counts at once and a run of
  // quick taps never waits on one another. mutateAsync rather than mutate's own callbacks, which
  // TanStack fires for the latest call alone.
  const [deltas, setDeltas] = useState<Record<string, number>>({})
  const [chipsError, setChipsError] = useState<string | null>(null)
  const [undoable, setUndoable] = useState<Undoable | null>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shift = (kind: string, by: number) => setDeltas((current) => ({ ...current, [kind]: own(current, kind) + by }))
  const countOf = (kind: string) => own(log.counts, kind) + own(deltas, kind)

  function clearUndo() {
    if (undoTimer.current !== null) clearTimeout(undoTimer.current)
    undoTimer.current = null
    dropUndo()
  }
  // The line goes with the button in it, so a focus on that button moves to the heading above the
  // chips. Not to another button: one more Enter would log or remove something.
  const chipsLabel = useRef<HTMLSpanElement>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  function dropUndo() {
    if (undoButton.current !== null && document.activeElement === undoButton.current) chipsLabel.current?.focus({ preventScroll: true })
    setUndoable(null)
  }
  // Whether this day's body is still on screen: a tap can settle after the reader has stepped to
  // another day or closed the panel, and must not arm a timer for a line nobody will see.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (undoTimer.current !== null) clearTimeout(undoTimer.current)
    }
  }, [])
  function offerUndo(what: Undoable) {
    setUndoable(what)
    undoTimer.current = setTimeout(() => { undoTimer.current = null; dropUndo() }, UNDO_MS)
  }
  // Which tap or removal is the latest. They do not wait on one another, so they can settle out of
  // order, and only the latest one's line may show: an earlier one settling late must not replace it.
  const tapSeq = useRef(0)

  // The events that were removed, hidden from the first press on: the ref turns away a second press
  // before the next render, the state draws the list. A removed id stays in, since no answer that
  // still names it can be a newer one.
  const removed = useRef(new Set<string>())
  const [hidden, setHidden] = useState<ReadonlySet<string>>(removed.current)
  function hide(eventId: string, gone: boolean) {
    if (gone) removed.current.add(eventId)
    else removed.current.delete(eventId)
    setHidden(new Set(removed.current))
  }
  const listed = (events.data?.items ?? []).filter((event) => !hidden.has(event.id))
    .sort((a, b) => a.startedAtMs - b.startedAtMs)

  function onTap(kind: string) {
    const seq = ++tapSeq.current
    // Only the latest tap is undoable, so the previous one's line (and its timer) goes the moment
    // another starts.
    clearUndo()
    setChipsError(null)
    shift(kind, 1)
    tap.mutateAsync({ kind, day }).then(
      (event) => {
        void refreshed().finally(() => shift(kind, -1))
        if (!mounted.current || seq !== tapSeq.current) return
        offerUndo({ was: 'logged', kind, eventId: event.id })
      },
      (error: unknown) => { shift(kind, -1); setChipsError(failureText(error)) },
    )
  }

  // Where in the list the focus was when its row went, until the effect below has given it a place.
  const focusLostAt = useRef<number | null>(null)
  const eventsRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (focusLostAt.current === null) return
    const active = document.activeElement
    if (active !== null && active !== document.body) { focusLostAt.current = null; return }
    const buttons = eventsRef.current?.querySelectorAll<HTMLElement>('.log-event-remove') ?? []
    const target = buttons[Math.min(focusLostAt.current, buttons.length - 1)] ?? undoButton.current
    if (target === null) return
    target.focus({ preventScroll: true })
    focusLostAt.current = null
  })

  const removedAt = useRef(-Infinity)
  function onRemove(event: StoredEvent) {
    if (removed.current.has(event.id) || performance.now() - removedAt.current < REMOVE_PAUSE_MS) return
    removedAt.current = performance.now()
    const seq = ++tapSeq.current
    const chip = kindMatcher(log.presets)(event.kind)
    if (eventsRef.current?.contains(document.activeElement) === true) focusLostAt.current = listed.indexOf(event)
    clearUndo()
    setChipsError(null)
    hide(event.id, true)
    shift(chip, -1)
    removeEvent.mutateAsync({ eventId: event.id }).then(
      () => {
        void refreshed().finally(() => shift(chip, 1))
        if (mounted.current && seq === tapSeq.current) offerUndo({ was: 'removed', event })
      },
      (error: unknown) => { hide(event.id, false); shift(chip, 1); setChipsError(failureText(error)) },
    )
  }

  function onUndo() {
    if (undoable === null) return
    clearUndo()
    setChipsError(null)
    if (undoable.was === 'removed') { putBack(undoable.event); return }
    const { kind, eventId } = undoable
    if (removed.current.has(eventId)) return
    hide(eventId, true)
    shift(kind, -1)
    undo.mutateAsync({ eventId }).then(
      () => refreshed().finally(() => shift(kind, 1)),
      (error: unknown) => { hide(eventId, false); shift(kind, 1); setChipsError(failureText(error)) },
    )
  }

  function putBack(event: StoredEvent) {
    const seq = ++tapSeq.current
    const chip = kindMatcher(log.presets)(event.kind)
    shift(chip, 1)
    restoreEvent.mutateAsync(event).then(
      () => refreshed().finally(() => shift(chip, -1)),
      (error: unknown) => {
        shift(chip, -1)
        setChipsError(failureText(error))
        // Offered again: this line holds the only copy left of what was removed.
        if (mounted.current && seq === tapSeq.current) offerUndo({ was: 'removed', event })
      },
    )
  }

  const kindLabel = (kind: string) => sharedKindLabel(t, kind)
  const chipName = (kind: string, count: number) => count === 0 ? kindLabel(kind)
    : isToday ? t('logPanel.chips.countToday', { kind: kindLabel(kind), count })
      : t('logPanel.chips.countDay', { kind: kindLabel(kind), count })
  const dayName = isYesterday ? t('glance.subtitle.yesterday') : formatLongDate(day, i18n.language)

  // Note: `saved` is what the server holds as far as this panel knows, so a blur after an Enter
  // that already saved the same text sends nothing a second time.
  const [text, setText] = useState(log.note ?? '')
  const [saved, setSaved] = useState(log.note ?? '')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteSaved, setNoteSaved] = useState(false)
  // The same two, readable from the unmount below. `savedRef` moves the moment a save starts, so a
  // blur that already saved and then a close send one PUT, not two.
  const textRef = useRef(text)
  textRef.current = text
  const savedRef = useRef(saved)
  const noteField = useRef<HTMLTextAreaElement>(null)

  // A note saved elsewhere (the annotate panel, the Logbook's own window) arrives through the day log. It is
  // taken only while the reader is not typing here and holds no unsaved edit, so it never
  // overwrites text in progress. A save in flight counts as an unsaved edit: `savedRef` has moved
  // already, but the server holds the old note until the PUT lands, and a refetch carrying it must
  // not replace text that a failing PUT would then lose.
  useEffect(() => {
    if (document.activeElement === noteField.current) return
    if (saveNote.isPending) return
    if (!unchanged(textRef.current, savedRef.current)) return
    const next = log.note ?? ''
    savedRef.current = next
    setText(next)
    setSaved(next)
  }, [log.note])

  function commitNote() {
    if (unchanged(text, saved)) return
    const previous = saved
    savedRef.current = text
    setSaved(text)
    setNoteError(null)
    saveNote.mutateAsync({ day, body: text }).then(
      () => { if (textRef.current === text) setNoteSaved(true) },
      (error: unknown) => { savedRef.current = previous; setSaved(previous); setNoteError(failureText(error)) },
    )
  }

  // Closing by Escape, by a press outside the popover or by the phone's back gesture unmounts the
  // panel without a blur, and so does ‹ › re-keying this body onto another day; a half-typed note
  // is saved here instead, to the day it was typed on. `mutate` rather than mutateAsync: nothing
  // is left on screen to show a failure in.
  const saveNoteRef = useRef(saveNote.mutate)
  saveNoteRef.current = saveNote.mutate
  useEffect(() => () => {
    if (unchanged(textRef.current, savedRef.current)) return
    savedRef.current = textRef.current
    saveNoteRef.current({ day, body: textRef.current })
  }, [day])

  function onNoteKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    commitNote()
  }

  return (
    <div className={wide ? BODY_CLASS.wide : BODY_CLASS.narrow}>
      {!isAhead && <section className="log-sec">
        <span className="label" id={moodLabelId}>{isToday ? t('logPanel.mood.label') : t('logPanel.mood.labelPast')}</span>
        <MoodFaces value={mood} onChange={changeMood} labelledBy={moodLabelId} />
        {moodError !== null && <p className="log-error" role="alert">{moodError}</p>}
      </section>}
      <section className="log-sec">
        <div className="log-sec-head">
          <span ref={chipsLabel} className="label" tabIndex={-1}>{t('logPanel.chips.label')}</span>
          {!editing && !isAhead && (
            <button type="button" ref={editButton} className="log-link" onClick={() => setEditing(true)}>
              {t('logPanel.chips.edit')}
            </button>
          )}
        </div>
        {isAhead ? null : editing
          // Done closes only once the day log holds the saved list, so the chips come back in their
          // new order rather than showing the old one for the length of a refetch.
          ? <PresetEditor kinds={log.presets} suggestions={suggestions}
              onDone={() => { void refreshed().finally(leaveEditing) }} onCancel={leaveEditing} />
          : <div className="log-chips">
            {log.presets.map((kind) => {
              const count = countOf(kind)
              return (
                <button key={kind} type="button" className={count > 0 ? CHIP_CLASS.on : CHIP_CLASS.off}
                  aria-label={chipName(kind, count)} onClick={() => onTap(kind)}>
                  {kindLabel(kind)}
                  {count > 0 && <span className="log-count" aria-hidden="true">{count}</span>}
                </button>
              )
            })}
          </div>}
        <div ref={eventsRef} className="log-events-slot">
          {events.isError && events.data === undefined
            ? <p className="log-events-failed">
                {t('logPanel.events.failed')}{' '}
                <button type="button" className="log-link" onClick={() => { void events.refetch() }}>{t('logPanel.events.retry')}</button>
              </p>
            : <DayEvents events={listed} onRemove={onRemove} />}
        </div>
        <div className="log-undo-slot" aria-live="polite">
          {undoable !== null && (
            <div className="log-undo">
              <span>{undoable.was === 'removed'
                ? t('logPanel.undo.removed', { kind: kindLabel(undoable.event.kind) })
                : isToday
                  ? t('logPanel.undo.today', { kind: kindLabel(undoable.kind) })
                  : t('logPanel.undo.day', { kind: kindLabel(undoable.kind), day: dayName })}</span>
              <button type="button" ref={undoButton} className="log-link" onClick={onUndo}>{t('logPanel.undo.action')}</button>
            </div>
          )}
        </div>
        {chipsError !== null && <p className="log-error" role="alert">{chipsError}</p>}
      </section>
      <section className="log-sec">
        <div className="log-sec-head">
          <label className="label" htmlFor={noteId}>{t('logPanel.note.label')}</label>
          <span className="log-saved" aria-live="polite">{noteSaved ? t('logPanel.note.saved') : ''}</span>
        </div>
        <textarea id={noteId} ref={noteField} className="input log-note" rows={2} value={text} placeholder={t('logPanel.note.placeholder')}
          onChange={(event) => { setText(event.target.value); setNoteSaved(false) }} onBlur={commitNote} onKeyDown={onNoteKeyDown} />
        {noteError !== null && <p className="log-error" role="alert">{noteError}</p>}
      </section>
    </div>
  )
}
