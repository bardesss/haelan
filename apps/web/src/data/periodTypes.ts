// Mirrors the wire shape of packages/core/src/query/periodFigure.ts, sleepPeriod.ts, activityPeriod.ts, recoveryPeriod.ts,
// healthPeriod.ts (with vitalsCount.ts and healthEvents.ts), weightPeriod.ts (with bodyLine.ts), nutritionPeriod.ts and nutritionDay.ts, after
// apps/server/src/routes/v1/period.ts (nutrition.ts for the last two) rounds, re-judges and trims it, field for field rather
// than imported: @haelan/core's root export pulls in better-sqlite3 and drizzle, which have no business in a browser bundle
// (the precedent is useNightPage.ts).
import type { GlanceBaseline, GlanceStanding } from './useGlance.js'
import type { SessionRate } from '@haelan/core/exercise-category'

export type { GlanceBaseline, GlanceStanding }

export type PeriodRange = 'week' | 'month' | '3months' | 'year'
export type FigureDirection = 'up' | 'down' | 'neutral'
export type Judged = 'better' | 'worse' | null

export interface PeriodWindow { unit: 'week' | 'month' | 'quarter' | 'year', count: number, from: string, to: string }
export interface PeriodUsual extends GlanceBaseline { window: PeriodWindow, periods: number }
export interface DayCounts { within: number, above: number, below: number, unjudged: number }

export interface PeriodStripPoint {
  from: string
  to: string
  value: number | null
  band: GlanceBaseline | null
  standing: GlanceStanding | null
  judged: Judged
  days: number
  /** How many of `days` rest on the intraday average rather than the device's own daily summary (the
   *  series read's `filled`): 1 on such a day, the count on a week with an average. Absent for none. */
  filledDays?: number
}

export type PeriodReason = 'no-data' | 'too-few-days' | 'thin-usual' | null

export interface PeriodFigure {
  metric: string
  unit: string
  precision: number
  direction: FigureDirection
  /** What value and usual are an average of: a day, a week's worth, or the whole period's worth (the nap count). */
  per: 'day' | 'week' | 'period'
  value: number | null
  total: number | null
  days: number
  usual: PeriodUsual | null
  /** An additive figure's usual for its total, a whole period's worth; thin exactly when `usual` is. */
  usualTotal: PeriodUsual | null
  /** `total` against `usualTotal`; null while the period runs. */
  totalStanding: GlanceStanding | null
  totalJudged: Judged
  standing: GlanceStanding | null
  judged: Judged
  reason: PeriodReason
  counts: DayCounts
  /** Empty on every figure but the hero on 3months and year, and on every `more` figure. */
  daily: PeriodStripPoint[]
  /** Set on 3months and year only, and never on a `more` figure. */
  weekly: PeriodStripPoint[] | null
}

export interface PeriodHigh { localDate: string, value: number, good: boolean }
export interface PeriodChange { from: string, to: string, value: number | null, delta: number | null }
export interface PeriodHeader {
  range: PeriodRange
  from: string
  to: string
  today: string
  periodDays: number
  daysSoFar: number
  partial: boolean
}

export interface ZeroLine { minutes: number, source: 'baseline' | 'target' }

export interface SleepListRow {
  localDate: string
  sourceId: string
  asleepMinutes: number | null
  bedtimeMinutes: number | null
  waketimeMinutes: number | null
  standing: GlanceStanding | null
  judged: Judged
  good: boolean
  /** Filed under a Saturday or Sunday morning: core's rule, the schedule's weekend colour. */
  weekend: boolean
}

/** A Monday-to-Sunday week of the balance, clipped to the period: its nights' signed minutes added up. */
export interface BalanceWeek { from: string, to: string, value: number | null }
/** A calendar month of the nights list ("2026-08"), its nights with a time asleep and their mean. */
export interface NightMonth { month: string, nights: number, asleepMinutes: number | null }

export interface ScheduleSide { bedtimeMinutes: number, waketimeMinutes: number, nights: number }
export interface ScheduleSides { weekday: ScheduleSide | null, weekend: ScheduleSide | null }

