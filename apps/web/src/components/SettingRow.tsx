import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from '../i18n/index.js'
import { useRefusal } from '../refusal.js'
import { ApiError } from '../api/apiError.js'
import { Link } from '../router.js'
import { useHashArrival } from '../ui/hashArrival.js'
import { ErrorState } from './ErrorState.js'
import { Icon } from './icons.js'
import { Loading } from './Loading.js'

// One setting as one line: its name, how it stands now, and a sign that says what pressing it does.
// How the pages use these pieces: pages/detail/PATTERNS.md, "Settings rows".

/** The list the rows of one card stand in. */
export function SettingRows({ children }: { children: ReactNode }) {
  return <ul className="setting-rows">{children}</ul>
}

export interface FailedRead { retry: () => void, error?: unknown }

/** For `failed` below: set only when a read has nothing to show, not when a later refresh failed. */
export function failedRead(query: Pick<UseQueryResult<unknown, unknown>, 'data' | 'isError' | 'error' | 'refetch'>): FailedRead | undefined {
  if (!query.isError || query.data !== undefined) return undefined
  return { retry: () => { void query.refetch() }, error: query.error }
}

interface RowState {
  /** Closes the row and puts the focus back on it. */
  close: () => void
  /** Puts the focus on the row, for when the button that had it is gone. Leaves it alone when the
   *  reader has meanwhile gone on somewhere else. */
  focus: () => void
  setUnsaved: (unsaved: boolean) => void
  /** Something was sent and is not answered yet. */
  setWaiting: (waiting: boolean) => void
}

const RowContext = createContext<RowState>({ close: () => {}, focus: () => {}, setUnsaved: () => {}, setWaiting: () => {} })

/** For content of an open row that is not a RowForm or RowActions. */
export function useSettingRow(): RowState {
  return useContext(RowContext)
}

export interface SettingRowProps {
  /** Named after the # in the address: arriving there opens the row and brings it into view. */
  id?: string
  name: string
  /** How it stands now. Undefined while its read has not answered: the place stays, empty. */
  value: ReactNode
  /** `problem` is red, and the words have to say what is wrong; `news` is bold. */
  tone?: 'problem' | 'news'
  /** Before the name: a letter or a place in an order. The value then stands under the name. */
  lead?: ReactNode
  /** A few words beside the name ("You, admin"). */
  badge?: string
  /** For something that is no longer in use. */
  muted?: boolean
  /** The read behind this row failed (`failedRead`): it says so, and Try again is inside. */
  failed?: FailedRead
  /** 3 inside a card with a title, 2 in a card without one. */
  level?: 2 | 3

  /** Goes to its own page. */
  to?: string
  /** A checkbox that saves at once. `refusal` is the server's reason when it did not. */
  check?: { checked: boolean, onChange: (checked: boolean) => void, disabled?: boolean, refusal?: string }
  /** Opens in place. A function, so that it can read what `value` was made from: it is called only
   *  once the row is opened and `value` is there. Without any of these three the row only tells. */
  children?: () => ReactNode
  /** Open without being asked, until the reader closes it. */
  startOpen?: boolean
  /** Together with onOpenChange, for rows of which only one is open at a time. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Throw away what is inside on closing, for a password. Otherwise it is kept, out of view. A row
   *  closed before the server answered keeps it once more: a refusal has to be there on opening. */
  forget?: boolean
}

