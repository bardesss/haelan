import { useMemo } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { FigureRow, FigureRows } from '../../components/FigureRow.js'
import type { FigureRowStrip } from '../../components/FigureRow.js'
import type { NutritionPeriodData, PeriodFigure } from '../../data/periodTypes.js'
import { formatFigureValue } from '../detail/figureText.js'
import { periodStripOf, thisPeriod } from '../detail/periodText.js'
import { rowVerdict, SEPARATOR } from './nutritionText.js'

const PARTS = ['protein', 'carbs', 'fat'] as const

export const hasMacros = ({ macros }: Pick<NutritionPeriodData, 'macros'>): boolean => macros !== null

/**
 * Protein, carbs and fat: their shares as one bar with a label for each, then a figure row each. The
 * rows are built here and not by PeriodFigureRows, which tones a figure outside its usual, and
 * nothing on this page takes a tone.
 */
export function Macros({ data }: { data: Pick<NutritionPeriodData, 'period' | 'macros' | 'calories' | 'method'> }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { macros, calories, period: { range }, method } = data
  // Memoised: a strip's fresh arrays would rebuild its chart on every render.
  const rows = useMemo(() => (macros === null ? [] : PARTS.map((part) => {
    const figure = macros[part]
    const label = t(`nutrition.period.macros.${part}`)
    return { part, figure, label, strip: stripOf(figure, label, language, (value) => formatFigureValue(figure, value, language, t)) }
  })), [macros, language, t])
  if (macros === null) return null

  const { shares, protein: { days } } = macros
  // Three measured zeros have no shares.
  const shared = PARTS.some((part) => shares[part] > 0)
  const banded = rows.some(({ strip }) => strip?.bands !== undefined)
  const weekly = macros.protein.weekly !== null
  const drawn = rows.some(({ strip }) => strip !== undefined)
  const stripCaption: string[] = []
  // Said without a band too: a strip can skip a week that has a bar above it.
  if (weekly && drawn) stripCaption.push(t('nutrition.period.macros.weekly', { min: method.weekStripMinDays }))
  if (weekly && banded) stripCaption.push(t('nutrition.period.macros.weeklyBand'))
  if (!weekly && banded) stripCaption.push(t('health.period.lines.daily', { period: thisPeriod(range, t) }))
  const template = (column: (share: number) => string) => ({ gridTemplateColumns: PARTS.map((part) => column(shares[part])).join(' ') })
  const caption = [
    shared ? t('nutrition.period.macros.caption') : null,
    calories !== null && days < calories.loggedDays ? t('nutrition.period.onDays', { days, count: calories.loggedDays }) : null,
  ].filter((said) => said !== null)

  return (
    <Card span={12} label={t('nutrition.period.macros.label')}>
      {shared && (
        <>
          <div className="macro-bar" aria-hidden="true" style={template((share) => `minmax(0, ${share}fr)`)}>
            {PARTS.map((part) => <span key={part} data-part={part} />)}
          </div>
          {/* A label starts under its own part, and moves over where the one before it needs the room. */}
          <ul className="macro-shares" style={template((share) => `minmax(max-content, ${share}fr)`)}>
            {rows.map(({ part, label }) => <li key={part}>{t('nutrition.period.macros.share', { label, share: shares[part] })}</li>)}
          </ul>
        </>
      )}
      {caption.length > 0 && <p className="dash-caption macro-caption">{caption.join(SEPARATOR)}</p>}
      <FigureRows max={3}>
        {rows.map(({ part, figure, label, strip }) => (
          <FigureRow key={part} label={label} value={`${formatFigureValue(figure, figure.value, language, t)} ${t('nutrition.period.aDay')}`}
            verdict={rowVerdict(figure, language, t)} judged={null} standing={null} band={figure.usual} mark={figure.value} strip={strip} />
        ))}
      </FigureRows>
      {stripCaption.length > 0 && <p className="dash-caption">{stripCaption.join(SEPARATOR)}</p>}
    </Card>
  )
}

/** The figure's points against their own usual, their dots plain whatever side of it they are on. */
function stripOf(figure: PeriodFigure, label: string, language: string, format: (value: number) => string): FigureRowStrip | undefined {
  const drawn = periodStripOf(figure, language)
  if (drawn === null) return undefined
  return {
    values: drawn.values, labels: drawn.labels, names: drawn.names, bands: drawn.bands, metric: figure.metric, unit: label,
    pointStandings: drawn.pointStandings, pointJudged: drawn.pointJudged, dotTones: false,
    formatValue: (value, absent) => (value === null ? absent : format(value)),
  }
}