export interface SleepPeriodData {
  period: PeriodHeader
  hero: PeriodFigure
  high: PeriodHigh | null
  previous: PeriodChange
  yearEarlier: PeriodChange
  figures: PeriodFigure[]
  stages: {
    deep: PeriodFigure | null
    light: PeriodFigure | null
    rem: PeriodFigure | null
    awake: PeriodFigure | null
    shares: { deep: number, light: number, rem: number, awake: number } | null
  }
  schedule: {
    bedtime: PeriodFigure | null
    waketime: PeriodFigure | null
    variability: PeriodFigure | null
    sides: ScheduleSides
  }
  balance: { zeroLine: ZeroLine, values: (number | null)[], total: number, weekly: BalanceWeek[] } | null
  mornings: PeriodFigure[]
  more: PeriodFigure[]
  nights: SleepListRow[]
  /** Newest first: the nights list's month headers on 3 months and a year. */
  months: NightMonth[]
}

export interface WorkoutListRow {
  id: string
  sourceId: string
  localDate: string
  startMs: number
  endMs: number
  type: string | null
  /** The workout's own title, sent only for one without a type. */
  name?: string
  durationSeconds: number | null
  distanceMeters: number | null
  caloriesKcal: number | null
  averageHeartRateBpm: number | null
  paceSecondsPerKm: number | null
  elevationGainMeters: number | null
  /** Some figure on the row came from the phone's samples; absent from an older payload. */
  filled?: boolean
  excluded: boolean
  /** The workout's rate as its category reads it, rounded (core's sessionRateOf); null for none,
   *  absent from a capture older than it. */
  rate?: SessionRate | null
  /** Its page cannot be opened, so its row is no link. Only the demo's capture sets it
   *  (demo/capture/slice.ts); no server sends it. */
  noPage?: true
}

/** A calendar month of the workouts list ("2026-08"): its counted workouts and their time. */
export interface WorkoutMonth { month: string, count: number, seconds: number }

export interface TypeTotal {
  type: string | null
  count: number
  seconds: number
  distanceMeters: number | null
  /** Fractional: each earlier block is scaled to the period's length. */
  usualCount: PeriodUsual | null
  standing: GlanceStanding | null
  /** More of a type than usual is the better side. */
  judged: Judged
}

export interface Vo2Trend {
  metric: string
  latest: number
  latestDate: string
  earlier: number | null
  earlierDate: string | null
  trend: 'rising' | 'falling' | 'steady' | null
}

export interface ActivityPeriodData {
  period: PeriodHeader
  /** Steps, per day. */
  hero: PeriodFigure
  high: PeriodHigh | null
  previous: PeriodChange
  yearEarlier: PeriodChange
  workoutCount: number
  figures: PeriodFigure[]
  intensity: { light: PeriodFigure | null, moderate: PeriodFigure | null, vigorous: PeriodFigure | null }
  zoneMinutes: { fatBurn: PeriodFigure | null, cardio: PeriodFigure | null, peak: PeriodFigure | null }
  /** `hard` is the vigorous and peak zones summed a day ("intensief of piek"). */
  heartRateZones: {
    light: PeriodFigure | null, moderate: PeriodFigure | null, vigorous: PeriodFigure | null, peak: PeriodFigure | null
    hard: PeriodFigure | null
  }
  /** Each day's highest heart rate, averaged over the period. */
  maxHeartRate: PeriodFigure | null
  /** Newest first, every workout of the period, excluded ones included. */
  workouts: WorkoutListRow[]
  /** Newest first, a month each that has a counted workout: the list's month headers on 3 months and a year. */
  workoutMonths: WorkoutMonth[]
  types: TypeTotal[]
  cardioLoad: PeriodFigure | null
  /** The days whose zone minutes, and the cardio load built from them, rest on the formula: the heart-rate zones caption counts them. */
  zoneFormulaDays: string[]
  vo2max: Vo2Trend | null
  more: PeriodFigure[]
}

export type RecoveryBand = 'low' | 'below' | 'usual' | 'above' | 'high'
export type RecoveryInputKey = 'hrv' | 'restingHeartRate' | 'sleep' | 'respiratoryRate'

