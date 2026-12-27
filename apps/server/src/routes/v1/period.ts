import type { FastifyInstance } from 'fastify'
import { balanceOf, balanceWeeks, carriedByOf, countsOf, drawnByWeeks, highOf, isRolling, judge, lowOf, mostOutside, nightMonths, skinDeviationOf, standingOf, standingOfChange, TYPE_COUNT_DIRECTION, vitalsSummaryOf, vo2TrendOf, workoutMonths } from '@haelan/core'
import type {
  ActivityDay, ActivityPeriod, BodyFigure, HealthDay, HealthEvent, HealthPeriod, PeriodChange, PeriodFigure, PeriodRange, PeriodStripPoint, RecoveryPeriod, SleepPeriod,
  WeightPeriod,
} from '@haelan/core'
import {
  personAndToday, personIdOf, personQueryOf, requireString, roundBandBy, roundBandTo, roundHrvDeviationDay, roundMetricValue, roundMetricValueOrNull, roundPageFigure,
  roundTo, roundToOrNull, roundToStep, sendHashed, standingAfterRounding,
} from './shared.ts'

interface PersonParams { personId: string }
interface DayParams extends PersonParams { localDate: string }
export interface PeriodQuery { range?: string, anchor?: string, source?: string }

export type Round = (value: number) => number

export const roundedOrNull = (round: Round, value: number | null): number | null => (value === null ? null : round(value))

/** One strip point rounded, and re-judged against its own rounded band. */
function roundPoint(round: Round, direction: PeriodFigure['direction'], point: PeriodStripPoint): PeriodStripPoint {
  const value = roundedOrNull(round, point.value)
  const band = roundBandBy(round, point.band)
  const standing = standingAfterRounding(point.standing, value, band)
  return { ...point, value, band, standing, judged: judge(standing, direction) }
}

/**
 * A period figure at its own precision, with every verdict taken again from the rounded numbers,
 * the rule roundPageFigure follows: the value, total and usual, the total against its own usual, then each daily and weekly point
 * against its own rounded band. The counts are recomputed from the rounded daily points last, so
 * "12 within" always matches the dots the page draws. `reason` stays: rounding never turns a
 * non-null band null, so it cannot change why a figure is or is not judged.
 *
 * `round` replaces the precision for a figure printed in steps of more than one, such as 10 kcal.
 */
export function roundPeriodFigure(f: PeriodFigure, round: Round = (value) => roundTo(f.precision, value)): PeriodFigure {
  const { direction } = f
  const value = roundedOrNull(round, f.value)
  const usual = roundBandBy(round, f.usual)
  const standing = standingAfterRounding(f.standing, value, usual)
  const total = roundedOrNull(round, f.total)
  const usualTotal = roundBandBy(round, f.usualTotal)
  const totalStanding = standingAfterRounding(f.totalStanding, total, usualTotal)
  const daily = f.daily.map((p) => roundPoint(round, direction, p))
  return {
    ...f,
    value,
    total,
    usual,
    usualTotal,
    totalStanding,
    totalJudged: judge(totalStanding, direction),
    standing,
    judged: judge(standing, direction),
    daily,
    weekly: f.weekly === null ? null : f.weekly.map((p) => roundPoint(round, direction, p)),
    counts: countsOf(daily),
  }
}

const roundOrNull = (f: PeriodFigure | null) => (f === null ? null : roundPeriodFigure(f))

/** The change against an earlier period, taken again from the two rounded numbers, as /insights sends its delta. */
export function roundChange(
  change: PeriodChange, hero: PeriodFigure, round: Round = (value) => roundTo(hero.precision, value),
): PeriodChange {
  const value = roundedOrNull(round, change.value)
  const delta = hero.value === null || value === null ? null : round(hero.value - value)
  return { ...change, value, delta }
}

/**
 * The Sleep overview at the wire's precision. Every figure goes through roundPeriodFigure; the
 * numbers taken from the hero (the longest night, the changes, the balance and its weeks, the nights
 * list and its months) are taken again from the rounded hero, so none of them can disagree with a
 * dot the page draws. A month's mean is rounded as the hero is; a night's weekend flag is a date's,
 * which rounding cannot touch.
 */
