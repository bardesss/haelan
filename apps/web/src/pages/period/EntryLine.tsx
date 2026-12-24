import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import type { Translate } from '../../format.js'
import type { Corrections, EntryTarget } from './useCorrections.js'

/** One thing a panel lists: a food, a drink, the body fat of a weigh-in. */
export interface Entry {
  /** Null for one that cannot be excluded by itself. */
  target: EntryTarget | null
  name: string
  amount: string | null
  /** Stored with its exclusion. */
  reason: string
  excludedBy: string | null
}

/** An entry, which opens in its place on what can be done with it. */
export function EntryLine({ entry: { target, name, reason, amount, excludedBy }, open, onToggle, corrections, t }: {
  entry: Entry, open: boolean, onToggle: () => void, corrections: Pick<Corrections, 'stateOf' | 'refreshing' | 'exclude' | 'remove'>, t: Translate
}) {
  const toggle = useRef<HTMLButtonElement>(null)
  const state = target === null ? null : corrections.stateOf(target.targetKey, excludedBy)
  // Saved but not in the read yet, so not to be sent again.
  const canPress = state !== 'waiting'
  // A button that is gone once it is done takes the focus with it, as in PointPanel.
  const could = useRef(canPress)
  useEffect(() => {
    if (open && could.current && !canPress && document.activeElement === document.body) toggle.current?.focus({ preventScroll: true })
    could.current = canPress
  }, [open, canPress])

  const said = excludedBy === null ? amount : t('charts.absence.excluded')
  const className = [excludedBy === null ? null : 'is-out', open ? 'is-open' : null].filter((one) => one !== null).join(' ') || undefined
  if (target === null) return <li className={className}><Line name={name} amount={said} /></li>
  const busy = state === 'saving' || corrections.refreshing
  const press = () => {
    if (busy) return
    if (excludedBy === null) corrections.exclude(target, reason)
    else corrections.remove(target.targetKey, excludedBy)
  }
  return (
    <li className={className}>
      <button ref={toggle} type="button" className="day-foods-line" aria-expanded={open} onClick={onToggle}><Cells name={name} amount={said} /></button>
      {open && canPress && (
        <div className="day-foods-act">
          <button type="button" className="button" aria-disabled={busy} onClick={press}>
            {state === 'saving' ? t('annotate.saving') : t(excludedBy === null ? 'annotate.actions.exclude' : 'period.panel.putBack')}
          </button>
        </div>
      )}
    </li>
  )
}

/** A name and its amount where there is one; `heading` is what the lines under it add up to. */
export function Line({ heading = false, ...cells }: { name: string, amount: string | null, heading?: boolean }) {
  return <p className={heading ? 'day-foods-line day-foods-meal' : 'day-foods-line'}><Cells {...cells} /></p>
}

/** A line's name, cut where it does not fit, and its amount. */
function Cells({ name, amount }: { name: string, amount: string | null }): ReactNode {
  return (
    <>
      <span className="day-foods-name" dir="auto" title={name}>{name}</span>
      {amount !== null && <span className="day-foods-amount">{amount}</span>}
    </>
  )
}