export function SettingRow({
  id, name, value, tone, lead, badge, muted = false, failed, level = 3, to, check, children, startOpen = false, open: held, onOpenChange, forget = false,
}: SettingRowProps) {
  const { t } = useTranslation()
  const ids = useId()
  const button = useRef<HTMLButtonElement>(null)
  // Null until somebody opens or closes it, so `startOpen` counts whenever it becomes true.
  const [chosen, setChosen] = useState<boolean | null>(null)
  const [seen, setSeen] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  const [kept, setKept] = useState(!forget)
  const waiting = useRef(false)

  const loading = value === undefined && failed === undefined
  const opens = to === undefined && (children !== undefined || failed !== undefined)
  const open = opens && (held ?? chosen ?? startOpen)
  if (open && !seen) setSeen(true)

  const focus = useCallback(() => {
    const at = document.activeElement
    if (at === null || at === document.body || button.current?.closest('.setting-row')?.contains(at)) button.current?.focus()
  }, [])
  const shut = useCallback(() => {
    setKept(!forget || waiting.current)
    setChosen(false)
    onOpenChange?.(false)
  }, [forget, onOpenChange])
  const close = useCallback(() => {
    shut()
    button.current?.focus()
  }, [shut])
  const setWaiting = useCallback((is: boolean) => { waiting.current = is }, [])
  const row = useMemo(() => ({ close, focus, setUnsaved, setWaiting }), [close, focus, setWaiting])

  useHashArrival(id, !loading, () => setChosen(true))

  const said = failed !== undefined
    ? t('settings.row.couldNotLoad')
    : unsaved && !open ? t('settings.row.notSaved') : value
  const saidTone = failed !== undefined ? 'problem' : unsaved && !open ? undefined : tone

  const labelled = [`${ids}name`, ...(badge === undefined ? [] : [`${ids}badge`]), `${ids}value`].join(' ')
  const line = (
    <>
      {lead !== undefined && <span className="setting-row-lead" aria-hidden="true">{lead}</span>}
      <span className="setting-row-name">
        <span id={`${ids}name`}>{name}</span>
        {badge !== undefined && <span className="setting-row-badge" id={`${ids}badge`}>{badge}</span>}
      </span>
      <span className="setting-row-value" id={`${ids}value`} data-tone={saidTone}>{said ?? '\u00a0'}</span>
    </>
  )
  const Heading = level === 2 ? 'h2' : 'h3'
  const keep = seen && (open || kept)

  return (
    <li className="setting-row" id={id} data-lead={lead !== undefined || undefined} data-muted={muted || undefined}>
      {to !== undefined ? (
        <Heading>
          <Link to={to} className="setting-row-head" aria-labelledby={labelled}>
            {line}<span className="setting-row-sign"><Icon name="chevronRight" /></span>
          </Link>
        </Heading>
      ) : opens ? (
        <>
          <Heading>
            <button type="button" className="setting-row-head" ref={button} aria-labelledby={labelled}
              aria-expanded={open} aria-controls={`${ids}body`} onClick={() => { if (open) shut(); else { setChosen(true); onOpenChange?.(true) } }}>
              {line}<span className="setting-row-sign"><Icon name="chevronDown" /></span>
            </button>
          </Heading>
          <div className="setting-row-body" id={`${ids}body`} hidden={!open}>
            {keep && (
              <RowContext.Provider value={row}>
                {failed !== undefined ? <TryAgain failed={failed} />
                  : loading ? <Loading />
                    : children?.()}
              </RowContext.Provider>
            )}
          </div>
        </>
      ) : check !== undefined ? (
        <>
          <label className="setting-row-head">
            {line}
            <span className="setting-row-sign">
              <input type="checkbox" checked={check.checked} disabled={check.disabled} aria-labelledby={`${ids}name`}
                aria-describedby={`${ids}value`} onChange={(event) => check.onChange(event.currentTarget.checked)} />
            </span>
          </label>
          {check.refusal !== undefined && <p className="field-error setting-row-refusal" role="alert">{check.refusal}</p>}
        </>
      ) : (
        <div className="setting-row-head">{line}</div>
      )}
    </li>
  )
}

function TryAgain({ failed }: { failed: FailedRead }) {
  const { t } = useTranslation()
  const { focus } = useSettingRow()
  const pressed = useRef(false)
  // The button goes once the read answers, and the focus with it.
  useEffect(() => () => { if (pressed.current) focus() }, [focus])
  // The demo's own case: nothing failed there, the reading was never recorded.
  if (failed.error instanceof ApiError && failed.error.kind === 'not_found') return <ErrorState onRetry={failed.retry} error={failed.error} />
  return (
    <button type="button" className="button" onClick={() => { pressed.current = true; failed.retry() }}>
      {t('errorState.retry')}
    </button>
  )
}

/**
 * The form in an open row: its fields, a refusal under them, Save and Cancel.
 *
 * `changed` says that the fields differ from what is stored. It turns Save on, and a row closed
 * meanwhile says "Not saved". Cancel closes the row; `onCancel` puts the fields back. The fields
 * stay open to typing during a save, so once it went well, let go of a draft only when it still is
 * what was sent.
 */
