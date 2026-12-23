import { useId, useMemo } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Hypnogram } from '../../charts/Hypnogram.js'
import { Sparkline } from '../../charts/Sparkline.js'
import { verdictTone } from '../../charts/base.js'
import { BasisContext } from '../../components/basis.js'
import { exactLocalMinutesOf, inWindow, DEFAULT_WINDOW } from '../../charts/schedule.js'
import { clockChangeOf } from '../../charts/nightClock.js'
import { stageOf } from '../../data/nights.js'
import { formatClock } from '../../format.js'
import type { GlanceSleep } from '../../data/useGlance.js'
import { DashCard, Described, stripBands, useOpensDay } from './cardShared.js'
import { formatFigure, formatLongDate, usualLine, usualShort } from './glanceText.js'

// Hypnogram's own Stage type lives in the July fixtures module, which this page cannot import
// (see the "does not import the fixtures" test): a local, structurally identical union avoids
// that import for the one type this file needs from it.
type Stage = 'deep' | 'light' | 'rem' | 'awake'
type Segment = { stage: Stage, startMs: number, endMs: number }

// One frozen empty list for the no-night case, so the memo below hands the chart the same identity
// on every render rather than a fresh `[]`, which useChart reads as a reason to rebuild.
const NO_SEGMENTS: Segment[] = Object.freeze([]) as never[]

// The night's segments made relative to its own start, which is the frame Hypnogram draws in.
// startMs/endMs stay raw milliseconds rather than minutes: Hypnogram's stageTotals sums them for the
// totals row, and rounding each boundary first let two roundings compound into minutes of drift
// against derive/sleep.ts's own single-rounded figure (see Hypnogram.tsx's comment on `segments`).
function hypnogramSegments(sleep: GlanceSleep | null): Segment[] {
  if (sleep === null) return NO_SEGMENTS
  return sleep.segments
    .map((s) => ({ stage: stageOf(s.stage), startMs: s.startMs - sleep.startMs, endMs: s.endMs - sleep.startMs }))
    .filter((s): s is Segment => s.stage !== null)
}

