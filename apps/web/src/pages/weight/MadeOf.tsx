import { useMemo } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { FigureRow, FigureRows } from '../../components/FigureRow.js'
import type { FigureRowStrip } from '../../components/FigureRow.js'
import { datesBetween } from '../../data/pageShell.js'
import type { BodyFigure, BodyMetric, LinePoint, PeriodHeader, PeriodRange } from '../../data/periodTypes.js'
import { bodyValue, changeWords } from './weightText.js'

/**
 * The points from the last restart on, which the printed change is measured over. A strip joins every
 * point it is given, and nothing joins the two sides of a gap.
 */
function lastStretch(points: LinePoint[]): LinePoint[] {
  return points.slice(Math.max(0, points.map((point) => point.restart).lastIndexOf(true)))
}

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
      const line = onDates(lastStretch(part.points), dates, 'line')
      return {
        labels: dates, metric: part.metric, label: name, episodic: true,
        formatValue: (value, absent) => (value === null ? absent : bodyValue(part.unit, value, language, t)),
        ...(range === 'week' || range === 'month'
          ? { values: onDates(part.points, dates, 'reading'), trend: line, unit: name }
          : { values: line, dots: false, unit: t('weight.period.madeOf.smoothed', { name }) }),
      }
    })
  }, [parts, range, from, to, labelOf, language, t])
  if (parts.length === 0) return null

  return (
    <Card span={12} label={t('weight.period.madeOf.label')}>
      <FigureRows max={5}>
        {parts.map((part, index) => (
          <FigureRow key={part.metric} label={labelOf(part.metric)} value={bodyValue(part.unit, part.value, language, t)}
            verdict={changeWords(part, period, language, t)} judged={null} standing={null} band={null} mark={null} strip={strips[index]} />
        ))}
      </FigureRows>
      <p className="dash-caption">{t('weight.period.madeOf.caption')}</p>
    </Card>
  )
}
