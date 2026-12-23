import { useMemo } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { FigureRow, FigureRows } from '../../components/FigureRow.js'
import type { FigureRowStrip } from '../../components/FigureRow.js'
import { datesBetween } from '../../data/pageShell.js'
import type { BodyFigure, BodyMetric, LinePoint, PeriodHeader, PeriodRange } from '../../data/periodTypes.js'
import { asOfWords, bodyValue, changeWords } from './weightText.js'

/** Each day's value from `points`, null on a day without one. */
function onDates(points: LinePoint[], dates: string[], key: 'reading' | 'line'): (number | null)[] {
  const byDate = new Map(points.map((point) => [point.localDate, point[key]]))
  return dates.map((date) => byDate.get(date) ?? null)
}

/**
 * What the weight is made of, a row a part: its smoothed value, a strip (the readings and their line,
 * on a long range the line alone) and its direction in words, with no usual and no tone. Nothing
 * without a part. The caller keeps `parts`, `period` and `labelOf` stable, since the strips are
 * memoised on them.
 */
export function MadeOf({ parts, range, period, labelOf }: {
  parts: BodyFigure[]
  range: PeriodRange
  period: PeriodHeader
  labelOf: (metric: BodyMetric) => string
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { from, to } = period
  const strips = useMemo(() => {
    const dates = datesBetween(from, to)
    return parts.map((part): FigureRowStrip => {
      // Two rows are called "Body fat", so a strip's name says the unit its row shows.
      const name = t(`weight.period.madeOf.${part.unit === 'percent' ? 'percent' : 'kilograms'}`, { label: labelOf(part.metric) })
      const line = onDates(part.points, dates, 'line')
      const breaks = part.points.filter((point) => point.restart).map((point) => dates.indexOf(point.localDate))
      return {
        labels: dates, metric: part.metric, label: name, episodic: true, breaks,
        formatValue: (value, absent) => (value === null ? absent : bodyValue(part.unit, value, language, t)),
        ...(range === 'week' || range === 'month'
          ? { values: onDates(part.points, dates, 'reading'), trend: line, straightTrend: true, unit: name }
          : { values: line, dots: false, unit: t('weight.period.madeOf.smoothed', { name }) }),
      }
    })
  }, [parts, range, from, to, labelOf, language, t])
  if (parts.length === 0) return null
  const has = (metric: BodyMetric) => parts.some((part) => part.metric === metric)

  return (
    <Card span={12} label={t('weight.period.madeOf.label')}>
      <FigureRows max={5}>
        {parts.map((part, index) => (
          <FigureRow key={part.metric} label={labelOf(part.metric)} value={bodyValue(part.unit, part.value, language, t)}
            verdict={changeWords(part, period, language, t)} judged={null} standing={null} band={null} mark={null} strip={strips[index]}
            note={asOfWords(part, period, language, t) ?? undefined} />
        ))}
      </FigureRows>
      <p className="dash-caption">
        {t('weight.period.madeOf.caption')}
        {has('lean_mass') && has('fat_mass') && ` ${t('weight.period.madeOf.leanCaption')}`}
        {has('rest_mass') && ` ${t('weight.period.madeOf.restCaption')}`}
      </p>
    </Card>
  )
}