export function roundSleepPeriod(p: SleepPeriod): SleepPeriod {
  const hero = roundPeriodFigure(p.hero)
  const bedtime = roundOrNull(p.schedule.bedtime)
  const waketime = roundOrNull(p.schedule.waketime)
  const valueOn = (f: PeriodFigure | null) => {
    const by = new Map((f?.daily ?? []).map((d) => [d.from, d]))
    return (date: string) => by.get(date) ?? null
  }
  const heroOn = valueOn(hero)
  const bedOn = valueOn(bedtime)
  const wakeOn = valueOn(waketime)
  const { shares } = p.stages
  const side = (s: SleepPeriod['schedule']['sides']['weekday']) =>
    (s === null ? null : { ...s, bedtimeMinutes: roundTo(0, s.bedtimeMinutes), waketimeMinutes: roundTo(0, s.waketimeMinutes) })
  let balance: SleepPeriod['balance'] = null
  if (p.balance !== null) {
    const zeroMinutes = roundMetricValue('sleep_asleep_minutes', p.balance.zeroLine.minutes)
    const balanced = balanceOf(hero.daily.map((d) => d.value), zeroMinutes)
    balance = {
      zeroLine: { ...p.balance.zeroLine, minutes: zeroMinutes }, values: balanced.values, total: balanced.total,
      weekly: balanceWeeks(hero.daily.map((d) => d.from), balanced.values, p.period.range),
    }
  }
  return {
    ...p,
    hero,
    high: highOf(hero.daily),
    previous: roundChange(p.previous, hero),
    yearEarlier: roundChange(p.yearEarlier, hero),
    figures: p.figures.map((f) => roundPeriodFigure(f)),
    stages: {
      deep: roundOrNull(p.stages.deep), light: roundOrNull(p.stages.light),
      rem: roundOrNull(p.stages.rem), awake: roundOrNull(p.stages.awake),
      shares: shares === null ? null
        : { deep: roundTo(3, shares.deep), light: roundTo(3, shares.light), rem: roundTo(3, shares.rem), awake: roundTo(3, shares.awake) },
    },
    schedule: {
      bedtime, waketime, variability: roundOrNull(p.schedule.variability),
      sides: { weekday: side(p.schedule.sides.weekday), weekend: side(p.schedule.sides.weekend) },
    },
    balance,
    mornings: p.mornings.map((f) => roundPeriodFigure(f)),
    more: p.more.map((f) => roundPeriodFigure(f)),
    nights: p.nights.map((row) => {
      const point = heroOn(row.localDate)
      const judged = point?.judged ?? null
      return {
        ...row,
        asleepMinutes: point?.value ?? null,
        bedtimeMinutes: bedOn(row.localDate)?.value ?? null,
        waketimeMinutes: wakeOn(row.localDate)?.value ?? null,
        standing: point?.standing ?? null,
        judged,
        good: judged === 'better',
      }
    }),
    months: nightMonths(hero.daily).map((m) => ({ ...m, asleepMinutes: roundToOrNull(hero.precision, m.asleepMinutes) })),
  }
}

/**
 * The Activity overview at the wire's precision, by the Sleep rule for its figures. Workouts are
 * whole seconds, metres, kcal, bpm and seconds per km, and the month headers are summed again from
 * the rounded rows, so a header's time is the sum of the times its rows print. A type's usual count is fractional (each earlier block is
 * scaled to the period's length), so it is sent to a tenth and the type's standing is taken again
 * from that rounded band. VO2 max goes to the tenth its readings carry, with its trend recomputed
 * from the two numbers sent.
 */
