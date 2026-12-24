import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from '../i18n/index.js'
import { AnnotatePanel } from '../components/AnnotatePanel.js'
import type { AnnotateTarget } from '../components/AnnotatePanel.js'
import { EmptyState } from '../components/EmptyState.js'
import { periodAxisLabels } from '../charts/barAxis.js'
import { WeightChart } from '../charts/WeightChart.js'
import { dashboardLink } from '../controls/deepLink.js'
import { ALL_SOURCES } from '../controls/source.js'
import { annotationsFor, overridesByMetric } from '../data/chartAnnotations.js'
import { datesBetween } from '../data/pageShell.js'
import type { WeightPeriodData, WeightReading } from '../data/periodTypes.js'
import { useAnnotations } from '../data/useAnnotations.js'
import type { MetricGroup } from '../data/useMetricGroups.js'
import { useWeightPeriod } from '../data/usePeriodRead.js'
import { LIST_VISIBLE } from './period/ExpandableList.js'
import { usePeriodShell, usePeriodSource } from './period/usePeriodPage.js'
import { useCorrections } from './period/useCorrections.js'
import { usePutBack } from './period/usePutBack.js'
import { AllYears, hasAllYears } from './weight/AllYears.js'
import { HowWeightWorks } from './weight/HowWeightWorks.js'
import { MadeOf } from './weight/MadeOf.js'
import { WeighInPanel } from './weight/WeighInPanel.js'
import { WeighIns, weighInsOf } from './weight/WeighIns.js'
import { WeightHero } from './weight/WeightHero.js'
import { useBodyLabel } from './weight/labels.js'

const EXPORT_METRICS = ['weight', 'body_fat', 'lean_mass', 'body_water', 'bone_mass']
// Last year's line comes with the period read, smoothed; the raw days useLastYear reads would not compare.
const LAST_YEAR_GROUPS: readonly MetricGroup[] = []
const datesOf = ({ period }: WeightPeriodData) => datesBetween(period.from, period.to)

const isShown = (resource: unknown) => resource === 'weight-period'

/**
 * The Weight overview: whether the weight is changing and whether that is more than usual for this
 * person, what it is made of, every month on record, the weigh-ins, and how it works. One read
 * (/weight/period) the server has judged and rounded. It calls no change good or bad, so nothing on
 * it takes a tone (PATTERNS.md's "Overview pages").
 */
export function Weight() {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const page = usePeriodSource(dashboardLink)
  const { controls, source } = page
  const query = useWeightPeriod({ range: controls.tab, anchor: controls.anchor, source })
  const { range, heroDates, periodKey, header, alone, gate, expanded, toggle } = usePeriodShell({
    title: t('weight.title'), page, query, exportMetrics: EXPORT_METRICS, exportAgg: 'last', lastYearGroups: LAST_YEAR_GROUPS,
    heroDatesOf: datesOf, compareShortOnly: true,
  })
  const labelOf = useBodyLabel()
  const [annotateTarget, setAnnotateTarget] = useState<AnnotateTarget | null>(null)

  // The one open weigh-in and where it was pressed. A new period closes it for good.
  const [opened, setOpened] = useState<{ period: string, date: string, at: 'chart' | 'list' } | null>(null)
  if (opened !== null && opened.period !== periodKey) setOpened(null)
  const { stateOf, putBack, forgetFailures: forgetPutBacks } = usePutBack()
  const corrections = useCorrections(isShown)
  const { forgetFailures: forgetCorrections } = corrections
  const forgetFailures = useCallback(() => { forgetPutBacks(); forgetCorrections() }, [forgetPutBacks, forgetCorrections])
  const openFromChart = useCallback((date: string) => {
    forgetFailures()
    setOpened({ period: periodKey, date, at: 'chart' })
  }, [periodKey, forgetFailures])
  const openFromList = useCallback((date: string) => {
    forgetFailures()
    setOpened({ period: periodKey, date, at: 'list' })
  }, [periodKey, forgetFailures])
  const close = useCallback(() => setOpened(null), [])

  const { data } = query
  // The person's own words on a weight, as on every overview: no day notes or events.
  const overrides = useAnnotations(range).overrides.data
  const annotations = useMemo(() => annotationsFor(overridesByMetric(overrides?.items ?? []), 'weight').annotations, [overrides])
  const weighIns = useMemo(() => weighInsOf(data?.readings ?? []), [data])
  // The read's own exclusions, so the chart and the list agree.
  const excluded = useMemo(() => weighIns.flatMap((day) => (day.excludedBy === null ? [] : [day.localDate])), [weighIns])
  const drawn = data?.period.range ?? 'month'
  const axis = useMemo(() => periodAxisLabels(heroDates, drawn, language), [heroDates, drawn, language])

  if (gate !== null || data === undefined) return gate
  if (!data.measured) return alone(<EmptyState title={t('weight.period.emptyTitle')} detail={t('weight.period.emptyDetail')} />)

  const open = opened?.period === periodKey ? opened : null
  const reading = weighIns.find((day) => day.localDate === open?.date)
  const annotate = (localDate: string) => { close(); setAnnotateTarget({ scope: 'day_metric', localDate, metric: 'weight' }) }
  // Only its own panel closes once a weigh-in is back, not one opened while that was being saved.
  const putBackOn = ({ localDate, excludedBy }: WeightReading) => {
    if (excludedBy !== null) putBack(excludedBy, () => setOpened((was) => (was?.date === localDate ? null : was)))
  }
  const panel = reading === undefined ? null : (
    <WeighInPanel key={reading.localDate} reading={reading} labelOf={labelOf} corrections={corrections} onClose={close}
      putBackState={reading.excludedBy === null ? null : stateOf(reading.excludedBy)}
      onPutBack={() => putBackOn(reading)} onAnnotate={() => annotate(reading.localDate)} />
  )

  const compared = controls.compareYear === true && (drawn === 'week' || drawn === 'month') ? data.yearAgo.points : null
  const chart = data.weight === null ? null : (
    <WeightChart dates={heroDates} points={data.weight.points} lastYear={compared} annotations={annotations} excluded={excluded}
      label={t('weight.units.kilograms')} axis={axis} onPointClick={openFromChart} />
  )
  // The list opened takes the row and the card beside it widens with it, as does either one alone.
  const paired = hasAllYears(data) && weighIns.length > 0 && !(expanded && weighIns.length > LIST_VISIBLE)
  const span = paired ? 6 : 12

  return (
    <div className="detail-page">
      {header}
      <div className="grid">
        <WeightHero data={data} oneSource={source !== ALL_SOURCES} chart={chart}
          comparing={compared !== null && compared.length > 0} panel={open?.at === 'chart' ? panel : null} />
        <MadeOf parts={data.parts} range={drawn} period={data.period} labelOf={labelOf} />
        <AllYears data={data} span={span} />
        <WeighIns weighIns={weighIns} range={drawn} span={span} expanded={expanded} onToggle={toggle}
          openDate={open?.at === 'list' ? open.date : null} onOpen={openFromList} onClose={close} panel={panel}
          dialogOpen={annotateTarget !== null} />
        <HowWeightWorks method={data.method} />
      </div>
      {annotateTarget && <AnnotatePanel target={annotateTarget} onClose={() => setAnnotateTarget(null)} />}
    </div>
  )
}
