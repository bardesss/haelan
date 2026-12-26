import { useEffect, useId, useState } from 'react'
import { LogDialog } from '../../components/logPanel/LogDialog.js'
import { LogPanel } from '../../components/logPanel/LogPanel.js'
import { rememberOpener } from '../../ui/focusReturn.js'
import { FutureDay } from './FutureDay.js'

/**
 * One day of the logbook in a window over the page, with ‹ › to the days around it. Closing it gives
 * the focus back to what opened it, or to what is nearest when that has gone from the page.
 */
export function DayWindow({ day: opened, today, named = true, onClose }: {
  day: string
  today: string
  named?: boolean
  onClose: () => void
}) {
  const titleId = useId()
  const [day, setDay] = useState(opened)
  const [giveFocusBack] = useState(rememberOpener)
  useEffect(() => () => {
    // Still on the page only when StrictMode runs its effects twice.
    if (document.getElementById(titleId) === null) giveFocusBack()
  }, [giveFocusBack, titleId])

  return (
    <LogDialog titleId={titleId} onClose={onClose}>
      {(close) => day > today
        ? <FutureDay day={day} today={today} titleId={titleId} onStep={setDay} onClose={close} />
        : <LogPanel day={day} today={today} named={named} titleId={titleId} onStep={setDay} onClose={close} />}
    </LogDialog>
  )
}
