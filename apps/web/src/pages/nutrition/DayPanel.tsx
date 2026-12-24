import { useEffect, useRef } from 'react'
import { parseDayMetricTarget } from '@haelan/core/target-key'
import { useTranslation } from '../../i18n/index.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { dashboardLink } from '../../controls/deepLink.js'
import type { FoodLogRow, NutritionDayData } from '../../data/periodTypes.js'
import type { StoredOverride } from '../../data/useAnnotations.js'
import { useNutritionDay } from '../../data/useNutritionDay.js'
import type { Translate } from '../../format.js'
import { formatLongDate } from '../dashboard/glanceText.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { PointPanel } from '../period/PointPanel.js'
import type { PointPanelAction } from '../period/PointPanel.js'
import type { DayCorrections } from './useDayCorrections.js'

/** The section a panel was opened from; the food log is the calories'. */
export type Intake = 'calories' | 'drinks'
const METRIC_OF = { calories: 'nutrition', drinks: 'hydration' } as const

const CALORIES = figureAs('nutrition', 'kcal')
const DRINKS = figureAs('hydration', 'milliliters')

/** The id of the override that excludes a day's drinks, or null. The day's read leaves them out without a word. */
function drinksExclusion(overrides: readonly StoredOverride[] | undefined, localDate: string): string | null {
  return overrides?.find((row) => {
    if (row.scope !== 'day_metric' || row.action !== 'exclude') return false
    try {
      const target = parseDayMetricTarget(row.targetKey)
      return target.metric === 'hydration' && target.localDate === localDate
    } catch {
      return false // Not a key this build can read, as in overridesByMetric.
    }
  })?.id ?? null
}

/**
 * One day's panel, the same from the calories, the drinks and the food log: what the day came to,
 * its foods by meal and its drinks, and putting the day right. The total and the state are the
 * period's row, so they show at once; the foods are read when it opens. Key it by the day.
 */
export function DayPanel({ localDate, row, of, source, overrides, corrections, onAnnotate, onClose }: {
  localDate: string
  /** The day in the period's log; undefined for a day with drinks alone. */
  row: FoodLogRow | undefined
  of: Intake
  source: string
  /** The person's overrides as they are stored. */
  overrides: readonly StoredOverride[] | undefined
  /** useDayCorrections, held by the page. */
  corrections: DayCorrections
  /** Closes the panel and opens the AnnotatePanel on this metric. */
  onAnnotate: (metric: 'nutrition' | 'hydration') => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const day = useNutritionDay(localDate, source)
  // Only its own panel closes once a day is back, not one opened while that was being saved.
  const shown = useRef(false)
  useEffect(() => {
    shown.current = true
    return () => { shown.current = false }
  }, [])
  const closeOwn = () => { if (shown.current) onClose() }

  const state = row?.state
  const overrideId = row?.overrideId ?? null
  const drinksOut = drinksExclusion(overrides, localDate)
  const ownDrinksOut = of === 'drinks' ? drinksOut : null
  const foodState = corrections.stateOf(localDate, overrideId)
  const drinksState = ownDrinksOut === null ? null : corrections.stateOf(localDate, ownDrinksOut)

  const press = (text: string, onPress: () => void): PointPanelAction =>
    ({ text: foodState === 'saving' ? t('annotate.saving') : text, onPress, busy: foodState === 'saving' || corrections.refreshing })
  const action = foodState === 'waiting' ? undefined
    : state === 'partly' ? press(t('nutrition.period.panel.complete'), () => corrections.complete(localDate))
      : overrideId === null ? undefined
        : state === 'confirmed' ? press(t('nutrition.period.panel.undo'), () => corrections.remove(localDate, overrideId))
          : state === 'excluded' ? press(t('period.panel.putBack'), () => corrections.remove(localDate, overrideId, closeOwn))
            : undefined

  const said = [foodState, drinksState]
  const subtitle = state === 'partly' || state === 'confirmed' || state === 'excluded' ? t(`nutrition.period.panel.${state}`) : null
  const kcal = row?.kcal ?? null
  const isExcluded = of === 'drinks' ? drinksOut !== null : state === 'excluded'

  return (
    <PointPanel title={formatLongDate(localDate, language)} subtitle={subtitle}
      rows={kcal === null ? [] : [{
        label: t('records.metric.nutrition'),
        // Rounded coarser than its foods, so they need not add up to it.
        value: t('nutrition.period.panel.about', { value: formatFigureValue(CALORIES, kcal, language, t) }),
        verdict: state === 'today' ? t('nutrition.period.log.soFar') : undefined,
      }]}
      open={{ to: dashboardLink(localDate), text: t('nutrition.period.panel.openDay') }}
      action={action}
      onAnnotate={isExcluded ? null : () => onAnnotate(METRIC_OF[of])}
      onPutBack={ownDrinksOut !== null && drinksState !== 'waiting' ? () => corrections.remove(localDate, ownDrinksOut, closeOwn) : undefined}
      putBackText={t('nutrition.period.panel.putDrinksBack')} busy={drinksState === 'saving' || corrections.refreshing}
      notice={said.includes('failed') ? { kind: 'error', text: t('annotate.saveFailed') }
        : said.includes('waiting') ? { kind: 'status', text: t('nutrition.period.panel.waiting') } : null}
      onClose={onClose}>
      {day.data !== undefined ? <Foods meals={day.data.meals} language={language} t={t} />
        : day.isError ? <ErrorState onRetry={() => void day.refetch()} error={day.error} />
          : <Loading />}
      {drinksOut !== null ? <Line meal name={t('nutrition.period.drinks.label')} amount={t('charts.absence.excluded')} />
        : day.data !== undefined && day.data.drinksMilliliters !== null && (
          <Line meal name={t('nutrition.period.drinks.label')} amount={formatFigureValue(DRINKS, day.data.drinksMilliliters, language, t)} />
        )}
    </PointPanel>
  )
}

function Foods({ meals, language, t }: { meals: NutritionDayData['meals'], language: string, t: Translate }) {
  if (meals.length === 0) return null
  const amountOf = (kcal: number | null) => (kcal === null ? null : formatFigureValue(CALORIES, kcal, language, t))
  return (
    // In the tab order, so the keyboard can scroll a long day.
    <div className="day-foods" role="group" aria-label={t('nutrition.period.panel.foods')} tabIndex={0}>
      {meals.map(({ meal, kcal, foods }) => (
        <div key={meal ?? 'none'}>
          <Line meal name={meal === null ? t('nutrition.period.panel.noMeal') : t(`nutrition.period.meals.${meal}`)} amount={amountOf(kcal)} />
          <ul>
            {foods.map((food, index) => (
              <li key={index}><Line name={food.name ?? t('nutrition.period.panel.unnamed')} amount={amountOf(food.kcal)} /></li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** A meal, a food or the drinks: its name, cut where it does not fit, and its amount where there is one. */
function Line({ name, amount, meal = false }: { name: string, amount: string | null, meal?: boolean }) {
  return (
    <p className={meal ? 'day-foods-line day-foods-meal' : 'day-foods-line'}>
      <span className="day-foods-name" title={name}>{name}</span>
      {amount !== null && <span className="day-foods-amount">{amount}</span>}
    </p>
  )
}
