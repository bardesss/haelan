import { useState } from 'react'
import { useTranslation } from '../i18n/index.js'
import { PageHeader } from '../components/PageHeader.js'
import { useLogbookOverview } from '../data/useLogbook.js'
import { AllDays } from './logbook/AllDays.js'
import { DayWindow } from './logbook/DayWindow.js'
import { LastWeeks } from './logbook/LastWeeks.js'
import { LogCard } from './logbook/LogCard.js'
import { headerLine } from './logbook/logbookText.js'

/**
 * Everything a person logged themselves: a form for any day, the last 4 weeks, and all days with a
 * search. No period to choose, so no ControlRow: it is always the last 4 weeks and all of it.
 *
 * The cards read for themselves, so one that fails leaves the others standing. The page holds the
 * day in the window, which either of the last two can open.
 */
export function Logbook() {
  const { t, i18n } = useTranslation()
  const { overview, today, named } = useLogbookOverview()
  const [openDay, setOpenDay] = useState<string | null>(null)

  return (
    <>
      <PageHeader title={t('logbook.title')} line={overview.data && headerLine(overview.data, i18n.language, t)} />
      <div className="grid">
        <LogCard today={today} named={named} days={overview.data?.days ?? null} />
        <LastWeeks read={overview} onOpenDay={setOpenDay} />
        <AllDays today={today} named={named} hasNothing={overview.data?.loggedDays === 0} openDay={openDay} onOpenDay={setOpenDay} />
      </div>
      {openDay !== null && <DayWindow day={openDay} today={today} named={named} onClose={() => setOpenDay(null)} />}
    </>
  )
}