export function roundActivityPeriod(p: ActivityPeriod): ActivityPeriod {
  const hero = roundPeriodFigure(p.hero)
  const { vo2max } = p
  const workouts = p.workouts.map((w) => ({
    ...w,
    durationSeconds: roundToOrNull(0, w.durationSeconds),
    distanceMeters: roundToOrNull(0, w.distanceMeters),
    caloriesKcal: roundToOrNull(0, w.caloriesKcal),
    averageHeartRateBpm: roundToOrNull(0, w.averageHeartRateBpm),
    paceSecondsPerKm: roundToOrNull(0, w.paceSecondsPerKm),
    elevationGainMeters: roundToOrNull(0, w.elevationGainMeters),
    // `rate` arrives rounded to its figure's precision (core's sessionRateOf), as on every route
    // that sends a session.
  }))
  return {
    ...p,
    hero,
    high: highOf(hero.daily),
    previous: roundChange(p.previous, hero),
    yearEarlier: roundChange(p.yearEarlier, hero),
    figures: p.figures.map((f) => roundPeriodFigure(f)),
    intensity: {
      light: roundOrNull(p.intensity.light), moderate: roundOrNull(p.intensity.moderate), vigorous: roundOrNull(p.intensity.vigorous),
    },
    zoneMinutes: {
      fatBurn: roundOrNull(p.zoneMinutes.fatBurn), cardio: roundOrNull(p.zoneMinutes.cardio), peak: roundOrNull(p.zoneMinutes.peak),
    },
    heartRateZones: {
      light: roundOrNull(p.heartRateZones.light), moderate: roundOrNull(p.heartRateZones.moderate),
      vigorous: roundOrNull(p.heartRateZones.vigorous), peak: roundOrNull(p.heartRateZones.peak),
      hard: roundOrNull(p.heartRateZones.hard),
    },
    maxHeartRate: roundOrNull(p.maxHeartRate),
    workouts,
    workoutMonths: workoutMonths(workouts),
    types: p.types.map((t) => {
      const usualCount = roundBandTo(1, t.usualCount)
      const standing = standingOf(t.count, usualCount, p.period.partial)
      return {
        ...t,
        seconds: roundTo(0, t.seconds),
        distanceMeters: roundToOrNull(0, t.distanceMeters),
        usualCount,
        standing,
        judged: judge(standing, TYPE_COUNT_DIRECTION),
      }
    }),
    cardioLoad: roundOrNull(p.cardioLoad),
    vo2max: vo2max === null ? null : (() => {
      const latest = roundTo(1, vo2max.latest)
      const earlier = roundToOrNull(1, vo2max.earlier)
      return { ...vo2max, latest, earlier, trend: vo2TrendOf(latest, earlier) }
    })(),
    more: p.more.map((f) => roundPeriodFigure(f)),
  }
}

/**
 * The Recovery overview at the wire's precision. The hero and the figures go through
 * roundPeriodFigure; the high, the low and the changes are taken again from the rounded hero, as
 * the Sleep overview does, and so is carriedBy: its direction follows the hero's standing, which
 * rounding can move to within. The index is already a whole number. The stretch's rolling mean and band
 * are HRV in milliseconds, so they go to that metric's precision. A tap panel input's points are
 * what the explanation prints, to a tenth; its contribution is a z-scale quantity the page never
 * prints, kept to a thousandth only so the hashed body stays stable. Everything else (the band
 * names, the runs, the run, the method) is a date, a name or a constant, which rounding cannot touch.
 */
export function roundRecoveryPeriod(p: RecoveryPeriod): RecoveryPeriod {
  const hero = roundPeriodFigure(p.hero)
  return {
    ...p,
    hero,
    high: highOf(hero.daily),
    low: lowOf(hero.daily),
    previous: roundChange(p.previous, hero),
    yearEarlier: roundChange(p.yearEarlier, hero),
    carriedBy: carriedByOf(p.days, hero.value, hero.standing),
    figures: p.figures.map((f) => roundPeriodFigure(f)),
    sleep: roundOrNull(p.sleep),
    stretch: p.stretch === null ? null : {
      ...p.stretch,
      days: p.stretch.days.map(roundHrvDeviationDay),
      weeks: p.stretch.weeks === null ? null
        : p.stretch.weeks.map((w) => ({ ...w, point: w.point === null ? null : roundHrvDeviationDay(w.point) })),
    },
    days: p.days.map((d) => ({
      ...d,
      inputs: d.inputs.map((x) => ({ ...x, points: roundTo(1, x.points), contribution: roundTo(3, x.contribution) })),
    })),
  }
}

/**
 * The Health overview at the wire's precision. The hero and the vitals go through
 * roundPeriodFigure; the changes and the high are taken again from the rounded hero, and the
 * summary from the vitals' rounded verdicts, so it counts the verdicts the rows show. A reading
 * taken by hand goes to its own metric's precision, and an ECG's rate to a whole number. The days
 * need no rounding: core counted them from rounded values and bands, so each already equals the row
 * dots drawn outside, but for a day counted by the breathing rate its row does not show.
 */
export function roundHealthPeriod(p: HealthPeriod): HealthPeriod {
  const hero = roundPeriodFigure(p.hero)
  const vitals = p.vitals.map((f) => roundPeriodFigure(f))
  return {
    ...p,
    summary: vitalsSummaryOf(vitals),
    hero,
    high: mostOutside(hero, p.days),
    previous: roundChange(p.previous, hero),
    yearEarlier: roundChange(p.yearEarlier, hero),
    vitals,
    skinTemperatureDeviation: skinDeviationOf(vitals),
    other: p.other.map((o) => ({ ...o, latest: { ...o.latest, value: roundMetricValue(o.metric, o.latest.value) } })),
    events: p.events.map(roundEvent),
  }
}

