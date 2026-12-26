import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from '../../i18n/index.js'
import { useIsPhone } from '../../ui/breakpoint.js'
import { placementFor } from '../../ui/placement.js'
import type { Placement } from '../../ui/placement.js'
import type { GlanceLog } from '../../data/useGlance.js'
import { LogDialog } from './LogDialog.js'
import { LogPanel } from './LogPanel.js'

// Everything in the panel Tab can land on: its buttons, the add field and the note, and the chip
// editor's kinds (tabIndex 0). The ‹ › buttons count while aria-disabled, which keeps them focusable.
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]'

/**
 * The log panel's popover under the Log button, on a computer. GlanceCalendar.tsx is the model, and
 * the comments there explain the parts repeated here; what differs is said where it differs.
 */
function LogPopover({ titleId, anchor, onClose, children }: {
  titleId: string
  anchor: HTMLElement | null
  onClose: () => void
  children: ReactNode
}) {
  const layer = useRef<HTMLDivElement>(null)
  const [placement, setPlacement] = useState<Placement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  // Under the button, its left edge on the button's (the calendar anchors its right edge; the Log
  // button leads the row, so its panel opens rightward over the page), kept in the viewport by
  // placementFor, and pulled in no further right than the right edge of the row the button leads
  // (DayNav's .day-nav), which is where the page's content ends: the header and the cards stop
  // there, short of the window by the page's gutter (more on a window wider than the dashboard),
  // where placementFor alone would let the panel run to 6px from the window's edge. Measured again
  // on resize and whenever the panel's height changes: a stepped day loads, and the chip editor is
  // taller than the chips.
  useLayoutEffect(() => {
    const place = () => {
      if (anchor === null) return
      const rect = anchor.getBoundingClientRect()
      const box = layer.current?.getBoundingClientRect()
      // Only a laid-out button inside a row that reaches past it is a measurement to trust (a tree
      // not laid out reads every box as zero); otherwise the viewport clamp alone applies.
      const rowRight = anchor.parentElement?.getBoundingClientRect().right ?? 0
      const measured = rect.right > rect.left && rowRight >= rect.right
      const next = placementFor({
        trigger: rect, anchorLeft: rect.left, stripRight: rect.right, collapsed: false, below: true,
        ...(measured ? { rightEdge: rowRight } : {}),
        size: { width: box?.width ?? 0, height: box?.height ?? 0 },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      })
      setPlacement((current) => current !== null && current.left === next.left && current.bottom === next.bottom ? current : next)
    }
    place()
    window.addEventListener('resize', place)
    const box = layer.current
    const observer = box !== null && typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (box !== null) observer?.observe(box)
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [anchor])

  // Escape and a press outside. An Escape already claimed is left alone: the chip
  // editor claims the one that leaves edit mode (PresetEditor's own comment), and that one must not
  // take the popover with it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      closeRef.current()
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && (anchor?.contains(target) === true || layer.current?.contains(target) === true)) return
      closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [anchor])

  // Focus to the title row's first control once there is somewhere to put it (once the
  // popover is placed: a hidden box cannot take focus). Once only, so stepping a day or
  // re-placing the popover never pulls focus back from where the reader has taken it.
  const focused = useRef(false)
  useEffect(() => {
    if (focused.current || placement === null) return
    const target = layer.current?.querySelector<HTMLElement>('.log-top button')
    if (!target) return
    target.focus({ preventScroll: true })
    focused.current = true
  })

  // Tab order as if the popover followed the button, which the portal broke (GlanceCalendar.tsx's
  // onPopoverKeyDown, after StatusControl.tsx's).
  function onPopoverKeyDown(event: ReactKeyboardEvent) {
    if (event.key !== 'Tab') return
    const element = layer.current
    if (!element) return
    const controls = [...element.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === element || active === controls[0]) {
        event.preventDefault()
        anchor?.focus({ preventScroll: true })
      }
      return
    }
    if (controls.length === 0 ? active === element : active === controls.at(-1)) onClose()
  }

  // Portalled to the body, so it neither sits inside the day navigator's role="group" nor is
  // announced as part of it.
  return createPortal(
    <div ref={layer} className="log-popover" data-log-panel="" role="dialog" aria-labelledby={titleId} tabIndex={-1}
      style={placement === null ? { visibility: 'hidden' } : { left: `${placement.left}px`, bottom: `${placement.bottom}px` }}
      onKeyDown={onPopoverKeyDown}>
      {children}
    </div>,
    document.body,
  )
}

/**
 * The log panel in its container (M9c, "The log panel"): a popover under the Log button on a
 * desktop, a bottom sheet on a phone.
 *
 * The panel keeps its own day, starting on the day the dashboard shows: ‹ › inside it log for
 * another day without moving the page behind it. The dashboard's `log` is the shown day's, so it
 * seeds the panel only while the panel is on that day; any other day loads its own.
 */
function LogLayer({ shownDay, today, log, anchor, onClose }: {
  shownDay: string
  today: string
  log: GlanceLog | undefined
  anchor: HTMLElement | null
  onClose: () => void
}) {
  const isPhone = useIsPhone()
  const titleId = useId()
  const [day, setDay] = useState(shownDay)
  const panel = (close: () => void) => (
    <LogPanel day={day} today={today} {...(day === shownDay && log !== undefined ? { initial: log } : {})}
      onStep={setDay} onClose={close} titleId={titleId} />
  )
  return isPhone
    ? <LogDialog titleId={titleId} onClose={onClose}>{panel}</LogDialog>
    : <LogPopover titleId={titleId} anchor={anchor} onClose={onClose}>{panel(onClose)}</LogPopover>
}

/**
 * The dashboard's Log button (DayNav's `logButton`), owning whether the panel is open. Rendered
 * only while quick logging is on, which the Dashboard reads off the glance carrying a `log`.
 *
 * At phone width the label is hidden by app.css and the button is a + in a 44px square shaped like
 * the day arrows: the labelled button truncated the greeting beside it. The label stays in the tree, so the
 * button's name is still "Log" there.
 *
 * `log` is undefined while the dashboard is loading the day it names (the glance on screen is still
 * the previous day's), and the panel then loads the day itself.
 */
export function LogButton({ shownDay, today, log }: {
  shownDay: string
  today: string
  log: GlanceLog | undefined
}) {
  const { t } = useTranslation()
  const isPhone = useIsPhone()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  // Tab off the button leaves the popover behind, as CalendarButton's does.
  function onTriggerKeyDown(event: ReactKeyboardEvent) {
    if (event.key === 'Tab' && open && !isPhone) setOpen(false)
  }

  return (
    <>
      <button ref={trigger} type="button" className="button button-primary log-btn"
        aria-haspopup={isPhone ? 'dialog' : 'true'} aria-expanded={open}
        onClick={() => setOpen((current) => !current)} onKeyDown={onTriggerKeyDown}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
          strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span className="log-btn-label">{t('logPanel.open')}</span>
      </button>
      {open && <LogLayer shownDay={shownDay} today={today} log={log} anchor={trigger.current} onClose={close} />}
    </>
  )
}