/** One input of a scored day: its weight, its points to a tenth and its contribution to a thousandth. */
export interface RecoveryInput { key: RecoveryInputKey, weight: number, points: number, contribution: number }
/** One scored day, for the tap panel. Sent on week and month only; `[]` on 3 months and a year. */
export interface RecoveryDay { localDate: string, score: number, band: RecoveryBand, inputs: RecoveryInput[] }

export type HrvSide = 'below' | 'within' | 'above'
export type HrvDeviationDay =
  | { localDate: string, measured: true, rolling: number, band: { low: number, high: number }, side: HrvSide }
  | { localDate: string, measured: false, reason: 'thin-week' | 'thin-baseline' | 'flat-baseline' }
export interface HrvDeviationRun {
  side: 'below' | 'above'
  days: number
  capped: boolean
  since: string
  sideNights: number
  weekReadings: number
  filledDays: number
}

/** A run of the HRV stretch inside the period: its first and last measured days there. */
export interface HrvStretchSpan { from: string, to: string, side: 'below' | 'above' }
/** A Monday-to-Sunday week of the stretch, clipped to the period: its last measured day, null with none. */
export interface HrvStretchWeek { from: string, to: string, point: HrvDeviationDay | null }
export interface RecoveryStretch {
  /** Empty on 3 months and a year. */
  days: HrvDeviationDay[]
  /** Set on 3 months and a year only. */
  weeks: HrvStretchWeek[] | null
  runs: HrvStretchSpan[]
  run: HrvDeviationRun | null
}
export interface RecoveryMethod {
  weights: Record<RecoveryInputKey, number>
  usualBand: { low: number, high: number }
  baselineDays: number
  stretch: { weekDays: number, minReadings: number, band: number, minRun: number, lookbackDays: number }
}

export interface RecoveryPeriodData {
  period: PeriodHeader
  hero: PeriodFigure
  high: PeriodHigh | null
  low: PeriodHigh | null
  previous: PeriodChange
  yearEarlier: PeriodChange
  carriedBy: RecoveryInputKey | null
  /** Resting heart rate, HRV, breathing rate, those with days. */
  figures: PeriodFigure[]
  /** Null when no day of the period is measured. */
  stretch: RecoveryStretch | null
  /** Every scored day, oldest first; `[]` on 3 months and a year. */
  days: RecoveryDay[]
  method: RecoveryMethod
}

/** A day with enough judged vitals: how many were outside their usual, above or below, out of those judged. */
export interface VitalsDay { localDate: string, outside: number, of: number }
/** The period's verdict over the vitals' own standings; `reason` says why when none is judged. */
export interface VitalsSummary { outside: number, of: number, reason: PeriodReason }
export type VitalsHigh = PeriodHigh & { of: number }
/** A reading taken by hand now and then: its latest in the period and how many days have one. Never judged. */
export interface OtherReading {
  metric: 'blood_glucose' | 'core_body_temperature', unit: string, precision: number
  latest: { localDate: string, value: number }, days: number
}

/** An ECG or an irregular rhythm alert the device recorded. `result` and `heartRateBpm` are an ECG's, null when it has none. */
export interface HealthEvent {
  id: string
  kind: 'ecg' | 'irregular_rhythm'
  localDate: string
  startedAtMs: number
  startedAtOffsetMinutes: number
  endedAtMs: number | null
  endedAtOffsetMinutes: number | null
  /** The classification as stored. */
  result: string | null
  heartRateBpm: number | null
}

export interface HealthPeriodDay extends VitalsDay {
  /** Only on a day whose breathing rate is not its row's: the one it counts, or null when it counts none though the row has a point. */
  breathing?: { metric: 'sleep_respiratory_rate', value: number, standing: GlanceStanding | null, judged: Judged } | null
}

