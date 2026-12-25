import type { KeyboardEvent } from 'react'

/**
 * Left and right through the buttons of a chart's `.chart-keys`, one tab stop between them. Claimed at
 * the ends too, or the page would step its period on the same key (useShortcutKeys).
 */
export function moveAlongKeys(event: KeyboardEvent<HTMLButtonElement>): void {
  const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  if (by === 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  const button = event.currentTarget
  const next = by < 0 ? button.previousElementSibling : button.nextElementSibling
  if (next instanceof HTMLElement) next.focus({ preventScroll: true })
}
