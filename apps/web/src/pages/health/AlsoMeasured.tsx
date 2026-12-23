import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { FigureRow, FigureRows } from '../../components/FigureRow.js'
import type { OtherReading } from '../../data/periodTypes.js'
import { formatWeekdayDate } from '../../format.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'
import { useHealthLabel } from './labels.js'

/**
 * "Also measured": the readings with no usual to be judged by, blood glucose and body temperature,
 * each by its latest reading, that reading's date and how many days have one. No verdict, no band
 * and no strip. Nothing at all without a reading.
 */
export function AlsoMeasured({ other }: { other: readonly OtherReading[] }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const labelOf = useHealthLabel()
  if (other.length === 0) return null
  return (
    <Card span={12} label={t('health.period.other')}>
      <div className="health-rows">
        <FigureRows>
          {other.map(({ metric, unit, precision, latest, days }) => (
            <FigureRow key={metric} label={labelOf(metric)}
              value={formatFigureValue(figureAs(metric, unit, precision), latest.value, language, t)}
              verdict={null} judged={null} band={null} mark={null}
              note={`${formatWeekdayDate(latest.localDate, language)} · ${t('health.period.otherDays', { count: days })}`} />
          ))}
        </FigureRows>
      </div>
    </Card>
  )
}
