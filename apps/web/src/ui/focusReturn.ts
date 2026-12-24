const FOCUSABLE = ':is(button, input, select, textarea):not(:disabled):not([tabindex="-1"]), a[href], summary, [tabindex="0"]'
const CHART = '.chart-figure [role="img"]'
// In a chart first the bar the keyboard stood on, then a phone's own control, then the chart itself.
const CHOICES = ['.chart-keys [tabindex="0"]', '.chart-annotate:not(:disabled)', CHART, FOCUSABLE]

// What was pressed last with everything around it, up to the page. Taken at the press, since a panel
// that closes as its dialog opens leaves no trace of where it stood; and from the click, as a dot
// in a chart (and any button in Safari) never holds the focus.
let pressed: Element[] = []
if (typeof document !== 'undefined') {
  document.addEventListener('click', (event) => {
    pressed = []
    for (let at = event.target instanceof Element ? event.target : null; at !== null && at !== document.body; at = at.parentElement) {
      pressed.push(at)
      if (at.tagName === 'MAIN') break
    }
  }, true)
}

function take(element: Element | null): Element | null {
  if (!(element instanceof HTMLElement)) return null
  // A chart is no stop for Tab, so it can hold the focus only for this once.
  const lent = element.matches(CHART) && !element.hasAttribute('tabindex')
  if (lent) {
    element.tabIndex = -1
    element.addEventListener('blur', () => element.removeAttribute('tabindex'), { once: true })
  }
  element.focus({ preventScroll: true })
  if (element.ownerDocument.activeElement === element) return element
  if (lent) element.removeAttribute('tabindex')
  return null
}

/** The opener itself where it can still take the focus, or else what is nearest to where it was. */
function land(path: readonly Element[]): Element | null {
  for (const element of path) {
    if (!element.isConnected) continue
    if (element.matches(FOCUSABLE)) {
      const taken = take(element)
      if (taken !== null) return taken
    }
    // Inside a chart nothing is nearer than the chart as a whole.
    if (element.parentElement?.closest('.chart-figure')) continue
    for (const choice of CHOICES) {
      const taken = take(element.querySelector(choice))
      if (taken !== null) return taken
    }
  }
  return null
}

const SETTLE_MS = 200
const WATCH_MS = 10_000
let stopWatching = () => {}

/**
 * Remembers what was just pressed, for a dialog to call as it opens; the answer gives the focus back
 * to it once the dialog is gone. What a save read again can still take that away a moment later (an
 * excluded recording loses its button), so it is looked after until the reader moves on.
 */
export function rememberOpener(): () => void {
  const path = pressed
  return () => {
    stopWatching()
    // Held here for the timers, which can outlive the page in a test.
    const page = document
    let held = land(path)
    let landing = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const isLost = () => page.activeElement === page.body || (held?.matches(':disabled') === true && page.activeElement === held)
    // After a pause: one read can take a bar away and the next bring it back.
    const observer = new MutationObserver(() => {
      if (timer !== undefined || !isLost()) return
      timer = setTimeout(() => {
        timer = undefined
        if (!isLost()) return
        landing = true
        held = land(path)
        landing = false
      }, SETTLE_MS)
    })
    const onFocus = (event: FocusEvent) => { if (!landing && event.target !== held) stop() }
    const over = setTimeout(() => stop(), WATCH_MS)
    const stop = () => {
      observer.disconnect()
      clearTimeout(timer)
      clearTimeout(over)
      page.removeEventListener('focusin', onFocus)
      page.removeEventListener('pointerdown', stop)
    }
    observer.observe(page.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] })
    page.addEventListener('focusin', onFocus)
    page.addEventListener('pointerdown', stop)
    stopWatching = stop
  }
}
