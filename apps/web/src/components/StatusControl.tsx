import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from '../i18n/index.js'
import { Icon } from './icons.js'
import { useStatusPanelState } from './useStatusPanelState.js'
import { useRoute } from '../router.js'
import { placementFor } from '../ui/placement.js'
import type { Placement } from '../ui/placement.js'

/**
 * The status icon beside the reader's name, and the panel it opens.
 *
 * It replaced SyncControl, which put a sync button and two freshness sentences in the rail's foot.
 * Those answered "when did Google last sync" and "when did the phone last send", which is two
 * fragments of the question a reader actually has - is my data still arriving, and if not, from
 * where did it stop - and no answer at all for a watch that quietly stopped reporting while both
 * connections stayed healthy. The panel answers per device, and the icon carries the one-word
 * summary: fine, syncing, or how many things are wrong.
 *
 * Rendered once, in the shell (Shell.tsx builds the element and hands it to the rail's foot), since
 * the rail is mounted by tests with no QueryClientProvider and this reads queries. On a phone the
 * same panel is a sheet, opened from More (PhoneNav.tsx).
 *
 * It opens upward out of the rail's foot, the way the person menu beside it does.
 *
 * The popover is portalled to document.body and placed with position: fixed, not absolutely
 * positioned inside the rail. The rail is a scroll container (overflow-y: auto, which makes
 * overflow-x compute to auto too), and a 20rem popover inside it was clipped at the rail's 186px
 * edge: about 40px of it showed, the rail grew a sideways scrollbar, and on a collapsed rail
 * nothing showed at all. The person menu beside it had the same defect on a collapsed rail and now
 * floats the same way, through the same placementFor (ui/placement.ts; see Sidebar.tsx).
 */
