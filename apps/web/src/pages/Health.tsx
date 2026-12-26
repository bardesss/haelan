import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from '../i18n/index.js'
import { Card } from '../components/Card.js'
import { EmptyState } from '../components/EmptyState.js'
import { AnnotatePanel } from '../components/AnnotatePanel.js'
import type { AnnotateTarget } from '../components/AnnotatePanel.js'
import { dashboardLink, deepLink } from '../controls/deepLink.js'
import { useHealthPeriod } from '../data/usePeriodRead.js'
import type { HealthPeriodData, PeriodFigure, PeriodStripPoint } from '../data/periodTypes.js'
import { useAnnotations } from '../data/useAnnotations.js'
import { annotationsFor, overridesByMetric } from '../data/chartAnnotations.js'
import type { MetricGroup } from '../data/useMetricGroups.js'
import { datesBetween } from '../data/pageShell.js'
import { useSeries } from '../data/useSeries.js'
import { verdictTone } from '../charts/base.js'
import { formatLocalDateRange, formatWeekdayDate } from '../format.js'
import type { Translate } from '../format.js'
import { formatLongDate } from './dashboard/glanceText.js'
import { formatFigureValue } from './detail/figureText.js'
import { pointVerdictWords, standoutLines, thisPeriod, windowPhrase } from './detail/periodText.js'
import { PeriodHero } from './period/PeriodHero.js'
import type { HeroLead } from './period/PeriodHero.js'
import { PeriodFigureRows } from './period/PeriodFigureRows.js'
import { PointPanel } from './period/PointPanel.js'
import { pointRow, usePeriodShell, usePeriodSource } from './period/usePeriodPage.js'
import { AlsoMeasured } from './health/AlsoMeasured.js'
import { HealthEvents } from './health/HealthEvents.js'
import { HowTheCheckWorks } from './health/HowTheCheckWorks.js'
import { Spo2RangeCard } from './health/Spo2RangeCard.js'
import { useHealthLabel } from './health/labels.js'

// The once-a-day readings the export downloads: the five vitals, and the night's breathing the
// server falls back to; the catalogue keeps each of them as 'last'.
const EXPORT_METRICS = [
  'resting_heart_rate', 'daily_hrv', 'respiratory_rate', 'sleep_respiratory_rate', 'daily_spo2', 'sleep_temperature',
]
// The count is the server's, taken from no series, so there is no year-earlier line to overlay on its
// strip; the comparison with last year is the stood-out line alone.
const LAST_YEAR_GROUPS: readonly MetricGroup[] = []
const SPO2 = 'spo2'
// The two breathing rates, of which a period's rows show one.
const BREATHING: readonly string[] = ['respiratory_rate', 'sleep_respiratory_rate']
// Read as a deviation from its usual, as on Sleep; a module constant, since the rows memoise on it.
const DEVIATION: readonly string[] = ['sleep_temperature']
// The page that covers each vital. Oxygen has none: its range is on this page.
const PAGES: Readonly<Record<string, { path: string, title: string }>> = {
  resting_heart_rate: { path: '/recovery', title: 'recovery.title' },
  daily_hrv: { path: '/recovery', title: 'recovery.title' },
  respiratory_rate: { path: '/recovery', title: 'recovery.title' },
  sleep_respiratory_rate: { path: '/recovery', title: 'recovery.title' },
  sleep_temperature: { path: '/sleep', title: 'sleep.title' },
}

/**
 * The hero's words: how many of the vitals are outside their usual for a period this long, a line for
 * each that is, in its own tone, then the vitals that could not be judged, by why, and last the count's
 * own two lines, its average per day and the day with the most. With no vital judged there is no
 * value, the verdict is the server's reason, and only the vitals with another reason are named.
 */