export interface HealthPeriodData {
  period: PeriodHeader
  summary: VitalsSummary
  /** The number of vitals outside per day, against the person's own usual count. */
  hero: PeriodFigure
  /** The day with the most vitals outside; null when no day had any. */
  high: VitalsHigh | null
  previous: PeriodChange
  yearEarlier: PeriodChange
  /** Resting heart rate, HRV, breathing rate, SpO2, skin temperature, those with days. On 3 months and a year `daily` is `[]`, unless no week has a value yet. */
  vitals: PeriodFigure[]
  /** Every counted day, oldest first. On 3 months and a year `[]`, or somebody's first days where the breathing rate sends its days. */
  days: HealthPeriodDay[]
  other: OtherReading[]
  /** Newest local day first, on every range; no count or verdict above includes them. */
  events: HealthEvent[]
  method: { baselineDays: number, minVitals: number }
}

export interface LinePoint { localDate: string, reading: number, line: number, restart: boolean }
export type BodyDirection = 'up' | 'down' | 'steady'
export type BodyReason = 'few-readings' | 'few-surprises' | null
/** `fat_mass` and `rest_mass` are worked out from weight and body fat; the others are what the scale sent. */
export type BodyMetric = 'weight' | 'body_fat' | 'fat_mass' | 'rest_mass' | 'lean_mass' | 'body_water' | 'bone_mass'

/** The weight or one of its parts over the period. Grams to 100 g, percent to 0.1. */
export interface BodyFigure {
  metric: BodyMetric
  unit: 'grams' | 'percent'
  /** The line at the period's last reading. */
  value: number
  lastDate: string
  change: number | null
  /** Set when the change does not start at the period's start. */
  since: string | null
  direction: BodyDirection | null
  reason: BodyReason
  /** The last reading is over 30 days before the period's last day so far. */
  stale: boolean
  /** The period's own readings, oldest first. */
  points: LinePoint[]
}
export type ChangeStanding = 'within' | 'more' | 'less' | 'other'
export interface ChangeUsual { low: number, high: number, window: PeriodWindow, periods: number, standing: ChangeStanding | null }
export interface WeightMonth { month: string, mean: number }
/** `excludedBy` excluded the whole weigh-in, `bodyFatExcludedBy` its body fat alone. */
export interface WeightReading { localDate: string, weight: number | null, bodyFat: number | null, excludedBy: string | null, bodyFatExcludedBy: string | null }

export interface WeightPeriodData {
  period: PeriodHeader
  /** Whether any weight or body fat was read up to today, whichever period or source is asked for. An excluded day counts, for a chosen source only one it has a reading on. */
  measured: boolean
  weight: BodyFigure | null
  usual: ChangeUsual | null
  /** Why there is no usual; `partial` when the change does not start at the period's start. */
  usualReason: 'thin' | 'partial' | 'year' | null
  /** The line on the day a year before the last weigh-in, as the chart draws it, the change over the same days, and on week and month that period's points, dated last year. */
  yearAgo: { line: number | null, change: number | null, points: LinePoint[] }
  /** The last weigh-in up to the period's last day so far, also from before the period. */
  last: { localDate: string, value: number } | null
  /**
   * Body fat, fat in grams, lean mass, body water and bone mass, in that order, those with readings.
   * Without a lean mass reading in the period the rest, the weight less the fat, takes its place.
   */
  parts: BodyFigure[]
  /** Every calendar month with a weigh-in up to today, oldest first, whichever period is asked for. */
  months: (WeightMonth & { readings: number })[]
  highest: WeightMonth | null
  lowest: WeightMonth | null
  /** Newest first. A day whose weight is excluded stays listed, without figures, for a chosen source only when it was weighed on then. */
  readings: WeightReading[]
  /** `minMonthReadings` is missing from an answer cached before the server sent it. */
  method: { smoothingDays: number, gapDays: number, swingDays: number, minSurprises: number, minMonthReadings?: number }
}

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snacks'
/** `partly` looks partly logged and counts in no average; `confirmed` counts because the person said it was complete. */
export type FoodDayState = 'logged' | 'partly' | 'confirmed' | 'excluded' | 'today'
export interface MacroShares { protein: number, carbs: number, fat: number }
/** A Monday-to-Sunday week clipped to the period so far: its average, null under three logged days, and how many days it rests on. */
export interface WeekBar { from: string, to: string, value: number | null, days: number }
/** A day with entries. `kcal` is null without calories and on an excluded day; `overrideId` undoes its exclusion or confirmation. */
export interface FoodLogRow { localDate: string, kcal: number | null, entries: number, state: FoodDayState, overrideId: string | null }

