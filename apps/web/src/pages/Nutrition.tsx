import { useCallback, useState } from 'react'
import { useTranslation } from '../i18n/index.js'
import { AnnotatePanel } from '../components/AnnotatePanel.js'
import type { AnnotateTarget } from '../components/AnnotatePanel.js'
import { EmptyState } from '../components/EmptyState.js'
import { dashboardLink } from '../controls/deepLink.js'
import { useAnnotations } from '../data/useAnnotations.js'
import { everLoggedIntake, useDataTypes } from '../data/useDataTypes.js'
import type { NutritionPeriodData } from '../data/periodTypes.js'
import type { MetricGroup } from '../data/useMetricGroups.js'
import { useNutritionPeriod } from '../data/usePeriodRead.js'
import { DayPanel } from './nutrition/DayPanel.js'
import { Drinks, hasDrinks } from './nutrition/Drinks.js'
import { FoodLog, hasFoodLog } from './nutrition/FoodLog.js'
import { HowNutritionWorks } from './nutrition/HowNutritionWorks.js'
import { Macros } from './nutrition/Macros.js'
import { hasMeals, Meals } from './nutrition/Meals.js'
import { hasNutrients, MoreNutrients, NUTRIENTS_VISIBLE } from './nutrition/MoreNutrients.js'
import { NutritionHero } from './nutrition/NutritionHero.js'
import { WeekPanel } from './nutrition/WeekPanel.js'
import { nutritionState } from './nutrition/nutritionText.js'
import { useDayCorrections } from './nutrition/useDayCorrections.js'
import { useFocusReturn } from './nutrition/useFocusReturn.js'
import { LIST_VISIBLE } from './period/ExpandableList.js'
import { usePeriodShell, usePeriodSource } from './period/usePeriodPage.js'

const EXPORT_METRICS = ['nutrition', 'protein', 'carbohydrates', 'total_fat', 'hydration']
// Last year comes with the period read, judged as this year is, so the shell reads nothing for it and needs no dates.
const LAST_YEAR_GROUPS: readonly MetricGroup[] = []
const noDates = (): string[] => []

/** Where a panel was opened: at a bar, or at a row, which keeps the focus itself (PanelRow). */
type OpenedAt = 'hero' | 'drinks' | 'log' | 'today'
const isRow = (at: OpenedAt): boolean => at === 'log' || at === 'today'
/** A day or a week by its first day, and where it was pressed. */
interface Opened { from: string, at: OpenedAt }
const sectionOf = (at: OpenedAt) => (at === 'drinks' || at === 'today' ? 'drinks' : 'calories')
/** By the range, as a bar is a week there even when a new read no longer has it. */
const opensWeek = ({ period: { range } }: NutritionPeriodData, at: OpenedAt) => !isRow(at) && (range === '3months' || range === 'year')
const weekOf = (data: NutritionPeriodData, { from, at }: Opened) => data[sectionOf(at)]?.weeks?.find((week) => week.from === from)

/**
 * The columns of the half-width cards, in their order: in twos, and the whole row for one left
 * alone. An opened list has a row of its own, so the cards before and after it pair among themselves.
 */
function spansOf(cards: readonly { shown: boolean, opened?: boolean }[]): number[] {
  const spans = cards.map(() => 12)
  let waiting: number | null = null
  cards.forEach(({ shown, opened = false }, index) => {
    if (!shown) return
    if (opened) waiting = null
    else if (waiting === null) waiting = index
    else {
      spans[waiting] = 6
      spans[index] = 6
      waiting = null
    }
  })
  return spans
}

/**
 * The Nutrition overview: how much this person eats a day against their own usual, what it is made
 * of, the meals, the drinks, the days themselves, and how it works. One read (/nutrition/period) the
 * server has judged and rounded; the foods of a day are read when its panel opens. It calls nothing
 * good or bad, so nothing on it takes a tone (PATTERNS.md's "Overview pages").
 */
