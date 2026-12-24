import { useCallback } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { FoodLogRow, NutritionPeriodData, PeriodRange } from '../../data/periodTypes.js'
import { formatWeekdayDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { monthName } from '../detail/periodText.js'
import { ExpandableList } from '../period/ExpandableList.js'
import { PanelRow } from '../period/PanelRow.js'

const KCAL = figureAs('nutrition', 'kcal')

const keyOf = (row: FoodLogRow) => row.localDate
const monthOf = (row: FoodLogRow) => row.localDate.slice(0, 7)

export const hasFoodLog = ({ log }: Pick<NutritionPeriodData, 'log'>): boolean => log.length > 0

/** Beside the calories: how much was logged, or why the day counts in no average. */
function stateWords({ state, entries }: FoodLogRow, t: Translate): string {
  if (state === 'excluded') return t('charts.absence.excluded')
  if (state === 'partly') return t('nutrition.period.log.partly')
  if (state === 'today') return t('nutrition.period.log.soFar')
  return t('nutrition.period.log.entries', { count: entries })
}

/**
 * The period's days with food, newest first as the server sends them, by month on 3 months and Year.
 * A row opens the panel a bar opens, right after itself, as on Weight's list.
 */
export function FoodLog({ log, range, span, expanded, onToggle, openDate, onOpen, onClose, panel, dialogOpen }: {
  log: FoodLogRow[]
  range: PeriodRange
  span: number
  expanded: boolean
  onToggle: () => void
  /** The day whose panel is open at its row, or null. */
  openDate: string | null
  onOpen: (localDate: string) => void
  onClose: () => void
  /** That day's panel. */
  panel: ReactNode
  /** As PanelRow's. */
  dialogOpen?: boolean
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const monthLabel = useCallback((month: string) => monthName(month, language), [language])
  const showAll = useCallback((count: number) => t('nutrition.period.log.showAll', { count }), [t])
  if (log.length === 0) return null
  const grouped = range === '3months' || range === 'year'
  return (
    <Card span={span} label={t('nutrition.period.log.label')}>
      <p className="dash-caption night-list-caption">{t('nutrition.period.log.caption')}</p>
      <ExpandableList items={log} keyOf={keyOf} expanded={expanded} onToggle={onToggle} showAll={showAll}
        render={(row) => (
          <PanelRow localDate={row.localDate} onOpen={onOpen} onClose={onClose}
            panel={row.localDate === openDate ? panel : null} dialogOpen={dialogOpen}>
            <span className="night-row-date">{formatWeekdayDate(row.localDate, language)}</span>
            {row.kcal !== null && <span className="night-row-duration food-log-kcal">{formatFigureValue(KCAL, row.kcal, language, t)}</span>}
            <span className="night-row-clock">{stateWords(row, t)}</span>
          </PanelRow>
        )}
        groupOf={grouped ? monthOf : undefined} groupLabel={grouped ? monthLabel : undefined} groupCollapsed={grouped} />
    </Card>
  )
}
