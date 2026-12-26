import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { IntradayHeartRate } from '../../charts/IntradayHeartRate.js'
import { Sparkline } from '../../charts/Sparkline.js'
import { verdictTone } from '../../charts/base.js'
import { BasisContext } from '../../components/basis.js'
import { useActivityDay } from '../../data/useActivityDay.js'
import type { GlanceDay } from '../../data/useGlance.js'
import { DashCard, Described, stripBands, useOpensDay } from './cardShared.js'
import { dayClockMidnightMs, formatFigure, formatLongDate, formatTimeOfDay, nextDayOf, paceKey, paceUsual, recordedDayClock, usualLine } from './glanceText.js'
import type { DayClock } from './glanceText.js'
import { TodayFigures } from './TodayFigures.js'
import { TodayWorkouts } from './TodayWorkouts.js'

/**
 * Today as the approved T2 mockup draws it: steps and active minutes side by side, the pace line
 * under the steps it is about, the seven-day steps strip across the card with the usual shaded
 * behind it and a dot per day, then the heart rate trace in its compact form from local midnight to
 * the last reading, with today's workouts shaded on it, and the workouts themselves.
 *
 * The pace line takes over from the plain so-far line the moment the server has a verdict: it
 * names which way today is running (ahead, on, behind) as of the last reading it compared, and
 * says what the usual pace was by that same time - so a reader never has to work out for
 * themselves whether "5,900 so far" is good or bad partway through the day. Without a verdict
 * (`stepsPace` null, or thin) the so-far line speaks instead, the same wording every other partial
 * figure in the redesign uses.
 *
 * A finished day (M9c, `finished`) is the same card for a day already over: titled "That day" with
 * its date beside it, the whole day's verdict against the usual whole day in place of a pace (only
 * when the day was outside it, the dashboard's rule), in the words the night page uses for any
 * figure ("above your usual 6,800 – 10,400", usualLine) and the tone its judgement takes
 * (verdictTone: more steps green, fewer red), and the heart rate trace across the whole day, 00:00
 * to the next midnight, rather than to its last reading.
 *
 * Under those two, distance, active energy and zone minutes (TodayFigures), which the glance does not
 * carry: the card asks for them itself, for the day it shows. While they load the row keeps its
 * height, so the strip below does not move, and a failed request only leaves the row out.
 *
 * The line printed under the steps, whichever it is, is also the strip's description, by id, so a
 * screen reader hears it once, where it is printed, rather than a second hidden sentence. With none
 * printed, the within sentence stays out of sight as the description, as the night card's does.
 */
