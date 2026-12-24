import { useId, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { BasisContext } from '../../components/basis.js'
import { periodAxisLabels } from '../../charts/barAxis.js'
import { DailyBarChart } from '../../charts/DailyBarChart.js'
import type { NutritionPeriodData } from '../../data/periodTypes.js'
import type { StoredOverride } from '../../data/useAnnotations.js'
import { formatNumber } from '../../format.js'
import { useIsPhone } from '../../ui/breakpoint.js'
import { formatFigureValue } from '../detail/figureText.js'
import { periodVerdictLine } from '../detail/periodText.js'
import { EmphasisedText } from '../period/EmphasisedText.js'
import { anyBarIn, chartCaption, heroLines, intakeBars, stateLine } from './nutritionText.js'
import type { NutritionState } from './nutritionText.js'

const HEIGHT = { wide: 260, phone: 210 } as const

/**
 * The Nutrition page's lead: calories eaten a day against the person's own usual, in WeightHero's
 * markup and without a tone, over a bar for every day or week. Where there is no figure a sentence
 * says why in its place. Nothing at all for a period with entries but no calories, unless a panel
 * opened from the chart is still open.
 */
export function NutritionHero({ data, state, overrides, comparing, onOpen, panel }: {
  data: NutritionPeriodData
  /** nutritionState's answer, which the page needs as well. */
  state: NutritionState
  /** The person's overrides as they are stored, of any metric; undefined until they are read. Stable, as the bars are made of them. */
  overrides: readonly StoredOverride[] | undefined
  /** Whether last year is compared. */
  comparing: boolean
  /** Opens a day, or a week, by its first day. */
  onOpen: (from: string) => void
  /** The panel of the bar that is open, or null. */
  panel: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const height = useIsPhone() ? HEIGHT.phone : HEIGHT.wide
  const leadId = useId()
  const { calories, period: { range }, method } = data
  const bars = useMemo(() => intakeBars(data, 'calories', overrides, t), [data, overrides, t])
  const axis = useMemo(() => periodAxisLabels(bars.map((bar) => bar.from), range, language), [bars, range, language])
  const band = useMemo(() => {
    const usual = calories?.figure.usual ?? null
    return usual === null || usual.thin ? null : { low: usual.low, high: usual.high }
  }, [calories])

  const instead = stateLine(state, data, language, t)
  if (calories === null && instead === null && panel === null) return null

  const figure = calories?.figure
  const verdict = figure === undefined ? null : periodVerdictLine(figure, language, t, { window: true })
  const lastYear = comparing && calories !== null && calories.lastYear.length > 0 ? calories.lastYear : null
  const anyBar = anyBarIn(bars)
  const drawn = figure !== undefined && (anyBar || lastYear !== null)
  const weekly = calories !== null && calories.weeks !== null
  const caption = chartCaption({
    striped: bars.some((bar) => bar.striped), weekly: weekly && anyBar, band: band !== null, lastYear: lastYear !== null,
  }, method, t)

  return (
    <Card span={12} label={t('nutrition.period.hero')}>
      <div className="dash-lead detail-hero">
        <div>
          {instead !== null && <p id={leadId} className="workout-hero-line">{instead}</p>}
          {instead === null && calories !== null && (
            <>
              <div className="dash-headline detail-hero-value">{formatFigureValue(calories.figure, calories.figure.value, language, t)}</div>
              {verdict !== null && <p id={leadId} className="detail-verdict">{verdict}</p>}
              {heroLines(calories, language, t).map((line, index) => (
                <p key={index} className="workout-hero-line"><EmphasisedText line={line} /></p>
              ))}
            </>
          )}
        </div>
      </div>
      {(drawn || panel !== null) && (
        <div className="period-hero-strip">
          {drawn && (
            <>
              <BasisContext.Provider value={leadId}>
                <DailyBarChart bars={bars} band={band} lastYear={lastYear} axis={axis} height={height} onOpen={onOpen}
                  label={t('records.metric.nutrition')} format={(value) => formatFigureValue(figure, value, language, t)}
                  formatAxis={(value) => formatNumber(value, 0, language, '')} />
              </BasisContext.Provider>
              <div className="period-hero-captions">
                {caption !== '' && <p className="dash-caption">{caption}</p>}
                {anyBar && <p className="dash-caption period-hero-hint">{t(`nutrition.period.hint.${weekly ? 'weekly' : 'daily'}`)}</p>}
              </div>
            </>
          )}
          {panel !== null && <div className="period-hero-panel">{panel}</div>}
        </div>
      )}
    </Card>
  )
}
