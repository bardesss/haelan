import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

const LOOKS = {
  row: { item: 'weigh-in', button: 'night-row-link weigh-in-row' },
  tile: { item: 'record-tile', button: 'record-tile-button' },
}

/**
 * A day in an overview page's list (Weight's weigh-ins, Nutrition's food log) or a record's tile, as a
 * button that opens its panel right after itself, so the keyboard reaches both. `children` are its cells.
 */
export function PanelRow({ id, look = 'row', label, onOpen, onClose, panel, children }: {
  /** What `onOpen` is told: a day, a record's key. */
  id: string
  look?: keyof typeof LOOKS
  /** The button's name, where its cells read badly in a row. */
  label?: string
  onOpen: (id: string) => void
  onClose: () => void
  /** Its panel while it is open at this row, or null. */
  panel: ReactNode
  children: ReactNode
}) {
  const row = useRef<HTMLButtonElement>(null)
  const open = panel !== null
  const focusDue = useRef(false)
  // The panel closes on any press outside it, this row's included, so the click that ends such a
  // press must not open it again. A press without a click, or a key after one, leaves nothing behind.
  const pressClosed = useRef(false)
  const forgetPress = () => { pressClosed.current = false }
  const onPointerDown = () => {
    pressClosed.current = open
    // Let go beside the row, the press makes no click, and no click may be left waiting for it.
    if (open) {
      document.addEventListener('pointerup', (event) => {
        if (!(event.target instanceof Node && row.current?.contains(event.target))) forgetPress()
      }, { once: true, capture: true })
    }
  }
  const onClick = () => {
    if (open || pressClosed.current) onClose()
    else onOpen(id)
    forgetPress()
  }
  // A panel closed from inside takes the focus with it; it goes back to the row that opened it. Not
  // when the panel led to the AnnotatePanel, which has it by now and gives it back here itself.
  useEffect(() => {
    if (open) focusDue.current = true
    if (open || !focusDue.current) return
    focusDue.current = false
    if (document.activeElement === document.body) row.current?.focus({ preventScroll: true })
  }, [open])
  return (
    <div className={LOOKS[look].item}>
      <button ref={row} type="button" className={LOOKS[look].button} aria-label={label} aria-haspopup="dialog" aria-expanded={open}
        onPointerDown={onPointerDown} onPointerCancel={forgetPress} onKeyDown={forgetPress} onClick={onClick}>
        {children}
      </button>
      {open && <div className="period-hero-panel">{panel}</div>}
    </div>
  )
}