export function Nutrition() {
  const { t } = useTranslation()
  const page = usePeriodSource(dashboardLink)
  const { controls, source } = page
  const query = useNutritionPeriod({ range: controls.tab, anchor: controls.anchor, source })
  // Last year is a line over the calories, so without them there is nothing to compare. While a period
  // loads the last one's answer stands, or the button would blink at every step.
  const [comparable, setComparable] = useState(true)
  if (query.data !== undefined && (query.data.calories !== null) !== comparable) setComparable(!comparable)
  const { range, periodKey, header, alone, gate, expanded, toggle } = usePeriodShell({
    title: t('nutrition.title'), page, query, exportMetrics: EXPORT_METRICS, lastYearGroups: LAST_YEAR_GROUPS, heroDatesOf: noDates,
    comparable,
  })
  // The shell holds one list's expansion, the food log's; the nutrients' is kept the same way.
  const [nutrientsFor, setNutrientsFor] = useState<string | null>(null)
  const nutrientsExpanded = nutrientsFor === periodKey
  const toggleNutrients = useCallback(() => setNutrientsFor((was) => (was === periodKey ? null : periodKey)), [periodKey])
  const [annotateTarget, setAnnotateTarget] = useState<AnnotateTarget | null>(null)
  const overrides = useAnnotations(range).overrides.data?.items
  const stored = everLoggedIntake(useDataTypes().answer) ?? undefined
  const corrections = useDayCorrections()

  // The one open day or week, by its first day, and where it was pressed. A new period closes it for good.
  const [opened, setOpened] = useState<{ period: string } & Opened | null>(null)
  if (opened !== null && opened.period !== periodKey) setOpened(null)
  const open = opened?.period === periodKey ? opened : null
  // So does a new read without the week, or a later one that has it would open it again by itself.
  if (open !== null && query.data !== undefined && opensWeek(query.data, open.at) && weekOf(query.data, open) === undefined) setOpened(null)
  const { forgetFailures, refreshing } = corrections
  const rememberOpener = useFocusReturn(open !== null && !isRow(open.at), refreshing || annotateTarget !== null)
  const openAt = useCallback((from: string, at: OpenedAt) => {
    forgetFailures()
    rememberOpener()
    setOpened({ period: periodKey, from, at })
  }, [periodKey, forgetFailures, rememberOpener])
  const openFromHero = useCallback((from: string) => openAt(from, 'hero'), [openAt])
  const openFromDrinks = useCallback((from: string) => openAt(from, 'drinks'), [openAt])
  const openFromLog = useCallback((from: string) => openAt(from, 'log'), [openAt])
  const openToday = useCallback((from: string) => openAt(from, 'today'), [openAt])
  const close = useCallback(() => setOpened(null), [])

  const { data } = query
  if (gate !== null || data === undefined) return gate
  const state = nutritionState(data, stored)
  if (state === 'empty') return alone(<EmptyState title={t('nutrition.empty.title')} detail={t('nutrition.empty.detail')} />)

  const panelOf = ({ from, at }: NonNullable<typeof open>) => {
    const of = sectionOf(at)
    if (opensWeek(data, at)) {
      const week = weekOf(data, { from, at })
      const section = data[of]
      return section === null || week === undefined ? null : (
        <WeekPanel key={from} week={week} figure={section.figure} of={of} controls={{ source, compareYear: controls.compareYear }} onClose={close} />
      )
    }
    return (
      <DayPanel key={from} localDate={from} row={data.log.find((row) => row.localDate === from)} of={of} source={source}
        overrides={overrides} corrections={corrections} onClose={close}
        onAnnotate={(target) => { close(); setAnnotateTarget(target) }} />
    )
  }
  const panel = open === null ? null : panelOf(open)
  const [meals, drinks, nutrients, log] = spansOf([
    { shown: hasMeals(data) }, { shown: hasDrinks(data) },
    { shown: hasNutrients(data), opened: nutrientsExpanded && data.nutrients.length > NUTRIENTS_VISIBLE },
    { shown: hasFoodLog(data), opened: expanded && data.log.length > LIST_VISIBLE },
  ]) as [number, number, number, number]

  return (
    <div className="detail-page">
      {header}
      <div className="grid">
        <NutritionHero data={data} state={state} overrides={overrides} comparing={controls.compareYear === true}
          onOpen={openFromHero} panel={open?.at === 'hero' ? panel : null} />
        <Macros data={data} />
        <Meals data={data} span={meals} />
        <Drinks data={data} overrides={overrides} span={drinks} onOpen={openFromDrinks}
          panel={open?.at === 'drinks' || open?.at === 'today' ? panel : null}
          today={{ isOpen: open?.at === 'today', onOpen: openToday, onClose: close, dialogOpen: annotateTarget !== null }} />
        <MoreNutrients nutrients={data.nutrients} loggedDays={data.calories?.loggedDays ?? null} span={nutrients}
          expanded={nutrientsExpanded} onToggle={toggleNutrients} />
        <FoodLog log={data.log} range={data.period.range} span={log} expanded={expanded} onToggle={toggle}
          openDate={open?.at === 'log' ? open.from : null} onOpen={openFromLog} onClose={close} panel={panel}
          dialogOpen={annotateTarget !== null} />
        <HowNutritionWorks method={data.method} />
      </div>
      {annotateTarget && <AnnotatePanel target={annotateTarget} onClose={() => setAnnotateTarget(null)} />}
    </div>
  )
}
