import { useTranslation } from '../../i18n/index.js'
import { deepLink } from '../../controls/deepLink.js'
import type { PeriodFigure, WeekBar } from '../../data/periodTypes.js'
import { formatLocalDateRange } from '../../format.js'
import { formatFigureValue } from '../detail/figureText.js'
import { PointPanel } from '../period/PointPanel.js'
import type { Intake } from './DayPanel.js'

/** A week's panel, from its bar on 3 months and Year: its average, the days that rests on, and the way to that week. */
export function WeekPanel({ week, figure, of, controls, onClose }: {
  week: WeekBar
  /** The section's figure, for its unit. */
  figure: PeriodFigure
  of: Intake
  controls: { source: string, compareYear?: boolean }
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const food = of === 'calories'
  return (
    <PointPanel title={formatLocalDateRange(week.from, week.to, language)}
      subtitle={food ? t('nutrition.period.average', { days: t('nutrition.period.loggedDays', { count: week.days }) })
        : t('nutrition.period.panel.drinkDays', { count: week.days })}
      rows={[{ label: t(food ? 'nutrition.period.hero' : 'nutrition.period.panel.drinksADay'), value: formatFigureValue(figure, week.value, language, t) }]}
      open={{ to: deepLink('/nutrition', { ...controls, tab: 'week', anchor: week.from }), text: t('nutrition.period.panel.openWeek') }}
      onAnnotate={null} onClose={onClose} />
  )
}
