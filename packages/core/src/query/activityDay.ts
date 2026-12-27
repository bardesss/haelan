// What the glance leaves out of a day's activity: distance, active energy and the zone minutes. The
// Activity overview ends at yesterday, so it has nothing for today. Computed on read from daily rows.
//
// - Session kinds: none.
// - Override actions: those the daily rows already honour.
// - Thinned: no.
import type { PersonQuery } from './personQuery.ts'
import { dailyFigure, stripDates } from './glance.ts'
import type { GlanceContext } from './glance.ts'
import { pageFigureOf } from './pageFigure.ts'
import type { PageFigure } from './pageFigure.ts'
import { readPoints } from './periodRead.ts'

export interface ActivityDayInput { localDate: string, today: string }
export interface ActivityDay {
  localDate: string
  today: string
  /**
   * Judged as the glance judges the day's steps: a finished day against its usual, a day still
   * running not at all. Nor is a barely observed day, which its usual leaves out and the Activity
   * overview shows as a gap: its value is here without a verdict. The strip is the seven days up to
   * this one, with that same gap, so a client knows whether the overview has a day to draw.
   */
  distance: PageFigure
  activeEnergy: PageFigure
  /**
   * The days among those seven whose steps the overview draws: the glance beside this answer sends the
   * steps of a barely observed day as well. The active minutes need no such list, since their coverage
   * is no reason to leave a day out (coverageIsMeaningful).
   */
  stepsDays: string[]
  /** A zone without minutes counts 0 beside one with; null when the day has none of the three. */
  zoneMinutes: { fatBurn: number, cardio: number, peak: number } | null
}

export function readActivityDay(q: PersonQuery, input: ActivityDayInput): ActivityDay {
  const { localDate, today } = input
  const partial = localDate === today
  // Nothing here names a quiet source or a time, so the context carries neither: contextFor would
  // read every source's activity for it.
  const ctx: GlanceContext = { q, today: localDate, nowMs: 0, stale: new Map(), nameOf: (id) => id, finished: !partial }
  const observedDays = (metric: string) =>
    readPoints(q, { metric, agg: 'sum', span: { from: stripDates(localDate)[0]!, to: localDate } }).map((point) => point.localDate)
  const figure = (metric: string): PageFigure => {
    const read = pageFigureOf(dailyFigure(ctx, { metric, agg: 'sum', on: localDate, partial, asOfMs: null }), true)
    const observed = new Set(observedDays(metric))
    const strip = read.strip!.map((day) => (observed.has(day.localDate) ? day : { ...day, value: null, standing: null, judged: null }))
    return observed.has(localDate) ? { ...read, strip } : { ...read, standing: null, judged: null, strip }
  }
  const minutes = (level: string) =>
    q.series({ metric: `active_zone_minutes_${level}`, agg: 'sum', from: localDate, to: localDate }).points[0]?.value
  const [fatBurn, cardio, peak] = [minutes('fat_burn'), minutes('cardio'), minutes('peak')]
  return {
    localDate, today,
    distance: figure('distance'),
    activeEnergy: figure('active_energy'),
    stepsDays: observedDays('steps'),
    zoneMinutes: fatBurn === undefined && cardio === undefined && peak === undefined
      ? null : { fatBurn: fatBurn ?? 0, cardio: cardio ?? 0, peak: peak ?? 0 },
  }
}