export interface NutritionPeriodData {
  period: PeriodHeader
  /**
   * Null when nothing in the period, today included, has calories. With calories but no day that
   * counts, because only today is logged or every day looks partly logged, `figure.value` is null.
   */
  calories: {
    /** To 10 kcal. `daily` is sent on every range, null on a day in `partly`. */
    figure: PeriodFigure
    /** The days left out because they look partly logged, oldest first. */
    partly: { localDate: string, value: number }[]
    /** The days the average rests on. */
    loggedDays: number
    /** One bar a week on 3 months and a year, null on the shorter ranges. */
    weeks: WeekBar[] | null
    high: PeriodHigh | null
    /** Calories burned a day over the same days, null when too few of them have it. */
    burned: number | null
    yearEarlier: PeriodChange
    /** Last year's days on this year's dates, or its weeks by their first day on 3 months and a year. Runs to the period's end, past today. */
    lastYear: { localDate: string, value: number }[]
  } | null
  /** Over the days carrying all three, so the shares, in whole percent, fit together. */
  macros: { protein: PeriodFigure, carbs: PeriodFigure, fat: PeriodFigure, shares: MacroShares } | null
  /**
   * All four meals, and the calories a day from foods that name none. Both rest on the counted days
   * with a food that names a meal, which can be fewer than `calories.loggedDays`: `figure.days`
   * says how many, and the page has to say so when it is.
   */
  meals: { meals: { meal: Meal, figure: PeriodFigure }[], unknownKcal: number | null } | null
  /** In milliliters, to a tenth of a litre. Null without a drink before today: today's are in `drinksToday` and in no figure. */
  /** `excludedDays` are the finished days whose every drink was excluded one by one; with one of them the figure can be null. */
  drinks: { figure: PeriodFigure, weeks: WeekBar[] | null, excludedDays: string[] } | null
  /** What was drunk today so far, to a tenth of a litre; null without a drink today or in a period without today. Its amount is null when all of it is excluded. */
  drinksToday: { milliliters: number | null } | null
  /** `days` of the `ofDays` counted days with an entry carry the nutrient. Its `counts` are unjudged, and its `daily` empty and `weekly` null on every range. */
  nutrients: { key: string, unit: string, figure: PeriodFigure, days: number, ofDays: number }[]
  /** Newest first, today included. */
  log: FoodLogRow[]
  /**
   * The last day with a food or a drink up to today, whichever period is asked for. Null does not
   * mean never logged: it follows the chosen source, and an excluded day of drinks or a food thrown
   * out by itself does not count. Whether anything is stored at all is `hasData` on data-types.
   */
  lastLogged: string | null
  /** The numbers behind "partly logged", and the logged days a week's bar and a full week in a strip need. */
  method: { windowDays: number, minDays: number, share: number, weekMinDays: number, weekStripMinDays: number }
}

/** `id` is null for a food that came without an ID of its own, which cannot be excluded by itself; `excludedBy` is the override that did it. */
export interface FoodEntry { id: string | null, name: string | null, kcal: number | null, excludedBy: string | null }
/** To 1 ml. `sourceId` and `utcMs` are what an override names it by. */
export interface DrinkEntry { sourceId: string, utcMs: number, tzOffsetMinutes: number, milliliters: number, excludedBy: string | null }

/** One day of the food log, the only answer that names foods. */
export interface NutritionDayData {
  localDate: string
  /** Null for a day without foods. */
  state: FoodDayState | null
  /** The day's total as the period read lists it, to 10 kcal, so null on an excluded day although its foods are here. */
  kcal: number | null
  overrideId: string | null
  /** Breakfast, lunch, dinner, snacks, then the foods that name no meal; only those with foods. To 1 kcal, so they need not add up to the total. */
  meals: { meal: Meal | null, kcal: number | null, foods: FoodEntry[] }[]
  drinksMilliliters: number | null
  /** The drinks behind that total in the order they were drunk, and those excluded one by one. */
  drinks: DrinkEntry[]
}
