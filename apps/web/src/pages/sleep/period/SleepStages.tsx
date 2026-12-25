import { useId, useMemo } from 'react'
import { useTranslation } from '../../../i18n/index.js'
import { Card } from '../../../components/Card.js'
import { BasisContext } from '../../../components/basis.js'
import { StackedDailyBars } from '../../../charts/StackedDailyBars.js'
import type { BandSeries } from '../../../charts/StackedDailyBars.js'
import { periodAxisLabels } from '../../../charts/barAxis.js'
import { weekNames } from '../../../charts/pointName.js'
import type { ChartTokens } from '../../../charts/tokens.js'
import { formatDuration, formatNumber, hourUnit } from '../../../format.js'
import type { PeriodFigure, PeriodRange, SleepPeriodData } from '../../../data/periodTypes.js'
import { thisPeriod } from '../../detail/periodText.js'

type Stage = 'deep' | 'light' | 'rem' | 'awake'
const STAGES: readonly { stage: Stage, token: keyof ChartTokens }[] = [
  { stage: 'deep', token: 'stageDeep' },
  { stage: 'light', token: 'stageLight' },
  { stage: 'rem', token: 'stageRem' },
  { stage: 'awake', token: 'stageAwake' },
]

// A stage's points: its weeks on 3 months and Year, its nights otherwise.
const pointsOf = (figure: PeriodFigure) => figure.weekly ?? figure.daily

/**
 * "De nachten": each night's stages as one stacked bar (each week's averages on 3 months and Year),
 * in the stages' own colours, the night page's legend under it with the period's average of each
 * and its share of the night (the server's `shares`). The axis runs along whichever stage the
 * server sent; the four share it, since each figure's points cover the same period. The value axis
 * reads in whole hours ("0h 4h 8h"), a night's length as a reader counts it, ending on the data's
 * own step; the x axis in the range's own words (periodAxisLabels); and a caption under
 * the legend says what a bar is. Nothing at all when the server sent no stage.
 */
export function SleepStages({ stages, range }: { stages: SleepPeriodData['stages'], range: PeriodRange }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const legendId = useId()
  const valueAxis = useMemo(() => ({ interval: 240, format: (minutes: number) => `${Math.round(minutes / 60)}${hourUnit(language)}` }), [language])
  const present = useMemo(() => STAGES.flatMap(({ stage, token }) => {
    const figure = stages[stage]
    return figure === null ? [] : [{ stage, token, figure }]
  }), [stages])
  const labels = useMemo(() => (present[0] === undefined ? [] : pointsOf(present[0].figure).map((point) => point.from)), [present])
  const names = useMemo(() => (present[0]?.figure.weekly ? weekNames(present[0].figure.weekly, language) : undefined), [present, language])
  const axis = useMemo(() => periodAxisLabels(labels, range, language), [labels, range, language])
  const series = useMemo<BandSeries[]>(() => present.map(({ stage, token, figure }) => ({
    key: figure.metric, name: t(`sleep.stage.${stage}`), token, values: pointsOf(figure).map((point) => point.value),
  })), [present, t])
  if (present.length === 0) return null

  const label = t('sleep.period.stages.label')
  const legend = present.map(({ stage, figure }) => {
    // A value never wraps inside itself: the duration's halves stay together (NightThrough's rule).
    const duration = figure.value === null ? t('common.absent') : formatDuration(figure.value, language).replace(' ', ' ')
    const share = stages.shares?.[stage]
    const text = share === undefined
      ? duration
      : t('sleep.night.through.share', { duration, percent: formatNumber(share * 100, 0, language, t('common.absent')) })
    return { stage, text: `${t(`sleep.stage.${stage}`)} ${text}` }
  })

  return (
    <Card span={12} label={label}>
      <BasisContext.Provider value={legendId}>
        <StackedDailyBars series={series} labels={labels} names={names} label={label} unit={t('sleep.units.minutes')}
          axisUnit={t('sleep.units.minutes')} metric="sleep_deep_minutes" valueAxis={valueAxis} axis={axis} />
      </BasisContext.Provider>
      <ul className="detail-legend" id={legendId}>
        {legend.map(({ stage, text }) => (
          <li key={stage}><span className="detail-legend-key" data-stage={stage} aria-hidden="true" />{text}</li>
        ))}
      </ul>
      <p className="dash-caption">
        {present[0] !== undefined && present[0].figure.weekly !== null
          ? t('sleep.period.stages.captionWeekly')
          : t('sleep.period.stages.caption', { period: thisPeriod(range, t) })}
      </p>
    </Card>
  )
}