export function RowForm({ changed, valid = true, saving, saved, refusal, saveLabel, savedText, onSave, onCancel, children }: {
  changed: boolean
  valid?: boolean
  saving: boolean
  /** The last thing that happened was a save that went well. */
  saved: boolean
  refusal?: string
  saveLabel?: string
  /** In place of "Saved.", when there is more to say. */
  savedText?: string
  onSave: () => void
  onCancel: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const { close, setUnsaved, setWaiting } = useSettingRow()
  useEffect(() => {
    setUnsaved(changed)
    return () => setUnsaved(false)
  }, [changed, setUnsaved])
  useEffect(() => {
    setWaiting(saving)
    return () => setWaiting(false)
  }, [saving, setWaiting])

  const off = !changed || !valid || saving
  return (
    <form onSubmit={(event: FormEvent) => {
      event.preventDefault()
      if (!off) onSave()
    }}>
      {children}
      {refusal !== undefined && !saving && <p className="field-error" role="alert">{refusal}</p>}
      <div className="form-actions">
        {/* aria-disabled rather than disabled: a button that turns itself off by saving would lose
            the focus it has to keep. */}
        <button type="submit" className="button button-primary" aria-disabled={off || undefined}>
          {saving ? t('settings.row.saving') : saveLabel ?? t('settings.row.save')}
        </button>
        <button type="button" className="button" onClick={() => { onCancel(); close() }}>{t('settings.row.cancel')}</button>
      </div>
      <p className="setting-row-saved" role="status">{saved && !changed && !saving ? savedText ?? t('settings.row.saved') : ''}</p>
    </form>
  )
}

export interface RowAction {
  label: string
  /** The name for a screen reader, where the same button stands in more than one row. */
  fullLabel?: string
  /** Rejects with the server's reason when it was refused. Without a promise there is nothing to wait for. */
  run: () => Promise<unknown> | void
  /** Asks first, in place of the buttons. Nothing is sent before the second press. */
  ask?: { title: string, detail: string, confirm: string }
}

/** The buttons in an open row that do something at once, or after a question. */
export function RowActions({ actions }: { actions: readonly RowAction[] }) {
  const { t } = useTranslation()
  const say = useRefusal()
  const { focus, setWaiting } = useSettingRow()
  const ids = useId()
  const [asking, setAsking] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const back = useRef<string | null>(null)
  // Something else can be done now, so a question or a refusal from before no longer fits. What is
  // still under way goes on, and its answer lands here.
  const offered = actions.map((action) => action.label).join('\n')
  const [offeredBefore, setOfferedBefore] = useState(offered)
  if (offered !== offeredBefore) {
    setOfferedBefore(offered)
    setAsking(null)
    setRefusal(null)
  }
  const asked = actions.find((action) => action.label === asking && action.ask !== undefined)

  const run = (action: RowAction): void => {
    if (running) return
    const done = action.run()
    if (done === undefined) return
    setRunning(true)
    setWaiting(true)
    setRefusal(null)
    done.then(() => {
      setAsking(null)
      // The button that was pressed is gone or means something else now.
      focus()
    }, (error: unknown) => {
      setRefusal(say(error, 'settings.row.failed')!)
    }).finally(() => {
      setRunning(false)
      setWaiting(false)
    })
  }

  const refused = refusal !== null && <p className="field-error" role="alert">{refusal}</p>
  if (asked?.ask !== undefined) {
    return (
      <div role="group" aria-labelledby={`${ids}title`}>
        <p className="setting-row-question" id={`${ids}detail`}><b id={`${ids}title`}>{asked.ask.title}</b> {asked.ask.detail}</p>
        {refused}
        <div className="form-actions">
          {/* fullLabel holds the words of `label`, so it only names a button that shows the same ones. */}
          <button type="button" className="button button-danger" aria-label={asked.ask.confirm === asked.label ? asked.fullLabel : undefined}
            aria-disabled={running || undefined} onClick={() => run(asked)}>
            {asked.ask.confirm}
          </button>
          <button type="button" className="button" autoFocus aria-describedby={`${ids}detail`} onClick={() => {
            back.current = asked.label
            setRefusal(null)
            setAsking(null)
          }}>
            {t('settings.row.cancel')}
          </button>
        </div>
      </div>
    )
  }
  return (
    <>
      {refused}
      <div className="form-actions">
        {actions.map((action) => (
          <button key={action.label} type="button" className="button" aria-label={action.fullLabel} aria-disabled={running || undefined}
            ref={(element) => {
              // Cancel was pressed, and this is the button that asked.
              if (element === null || back.current !== action.label) return
              back.current = null
              element.focus()
            }}
            onClick={() => {
              if (action.ask === undefined) run(action)
              else if (!running) { setRefusal(null); setAsking(action.label) }
            }}>
            {action.label}
          </button>
        ))}
      </div>
    </>
  )
}
