import { useId, useMemo } from 'react'
import { MetricCard } from '../../components/MetricCard.js'
import { BasisContext } from '../../components/basis.js'
import { Spo2Range } from '../../charts/Spo2Range.js'
import type { Spo2Day } from '../../charts/Spo2Range.js'
import { periodAxisLabels } from '../../charts/barAxis.js'
import { weekGroups } from '../../charts/weekGroups.js'
import type { PeriodRange } from '../../data/periodTypes.js'
import { useSeries } from '../../data/useSeries.js'
import { useTranslation } from '../../i18n/index.js'
import { formatNumber } from '../../format.js'

// One array for every deliberately empty prop and fallback: a fresh [] on every render reads to
// useChart as changed data and rebuilds the chart. HeartRateCard keeps its own for the same reason.
const EMPTY = Object.freeze([]) as never[]

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)

/**
 * The card's points on 3 months and Year: a week's lowest daily minimum, the mean of its daily
 * means, its highest daily maximum and its readings summed. Each column reads only the days that
 * carry it, and is null, a gap on the chart, in a week where none does.
 */
export function spo2Weeks(days: readonly Spo2Day[]): (Spo2Day & { to: string })[] {
  return weekGroups(days).map((group) => {
    const over = (column: 'min' | 'mean' | 'max' | 'count', reduce: (values: number[]) => number): number | null => {
      const present = group.map((day) => day[column]).filter((value): value is number => value !== null)
      return present.length === 0 ? null : reduce(present)
    }
    return {
      date: group[0]!.date,
      to: group[group.length - 1]!.date,
      min: over('min', (values) => Math.min(...values)),
      mean: over('mean', (values) => sum(values) / values.length),
      max: over('max', (values) => Math.max(...values)),
      count: over('count', sum),
    }
  })
}

/**
 * The oxygen saturation range card: a day's minimum, mean and maximum through the period, on the
 * pattern of Recovery's HeartRateCard. It owns its reads; the page hands it the range and its spo2
 * overrides. No usual band is drawn.
 *
 * On 3 months and Year a point is a week (spo2Weeks), which is no one day to exclude or annotate,
 * so it opens nothing and carries no day's marks.
 *
 * Its basis is a `.dash-caption` under the chart: what the lines are, by the range in words, and how
 * many readings they rest on.
 */
export function Spo2RangeCard({
  from, to, source, rangeDates, range: tab, period, periodWords, annotations, excluded, onDayClick, span,
}: {
  from: string
  to: string
  source: string
  rangeDates: string[]
  /** The tab: Week and Month draw days, 3 months and Year weeks. */
  range: PeriodRange
  /** The range in dates, for the chart's accessible name. */
  period: string
  /** The range in words ("this month", thisPeriod), for the caption under the chart. */
  periodWords: string
  annotations: { date: string, text: string }[]
  excluded: string[]
  onDayClick: (localDate: string) => void
  span: number
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const weekly = tab === '3months' || tab === 'year'
  // The caption's id, which the chart is described by (BasisContext).
  const captionId = useId()
  // Four requests, because /series answers one agg at a time.
  const range = { from, to, source }
  const meanSeries = useSeries(['spo2'], range, 'mean')
  const minSeries = useSeries(['spo2'], range, 'min')
  const maxSeries = useSeries(['spo2'], range, 'max')
  const countSeries = useSeries(['spo2'], range, 'count')
  const all = [meanSeries, minSeries, maxSeries, countSeries]

  const meanPoints = meanSeries.data?.spo2?.points ?? EMPTY
  const minPoints = minSeries.data?.spo2?.points ?? EMPTY
  const maxPoints = maxSeries.data?.spo2?.points ?? EMPTY
  const countPoints = countSeries.data?.spo2?.points ?? EMPTY
  // Looked up by date, never zipped by position: each request can be silent on a different day.
  const days = useMemo((): Spo2Day[] => {
    const [min, mean, max, count] = [minPoints, meanPoints, maxPoints, countPoints]
      .map((points) => new Map(points.map((point) => [point.localDate, point.value])))
    return rangeDates.map((date) => ({
      date,
      min: min!.get(date) ?? null,
      mean: mean!.get(date) ?? null,
      max: max!.get(date) ?? null,
      count: count!.get(date) ?? null,
    }))
  }, [rangeDates, minPoints, meanPoints, maxPoints, countPoints])
  const points = useMemo(() => (weekly ? spo2Weeks(days) : days), [weekly, days])
  const axis = useMemo(() => periodAxisLabels(points.map((point) => point.date), tab, language), [points, tab, language])

  // Worded here, not in the basis template: MetricCard fills `count` with its own days-not-worn
  // figure for spo2, and i18next picks a plural by that name alone.
  const readingCount = sum(countPoints.map((point) => point.value))
  const readings = t('health.period.range.readings', { count: readingCount, amount: formatNumber(readingCount, 0, language, '') })

  return (
    <MetricCard metric="spo2" span={span} label={t('health.spo2Range.label')} basisPlacement="body"
      // Settled only when all four are, failed when any one is; `error` is whichever failed.
      query={{
        isError: all.some((series) => series.isError),
        isPending: all.some((series) => series.isPending),
        refetch: () => { for (const series of all) void series.refetch() },
        error: all.find((series) => series.isError)?.error,
      }}
      points={meanPoints}
      // One key for both: the caption carries no days-not-worn clause, as HeartRateCard's does not.
      basisKey="health.period.range.basis" basisWornKey="health.period.range.basis"
      basisValues={{ lines: t(weekly ? 'health.period.range.lines.weekly' : 'health.period.range.lines.daily', { period: periodWords }), readings }}>
      {(basis) => (
        <>
          <BasisContext.Provider value={captionId}>
            <Spo2Range days={points} axis={axis}
              annotations={weekly ? EMPTY : annotations}
              excluded={weekly ? EMPTY : excluded}
              label={t(weekly ? 'health.period.range.chartLabelWeekly' : 'health.spo2Range.chartLabel', { period })}
              onPointClick={weekly ? undefined : onDayClick} />
          </BasisContext.Provider>
          <p id={captionId} className="dash-caption">{basis}</p>
        </>
      )}
    </MetricCard>
  )
}
