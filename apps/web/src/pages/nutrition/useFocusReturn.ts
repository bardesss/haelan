import { useCallback, useEffect, useRef } from 'react'

/**
 * Gives the focus back to the chart a panel was opened from, once that panel closes with the focus
 * in it. Not yet while `wait`: the period is read again, and a day put back can have no bar until
 * then. The AnnotatePanel a panel leads to gives it back itself (ui/focusReturn.ts). The answer
 * remembers what was pressed, for the page to call as it opens a panel. A pointer on a bar holds no focus, so
 * there is none to give back. A row of the food log does this itself (PanelRow).
 */
export function useFocusReturn(open: boolean, wait: boolean): () => void {
  // Its chart is looked up now, as what was pressed can be off the page by then.
  const opener = useRef<{ pressed: Element | null, chart: Element | null }>({ pressed: null, chart: null })
  const due = useRef(false)
  useEffect(() => {
    if (open) due.current = true
    if (open || wait || !due.current) return
    due.current = false
    const { pressed, chart } = opener.current
    if (document.activeElement !== document.body) return
    if (pressed instanceof HTMLElement) pressed.focus({ preventScroll: true })
    // Gone or switched off after a new read; the chart still knows the bar the keyboard stood on.
    if (document.activeElement === document.body) chart?.querySelector<HTMLElement>('.chart-keys [tabindex="0"]')?.focus({ preventScroll: true })
    // The chart can be gone as well, as when a new read has no calories left. The title is always there.
    const title = document.querySelector('h1')
    if (chart === null || title === null || document.activeElement !== document.body) return
    title.tabIndex = -1
    title.focus({ preventScroll: true })
  }, [open, wait])
  return useCallback(() => {
    const pressed = document.activeElement
    opener.current = { pressed, chart: pressed?.closest('.chart-figure') ?? null }
  }, [])
}