function leadOf(data: HealthPeriodData, labelOf: (metric: string) => string, language: string, t: Translate): HeroLead {
  const { summary, hero, high, vitals } = data
  const plain = (text: string) => ({ text, tone: null })
  const unjudged = (reason: PeriodFigure['reason'], key: 'health.period.noUsual' | 'health.period.tooFew') => {
    const names = summary.of === 0 && summary.reason === reason ? [] : vitals.filter((vital) => vital.reason === reason)
    return names.length === 0 ? [] : [plain(t(key, { vitals: names.map((vital) => labelOf(vital.metric)).join(', ') }))]
  }
  const window = vitals.find((vital) => vital.standing !== null)?.usual?.window
  const outside = vitals.filter((vital) => vital.standing === 'above' || vital.standing === 'below')
  const average = formatFigureValue(hero, hero.value, language, t)
  return {
    value: summary.of === 0 ? null : t('health.period.value', { outside: summary.outside, of: summary.of }),
    verdict: summary.of === 0 || window === undefined
      ? t(summary.reason === 'too-few-days' ? 'period.reason.tooFewDays' : 'glance.usual.thin')
      : t('health.period.verdict', { window: windowPhrase(window, t) }),
    lines: [
      ...outside.map((vital) => ({
        text: `${labelOf(vital.metric)}, ${pointVerdictWords(vital.standing, vital.unit, t)}`, tone: verdictTone(vital.judged, vital.standing),
      })),
      ...unjudged('thin-usual', 'health.period.noUsual'),
      ...unjudged('too-few-days', 'health.period.tooFew'),
      ...(hero.value === null ? [] : [plain(hero.standing === null
        ? t('health.period.average', { value: average })
        : t('health.period.averageJudged', { value: average, verdict: pointVerdictWords(hero.standing, hero.unit, t) }))]),
      ...(high === null ? [] : [plain(t('health.period.most', {
        outside: high.value, of: high.of, date: formatWeekdayDate(high.localDate, language),
      }))]),
    ],
  }
}

/**
 * The Health overview, a check of five vitals: how many are outside their usual for a period this
 * long and which, over a strip of how many were outside each day; the five as figure rows, each with a
 * link to the page that covers it; the oxygen saturation range; what was also measured; the ECGs and
 * rhythm alerts as the device recorded them, in no count above; and last how the check works. One read
 * (/health/period) the server has already judged, counted, rounded and trimmed; the page only words and
 * draws it (PATTERNS.md's "Overview pages"). The oxygen range keeps its own /series reads, the one card
 * here the period read does not carry.
 *
 * A day's count is always said out of how many vitals it could compare, since a new device raises both;
 * a week's point is an average over days that can differ in that, so it stands alone.
 *
 * The hero, the rows and the explanation go together: with no vital in the period there is nothing to
 * check, and the oxygen range, a glucose reading or an ECG stands on its own.
 *
 * The Day tab is no period: it opens the dashboard on that day, as Recovery's does. The header, the
 * source, the comparison with last year and the states before there is a period to draw are the
 * overview pages' shared shell (usePeriodSource, usePeriodShell).
 */
