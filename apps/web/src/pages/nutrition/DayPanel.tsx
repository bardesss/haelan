import { useEffect, useRef, useState } from 'react'
import { sampleTarget, sessionTarget } from '@haelan/core/target-key'
import { useTranslation } from '../../i18n/index.js'
import type { AnnotateTarget } from '../../components/AnnotatePanel.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { dashboardLink } from '../../controls/deepLink.js'
import type { DrinkEntry, FoodEntry, FoodLogRow } from '../../data/periodTypes.js'
import { storedOn } from '../../data/useAnnotations.js'
import type { StoredOverride } from '../../data/useAnnotations.js'
import { useNutritionDay } from '../../data/useNutritionDay.js'
import { formatNumber, formatRecordedClock } from '../../format.js'
import type { Translate } from '../../format.js'
import { formatLongDate } from '../dashboard/glanceText.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { EntryLine, Line } from '../period/EntryLine.js'
import type { Entry } from '../period/EntryLine.js'
import { PointPanel } from '../period/PointPanel.js'
import type { PointPanelAction } from '../period/PointPanel.js'
import type { DayCorrections } from './useDayCorrections.js'

/** The section a panel was opened from; the food log is the calories'. */
export type Intake = 'calories' | 'drinks'

const CALORIES = figureAs('nutrition', 'kcal')
const DRINKS = figureAs('hydration', 'milliliters')

// Settings lists an entry by its reason, so that names the food, or the drink's time and amount.
const foodEntry = (food: FoodEntry, language: string, t: Translate): Entry => {
  const name = food.name ?? t('nutrition.period.panel.unnamed')
  return {
    target: food.id === null ? null : { scope: 'session', targetKey: sessionTarget(food.id) },
    name, reason: t('nutrition.period.panel.excludeReason', { name }), amount: kcalText(food.kcal, language, t), excludedBy: food.excludedBy,
  }
}
const drinkEntry = (drink: DrinkEntry, language: string, t: Translate): Entry => {
  const name = formatRecordedClock(drink.utcMs, drink.tzOffsetMinutes)
  const amount = formatNumber(drink.milliliters, 0, language, '')
  return {
    target: { scope: 'sample', targetKey: sampleTarget({ source: drink.sourceId, metric: 'hydration', utcMs: drink.utcMs }) },
    name, reason: t('nutrition.period.panel.excludeReason', { name: `${name}, ${amount} ml` }), amount: `${amount}\u00a0ml`, excludedBy: drink.excludedBy,
  }
}
const kcalText = (kcal: number | null, language: string, t: Translate) => (kcal === null ? null : formatFigureValue(CALORIES, kcal, language, t))