const roundEvent = (e: HealthEvent): HealthEvent => ({ ...e, heartRateBpm: roundMetricValueOrNull('ecg_heart_rate', e.heartRateBpm) })

/**
 * One day of Health at the wire's precision. Core judged, counted and ordered the vitals on rounded
 * numbers already, so they are left as they are; only the newest readings and an ECG's rate are not.
 */
export function roundHealthDay(day: HealthDay): HealthDay {
  const { ecg, rhythm, bloodGlucose, bodyTemperature } = day.latest
  const reading = <R extends { value: number, precision: number }>(r: R | null): R | null =>
    (r === null ? null : { ...r, value: roundTo(r.precision, r.value) })
  return {
    ...day,
    latest: {
      ecg: ecg === null ? null : roundEvent(ecg), rhythm: rhythm === null ? null : roundEvent(rhythm),
      bloodGlucose: reading(bloodGlucose), bodyTemperature: reading(bodyTemperature),
    },
  }
}

/** One day of Activity at the wire's precision, each figure judged again on its rounded numbers. */
export function roundActivityDay(day: ActivityDay): ActivityDay {
  const { zoneMinutes: zones } = day
  return {
    ...day,
    distance: roundPageFigure(day.distance),
    activeEnergy: roundPageFigure(day.activeEnergy),
    zoneMinutes: zones === null ? null : {
      fatBurn: roundMetricValue('active_zone_minutes_fat_burn', zones.fatBurn),
      cardio: roundMetricValue('active_zone_minutes_cardio', zones.cardio),
      peak: roundMetricValue('active_zone_minutes_peak', zones.peak),
    },
  }
}

/** A weight to 100 g and a share to 0.1 point, the units the Weight page prints. Adding 0 turns a -0 into 0. */
export function roundBody(unit: BodyFigure['unit'], value: number): number {
  return (unit === 'grams' ? roundToStep(100, value) : roundTo(1, value) + 0)
}

const roundBodyOrNull = (unit: BodyFigure['unit'], value: number | null) => (value === null ? null : roundBody(unit, value))

const roundLinePoints = (unit: BodyFigure['unit'], points: BodyFigure['points']) =>
  points.map((p) => ({ ...p, reading: roundBody(unit, p.reading), line: roundBody(unit, p.line) }))

function roundBodyFigure(f: BodyFigure): BodyFigure {
  return {
    ...f, value: roundBody(f.unit, f.value), change: roundBodyOrNull(f.unit, f.change), points: roundLinePoints(f.unit, f.points),
  }
}

/**
 * The Weight overview at the wire's precision. The rest's value is taken again as the rounded weight
 * less the rounded fat, so the printed parts add up to the printed weight, and the standing from the
 * rounded change and edges, so it agrees with the numbers beside it. `direction` stays: core decided
 * it on the exact values, against the person's own swings, which are not sent.
 */
export function roundWeightPeriod(p: WeightPeriod): WeightPeriod {
  const weight = p.weight === null ? null : roundBodyFigure(p.weight)
  const figures = p.parts.map(roundBodyFigure)
  const fatMass = figures.find((f) => f.metric === 'fat_mass')
  const parts = figures.map((f) => (
    f.metric === 'rest_mass' && weight !== null && fatMass !== undefined ? { ...f, value: weight.value - fatMass.value } : f
  ))
  let usual: WeightPeriod['usual'] = null
  if (p.usual !== null) {
    const low = roundBody('grams', p.usual.low)
    const high = roundBody('grams', p.usual.high)
    const change = weight?.change ?? null
    const standing = p.usual.standing === null || change === null ? null : standingOfChange(change, low, high)
    usual = { ...p.usual, low, high, standing }
  }
  const month = <M extends { mean: number }>(m: M): M => ({ ...m, mean: roundBody('grams', m.mean) })
  return {
    ...p,
    weight,
    usual,
    yearAgo: {
      line: roundBodyOrNull('grams', p.yearAgo.line),
      change: roundBodyOrNull('grams', p.yearAgo.change),
      points: roundLinePoints('grams', p.yearAgo.points),
    },
    last: p.last === null ? null : { ...p.last, value: roundBody('grams', p.last.value) },
    parts,
    months: p.months.map(month),
    highest: p.highest === null ? null : month(p.highest),
    lowest: p.lowest === null ? null : month(p.lowest),
    readings: p.readings.map((r) => ({
      ...r, weight: roundBodyOrNull('grams', r.weight), bodyFat: roundBodyOrNull('percent', r.bodyFat),
    })),
  }
}

