import { act } from 'react'
import { expect } from 'vitest'

// The note dialog (AnnotatePanel) as a browser drives it. happy-dom opens and closes a <dialog> but
// knows no Escape, no inert page and no focus of its own, so the first is played here and the other
// two are only seen in a browser.

export const noteDialog = () => document.querySelector<HTMLDialogElement>('dialog.annotate-panel[open]')
export const chartNamed = (label: string) => [...document.querySelectorAll('[role="img"]')].find((chart) => chart.getAttribute('aria-label') === label) ?? null

/** Escape where the focus is: a keydown, then a cancel unless that was refused, then the close. */
export function pressEscape({ withKey = true, refusable = true } = {}): void {
  const dialog = noteDialog()!
  act(() => {
    if (withKey && !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))) return
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: refusable }))) dialog.close()
  })
}

/** A press on a dot, which happy-dom cannot aim at: the click lands on the chart, `opens` is what the chart makes of it. */
export function pressDot(chart: Element | null, opens: () => void): void {
  expect(chart).not.toBeNull()
  act(() => { chart!.dispatchEvent(new MouseEvent('click', { bubbles: true })); opens() })
}

/** Opens the dialog, closes it both ways a keyboard can, and looks at the focus after each step. */
export function expectFocusRoundTrip(open: () => void, opener: () => Element | null | undefined): void {
  for (const close of [pressEscape, () => act(() => { noteDialog()!.querySelector<HTMLButtonElement>('.annotate-header button')!.click() })]) {
    open()
    expect(noteDialog()).not.toBeNull()
    expect(document.activeElement).toBe(noteDialog()!.querySelector('h2'))
    close()
    expect(noteDialog()).toBeNull()
    expect(opener()).toBeInstanceOf(HTMLElement)
    expect(document.activeElement).toBe(opener())
  }
}
