import { useCallback, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { BasisContext } from '../../components/basis.js'
import { verdictTone } from '../../components/FigureRow.js'
import { Sparkline } from '../../charts/Sparkline.js'
import type { PeriodFigure, PeriodStripPoint } from '../../data/periodTypes.js'
import { formatFigureValue } from '../detail/figureText.js'
import { dayCountsLine, latestBand, periodStripOf, periodValueLine, periodVerdictLine } from '../detail/periodText.js'
import type { Emphasised } from '../detail/periodText.js'
import { EmphasisedText } from './EmphasisedText.js'

/**
 * A lead of the page's own in place of the figure's: the Health page leads with how many vitals are
 * outside their usual, where the figure under it (its strip) is that count's average per day. The
 * verdict and the strip's dots take no tone, since a count of vitals is neither good nor bad; each
 * line takes its own. The strip is described by its caption: the verdict only finishes the value ("0 of
 * 5", "outside your usual ..."), so read alone it would say the opposite.
 */
export interface HeroLead {
  /** Null when there is nothing to count yet: the verdict then says why. */
  value: string | null
  verdict: string
  lines: { text: string, tone: 'better' | 'worse' | 'is-out' | null }[]
}

/**
 * An overview page's lead, NightHero's markup over the period read (PATTERNS.md's "Overview
 * pages"): the period's figure in display type, the verdict against the usual for a period of that
 * length with the window that usual comes from (the one place a page names it), then the day
 * counts and what stood out, each a quiet line under the verdict. Beside them the strip of the
 * period's points (its days, or on 3 months and Year its weeks), each shaded with its own usual,
 * toned by its own verdict, and a good one ringed.
 *
 * A dot opens a small panel under the strip rather than a page: `panel` gives its contents for the
 * point, a PointPanel, which the hero closes through the `close` it is handed. The day-metric
 * exclude and annotate stay reachable from there.
 *
 * Nothing at all without a value, so the grid closes up, unless the page gives a `lead`: that
 * replaces the figure's value, verdict and counts, and stands without a strip too. The strip's arrays and formatter are
 * memoised on the figure: a fresh one every render would rebuild the chart.
 */
export function PeriodHero({ label, figure, lead, noun, standout, caption, hint, note, lastYear, pointText, panel }: {
  label: string
  figure: PeriodFigure
  /** Printed in place of the figure's own value, verdict and counts; `standout` still follows it. */
  lead?: HeroLead
  noun: 'night' | 'day'
  /** From standoutLines, a line each; empty when nothing stood out. */
  standout: readonly Emphasised[]
  /** What the points are: "every night this month", "every week, as its average". */
  caption: string
  /** What a tap on a point does, beside the caption: "tap a night for the figures". */
  hint?: string
  /** A caption across the foot of the card, under the figure and its strip: what the whole hero is
   *  read from, where that is not what the page's controls say (Recovery's index, from every source). */
  note?: string | null
  /** The same days a year earlier, aligned to the daily points; ignored when the strip is weekly. */
  lastYear?: (number | null)[]
  /** A point's own words in the tooltip and the table, in place of its value; null keeps the value.
   *  Stable, since the chart's formatter is memoised on it (the Health page's "4 of 5"). */
  pointText?: (point: PeriodStripPoint) => string | null
  /** The PointPanel for a tapped point, and how it closes itself. */
  panel: (point: PeriodStripPoint, close: () => void) => ReactNode
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const verdictId = useId()
  const captionId = useId()
  const strip = useMemo(() => periodStripOf(figure, language), [figure, language])
  const points = figure.weekly ?? figure.daily
  // The good points' rings (Sparkline's pointMarks): the server's judged better, and nothing else.
  const marks = useMemo(() => points.map((point) => (point.judged === 'better' ? 'good' as const : undefined)), [points])
  const formatValue = useMemo(
    () => (value: number | null, absent: string, index?: number) => {
      if (value === null) return absent
      const point = index === undefined ? undefined : points[index]
      return (point === undefined ? null : pointText?.(point) ?? null) ?? formatFigureValue(figure, value, language, t)
    },
    [figure, points, pointText, language, t],
  )
  // The labels name the band drawn behind the points, the latest point's own usual (the dashboard's
  // "the day shown, the last step"), not the period's: that one is printed in the verdict, and as a
  // band of period averages it is far narrower than any day's, so its two edge labels overprinted
  // each other on a strip that never shades it.
  const band = useMemo(() => {
    const latest = latestBand(points)
    return latest === null ? undefined : { low: latest.low, high: latest.high }
  }, [points])
  const bandLabels = useMemo(() => band === undefined ? undefined : {
    low: formatFigureValue(figure, band.low, language, t), high: formatFigureValue(figure, band.high, language, t),
  }, [figure, band, language, t])

  // A dot opens the panel, so the tooltip's tail and a phone's tap control say that, not the chart's
  // default "Tap a point to annotate" (Sparkline's opensDay). No point is the one on screen: `current`
  // matches none.
  const opens = useMemo(() => ({
    current: '', tail: t('period.tap.tail'), idle: t('period.tap.idle'),
    named: (date: string) => t('period.tap.named', { date }),
  }), [t])

  // The open point by the date it starts on, which is what a dot's click hands back (its label).
  // Kept with the period it was opened in: a new period (a range or date change) closes it, even
  // where a point of the new one starts on the same date.
  const period = figure.daily[0]?.from ?? figure.weekly?.[0]?.from ?? null
  const [opened, setOpened] = useState<{ period: string | null, from: string } | null>(null)
  const openAt = useCallback((from: string) => setOpened({ period, from }), [period])
  const close = useCallback(() => setOpened(null), [])
  const open = opened === null || opened.period !== period ? undefined : points.find((point) => point.from === opened.from)

  if (figure.value === null && lead === undefined) return null
  const { value, under } = lead === undefined ? periodValueLine(figure, language, t) : { value: lead.value, under: null }
  const verdict = lead === undefined ? periodVerdictLine(figure, language, t, { window: true }) : lead.verdict
  const counts = lead === undefined ? dayCountsLine(figure, noun, t) : null
  const tone = lead === undefined ? verdictTone(figure.judged, figure.standing) : null

  return (
    <Card span={12} label={label}>
      <div className="dash-lead detail-hero">
        <div>
          {value !== null && <div className="dash-headline detail-hero-value">{value}</div>}
          {under !== null && <p className="workout-hero-line">{under}</p>}
          {verdict !== null && (
            <p id={verdictId} className={tone === null ? 'detail-verdict' : `detail-verdict ${tone}`}>{verdict}</p>
          )}
          {counts !== null && <p className="workout-hero-line">{counts}</p>}
          {lead?.lines.map((line, index) => (
            <p key={index} className={line.tone === null ? 'workout-hero-line' : `workout-hero-line ${line.tone}`}>{line.text}</p>
          ))}
          {standout.map((line, index) => <p key={index} className="workout-hero-line"><EmphasisedText line={line} /></p>)}
        </div>
        {strip !== null && (
          <div className="dash-lead-strip period-hero-strip">
            <BasisContext.Provider value={lead === undefined && verdict !== null ? verdictId : captionId}>
              <Sparkline values={strip.values} labels={strip.labels} names={strip.names} label={label} unit={label} metric={figure.metric}
                formatValue={formatValue} baseline={band} bands={strip.bands} bandLabels={bandLabels}
                pointStandings={strip.pointStandings} pointJudged={strip.pointJudged} dotTones={lead === undefined} pointMarks={marks}
                lastYear={strip.weekly ? undefined : lastYear} height={64} dots tableToggle={false} onPointClick={openAt} opensDay={opens} />
            </BasisContext.Provider>
            <div className="period-hero-captions">
              <p id={captionId} className="dash-caption">{caption}</p>
              {hint !== undefined && <p className="dash-caption period-hero-hint">{hint}</p>}
            </div>
            {open !== undefined && <div key={open.from} className="period-hero-panel">{panel(open, close)}</div>}
          </div>
        )}
      </div>
      {note !== undefined && note !== null && <p className="dash-caption period-hero-source">{note}</p>}
    </Card>
  )
}
