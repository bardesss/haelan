import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import type { NutritionPeriodData } from '../../data/periodTypes.js'
import { formatFigureValue } from '../detail/figureText.js'
import { rowVerdict } from './nutritionText.js'

export const hasMeals = ({ meals }: Pick<NutritionPeriodData, 'meals'>): boolean => meals !== null

/** What each meal comes to a day, its bar against the largest of them, and what the meals leave out. */
export function Meals({ data, span }: { data: Pick<NutritionPeriodData, 'meals' | 'calories'>, span: number }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { meals, calories } = data
  if (meals === null) return null
  // A meal thrown out on every day is unknown, not zero.
  const known = meals.meals.flatMap(({ meal, figure }) => (figure.value === null ? [] : [{ meal, figure, value: figure.value }]))
  const largest = Math.max(0, ...known.map(({ value }) => value))
  // One meal thrown out for a day rests on a day less than the others, which do have that day.
  const days = Math.max(0, ...meals.meals.map(({ figure }) => figure.days))
  const others = calories === null ? 0 : calories.loggedDays - days
  const unknown = meals.unknownKcal
  const spoken = known[0]?.figure

  return (
    <Card span={span} label={t('nutrition.period.meals.label')}>
      <div className="meal-rows">
        {known.map(({ meal, figure, value }) => (
          <div key={meal}>
            <div className="meal-head">
              <span className="meal-name">{t(`nutrition.period.meals.${meal}`)}</span>
              <span className="meal-value">{formatFigureValue(figure, value, language, t)} {t('nutrition.period.aDay')}</span>
            </div>
            <div className="figure-row-bar" aria-hidden="true">
              <span className="meal-bar-fill" style={{ width: `${largest === 0 ? 0 : (value / largest) * 100}%` }} />
            </div>
            <span className="figure-row-verdict">{rowVerdict(figure, language, t)}</span>
          </div>
        ))}
      </div>
      {unknown !== null && spoken !== undefined && (
        <p className="dash-caption">{t('nutrition.period.meals.unknown', { value: formatFigureValue(spoken, unknown, language, t) })}</p>
      )}
      {others > 0 && <p className="dash-caption">{t('nutrition.period.meals.fewerDays', { days, logged: calories?.loggedDays, count: others })}</p>}
    </Card>
  )
}
