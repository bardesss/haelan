import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { BrandMark } from '../components/BrandMark.js'

/**
 * The frame of every page outside the app itself: no rail and no menu, one column with the brand,
 * the title and one thing to do.
 */
export function EntryPage({ title, step, intro, focusOnOpen = false, children }: {
  title: string
  /** "Step 3 of 4", already in words. Only the wizard has one. */
  step?: string
  intro?: ReactNode
  /** For a page that takes the place of another EntryPage, such as the one after signing in. */
  focusOnOpen?: boolean
  children: ReactNode
}) {
  const stepId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  // A new title is a new screen, and without this a screen reader is left on a button that is gone.
  // Not on the first render: that is a page being opened, which the browser announces itself.
  const shown = useRef<string | null>(focusOnOpen ? null : title)
  useEffect(() => {
    if (shown.current === title) return
    shown.current = title
    heading.current?.focus()
  }, [title])

  return (
    <main className="setup-shell">
      <div className="setup-column">
        <div className="setup-brand"><BrandMark />Hælan</div>
        <section className="setup-step entry-page">
          {step !== undefined && <p id={stepId} className="entry-step">{step}</p>}
          <h1 ref={heading} tabIndex={-1} aria-describedby={step === undefined ? undefined : stepId}>{title}</h1>
          {intro !== undefined && <p>{intro}</p>}
          {children}
        </section>
      </div>
    </main>
  )
}