// The night's dates as the column's subtitle ("Sat 5 – Sun 6 Sep"), each end read under the offset
// it was recorded with rather than the reader's zone: a night slept in Amsterdam keeps its own dates
// when viewed from Tokyo. Shifted by the offset and formatted as UTC, which names exactly that
// wall-clock date. formatRange rather than two formatted dates joined by hand: the language decides
// how a range collapses a shared month, and a night that starts after midnight comes out as one date.
function nightSpan(sleep: GlanceSleep, language: string): string {
  const format = new Intl.DateTimeFormat(language, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return format.formatRange(
    new Date(sleep.startMs + sleep.startOffsetMinutes * 60_000), new Date(sleep.endMs + sleep.endOffsetMinutes * 60_000))
}

/**
 * Last night as the page's lead: the time asleep in display type, efficiency, bed and wake in one
 * compact row, the seven-night strip with the usual shaded behind it and a dot per night, and the
 * hypnogram full width in its compact form (stage blocks, then one faint line of stage totals), as
 * the approved T2 mockup draws it. The awake note the Sleep page prints under its hypnogram stays
 * there.
 *
 * The grey "within your usual range" line under every figure is gone from sight on purpose (the
 * redesign's point) and kept for a screen reader: the strip's description is usualLine's sentence.
 * A night outside its usual prints that sentence under the figure instead (the night page's hero
 * does the same, always), and the strip is then described by it, by id, rather than by a hidden
 * copy. A secondary figure outside its usual says which way in words beside its value, the words in
 * the tone the server's verdict takes (verdictTone: a better efficiency green, a later bedtime, which
 * is neither, the warning colour) and the value plain, the one colour rule every page keeps: the
 * verdict line takes the tone, never the figure.
 */
// `today` is not used for wording here, as the other redesigned cards use it ("today" vs
// "yesterday"): a night is always named by the date it ended on. It is read for one thing only,
// the strip's day already shown (the night that ended on it), which a click does not open.
export function NightCard({ sleep, span, today, onOpenDay, finished = false }: {
  sleep: GlanceSleep, span: 8 | 12, today: string,
  /** A past day's page (day navigation): its night is "that night", the one that ended that morning. */
  finished?: boolean
  /** Opens a strip dot's day (day navigation); the night strip's days are named by the date each night ended. */
  onOpenDay?: (day: string) => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const segments = useMemo(() => hypnogramSegments(sleep), [sleep])
  const clockChange = useMemo(() => clockChangeOf(sleep), [sleep])
  const opens = useOpensDay(today, onOpenDay)
  const verdictId = useId()
  const { values, labels, standings, judged, bands } = useMemo(() => ({
    values: sleep.asleep.strip.map((d) => d.value), labels: sleep.asleep.strip.map((d) => d.localDate),
    standings: sleep.asleep.strip.map((d) => d.standing), judged: sleep.asleep.strip.map((d) => d.judged),
    bands: stripBands(sleep.asleep.strip),
  }), [sleep.asleep.strip])
  const band = sleep.asleep.baseline !== null && !sleep.asleep.baseline.thin ? sleep.asleep.baseline : undefined
  // R3: the band is shaded behind the strip AND its two edges are labelled, so a reader is never
  // left to guess what the shading means from colour alone. Memoised on band/language rather than
  // built inline in the JSX below: a fresh object identity every render would fold into Sparkline's
  // own `build` dependency array (bandLabels is now one of them) and rebuild the chart for a reason
  // that has nothing to do with what it draws, the same defect chart-lifecycle.test.tsx guards.
  const bandLabels = useMemo(() => band === undefined ? undefined : {
    low: formatFigure({ ...sleep.asleep, value: band.low }, language) ?? '',
    high: formatFigure({ ...sleep.asleep, value: band.high }, language) ?? '',
  }, [band, language])
  const bedMinutes = inWindow(exactLocalMinutesOf(sleep.localDate, sleep.startMs, sleep.startOffsetMinutes), DEFAULT_WINDOW)
  const startLabel = bedMinutes !== null ? t('common.bedLabel', { time: formatClock(bedMinutes) }) : t('common.bedTimeNotRecorded')
  const minis = [
    { key: 'efficiency', label: t('glance.sleep.efficiency'), figure: sleep.efficiency, unit: t('charts.units.percent') },
    { key: 'bed', label: t('glance.sleep.bed'), figure: sleep.bedtime },
    { key: 'woke', label: t('glance.sleep.woke'), figure: sleep.waketime },
  ]
  // The night's own verdict, printed only when it is outside its usual (the dashboard keeps "within"
  // out of sight); the words are usualLine's, the same the night page prints.
  const asleepOut = sleep.asleep.standing === 'above' || sleep.asleep.standing === 'below'
  const asleepVerdict = asleepOut ? usualLine(sleep.asleep, t, language) : null
  const asleepTone = verdictTone(sleep.asleep.judged, sleep.asleep.standing)
  const strip = (
    <Sparkline values={values} labels={labels} label={t(finished ? 'glance.sleep.stripFinished' : 'glance.sleep.strip')} unit={t('glance.sleep.asleep')}
      metric={sleep.asleep.metric} baseline={band} bands={bands} bandLabels={bandLabels} height={64}
      dots pointStandings={standings} pointJudged={judged} tableToggle={false} {...opens}
      formatValue={(v, absent) => (v === null ? absent : formatFigure({ ...sleep.asleep, value: v }, language) ?? absent)} />
  )
  return (
    <DashCard span={span} title={t(finished ? 'glance.sleep.titleFinished' : 'glance.sleep.title')} subtitle={nightSpan(sleep, language)}
      link={{ to: `/sleep/night/${sleep.localDate}`, text: t('glance.sleep.link') }}>
      <div className="dash-lead">
        <div>
          <div className="dash-headline">{formatFigure(sleep.asleep, language) ?? t(finished ? 'glance.noReadingFinished' : 'glance.noReading')}</div>
          {asleepVerdict !== null && (
            <p id={verdictId} className={asleepTone === null ? 'detail-verdict' : `detail-verdict ${asleepTone}`}>{asleepVerdict}</p>
          )}
          <div className="dash-minis">
            {minis.map(({ key, label, figure, unit }) => {
              const value = formatFigure(figure, language)
              const tone = verdictTone(figure.judged, figure.standing)
              const note = usualShort(figure, t)
              return (
                <span key={key} className="dash-mini">
                  <span className="dash-mini-label">{label}</span>{' '}
                  <b className="dash-mini-value">
                    {value === null ? t(finished ? 'glance.noReadingFinished' : 'glance.noReading') : unit ? `${value}\u00a0${unit}` : value}
                  </b>
                  {note !== null && <span className={`dash-mini-note ${tone ?? 'is-out'}`}>{' '}{note}</span>}
                </span>
              )
            })}
          </div>
        </div>
        {values.filter((v) => v !== null).length > 1 && (
          <div className="dash-lead-strip">
            {asleepVerdict !== null
              ? <BasisContext.Provider value={verdictId}>{strip}</BasisContext.Provider>
              : <Described text={usualLine(sleep.asleep, t, language) ?? t(finished ? 'glance.sleep.captionFinished' : 'glance.sleep.caption')} hidden>{strip}</Described>}
            <p className="dash-caption">{t(finished ? 'glance.sleep.captionFinished' : 'glance.sleep.caption')}</p>
          </div>
        )}
      </div>
      {/* Named by the day the night ended, in words, on today and a past day alike. */}
      <Described hidden text={t('glance.sleep.stages', { date: formatLongDate(sleep.localDate, language) })}>
        <Hypnogram segments={segments} startLabel={startLabel} startClock={bedMinutes} clockChange={clockChange} compact tall={span === 12}
          label={t('glance.sleep.stagesChart', { date: formatLongDate(sleep.localDate, language) })} />
      </Described>
    </DashCard>
  )
}
