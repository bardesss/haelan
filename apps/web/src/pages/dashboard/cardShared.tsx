import { useId, useMemo } from 'react'
import type { ReactNode } from 'react'
import { Card } from '../../components/Card.js'
import { BasisContext } from '../../components/basis.js'
import { Link } from '../../router.js'
import { useTranslation } from '../../i18n/index.js'
import type { GlanceStripDay } from '../../data/useGlance.js'

// The card's name and its muted span ("so far", "today"). No stale-source mark beside it: a quiet
// source is announced once, in the status panel (StatusPanel.tsx), like on every other page.
export function DashTitle({ title, subtitle }: { title: string, subtitle: string | null }) {
  return (
    <h2 className="dash-card-title">
      <strong>{title}</strong>{subtitle !== null && <>{' '}<span>{subtitle}</span></>}
    </h2>
  )
}

/**
 * A chart and the line that describes it, wired the way Card wires a basis line: the
 * line's id goes into BasisContext, and ChartFigure points the chart's aria-describedby at it. A
 * glance card hands Card no basis (its columns say what they are in their own words), so without
 * this a chart inside one had a name and no description, which pages.test.tsx's chart rule refuses.
 * `hidden` keeps the line for a screen reader only, for a chart whose card already prints the same
 * fact where a sighted reader looks for it.
 */
export function Described({ text, hidden = false, children }: { text: string, hidden?: boolean, children: ReactNode }) {
  const id = useId()
  return (
    <div>
      <BasisContext.Provider value={id}>{children}</BasisContext.Provider>
      <p className={hidden ? 'sr-only' : 'glance-asof'} id={id}>{text}</p>
    </div>
  )
}

/**
 * The shared chrome every redesigned dashboard card wears: a span-sized Card, a head row with the
 * card's title and an optional link to the page that says the rest, and whatever the card itself
 * puts under that row.
 */
export function DashCard({ span, title, subtitle, link, className, children }: {
  span: 4 | 8 | 12, title: string, subtitle: string | null, link?: { to: string, text: string }
  className?: string, children: ReactNode
}) {
  return (
    <Card span={span}>
      <div className={className === undefined ? 'dash-card' : `dash-card ${className}`}>
        <div className="dash-card-head">
          <DashTitle title={title} subtitle={subtitle} />
          {link !== undefined && <Link to={link.to} className="card-link">{link.text}</Link>}
        </div>
        {children}
      </div>
    </Card>
  )
}

/**
 * A strip's per-day bands as Sparkline's `bands` draws them: each day's own usual, the one its dot
 * is judged against, or null where that day has none or only a thin one (which judges nothing, so
 * shading it would claim a usual the verdict does not stand on). Undefined when no day has a band
 * at all, so a strip with nothing to shade draws no band series. Takes only the band, so an
 * overview page's period points (periodText.ts's periodStripOf) shade the same way.
 */
export function stripBands(strip: readonly Pick<GlanceStripDay, 'band'>[]): ({ low: number, high: number } | null)[] | undefined {
  const bands = strip.map((d) => (d.band !== null && !d.band.thin ? { low: d.band.low, high: d.band.high } : null))
  return bands.some((b) => b !== null) ? bands : undefined
}

/**
 * What a strip hands Sparkline so its dots open their day (M9c): the click, and the words for it.
 * `current` is the day the page shows, which is never an opener - it is already open. Nothing at
 * all without `onOpenDay`, so a card mounted without somewhere to go keeps a plain strip.
 * Memoised, since `onPointClick` reaches Sparkline's click resolver's dependencies.
 *
 * `opens` names what a dot opens, for the words: a day (the dashboard's strips), a night (the
 * night page's strip, whose dots open a night's own page, "Tap a night to open it") or a workout
 * (the workout page's strip, whose dots open that session's page; there `current` and what
 * `onOpenDay` receives are session ids, Sparkline's pointIds, since two sessions can share a day).
 */
const OPENS_WORDS = {
  day: { tail: 'glance.openDay', idle: 'glance.openDayIdle' },
  night: { tail: 'sleep.night.openNight', idle: 'sleep.night.openNightIdle' },
  workout: { tail: 'activity.workout.page.openWorkout', idle: 'activity.workout.page.openWorkoutIdle' },
  // The strip of a session that is not a workout (workoutText.ts's wordsFor).
  activity: { tail: 'activity.workout.page.openWorkout_activity', idle: 'activity.workout.page.openWorkoutIdle_activity' },
} as const

export function useOpensDay(current: string, onOpenDay: ((day: string) => void) | undefined, opens: keyof typeof OPENS_WORDS = 'day') {
  const { t } = useTranslation()
  return useMemo(() => onOpenDay === undefined ? {} : {
    onPointClick: onOpenDay,
    opensDay: {
      current,
      tail: t(OPENS_WORDS[opens].tail),
      idle: t(OPENS_WORDS[opens].idle),
      named: (name: string) => t('glance.openDayNamed', { date: name }),
    },
  }, [current, onOpenDay, opens, t])
}
