import { useCallback, useMemo } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { NutritionPeriodData } from '../../data/periodTypes.js'
import { formatFigureValue } from '../detail/figureText.js'
import { ExpandableList } from '../period/ExpandableList.js'
import { FIRST_NUTRIENTS, nutrientLabel } from './labels.js'
import { rowVerdict, SEPARATOR } from './nutritionText.js'

type Nutrient = NutritionPeriodData['nutrients'][number]

/** How many the card shows before "Show all"; the page sizes the card by it, as by LIST_VISIBLE. */
export const NUTRIENTS_VISIBLE = 5

export const hasNutrients = ({ nutrients }: Pick<NutritionPeriodData, 'nutrients'>): boolean => nutrients.length > 0

const keyOf = ({ key }: Nutrient) => key

/** The other nutrients the food app sent, a line each: the amount a day, its verdict, and the days it rests on where those are few. */
export function MoreNutrients({ nutrients, loggedDays, span, expanded, onToggle }: {
  nutrients: Nutrient[]
  /** The days the hero's average rests on, null without calories. */
  loggedDays: number | null
  span: number
  expanded: boolean
  onToggle: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const sorted = useMemo(() => [
    ...nutrients.filter(({ key }) => FIRST_NUTRIENTS.has(key)),
    ...nutrients.filter(({ key }) => !FIRST_NUTRIENTS.has(key))
      .sort((a, b) => nutrientLabel(a.key, t).localeCompare(nutrientLabel(b.key, t), language)),
  ], [nutrients, language, t])
  const showAll = useCallback((count: number) => t('nutrition.period.nutrients.showAll', { count }), [t])
  if (nutrients.length === 0) return null
  // `ofDays` counts days without calories too, which the hero's days leave out, so beside another number it goes unsaid.
  const onDays = (days: number, ofDays: number) => (loggedDays === null || loggedDays === ofDays
    ? t('nutrition.period.onDays', { days, count: ofDays }) : t('nutrition.period.onDaysAlone', { count: days }))
  return (
    <Card span={span} label={t('nutrition.period.nutrients.label')}>
      <p className="dash-caption night-list-caption">{[t('nutrition.period.aDay'), t('nutrition.period.nutrients.caption')].join(SEPARATOR)}</p>
      <ExpandableList items={sorted} keyOf={keyOf} visible={NUTRIENTS_VISIBLE} expanded={expanded} onToggle={onToggle} showAll={showAll}
        render={({ key, figure, days, ofDays }) => (
          <div className="nutrient-row">
            <span className="nutrient-name">{nutrientLabel(key, t)}</span>
            <span className="nutrient-value">{formatFigureValue(figure, figure.value, language, t)}</span>
            <span className="nutrient-verdict">
              {rowVerdict(figure, language, t)}
              {days * 2 < ofDays && `${SEPARATOR}${onDays(days, ofDays)}`}
            </span>
          </div>
        )} />
    </Card>
  )
}