export function TodayCard({ day, span, today, timezone, homeTimezone, finished = false, onOpenDay, onSampleClick }: {
  day: GlanceDay, span: 8 | 12, today: string, timezone: string, finished?: boolean
  /** The person's home zone, the second zone a finished day's recorded offset may be explained by. */
  homeTimezone?: string
  /** Opens a strip dot's day (M9c). */
  onOpenDay?: (day: string) => void
  /** A heart rate reading tapped on the trace, for the annotate panel's sample target: the one
   *  place in the app a single reading can be excluded or corrected. Kept stable by the caller,
   *  since it reaches the chart's click handler. */
  onSampleClick?: (point: { sourceId: string, utcMs: number, n: number }) => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const activity = useActivityDay(today)
  const lineId = useId()
  const captionId = useId()
  const { values, labels, standings, judged, bands } = useMemo(() => ({
    values: day.steps.strip.map((d) => d.value), labels: day.steps.strip.map((d) => d.localDate),
    standings: day.steps.strip.map((d) => d.standing), judged: day.steps.strip.map((d) => d.judged),
    bands: stripBands(day.steps.strip),
  }), [day.steps.strip])
  const band = day.steps.baseline !== null && !day.steps.baseline.thin ? day.steps.baseline : undefined
  const opens = useOpensDay(today, onOpenDay)
  // Same device as NightCard's own bandLabels: memoised on band/language so a fresh object identity
  // every render does not fold into Sparkline's `build` dependency array and rebuild the chart for
  // no reason that has anything to do with what it draws.
  const bandLabels = useMemo(() => band === undefined ? undefined : {
    low: formatFigure({ ...day.steps, value: band.low }, language) ?? '',
    high: formatFigure({ ...day.steps, value: band.high }, language) ?? '',
  }, [band, language])
  // A finished day is drawn in the time it was recorded in, so a day lived in Amsterdam still runs
  // 00:00 to 24:00 Amsterdam time when viewed from Tokyo: in the effective or home zone when either
  // explains its recorded offset (recordedDayClock, which keeps a daylight saving day's 23 or 25
  // hours), and at the fixed offset only when neither does. The day still running keeps the
  // effective zone, which is where "today" is.
  const recordedOffset = finished ? day.heartRate.offsetMinutes ?? null : null
  const clock = useMemo((): DayClock => finished
    ? recordedDayClock(today, recordedOffset, [timezone, homeTimezone])
    : { timeZone: timezone, offsetMinutes: null }, [finished, today, recordedOffset, timezone, homeTimezone])
  const midnightOf = useCallback((date: string) => dayClockMidnightMs(date, clock), [clock])
  // Memoised for the same reason: both reach IntradayHeartRate's own `build` dependencies.
  const midnight = useMemo(() => midnightOf(today), [midnightOf, today])
  const endMs = useMemo(() => finished ? midnightOf(nextDayOf(today)) : undefined, [finished, midnightOf, today])
  const workoutSpans = useMemo(() => day.workouts.map((w) => ({ startMs: w.startMs, endMs: w.endMs })), [day.workouts])
  // Never a pace on a finished day, whatever the payload carries: a day that is over has no "so
  // far" to be ahead or behind in.
  const pace = finished ? null : day.stepsPace
  const key = paceKey(pace)
  // The dashboard prints a verdict only when the figure is outside its usual (PATTERNS.md): a day
  // the server judged within it, or a finished day it left unjudged, prints nothing, and the within
  // sentence stays for a screen reader as the strip's description (NightCard's rule). A thin usual
  // and a running day's so-far line still speak: neither is a verdict. A finished day's verdict
  // takes its judgement's tone; the pace keeps its own ahead-only green, since a pace is how the
  // day is running, not a judgement of it.
  const usual = usualLine(day.steps, t, language)
  const quiet = day.steps.standing === 'within'
    || (finished && day.steps.standing === null && day.steps.baseline?.thin !== true)
  const shown = quiet ? null : usual
  const tone = finished ? verdictTone(day.steps.judged, day.steps.standing) : null
  const isAhead = pace?.standing === 'ahead'
  // Task 19a's own note: `standing` can be null while the band is present (no verdict before 5% of
  // the usual day), so `key === null` is not "no pace object" - it is "no verdict to word". Either
  // way the usual line is what falls back, and only when that itself has something to say: a day
  // with no baseline at all would otherwise print an empty `<p class="dash-pace">`, which is worse
  // for a screen reader than no paragraph at all.
  const line = key !== null && pace !== null ? (
    <p id={lineId} className={isAhead ? 'dash-pace is-ahead' : 'dash-pace'}>
      <span className="dash-pace-word">{t(key)}</span>{' '}
      · {paceUsual(pace, day.steps.metric, formatTimeOfDay(pace.atMs, language, timezone), t, language)}
    </p>
  ) : shown !== null ? (
    <p id={lineId} className={tone === null ? 'dash-pace' : `dash-pace ${tone}`}>{shown}</p>
  ) : null
  const hidden = line === null && quiet && usual !== null ? usual : null
  return (
    <DashCard span={span} title={t(finished ? 'glance.today.thatDay' : 'glance.today.title')}
      subtitle={finished ? formatLongDate(today, language) : t('glance.today.subtitle')}
      link={{ to: '/activity', text: t('glance.today.link') }}>
      <div>
        <div className="dash-today-figures">
          <div>
            <span className="label">{t('glance.today.steps')}</span>
            <div className="dash-headline-sm">{formatFigure(day.steps, language) ?? t(finished ? 'glance.noReadingFinished' : 'glance.noReading')}</div>
            {line}
          </div>
          <div>
            <span className="label">{t('glance.today.activeMinutes')}</span>
            <div className="dash-headline-sm">
              {formatFigure(day.activeMinutes, language) ?? t(finished ? 'glance.noReadingFinished' : 'glance.noReading')}{' '}
              <span className="glance-unit">{t('activity.units.min')}</span>
            </div>
          </div>
        </div>
        {activity.isPending
          ? <div className="dash-minis" aria-hidden="true"><b className="dash-mini-value">{'\u00a0'}</b></div>
          : <TodayFigures day={activity.day} finished={finished} />}
      </div>
      {values.filter((v) => v !== null).length > 1 && (
        <div>
          {/* Described by the line printed above (pace, verdict or so far), by the within sentence out
              of sight, or with neither by its caption. */}
          <BasisContext.Provider value={line !== null || hidden !== null ? lineId : captionId}>
            <Sparkline values={values} labels={labels} label={t(finished ? 'glance.today.stripFinished' : 'glance.today.strip')} unit={t('glance.today.steps')}
              metric={day.steps.metric} baseline={band} bands={bands} bandLabels={bandLabels} height={64}
              dots pointStandings={standings} pointJudged={judged} tableToggle={false} {...opens}
              formatValue={(v, absent) => (v === null ? absent : formatFigure({ ...day.steps, value: v }, language) ?? absent)} />
          </BasisContext.Provider>
          {hidden !== null && <p className="sr-only" id={lineId}>{hidden}</p>}
          <p id={captionId} className="dash-caption">{t(finished ? 'glance.today.captionFinished' : 'glance.today.caption')}</p>
        </div>
      )}
      {day.heartRate.points.length > 0 && (
        <div>
          <span className="label">{t(finished ? 'glance.today.heartRateWholeDay' : 'glance.today.heartRateSinceMidnight')}</span>
          <Described hidden text={finished ? t('glance.asOf.thatDay')
            : day.heartRate.asOfMs !== null
              ? t('glance.asOf.time', { time: formatTimeOfDay(day.heartRate.asOfMs, language, timezone) })
              : t('glance.asOf.today')}>
            <IntradayHeartRate points={day.heartRate.points} reduction={null}
              label={t(finished ? 'glance.today.heartRateChartThatDay' : 'glance.today.heartRateChart')}
              compact startMs={midnight} endMs={endMs} spans={workoutSpans}
              offsetMinutes={clock.offsetMinutes} timeZone={clock.timeZone} onPointClick={onSampleClick} />
          </Described>
        </div>
      )}
      <TodayWorkouts workouts={day.workouts} finished={finished} />
    </DashCard>
  )
}
