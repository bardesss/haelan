import { useRef, useState } from 'react'
import { BottomBar } from './BottomBar.js'
import { StatusSheet } from './StatusSheet.js'
import { useStatusPanelState } from './useStatusPanelState.js'

/**
 * The navigation below the phone breakpoint, in the rail's place: the bar with More, and the status
 * sheet More opens. Apart from BottomBar because this reads queries, and stays mounted for the
 * whole session so a finished sync refreshes the page (useStatusPanelState).
 */
export function PhoneNav({ active, person, onSignOut, signOutError, onMoreClosed, hiddenPages }: {
  active: string
  person: string
  onSignOut: () => void
  signOutError?: string | null
  onMoreClosed?: () => void
  hiddenPages?: ReadonlySet<string>
}) {
  const [statusOpen, setStatusOpen] = useState(false)
  const status = useStatusPanelState(statusOpen)
  const more = useRef<HTMLButtonElement>(null)
  // The bar before the sheet: effects run in this order, so More has closed and handed focus back
  // by the time the sheet opens and takes it.
  return (
    <>
      <BottomBar active={active} person={person} onSignOut={onSignOut} signOutError={signOutError}
        onMoreClosed={onMoreClosed} hiddenPages={hiddenPages} status={status} onOpenStatus={() => setStatusOpen(true)} moreRef={more} />
      <StatusSheet open={statusOpen} onClose={() => setStatusOpen(false)} content={status.content} returnFocusTo={more} />
    </>
  )
}
