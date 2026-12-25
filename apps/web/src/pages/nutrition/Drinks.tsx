import { useId, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { BasisContext } from '../../components/basis.js'
import { periodAxisLabels } from '../../charts/barAxis.js'
import { DailyBarChart } from '../../charts/DailyBarChart.js'
import type { NutritionPeriodData } from '../../data/periodTypes.js'
import type { StoredOverride } from '../../data/useAnnotations.js'
import { formatWeekdayDate } from '../../format.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { periodVerdictLine } from '../detail/periodText.js'
import { PanelRow } from '../period/PanelRow.js'
import { anyBarIn, chartCaption, intakeBars, SEPARATOR } from './nutritionText.js'

const HEIGHT = 210
const DRUNK = figureAs('hydration', 'milliliters')

export const hasDrinks = ({ drinks, drinksToday }: Pick<NutritionPeriodData, 'drinks' | 'drinksToday'>): boolean =>
  drinks !== null || drinksToday !== null

/** The panel of today's row, which is apart from the one of the chart. */
export interface TodayRow {
  isOpen: boolean
  onOpen: (localDate: string) => void
  onClose: () => void
  /** As PanelRow's. */
  dialogOpen: boolean
}

/**
 * Litres a day against the person's own usual, over a bar for every day or week. The verdict names
 * its window, since this card leads the page when only drinks are logged. Today counts in none of
 * that until it is over, so it has a row of its own underneath, as in the food log.
 */
export function Drinks({ data, overrides, span, onOpen, panel, today }: {
  data: NutritionPeriodData
  /** As NutritionHero's: the stored overrides of any metric, undefined until they are read. Stable. */
  overrides: readonly StoredOverride[] | undefined
  span: number
  /** Opens a day, or a week, by its first day. */
  onOpen: (from: string) => void
  /** The panel of the bar, or of today's row, that is open, or null. */
  panel: ReactNode
  today: TodayRow
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const verdictId = useId()
  const { drinks, drinksToday, period: { range, today: date }, method } = data
  const bars = useMemo(() => intakeBars(data, 'drinks', overrides, t), [data, overrides, t])
  const axis = useMemo(() => periodAxisLabels(bars.map((bar) => bar.from), range, language), [bars, range, language])
  const band = useMemo(() => {
    const usual = drinks?.figure.usual ?? null
    // To a tenth of a litre a usual can have no width, which would show nothing for the caption to name.
    return usual === null || usual.thin || usual.low === usual.high ? null : { low: usual.low, high: usual.high }
  }, [drinks])
  const label = t('nutrition.period.drinks.label')
  const todayRow = drinksToday !== null && (
    <PanelRow localDate={date} onOpen={today.onOpen} onClose={today.onClose} panel={today.isOpen ? panel : null} dialogOpen={today.dialogOpen}>
      <span className="night-row-date">{formatWeekdayDate(date, language)}</span>
      {drinksToday.milliliters !== null && (
        <span className="night-row-duration food-log-kcal">{formatFigureValue(DRUNK, drinksToday.milliliters, language, t)}</span>
      )}
      <span className="night-row-clock">{t(drinksToday.milliliters === null ? 'charts.absence.excluded' : 'nutrition.period.log.soFar')}</span>
    </PanelRow>
  )
  if (drinks === null) return todayRow === false ? null : <Card span={span} label={label}>{todayRow}</Card>

  const barPanel = today.isOpen ? null : panel
  const { figure, weeks } = drinks
  const weekly = weeks !== null
  const drawn = anyBarIn(bars)
  const caption = chartCaption({ striped: false, weekly, band: band !== null, lastYear: false }, method, t)
  return (
    <Card span={span} label={label}>
      {figure.value === null ? <p id={verdictId} className="workout-hero-line">{t('nutrition.period.drinks.allExcluded')}</p> : (
        <>
          <p className="drinks-value">
            <span className="dash-headline-sm">{formatFigureValue(figure, figure.value, language, t)}</span>{' '}
            <span className="figure-row-unit">{t('nutrition.period.aDay')}</span>
          </p>
          <p id={verdictId} className="detail-verdict">{periodVerdictLine(figure, language, t, { window: true }) ?? t('glance.usual.none')}</p>
        </>
      )}
      {(drawn || barPanel !== null) && (
        <div className="period-hero-strip drinks-chart">
          {drawn && (
            <>
              <BasisContext.Provider value={verdictId}>
                <DailyBarChart bars={bars} band={band} lastYear={null} axis={axis} height={HEIGHT} onOpen={onOpen} label={label}
                  format={(value) => formatFigureValue(figure, value, language, t)} />
              </BasisContext.Provider>
              <div className="period-hero-captions">
                {caption !== '' && <p className="dash-caption">{caption}</p>}
                <p className="dash-caption period-hero-hint">{t(weekly ? 'nutrition.period.hint.weekly' : 'nutrition.period.drinks.hint')}</p>
              </div>
            </>
          )}
          {barPanel !== null && <div className="period-hero-panel">{barPanel}</div>}
        </div>
      )}
      {figure.value !== null && (
        <p className="dash-caption">
          {[t('nutrition.period.drinks.days', { count: figure.days }), t('nutrition.period.drinks.caption')].join(SEPARATOR)}
        </p>
      )}
      {todayRow}
    </Card>
  )
}
