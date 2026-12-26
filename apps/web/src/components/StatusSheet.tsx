import { useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useTranslation } from '../i18n/index.js'
import { useRoute } from '../router.js'
import { Icon } from './icons.js'

/**
 * The status panel on a phone: a bottom sheet, a <dialog> written the way PeriodSheet's is. What
 * opens it lives elsewhere (PhoneNav.tsx), so it is told where focus goes when it closes.
 */
export function StatusSheet({ open, onClose, content, returnFocusTo }: {
  open: boolean
  onClose: () => void
  content: ReactNode
  returnFocusTo: RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const route = useRoute()
  const sheet = useRef<HTMLDialogElement>(null)
  // The latest one, so the effects below do not run again for a caller's new closure.
  const close = useRef(onClose)
  close.current = onClose

  // showModal and close are imperative, so the prop is the source of truth and this makes the
  // element agree, guarded both ways because showModal on an open dialog throws.
  useEffect(() => {
    const element = sheet.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  // Escape closes a <dialog> without telling React; its own close event is what keeps the state
  // level with the DOM, and it covers every other way the sheet can close.
  useEffect(() => {
    const element = sheet.current
    if (!element) return
    const onClosed = () => close.current()
    element.addEventListener('close', onClosed)
    return () => element.removeEventListener('close', onClosed)
  }, [])

  useEffect(() => { close.current() }, [route])

  // Focus back where it came from, which the browser does not do for a dialog closed by Escape.
  // Only after it was open: on a mount shut there is nothing to give back.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) returnFocusTo.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open, returnFocusTo])

  // A link inside ("Fix this" to /settings#google) closes it here rather than through the route: a
  // reader already on Settings changes no route, and the sheet would stay over the row it opens.
  function onPanelClick(event: React.MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a[href]') !== null) onClose()
  }

  return (
    // A click whose target is the dialog itself landed on the backdrop: everything in it is a
    // descendant, and the body fills the box.
    <dialog ref={sheet} className="status-sheet" aria-label={t('status.title')}
      onClick={(event) => { if (event.target === sheet.current) onClose() }}>
      <div className="status-sheet-body" onClick={onPanelClick}>
        <div className="status-sheet-head">
          <span className="status-sheet-title">{t('status.title')}</span>
          <button type="button" className="icon-button" data-testid="status-sheet-close"
            aria-label={t('controlRow.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {open && content}
      </div>
    </dialog>
  )
}
