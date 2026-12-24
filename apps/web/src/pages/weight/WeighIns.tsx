import { useCallback } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { PeriodRange, WeightReading } from '../../data/periodTypes.js'
import { formatWeekdayDate, kg } from '../../format.js'
import { monthName } from '../detail/periodText.js'
import { ExpandableList } from '../period/ExpandableList.js'
import { PanelRow } from '../period/PanelRow.js'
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
export function WeighIns({ weighIns, range, span, expanded, onToggle, openDate, onOpen, onClose, panel, dialogOpen }: {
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
  /** As PanelRow's. */
  dialogOpen?: boolean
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
          <PanelRow localDate={reading.localDate} onOpen={onOpen} onClose={onClose}
            panel={reading.localDate === openDate ? panel : null} dialogOpen={dialogOpen}>
            <WeighInCells reading={reading} />
          </PanelRow>
        )}
        groupOf={grouped ? monthOf : undefined} groupLabel={grouped ? monthLabel : undefined} groupCollapsed={grouped} />
    </Card>
  )
}

function WeighInCells({ reading: { localDate, weight, bodyFat, excludedBy } }: { reading: WeightReading }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  return (
    <>
      <span className="night-row-date">{formatWeekdayDate(localDate, language)}</span>
      {excludedBy !== null
        ? <span className="night-row-clock">{t('charts.absence.excluded')}</span>
        : weight !== null && <span className="night-row-duration">{kg(weight, language)}</span>}
      {bodyFat !== null && (
        <span className="night-row-clock">{t('weight.period.weighIns.fat', { value: bodyValue('percent', bodyFat, language, t) })}</span>
      )}
    </>
  )
}