export function Health() {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const page = usePeriodSource(dashboardLink)
  const { controls, source, isDay } = page
  const query = useHealthPeriod({ range: controls.tab, anchor: controls.anchor, source })
  const { range, header, alone, gate, expanded, toggle } = usePeriodShell({
    title: t('health.title'), page, query, exportMetrics: EXPORT_METRICS, exportAgg: 'last', lastYearGroups: LAST_YEAR_GROUPS,
  })
  // Whether oxygen has any reading, which the period read does not say: the range card's own read of
  // the daily means, by the same key, so it is asked once.
  const oxygen = useSeries([SPO2], range, 'mean', !isDay)

  const [annotateTarget, setAnnotateTarget] = useState<AnnotateTarget | null>(null)
  // The oxygen range's own marks: its overrides. No day notes or events, as on every overview page:
  // the hero's day panel reaches them.
  const overridesQuery = useAnnotations(range)
  const byMetric = useMemo(() => overridesByMetric(overridesQuery.overrides.data?.items ?? []), [overridesQuery.overrides.data])
  const rangeDates = useMemo(() => datesBetween(controls.from, controls.to), [controls.from, controls.to])
  const labelOf = useHealthLabel()
  // A figure row's day opens that reading's own panel (exclude, note, event): excluding a bad one is
  // how it leaves the count. Weekly strips hand no clicks (PeriodFigureRows).
  const onReading = useCallback((metric: string, localDate: string) => {
    setAnnotateTarget({ scope: 'day_metric', localDate, metric })
  }, [])
  const { tab, anchor, compareYear } = controls
  const linkOf = useCallback((metric: string) => {
    const covers = PAGES[metric]
    return covers === undefined ? null : { to: deepLink(covers.path, { tab, anchor, source, compareYear }), text: t(covers.title) }
  }, [tab, anchor, source, compareYear, t])

  const { data } = query
  const dayOn = useMemo(() => new Map(data?.days.map((day) => [day.localDate, day])), [data])
  const countOn = useCallback((point: PeriodStripPoint) => {
    // A week starts on a day that can have a count of its own.
    const day = point.from === point.to ? dayOn.get(point.from) : undefined
    return day === undefined ? null : t('health.period.value', { outside: day.outside, of: day.of })
  }, [dayOn, t])

  if (gate !== null || data === undefined) return gate
  const checked = data.vitals.length > 0
  if (!checked && data.other.length === 0 && data.events.length === 0 && oxygen.data !== undefined && (oxygen.data[SPO2]?.points ?? []).length === 0) {
    return alone(<EmptyState title={t('health.period.emptyTitle')} detail={t('health.period.emptyDetail')} />)
  }

  const { hero } = data
  const weekly = hero.weekly !== null
  const period = thisPeriod(data.period.range, t)

  // A point's panel: its count under the title, then the vitals of that day (or week), of breathing the
  // rate the day counts, each with that point's own verdict in words and tone. A day opens on the
  // dashboard and takes a note or an event (a day target: the count is worked out, so there is no
  // reading to exclude); a week has nowhere to go. A breathing rate that is not its row's has no dot, so
  // the panel itself excludes it.
  const panel = (point: PeriodStripPoint, close: () => void) => {
    const breathing = dayOn.get(point.from)?.breathing
    const rows = data.vitals.flatMap((vital) => {
      if (!weekly && breathing !== undefined && BREATHING.includes(vital.metric)) {
        return breathing === null ? [] : [{
          label: labelOf(breathing.metric), value: formatFigureValue(vital, breathing.value, language, t),
          verdict: pointVerdictWords(breathing.standing, vital.unit, t), tone: verdictTone(breathing.judged, breathing.standing),
        }]
      }
      const own = (weekly ? vital.weekly : vital.daily)?.find((other) => other.from === point.from)
      return own === undefined || own.value === null ? [] : [pointRow(vital, own, labelOf(vital.metric), language, t)]
    })
    if (weekly) {
      return (
        <PointPanel title={formatLocalDateRange(point.from, point.to, language)} rows={rows}
          subtitle={point.value === null ? null : t('health.period.panel.week', { value: formatFigureValue(hero, point.value, language, t) })}
          open={null} onAnnotate={null} onClose={close} />
      )
    }
    const count = countOn(point)
    return (
      <PointPanel title={formatLongDate(point.from, language)} rows={rows}
        subtitle={count === null ? null : t('health.period.panel.day', { outside: count })}
        open={{ to: dashboardLink(point.from), text: t('health.period.panel.openDay') }}
        action={breathing === undefined || breathing === null ? undefined : {
          text: t('health.period.panel.excludeAsleep'), onPress: () => { close(); onReading(breathing.metric, point.from) },
        }}
        onAnnotate={() => { close(); setAnnotateTarget({ scope: 'day', localDate: point.from }) }}
        annotateText={t('health.period.panel.annotate')}
        onClose={close} />
    )
  }

  // The day with the most is the lead's own line, since it says out of how many; the changes follow.
  const standout = standoutLines({
    figure: hero, high: null, previous: data.previous,
    yearEarlier: controls.compareYear === true ? data.yearEarlier : null, highWord: 'highest', language, t, perDay: true,
  })
  const spo2Marks = annotationsFor(byMetric, SPO2)

  return (
    <div className="detail-page">
      {header}
      <div className="grid">
        {checked && (
          <>
            <PeriodHero label={t('health.period.hero')} figure={hero} lead={leadOf(data, labelOf, language, t)} noun="day" standout={standout}
              caption={weekly ? t('health.period.caption.weekly') : t('health.period.caption.daily', { period })}
              hint={t(weekly ? 'health.period.hint.weekly' : 'health.period.hint.daily')}
              pointText={countOn} panel={panel} />
            <Card span={12}>
              <div className="detail-minis">
                <PeriodFigureRows figures={data.vitals} labelOf={labelOf} noun="day" max={5} deviation={DEVIATION} onDayClick={onReading} linkOf={linkOf} />
              </div>
              <p className="dash-caption">{weekly ? t('health.period.lines.weekly') : t('health.period.lines.daily', { period })}</p>
            </Card>
          </>
        )}
        <Spo2RangeCard from={controls.from} to={controls.to} historicalTo={controls.historicalTo} source={source}
          rangeDates={rangeDates} range={data.period.range} period={formatLocalDateRange(controls.from, controls.to, language)} periodWords={period}
          annotations={spo2Marks.annotations} excluded={spo2Marks.excluded}
          onDayClick={(localDate) => onReading(SPO2, localDate)} span={12} />
        <AlsoMeasured other={data.other} />
        <HealthEvents events={data.events} range={data.period.range} expanded={expanded} onToggle={toggle} />
        {checked && <HowTheCheckWorks method={data.method} />}
      </div>
      {annotateTarget && <AnnotatePanel target={annotateTarget} onClose={() => setAnnotateTarget(null)} />}
    </div>
  )
}
