import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Link, canOpen } from '../../router.js'

/** What became of a press inside the panel, said above its actions. */
export interface PointPanelNotice { kind: 'error' | 'status', text: string }

export interface PointPanelRow { label: string, value: string, verdict?: string, tone?: 'better' | 'worse' | 'is-out' | null, note?: string }

// Across the row, and never wider than a phone's sheet: a long label and value make the row's columns
// wider than it (at 320px in Dutch), and the note would run past its edge with them.
const NOTE_STYLE = { gridColumn: '1 / -1', maxWidth: 'calc(100vw - 2 * var(--space-4))' }

/** A panel's own button, beside the ones every page has. `busy` greys it but leaves it the focus, which a disabled button loses. */
export interface PointPanelAction { text: string, onPress: () => void, busy?: boolean }

/**
 * The small panel a tapped strip point opens on an overview page (PATTERNS.md's "Overview pages"):
 * that point's key figures, a way to its own page where it has one, and the day-metric exclude and
 * annotate, which the page then opens as an AnnotatePanel. Anchored under the strip by its caller
 * and non-modal: the page stays live around it, and Escape or a press anywhere outside closes it,
 * GlanceCalendar's popover rule. Escape is claimed, so a layer beneath does not close with it.
 *
 * The rows are the caller's, so a week's point (which reads only that week's hero value, and has
 * no page of its own) is one row and no link. A row may carry that point's own verdict words
 * (pointVerdictWords), in its tone (verdictTone), as the approved mockup lists them beside each
 * value, and under both a `note` on where the value came from (filledNote); `subtitle` is a plain line under the title ("naar bed 00:41 · wakker geworden 06:58"). The
 * close control is the panel's own, for a phone where no press lands outside it.
 */
export function PointPanel({ title, subtitle = null, rows, children, open, action, onAnnotate, annotateText, annotateHeld = false, onPutBack, putBackText, putBackHeld = false, busy = false, notice = null, onClose }: {
  title: string
  subtitle?: string | null
  rows: PointPanelRow[]
  /** What the point is made of, between its rows and its actions. */
  children?: ReactNode
  open: { to: string, text: string } | null
  action?: PointPanelAction
  onAnnotate: (() => void) | null
  /** The annotate button's words where the panel it opens offers less than an exclude (Recovery's
   *  index, a day that takes a note or an event only); the shared "Exclude or add a note" otherwise. */
  annotateText?: string
  /** Not to be pressed for now, as `putBackHeld`. */
  annotateHeld?: boolean
  /** For an excluded reading, in place of the annotate button: takes the exclusion away. */
  onPutBack?: () => void
  /** Its words where a plain "Put back" does not say what. */
  putBackText?: string
  /** Not to be pressed for now, though nothing is being saved. */
  putBackHeld?: boolean
  /** While that is being saved. */
  busy?: boolean
  notice?: PointPanelNotice | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  // A ref, so a caller's fresh arrow every render does not re-register the listeners.
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An Escape a layer above already claimed is not this panel's (LogButton's rule).
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      closeRef.current()
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && panel.current?.contains(target) === true) return
      closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [])

  // A button that is gone once it is done takes the focus with it; it stays in the panel.
  const hasAction = action !== undefined
  const hasPutBack = onPutBack !== undefined
  const had = useRef({ hasAction, hasPutBack })
  useEffect(() => {
    const gone = (had.current.hasAction && !hasAction) || (had.current.hasPutBack && !hasPutBack)
    if (gone && document.activeElement === document.body) closeButton.current?.focus({ preventScroll: true })
    had.current = { hasAction, hasPutBack }
  }, [hasAction, hasPutBack])

  const way = open !== null && canOpen(open.to) ? open : null
  return (
    <div ref={panel} className="point-panel" role="dialog" aria-label={title}>
      <div className="point-panel-head">
        <p className="point-panel-title">{title}</p>
        <button ref={closeButton} type="button" className="point-panel-close" aria-label={t('period.panel.close')} onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </div>
      {subtitle !== null && <p className="point-panel-subtitle">{subtitle}</p>}
      {rows.length > 0 && (
        <dl className="point-panel-rows">
          {rows.map((row) => (
            <div key={row.label} className="point-panel-row">
              <dt>{row.label}</dt>
              <dd className="point-panel-value">{row.value}</dd>
              {row.verdict !== undefined && row.verdict !== '' && (
                <dd className={row.tone === null || row.tone === undefined ? 'point-panel-verdict' : `point-panel-verdict ${row.tone}`}>{row.verdict}</dd>
              )}
              {row.note !== undefined && <dd className="point-panel-verdict" style={NOTE_STYLE}>{row.note}</dd>}
            </div>
          ))}
        </dl>
      )}
      {children}
      {notice !== null && (notice.kind === 'error'
        ? <p className="form-error" role="alert">{notice.text}</p>
        : <p className="annotate-note" role="status">{notice.text}</p>)}
      {(way !== null || hasAction || onAnnotate !== null || hasPutBack) && (
        <div className="point-panel-actions">
          {way !== null && <Link to={way.to} className="card-link">{way.text}</Link>}
          {action !== undefined && (
            <button type="button" className="button" aria-disabled={action.busy === true} onClick={() => { if (action.busy !== true) action.onPress() }}>{action.text}</button>
          )}
          {onPutBack !== undefined ? (
            <button type="button" className="button" aria-disabled={busy || putBackHeld} onClick={() => { if (!busy && !putBackHeld) onPutBack() }}>{busy ? t('annotate.saving') : putBackText ?? t('period.panel.putBack')}</button>
          ) : onAnnotate !== null && <button type="button" className="button" aria-disabled={annotateHeld} onClick={() => { if (!annotateHeld) onAnnotate() }}>{annotateText ?? t('common.annotate')}</button>}
        </div>
      )}
    </div>
  )
}
