import { useCallback, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { FoodLogRow, NutritionPeriodData, PeriodRange } from '../../data/periodTypes.js'
import { formatWeekdayDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { monthName } from '../detail/periodText.js'
import { ExpandableList } from '../period/ExpandableList.js'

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
export function FoodLog({ log, range, span, expanded, onToggle, openDate, onOpen, onClose, panel }: {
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
        render={(row) => <LogRow row={row} onOpen={onOpen} onClose={onClose} panel={row.localDate === openDate ? panel : null} />}
        groupOf={grouped ? monthOf : undefined} groupLabel={grouped ? monthLabel : undefined} groupCollapsed={grouped} />
    </Card>
  )
}

// WeighInRow's way of opening, with a day's food in it.
function LogRow({ row, onOpen, onClose, panel }: {
  row: FoodLogRow
  onOpen: (localDate: string) => void
  onClose: () => void
  panel: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const button = useRef<HTMLButtonElement>(null)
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
        if (!(event.target instanceof Node && button.current?.contains(event.target))) forgetPress()
      }, { once: true, capture: true })
    }
  }
  const onClick = () => {
    if (open || pressClosed.current) onClose()
    else onOpen(row.localDate)
    forgetPress()
  }
  // A panel closed from inside takes the focus with it; it goes back to the row that opened it.
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) button.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open])
  return (
    <div className="weigh-in">
      <button ref={button} type="button" className="night-row-link weigh-in-row" aria-haspopup="dialog" aria-expanded={open}
        onPointerDown={onPointerDown} onPointerCancel={forgetPress} onKeyDown={forgetPress} onClick={onClick}>
        <span className="night-row-date">{formatWeekdayDate(row.localDate, language)}</span>
        {row.kcal !== null && <span className="night-row-duration food-log-kcal">{formatFigureValue(KCAL, row.kcal, language, t)}</span>}
        <span className="night-row-clock">{stateWords(row, t)}</span>
      </button>
      {open && <div className="period-hero-panel">{panel}</div>}
    </div>
  )
}