const isFigure = (value: unknown): value is PeriodFigure =>
  typeof value === 'object' && value !== null && 'daily' in value && 'counts' in value && 'precision' in value

/** Applies `trim` to every figure inside `value`, however deep (a section of figures, an array of them), leaving everything else alone. */
export function trimFigures(value: unknown, trim: (f: PeriodFigure) => PeriodFigure): unknown {
  if (isFigure(value)) return trim(value)
  if (Array.isArray(value)) return value.map((v) => trimFigures(v, trim))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trimFigures(v, trim)]))
  }
  return value
}

/** The longest stretch of days sent beside weeks without a value: a month, drawn by its days anyway. */
const FIRST_DAYS = 31

/**
 * A figure on a range drawn by weeks: its weeks alone. In somebody's first days no week has enough
 * of them for a value and the weeks draw nothing, so those days go along, from the first with a
 * value to the last. A figure that is only now and then recorded all year does not get its days.
 */
function byItsWeeks(f: PeriodFigure): PeriodFigure {
  const has = (point: PeriodFigure['daily'][number]) => point.value !== null
  if (f.weekly === null || f.weekly.some(has)) return { ...f, daily: [] }
  const recorded = f.daily.filter(has)
  const days = f.daily.filter((day) => recorded.length > 0 && day.from >= recorded[0]!.from && day.from <= recorded.at(-1)!.from)
  return { ...f, daily: days.length > FIRST_DAYS ? [] : days }
}

/**
 * Drops the strips the page never draws, after rounding and recounting, so the body stays near
 * 150 kB at a month and 250 kB at a year rather than the megabyte a year of daily points in every
 * figure came to on the demo (M10b Task 6). A `more` figure is drawn as a bar and its counts, on
 * every range, so it sends no strip at all. On the ranges drawn by weeks every other figure is drawn
 * by its weeks, so it keeps `weekly` and sends no days but somebody's first (byItsWeeks). The hero
 * keeps its days on every range: the balance, the steps heatmap and the tap panel all read them. `counts` were taken from the
 * rounded days before this runs, so they still describe the days a figure no longer sends.
 *
 * The Recovery overview's stretch is drawn by its weeks there too, so it sends `stretch.days: []`
 * and keeps `weeks`, `runs` and `run`; its scored days (`days`, the tap panel's) go to `[]` as
 * well. Its `high`, `low` and `carriedBy` were taken from the full days before this runs. The Health
 * overview's `days` go the same way, but for somebody's first ones (trimHealth), and its `high` was
 * taken from them first too.
 */
export function trimForWire<P extends SleepPeriod | ActivityPeriod | RecoveryPeriod | HealthPeriod>(payload: P, range: PeriodRange): P {
  const byWeek = drawnByWeeks(range)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(payload)) {
    // The Recovery overview's own sections hold no PeriodFigure, so they are named here rather
    // than left to trimFigures' shape test, which a later field of theirs could start to satisfy.
    if (key === 'hero' || key === 'method') out[key] = value
    else if (key === 'days') out[key] = byWeek ? [] : value
    else if (key === 'stretch') out[key] = byWeek && value !== null ? { ...(value as RecoveryPeriod['stretch']), days: [] } : value
    else if (key === 'more') out[key] = trimFigures(value, (f) => ({ ...f, daily: [], weekly: null }))
    else out[key] = byWeek ? trimFigures(value, byItsWeeks) : value
  }
  return out as P
}

const BREATHING = ['respiratory_rate', 'sleep_respiratory_rate']

/**
 * trimForWire for the Health overview. Where the breathing row sends somebody's first days in place of
 * its weeks, those days go along in `days`, since a day can count the other breathing rate than its
 * row's (`days[].breathing`). A day's count is said out of how many (`days[].of`), so every counted
 * day goes along where no week of the count has a value and it is drawn by its days, and otherwise,
 * on a rolling range, the day that stands alone among the weeks: twelve months are 52 weeks and a day.
 */
