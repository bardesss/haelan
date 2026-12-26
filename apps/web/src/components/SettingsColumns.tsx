import type { ReactNode } from 'react'

/**
 * Two columns of cards that each stack on their own, so an open row leaves no hole beside it. At
 * 900px and below they are one column, first `left` and then `right`, which is also the tab order.
 */
export function SettingsColumns({ left, right }: { left: ReactNode, right: ReactNode }) {
  return (
    <div className="settings-columns">
      <div>{left}</div>
      <div>{right}</div>
    </div>
  )
}
