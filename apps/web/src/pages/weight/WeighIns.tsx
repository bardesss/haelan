import { useCallback, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { PeriodRange, WeightReading } from '../../data/periodTypes.js'
import { formatWeekdayDate, kg } from '../../format.js'
import { monthName } from '../detail/periodText.js'
import { ExpandableList } from '../period/ExpandableList.js'
import { bodyValue } from './weightText.js'

const keyOf = (reading: WeightReading) => reading.localDate
const monthOf = (reading: WeightReading) => reading.localDate.slice(0, 7)

/** The days with a weigh-in, an excluded one too, or it could not be put back; a day with only body fat is none. */
export const weighInsOf = (readings: WeightReading[]): WeightReading[] =>
  readings.filter((reading) => reading.weight !== null || reading.excludedBy !== null)

/**
 * The period's weigh-ins, newest first as the server sends them, by month on 3 months and Year. A row
 * opens the panel a circle opens, right after itself, so the keyboard reaches both.
 */
export function WeighIns({ weighIns, range, span, expanded, onToggle, openDate, onOpen, onClose, panel }: {
  /** From weighInsOf. */
  weighIns: WeightReading[]
  range: PeriodRange
  span: number
  expanded: boolean
  onToggle: () => void
  /** The day whose panel is open at its row, or null. */
  openDate: string | null
  onOpen: (localDate: string) => void
  onClose: () => void
  /** That day's PointPanel. */
  panel: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const monthLabel = useCallback((month: string) => monthName(month, language), [language])
  const showAll = useCallback((count: number) => t('weight.period.weighIns.showAll', { count }), [t])
  if (weighIns.length === 0) return null
  const grouped = range === '3months' || range === 'year'
  return (
    <Card span={span} label={t('weight.period.weighIns.label')}>
      <p className="dash-caption night-list-caption">{t('weight.period.weighIns.caption')}</p>
      <ExpandableList items={weighIns} keyOf={keyOf} expanded={expanded} onToggle={onToggle} showAll={showAll}
        render={(reading) => (
          <WeighInRow reading={reading} onOpen={onOpen} onClose={onClose} panel={reading.localDate === openDate ? panel : null} />
        )}
        groupOf={grouped ? monthOf : undefined} groupLabel={grouped ? monthLabel : undefined} groupCollapsed={grouped} />
    </Card>
  )
}

function WeighInRow({ reading, onOpen, onClose, panel }: {
  reading: WeightReading
  onOpen: (localDate: string) => void
  onClose: () => void
  panel: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { localDate, weight, bodyFat, excludedBy } = reading
  const row = useRef<HTMLButtonElement>(null)
  const open = panel !== null
  const wasOpen = useRef(false)
  // The panel closes on any press outside it, this row's included, so the click that ends such a
  // press must not open it again. A press without a click, or a key after one, leaves nothing behind.
  const pressClosed = useRef(false)
  const forgetPress = () => { pressClosed.current = false }
  const onPointerDown = () => {
    pressClosed.current = open
    // Let go beside the row, the press makes no click, and no click may be left waiting for it.
    if (open) {
      document.addEventListener('pointerup', (event) => {
        if (!(event.target instanceof Node && row.current?.contains(event.target))) forgetPress()
      }, { once: true, capture: true })
    }
  }
  const onClick = () => {
    if (open || pressClosed.current) onClose()
    else onOpen(localDate)
    forgetPress()
  }
  // A panel closed from inside takes the focus with it; it goes back to the row that opened it.
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) row.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open])
  return (
    <div className="weigh-in">
      <button ref={row} type="button" className="night-row-link weigh-in-row" aria-haspopup="dialog" aria-expanded={open}
        onPointerDown={onPointerDown} onPointerCancel={forgetPress} onKeyDown={forgetPress} onClick={onClick}>
        <span className="night-row-date">{formatWeekdayDate(localDate, language)}</span>
        {excludedBy !== null
          ? <span className="night-row-clock">{t('charts.absence.excluded')}</span>
          : weight !== null && <span className="night-row-duration">{kg(weight, language)}</span>}
        {bodyFat !== null && (
          <span className="night-row-clock">{t('weight.period.weighIns.fat', { value: bodyValue('percent', bodyFat, language, t) })}</span>
        )}
      </button>
      {open && <div className="period-hero-panel">{panel}</div>}
    </div>
  )
}