/**
 * One day's panel, from the calories, the drinks and the food log: what the day came to, its foods by
 * meal and its drinks (from the drinks, those alone), and putting right the day, or one food or drink
 * in its own line. The total and the state are the period's row, so they show at
 * once; the entries are read when it opens. Key it by the day.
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
  /** Closes the panel and opens the AnnotatePanel on this target. */
  onAnnotate: (target: AnnotateTarget) => void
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
  // The food or drink that is open, by its target key.
  const [openEntry, setOpenEntry] = useState<string | null>(null)
  const closeOwn = () => { if (shown.current) onClose() }

  const state = row?.state
  const food = storedOn(overrides, 'nutrition', localDate)
  // Every food excluded one by one: `overrideId` then stands for something else, and each is put back by itself.
  const isEmptied = state === 'excluded' && row?.entries === 0 && food?.action !== 'exclude'
  const overrideId = row?.overrideId ?? null
  // The day's read leaves excluded drinks out without a word, so that is read here.
  const drinks = storedOn(overrides, 'hydration', localDate)
  const drinksOut = drinks?.action === 'exclude' ? drinks.id : null
  const ownDrinksOut = of === 'drinks' ? drinksOut : null
  // Stored, but not in the period yet. A confirmation sent now would replace it, an exclusion's reason included.
  const said = corrections.stateOf(localDate, overrideId)
  // Not for a day without foods, which has no row to catch up, nor for one this page took away itself.
  const isBehind = row !== undefined && food !== undefined && food.id !== overrideId && corrections.stateOf(localDate, food.id) !== 'waiting'
  const isHeld = (said === null || said === 'changed') && !corrections.refreshing && isBehind
  const foodState = said === null && isHeld ? 'waiting' : said
  const drinksState = ownDrinksOut === null ? null : corrections.stateOf(localDate, ownDrinksOut)

  // What stands on a day of food is not known, and a correction sent now could replace it unseen.
  const isUnknown = overrides === undefined || corrections.overridesFailed
  const noExclude = of === 'calories' && isUnknown && !corrections.refreshing
  const target: AnnotateTarget = noExclude ? { scope: 'day', localDate }
    : of === 'drinks' ? { scope: 'day_metric', localDate, metric: 'hydration' }
      : { scope: 'day_metric', localDate, metric: 'nutrition', replaces: food?.id ?? null }

  const press = (text: string, onPress: () => void): PointPanelAction =>
    ({ text: foodState === 'saving' ? t('annotate.saving') : text, onPress, busy: foodState === 'saving' || corrections.refreshing })
  const action = foodState === 'waiting' || isHeld ? undefined
    : state === 'partly' ? (isUnknown ? undefined : press(t('nutrition.period.panel.complete'), () => corrections.complete(localDate)))
      : overrideId === null ? undefined
        : state === 'confirmed' ? press(t('nutrition.period.panel.undo'), () => corrections.remove(localDate, overrideId))
          : state === 'excluded' && !isEmptied ? press(t(ownDrinksOut === null ? 'period.panel.putBack' : 'nutrition.period.panel.putFoodBack'), () => corrections.remove(localDate, overrideId, closeOwn))
            : undefined

  const foodOut = (state === 'excluded' && !isEmptied) || food?.action === 'exclude'
  const isOut = of === 'drinks' ? drinksOut !== null : foodOut
  // What is excluded as a whole is only listed.
  const listed = (entries: Entry[], out: boolean) => (out ? entries.map((entry) => ({ ...entry, target: null })) : entries)
  const drinksAmount = drinksOut !== null || (day.data !== undefined && day.data.drinks.length > 0 && day.data.drinks.every((drink) => drink.excludedBy !== null))
    ? t('charts.absence.excluded')
    : day.data === undefined || day.data.drinksMilliliters === null ? null : formatFigureValue(DRINKS, day.data.drinksMilliliters, language, t)
  const drinksName = t('nutrition.period.drinks.label')
  const groups = day.data === undefined ? [] : [
    ...(of === 'drinks' ? [] : day.data.meals.map(({ meal, kcal, foods }) => ({
      name: meal === null ? t('nutrition.period.panel.noMeal') : t(`nutrition.period.meals.${meal}`), amount: kcalText(kcal, language, t),
      entries: listed(foods.map((one) => foodEntry(one, language, t)), foodOut),
    }))),
    ...(drinksAmount === null ? [] : [{
      name: drinksName, amount: drinksAmount, entries: listed(day.data.drinks.map((drink) => drinkEntry(drink, language, t)), isOut || drinksOut !== null),
    }]),
  ]
  const entries = groups.flatMap((group) => group.entries)
  const lineOf = (entry: Entry, index: number) => (
    <EntryLine key={entry.target?.targetKey ?? index} entry={entry} corrections={corrections} t={t}
      open={entry.target !== null && entry.target.targetKey === openEntry}
      onToggle={() => setOpenEntry((was) => (entry.target === null || was === entry.target.targetKey ? null : entry.target.targetKey))} />
  )
  const states = [foodState, drinksState, ...entries.map(({ target, excludedBy }) => (target === null ? null : corrections.stateOf(target.targetKey, excludedBy)))]
  const subtitle = state === 'partly' || state === 'confirmed' || state === 'excluded' ? t(`nutrition.period.panel.${state}`) : null
  const kcal = row?.kcal ?? null

  return (
    <PointPanel title={formatLongDate(localDate, language)} subtitle={subtitle}
      rows={kcal === null || of === 'drinks' ? [] : [{
        label: t('records.metric.nutrition'),
        // Rounded coarser than its foods, so they need not add up to it.
        value: t('nutrition.period.panel.about', { value: formatFigureValue(CALORIES, kcal, language, t) }),
        verdict: state === 'today' ? t('nutrition.period.log.soFar') : undefined,
      }]}
      open={{ to: dashboardLink(localDate), text: t('nutrition.period.panel.openDay') }}
      action={action}
      onAnnotate={isOut ? null : () => onAnnotate(target)}
      annotateText={t(noExclude ? 'recovery.period.panel.annotate' : 'nutrition.period.panel.annotate')}
      annotateHeld={foodState === 'saving' || corrections.refreshing}
      onPutBack={ownDrinksOut !== null && drinksState !== 'waiting' ? () => corrections.remove(localDate, ownDrinksOut, closeOwn) : undefined}
      putBackText={t('nutrition.period.panel.putDrinksBack')} busy={drinksState === 'saving'} putBackHeld={corrections.refreshing}
      notice={states.includes('failed') ? { kind: 'error', text: t('annotate.saveFailed') }
        : states.includes('changed') ? { kind: 'error', text: t('annotate.changedElsewhere') }
        : states.includes('waiting') ? { kind: 'status', text: t('nutrition.period.panel.waiting') } : null}
      onClose={onClose}>
      {entries.some(({ target, excludedBy }) => target !== null && excludedBy === null)
        && <p className="dash-caption day-foods-hint">{t('nutrition.period.panel.excludeHint')}</p>}
      {day.data !== undefined ? groups.length > 0 && (
        // In the tab order, so the keyboard can scroll a long day.
        <div className="day-foods" role="group" aria-label={t(of === 'drinks' ? 'nutrition.period.panel.drinks' : 'nutrition.period.panel.foods')} tabIndex={0}>
          {groups.map(({ name, amount, entries: lines }) => (
            <div key={name}>
              <Line heading name={name} amount={amount} />
              {lines.length > 0 && <ul>{lines.map(lineOf)}</ul>}
            </div>
          ))}
        </div>
      )
        : (
          <>
            {day.isError ? <ErrorState onRetry={() => void day.refetch()} error={day.error} /> : <Loading />}
            {drinksAmount !== null && <Line heading name={drinksName} amount={drinksAmount} />}
          </>
        )}
    </PointPanel>
  )
}
