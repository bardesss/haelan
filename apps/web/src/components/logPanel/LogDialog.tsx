import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsPhone } from '../../ui/breakpoint.js'

// Looked up rather than assembled, so css-classes.test.ts reads both names as written.
const DIALOG_CLASS = { phone: 'log-sheet', computer: 'log-sheet log-window' } as const

/**
 * The log form's modal dialog, opened as it mounts: a sheet from the bottom on a phone, a window in
 * the middle on a computer. Escape, a press outside, the back gesture and `close` all close it, and
 * onClose hears of it once.
 *
 * `close` closes the element before it calls onClose: while a modal dialog is open everything outside
 * it is inert, so what opened it could not take the focus back until then. (Escape and the back
 * gesture close the element themselves, and its close event calls onClose.)
 */
export function LogDialog({ titleId, onClose, children }: {
  titleId: string
  onClose: () => void
  children: (close: () => void) => ReactNode
}) {
  const isPhone = useIsPhone()
  const dialog = useRef<HTMLDialogElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // A browser sends the close event after close() has returned, so it can follow the call below.
  const told = useRef(false)
  function tell() {
    if (told.current) return
    told.current = true
    onCloseRef.current()
  }
  const tellRef = useRef(tell)
  tellRef.current = tell
  function close() {
    if (dialog.current?.open === true) dialog.current.close()
    tell()
  }

  // Opening stops the page's scrolling (app.css). Without the room its scrollbar took, everything
  // behind would move sideways; a page that has none must not get that room either.
  useLayoutEffect(() => {
    const page = document.documentElement
    if (window.innerWidth > page.clientWidth) page.style.setProperty('scrollbar-gutter', 'stable')
    return () => { page.style.removeProperty('scrollbar-gutter') }
  }, [])

  // Whether the Escape being dispatched was claimed inside the dialog. The dialog's own Escape is
  // a cancel event fired after the keydown, and a browser fires it even for a keydown something
  // only stopped (the add field clearing its draft), so the dialog decides for itself: set as the key
  // passes it on its way in, cleared by its onKeyDown if it comes back out unclaimed. The timer drops
  // a claim no cancel followed, so a later back gesture (a cancel with no key before it) still closes.
  const escapeClaimed = useRef(false)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (!element.open) element.showModal()
    element.querySelector<HTMLElement>('.log-top button')?.focus({ preventScroll: true })
    const onElementClose = () => tellRef.current()
    const onKeyIn = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      escapeClaimed.current = true
      setTimeout(() => { escapeClaimed.current = false }, 0)
    }
    const onCancel = (event: Event) => {
      if (escapeClaimed.current) event.preventDefault()
      escapeClaimed.current = false
    }
    element.addEventListener('close', onElementClose)
    element.addEventListener('keydown', onKeyIn, true)
    element.addEventListener('cancel', onCancel)
    return () => {
      element.removeEventListener('close', onElementClose)
      element.removeEventListener('keydown', onKeyIn, true)
      element.removeEventListener('cancel', onCancel)
    }
  }, [])

  // A drag that selects text and ends outside sends its click to the dialog too; only one that also
  // began outside is a press there.
  const beganInside = useRef(false)

  // Portalled to the body, so it is not announced as part of the group or list its opener is in.
  return createPortal(
    <dialog ref={dialog} className={isPhone ? DIALOG_CLASS.phone : DIALOG_CLASS.computer} data-log-panel="" aria-labelledby={titleId}
      onMouseDown={(event) => { beganInside.current = event.target !== dialog.current }}
      onClick={(event) => { if (event.target === dialog.current && !beganInside.current) close() }}
      onKeyDown={(event) => { if (event.key === 'Escape') escapeClaimed.current = false }}>
      <div className="log-sheet-body">
        {isPhone && <span className="log-grab" aria-hidden="true" />}
        {children(close)}
      </div>
    </dialog>,
    document.body,
  )
}