export function trimHealth(payload: HealthPeriod, range: PeriodRange): HealthPeriod {
  const out = trimForWire(payload, range)
  if (!drawnByWeeks(range)) return out
  if (!payload.hero.weekly?.some((week) => week.value !== null)) return { ...out, days: payload.days }
  const sent = new Set([
    ...out.vitals.filter((f) => BREATHING.includes(f.metric)).flatMap((f) => f.daily),
    ...(isRolling(range) ? payload.hero.weekly.filter((week) => week.from === week.to) : []),
  ].map((point) => point.from))
  return { ...out, days: payload.days.filter((day) => sent.has(day.localDate)) }
}

/** The source a read is narrowed to, undefined for the merge. */
export const sourceOf = (source: string | undefined): string | undefined => (source === 'all' ? undefined : source)

/**
 * The range, anchor and source every period read takes. Only their presence is checked here: core's
 * period reads refuse an unknown range (`day` included), a malformed anchor and a period that
 * starts after today, each with a ConfigError (400). `all` (or no source) is the merge;
 * any other value is passed through, and core refuses an unknown or derived source name with a 400,
 * as /insights does.
 */
export function periodQuery(query: PeriodQuery): { range: PeriodRange, anchor: string, source: string | undefined } {
  // Narrowed by cast only: core refuses a range outside PERIOD_RANGES before it reads anything.
  const range = requireString(query.range, 'range') as PeriodRange
  const anchor = requireString(query.anchor, 'anchor')
  return { range, anchor, source: sourceOf(query.source) }
}

/**
 * The overview reads of Sleep, Activity, Recovery, Health and Weight. `range` is one of core's
 * PERIOD_RANGES: `week`, `month`, `3months` or `year`, the calendar period `anchor` falls in, or
 * `7days`, `30days`, `90days` or `12months`, the days up to and including `anchor`. Hashed rather
 * than stamped, as the detail pages are: a Sleep or Activity body mixes sessions and daily rows, and
 * the others keep to the same rule.
 *
 * `health/day` and `activity/day` are one day of those two pages, today included. A malformed day or
 * one after today is a 400 from core; a day without data answers with nothing in it.
 */
export function registerPeriodRoutes(app: FastifyInstance): void {
  app.get<{ Params: PersonParams, Querystring: PeriodQuery }>('/p/:personId/sleep/period', async (request, reply) => {
    const { person, today } = personAndToday(app, personIdOf(request))
    const { range, anchor, source } = periodQuery(request.query)
    const period = personQueryOf(request).sleepPeriod({
      range, anchor, today, source,
      sleepTargetMinutes: person.sleepTargetMinutes, sleepUseBaseline: person.sleepUseBaseline,
    })
    return sendHashed(reply, request, trimForWire(roundSleepPeriod(period), range))
  })

  app.get<{ Params: PersonParams, Querystring: PeriodQuery }>('/p/:personId/activity/period', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    const { range, anchor, source } = periodQuery(request.query)
    const period = personQueryOf(request).activityPeriod({ range, anchor, today, source })
    return sendHashed(reply, request, trimForWire(roundActivityPeriod(period), range))
  })

  app.get<{ Params: PersonParams, Querystring: PeriodQuery }>('/p/:personId/recovery/period', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    const { range, anchor, source } = periodQuery(request.query)
    const period = personQueryOf(request).recoveryPeriod({ range, anchor, today, source })
    return sendHashed(reply, request, trimForWire(roundRecoveryPeriod(period), range))
  })

  app.get<{ Params: PersonParams, Querystring: PeriodQuery }>('/p/:personId/health/period', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    const { range, anchor, source } = periodQuery(request.query)
    const period = personQueryOf(request).healthPeriod({ range, anchor, today, source })
    return sendHashed(reply, request, trimHealth(roundHealthPeriod(period), range))
  })

  app.get<{ Params: DayParams }>('/p/:personId/health/day/:localDate', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    return sendHashed(reply, request, roundHealthDay(personQueryOf(request).healthDay({ localDate: request.params.localDate, today })))
  })

  app.get<{ Params: DayParams }>('/p/:personId/activity/day/:localDate', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    return sendHashed(reply, request, roundActivityDay(personQueryOf(request).activityDay({ localDate: request.params.localDate, today })))
  })

  // Not trimmed: a Weight body has no PeriodFigure, and the page draws every point it carries.
  app.get<{ Params: PersonParams, Querystring: PeriodQuery }>('/p/:personId/weight/period', async (request, reply) => {
    const { today } = personAndToday(app, personIdOf(request))
    const { range, anchor, source } = periodQuery(request.query)
    const period = personQueryOf(request).weightPeriod({ range, anchor, today, source })
    return sendHashed(reply, request, roundWeightPeriod(period))
  })
}