export function StatusControl() {
  const { t } = useTranslation()
  const route = useRoute()
  const [open, setOpen] = useState(false)
  const { loaded, state, problems, running, content } = useStatusPanelState(open)

  const [placement, setPlacement] = useState<Placement | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)

  // Navigating closes it, for the reason the person menu gives: the rail is not unmounted by a
  // route change, and the footer's link navigates, so without this the panel would hang open over
  // the page its own link just opened.
  useEffect(() => { setOpen(false) }, [route])

  // Escape and a press outside, registered only while the popover is open. The icon's wrapper and
  // the portalled popover are both the inside test, so a pointerdown on the Sync button does not tear the
  // popover down before its click lands - the defect rail-menu.test.tsx's press() guards against
  // for the person menu.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target
      // Both the wrapper (the icon) and the popover count as inside: portalled to the body, the
      // popover is no longer a descendant of the wrapper.
      if (target instanceof Node && (wrapper.current?.contains(target) === true || popover.current?.contains(target) === true)) return
      setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  // Where the popover goes, from the icon's own rectangle. Measured in a layout effect so the first
  // painted frame is already in place, and again once the popover exists so its real size can keep
  // it inside the viewport; again on every resize, since a fixed box does not follow the rail. The
  // placement is dropped on close, so the next open never paints at a stale position first.
  useLayoutEffect(() => {
    if (!open) { setPlacement(null); return }
    const place = () => {
      const button = trigger.current
      if (!button) return
      const box = popover.current?.getBoundingClientRect()
      const foot = button.closest('.rail-foot')?.getBoundingClientRect()
      const rail = button.closest('.rail')?.getBoundingClientRect()
      const iconRect = button.getBoundingClientRect()
      setPlacement(placementFor({
        trigger: iconRect,
        anchorLeft: foot?.left ?? iconRect.left,
        stripRight: rail?.right ?? iconRect.right,
        collapsed: button.closest('.rail-collapsed') !== null,
        size: { width: box?.width ?? 0, height: box?.height ?? 0 },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      }))
    }
    place()
    window.addEventListener('resize', place)
    // And again whenever the popover's own size changes. Its height is its content's, and the
    // content grows after it opens - the open's refetch lands, a result line appears under the
    // Sync button - so a popover placed while short, on a window too short for its final height,
    // kept that bottom and ran its top off the viewport: placementFor's top clamp only works on a
    // height it was given. A ResizeObserver rather than a dependency on the data, because the size
    // is what matters and many things change it (the language, a font arriving, a device row).
    // It cannot loop: place() moves the box (left, bottom) and never resizes it, and an observer
    // fires on size alone. Guarded for the environments without one, where the open and resize
    // placements are still what they were.
    const box = popover.current
    const observer = box !== null && typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (box !== null) observer?.observe(box)
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [open])

  // Focus moves into the popover on open, so a keyboard reader lands on the panel they asked for
  // rather than having to tab past the rest of the rail to reach it. The first enabled control, or
  // the popover itself when there is none (a disabled Sync button and no link cannot happen - the
  // footer link is always there - but a panel with nothing focusable should not strand focus).
  //
  // Only once placed: before that the popover is visibility: hidden, and a browser will not focus
  // anything inside a hidden box. Keyed on whether it is placed rather than on where, so a resize
  // that moves it does not pull focus back to the first control.
  const placed = placement !== null
  useEffect(() => {
    if (!open || !placed) return
    const element = popover.current
    if (!element) return
    const first = element.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? element).focus({ preventScroll: true })
  }, [open, placed])

  // Keyboard order as if the popover followed the icon, which the portal broke: in the document it
  // is the body's last child, so Tab past its last control left the rail for whatever the body
  // held after it, and Shift+Tab from its first control went to the page's last control instead of
  // back to the icon. Three edges are patched, and every Tab between the popover's own controls is
  // left to the browser.
  //
  // Shift+Tab from the first control (or from the popover itself, which is where focus sits when
  // there is nothing to focus) goes to the icon, and the popover stays open - stepping back to the
  // thing that opened a disclosure does not dismiss it. Tab from the icon while open goes into the
  // popover's first control, the forward half of the same illusion.
  //
  // Tab past the last control closes the popover and puts focus on the icon WITHOUT claiming the
  // key. The browser's default Tab runs after the keydown handlers, from wherever focus is by then,
  // so it steps from the icon to the next thing in the rail - exactly where the popover's end would
  // lead if it really sat after the icon. That is the full answer to "the element after the icon"
  // without this component having to compute tab order itself (tabindex, disabled, inert, hidden
  // and display: none all bear on it, and the browser already knows). The fallback the plan
  // allowed, closing and stopping on the icon, would cost the reader an extra Tab every time.
  function onPopoverKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'Tab') return
    const element = popover.current
    if (!element) return
    const controls = [...element.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === element || active === controls[0]) {
        event.preventDefault()
        trigger.current?.focus({ preventScroll: true })
      }
      return
    }
    // From the popover itself, a Tab forward is its end only when it holds no controls; otherwise
    // the default already steps into its first one, which follows it in the document.
    if (controls.length === 0 ? active === element : active === controls.at(-1)) {
      trigger.current?.focus({ preventScroll: true })
      setOpen(false)
    }
  }

  function onTriggerKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'Tab' || event.shiftKey || !open) return
    const first = popover.current?.querySelector<HTMLElement>(FOCUSABLE)
    if (!first) return
    event.preventDefault()
    first.focus({ preventScroll: true })
  }

  // A press on a link inside the panel ("Fix this" to /settings#google), caught as it bubbles past - router.tsx's
  // Link forwards no onClick of its own, and has already navigated by the time this runs. Closing
  // here rather than leaving it to the route effect above, because a reader already on Settings
  // changes no route at all (useRoute leaves the fragment out), and the panel would stay open over
  // the row its link was meant to show. The row opens and comes into view by itself (useHashArrival).
  function onPanelClick(event: React.MouseEvent) {
    if (!(event.target instanceof Element) || event.target.closest('a[href]') === null) return
    setOpen(false)
  }

  return (
    <div className="status-control" ref={wrapper}>
      {/* The label carries the state, so a screen reader hears "Status: 2 problems" without opening
          anything - which is also all the dot says to a sighted reader. */}
      <button ref={trigger} type="button" className="icon-button status-button"
        aria-haspopup="true" aria-expanded={open}
        aria-label={loaded ? t('status.label', { state }) : t('status.title')}
        data-running={running ? 'true' : undefined}
        onClick={() => setOpen((current) => !current)} onKeyDown={onTriggerKeyDown}>
        <Icon name="status" />
        {problems > 0 && <span className="status-dot" aria-hidden="true" />}
      </button>
      {open && createPortal(
        // Hidden until placed, so the one frame before the layout effect measures never shows it
        // at the viewport's corner. Layout effects run before paint, so in practice it never shows.
        <div ref={popover} className="status-popover" role="dialog" aria-label={t('status.title')} tabIndex={-1}
          style={placement === null ? { visibility: 'hidden' } : { left: `${placement.left}px`, bottom: `${placement.bottom}px` }}
          onClick={onPanelClick} onKeyDown={onPopoverKeyDown}>
          {content}
        </div>,
        document.body,
      )}
    </div>
  )
}

/** What counts as a control in the popover, for where focus lands on open and for its Tab edges. */
const FOCUSABLE = 'a[href], button:not(:disabled)'
