import { z } from 'zod'
import { AGAINST_ARGS, againstOf, BY_ARGS, LOCAL_DATE, requireToolRange } from '../dates.ts'
import { metricSpec, roundMetricValue } from '@haelan/core/metrics'
import type { MetricSpec } from '@haelan/core/metrics'
import {
  ConfigError, BASELINE_WINDOW_DAYS, baselineWindow, dayCounts, daysBehindTrend, ZONE_FORMULA_BASIS,
} from '@haelan/core'
import type { DailyPoint } from '@haelan/core'
import type { Tool } from '../contract.ts'
import { budgetFor, defineTool, summaryOf, DEFAULT_DAILY_POINTS, PERIOD_POINT, PERIOD_SENTENCE, REDUCTION, SUMMARY } from '../contract.ts'

/**
 * The `source` every daily tool takes, described once and shared, because all five accept exactly
 * the same three kinds of value and a description that drifted between them would be worse than
 * none.
 *
 * `merged` and `provider` are why this argument is `source` on these five and not `sourceId`:
 * neither is a device id, and neither appears in any source registry — they name who reconciled a
 * day rather than what recorded it (`packages/core/src/derive/rollup.ts` declares both, and
 * `requireSource` lets them through for the `daily` backed reads only). The intraday, sleep and
 * workout tools take the same argument name but not these two values, and say so themselves.
 */
export const DAILY_SOURCE = z.string().optional().describe(
  'A source id from describe_person, `merged` (only days this app reconciled) or `provider` (only '
  + 'days Google did). Omitted: the merged row, else the provider row.',
)

// Shared by query_series and get_daily, the two tools that answer a raw daily reading rather than
// a computed statistic (a baseline, a trend, a period comparison): those average or smooth across
// many days, and which of the contributing days were filled is a different, harder question this
// catalogue does not try to answer yet. A point-level reading has no such excuse.
const FILLED_DESCRIPTION =
  'True when the daily name itself had no row this date and this value is that day\'s intraday '
  + 'average standing in for it, not the device\'s own daily summary. Say so in words when reporting '
  + 'a filled reading; do not state it as a measurement.'

// Shared by query_series and get_daily for the reason FILLED_DESCRIPTION is: a point-level reading
// carries what it rests on, and an agent has no caption to read it from. `zone_formula` is the
// only value today (packages/core/src/derive/rollup.ts's ZONE_FORMULA_BASIS), written on the heart
// rate zone minutes the derive estimated for a phone-only day and on the cardio load built on them.
const BASIS_DESCRIPTION =
  'What this value rests on when it is not what a device recorded. `zone_formula` means estimated '
  + 'from the person\'s age and that day\'s resting heart rate, not measured: heart rate zone '
  + 'minutes sorted by the formula, or a cardio load computed from them. Say so in words when '
  + 'reporting it. '
  + 'Null for a recorded value.'

// Shared by get_baselines, compare_periods and trend, the three tools that blend many days into
// one statistic - a boolean per day cannot ride along through that fold the way it does on
// query_series and get_daily, but a count can, and does.
const FILLED_DAYS_DESCRIPTION =
  'How many of the days behind this answer were filled in from an intraday average rather than '
  + 'the device\'s own daily summary, out of how many. State a nonzero count in words before '
  + 'treating this answer as built entirely from measured days.'

const FILLED_DAYS = z.object({
  filled: z.number(),
  of: z.number(),
}).describe(FILLED_DAYS_DESCRIPTION)

function filledCountOf(points: readonly DailyPoint[]): { filled: number, of: number } {
  return { filled: points.filter((point) => point.filled).length, of: points.length }
}

// The blended tools' counterpart to BASIS_DESCRIPTION, for the reason FILLED_DAYS exists: a mean,
// a band or a smoothed line has no point left to carry a `basis` on, so the count of days that
// rested on the zone formula travels beside it instead.
const FORMULA_DAYS = z.object({
  formula: z.number(),
  of: z.number(),
}).describe(
  'How many of the days behind this statistic were estimated from age and resting heart rate '
  + '(`basis: zone_formula`) rather than measured, out of how many. Say so when it is not zero.',
)

// The field descriptions above reach TOOLS.md only, so each tool's own description ends with the
// one sentence of them an agent needs: this one on the two tools that answer a day's own reading,
// the next on the three that blend many days into one statistic.
const READING_SENTENCE =
  ' Say so when a reading is `filled` (an intraday average) or has `basis: zone_formula` (estimated '
  + 'from age and resting heart rate): neither is a measurement.'

const BLENDED_DAYS_SENTENCE =
  ' The filled and formula counts are days behind this that were an intraday average, or estimated '
  + 'from age and resting heart rate, not measured: say so when not zero.'

function formulaCountOf(points: readonly DailyPoint[]): { formula: number, of: number } {
  return { formula: points.filter((point) => point.basis === ZONE_FORMULA_BASIS).length, of: points.length }
}

/** As the pages round it, but two digits for a small mean of whole numbers: 0.4 floors a day is not none. */
function roundMean(metric: string, value: number): number {
  return metricSpec(metric)?.precision === 0 && Math.abs(value) < 10 ? Number(value.toPrecision(2)) : roundMetricValue(metric, value)
}

export const querySeries = defineTool({
  name: 'query_series',
  title: 'One metric over time',
  description:
    'A daily metric over a date range, oldest first. A long range is downsampled to a few hundred '
    + 'points and `reduction` says so, so read `summary` for the true extremes. Report findings with '
    + 'their coverage. For months or years ask `by` week (from Monday) or month: `periods` then '
    + 'replaces `points`, each the mean of its days\' values (of daily highs for `max`); the last of '
    + 'the smoothed line for weight and body composition; the last reading of what is measured now and '
    + 'then, such as VO2 max; the number of naps. '
    + PERIOD_SENTENCE
    + READING_SENTENCE
    + ' In a period `filledDays` and `formulaDays` count them.',
  notes:
    'Each period is the figure the app\'s own page gives for that week or month. A mean counts only '
    + 'the days that page counts: not a barely observed day, nor a day whose food looks partly '
    + 'logged. With `today`, a figure still adding up on that day, as steps and naps are, stops at the '
    + 'day before, and so do heart rate, HRV, oxygen and VO2 max. The Sleep page does '
    + 'count today\'s naps. `summary` is always over the days '
    + 'themselves.',
  inputSchema: {
    metric: z.string(),
    agg: z.string(),
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    points: z.number().optional(),
    source: DAILY_SOURCE,
    ...BY_ARGS,
  },
  outputSchema: {
    periods: z.array(PERIOD_POINT),
    points: z.array(z.object({
      localDate: z.string(), value: z.number(),
      coverage: z.number().nullable(), source: z.string(),
      filled: z.boolean().describe(FILLED_DESCRIPTION),
      basis: z.string().nullable().describe(BASIS_DESCRIPTION),
    })),
    reduction: REDUCTION,
    summary: SUMMARY,
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    const { metric, agg, from, source, today } = args
    if (args.by === 'week' || args.by === 'month') {
      // A day without a workout has no row, so a mean over the days would read as missing data.
      if (metric.startsWith('workout_')) throw new ConfigError(`'${metric}' has figures on training days only. For workouts per week or month use get_workouts with by.`)
      const periods = q.seriesBy({ metric, agg, from, to: args.to, by: args.by, source, today })
        .map((p) => ({ ...p, value: p.value === null ? null : roundMean(metric, p.value) }))
      // Up to the last day the periods hold, so a day still running is not its lowest value.
      const to = periods.at(-1)?.to
      const days = to === undefined ? [] : q.series({ metric, agg, from, to, source }).points
      return { periods, points: [], reduction: null, summary: summaryOf(days.map((p) => p.value)) }
    }
    const result = q.series({
      metric: args.metric, agg: args.agg, from: args.from, to: args.to,
      points: budgetFor(args.points, DEFAULT_DAILY_POINTS), source: args.source,
    })
    // The summary is the true extremes the description promises, so it reads the unthinned range:
    // lttb keeps spikes, and a mean over the returned points overstates.
    const full = q.series({ metric: args.metric, agg: args.agg, from: args.from, to: args.to, source: args.source })
    return {
      periods: [],
      points: result.points.map((p) => ({
        localDate: p.localDate, value: p.value, coverage: p.coverage, source: p.source,
        filled: p.filled, basis: p.basis,
      })),
      reduction: result.reduction,
      summary: summaryOf(full.points.map((p) => p.value)),
    }
  },
})

/**
 * The aggregate get_daily reaches for when a metric's own reading is asked for and `agg` was not
 * named.
 *
 * `MetricSpec.aggs` is ordered for the range-chart display (min, mean, max, then the rest), not by
 * which one answers "what happened this day". The app's own range cards draw a day's 'mean' as its
 * line, never the 'min' their `aggs` lists first (HeartRateCard.tsx for heart_rate,
 * Spo2RangeCard.tsx for spo2); hrv's list has the same order and takes the same answer. Every other
 * metric's first entry already is the one natural single-day reading: the metric's only aggregate,
 * or 'last' for an episodic reading like weight or body_fat, which is why `aggs[0]` is trusted
 * everywhere else. This overrides it only for the three metrics where the list is a display order
 * rather than a priority order.
 */
export function defaultAggFor(spec: MetricSpec): string {
  return spec.aggs.includes('min') && spec.aggs.includes('mean') ? 'mean' : spec.aggs[0]!
}

export const getDaily = defineTool({
  name: 'get_daily',
  title: 'One day',
  description:
    'Several metrics for one day, one reading each: "what happened on this date" without a '
    + 'query_series call per metric. Omit `agg` and each metric uses its own natural aggregate, '
    + 'named in that reading\'s `agg`, so heart rate and steps can be asked for together. A metric '
    + 'with no row that day answers null: not measured, never zero.'
    + READING_SENTENCE,
  notes:
    'The natural aggregate is the reading each metric\'s own card shows elsewhere on this surface. '
    + 'A metric that does not support a named `agg` is refused outright, naming that metric and that '
    + 'aggregate, rather than silently dropped from the answer.',
  inputSchema: {
    localDate: LOCAL_DATE.describe('YYYY-MM-DD'),
    metrics: z.array(z.string()).min(1),
    agg: z.string().optional().describe(
      'Applies to every metric in `metrics`; one that does not support it is refused, not dropped. '
      + 'Omitted, each metric uses its own default.',
    ),
    source: DAILY_SOURCE,
  },
  outputSchema: {
    localDate: z.string(),
    readings: z.array(z.object({
      metric: z.string(),
      agg: z.string(),
      value: z.number().nullable(),
      coverage: z.number().nullable(),
      source: z.string().nullable(),
      // Null alongside value/coverage/source for the same reason those three are: nothing was
      // measured that day, so whether it would have been filled is not a question with an answer.
      filled: z.boolean().nullable().describe(FILLED_DESCRIPTION),
      // Null with no row as well as for a recorded one: nothing was estimated that day either.
      basis: z.string().nullable().describe(BASIS_DESCRIPTION),
    })),
  },
  run: (q, args) => ({
    localDate: args.localDate,
    readings: args.metrics.map((metric) => {
      const spec = metricSpec(metric)
      // spec undefined means `metric` is not in the catalogue at all; any string handed to `agg`
      // here is moot, because q.series's own requireMetricAndAgg rejects the unknown metric before
      // it ever looks at the aggregate, and this value never reaches a caller.
      const agg = args.agg ?? (spec === undefined ? '' : defaultAggFor(spec))
      const point = q.series({
        metric, agg, from: args.localDate, to: args.localDate, source: args.source,
      }).points[0]
      return {
        metric,
        agg,
        value: point?.value ?? null,
        coverage: point?.coverage ?? null,
        source: point?.source ?? null,
        filled: point?.filled ?? null,
        basis: point?.basis ?? null,
      }
    }),
  }),
})

export const getBaselines = defineTool({
  name: 'get_baselines',
  title: 'Your usual',
  description:
    'A person\'s own center and spread for a metric, from the `windowDays` before `on` (default '
    + '60), never including the day itself. `baseline` is null when those days hold no usable '
    + 'reading. `thin` means too little history: low confidence, not evidence of nothing. Report a '
    + 'reading against it as a distance in units of spread.'
    + BLENDED_DAYS_SENTENCE,
  inputSchema: {
    metric: z.string(),
    agg: z.string(),
    on: LOCAL_DATE.describe('YYYY-MM-DD, itself not included'),
    windowDays: z.number().optional(),
    source: DAILY_SOURCE,
  },
  outputSchema: {
    baseline: z.object({
      center: z.number(),
      spread: z.number(),
      n: z.number(),
      thin: z.boolean(),
    }).nullable(),
    filledDays: FILLED_DAYS,
    formulaDays: FORMULA_DAYS,
  },
  run: (q, args) => {
    // baseline() answers center, spread and n, none of which carries `filled`, so its own window
    // (the same rule baselineWindow names, which baseline() calls too) is reopened here through a
    // fresh series() call, then narrowed through dayCounts to the same days
    // baseline() itself averaged, so filledDays.of equals baseline.n exactly rather than
    // overcounting a day a coverage gate excluded.
    // baseline() runs first so its windowDays validation refuses before baselineWindow sees the value.
    const baseline = q.baseline({
      metric: args.metric, agg: args.agg, on: args.on, windowDays: args.windowDays, source: args.source,
    })
    const windowDays = args.windowDays ?? BASELINE_WINDOW_DAYS
    const { from, to } = baselineWindow(args.on, windowDays)
    const { points } = q.series({ metric: args.metric, agg: args.agg, from, to, source: args.source })
    const contributing = points.filter(dayCounts(args.metric))
    return {
      baseline,
      filledDays: filledCountOf(contributing),
      formulaDays: formulaCountOf(contributing),
    }
  },
})

/** Shared by compare_periods and explain, so the two say it alike. */
export const OTHER_DEVICE_SENTENCE =
  'The two figures come mainly from different devices, which can make a difference or hide one.'

export const COMPARED_DEVICE = z.enum(['different', 'unknown']).optional().describe(
  '`different`: the two figures come mainly from different devices, which can make a difference or hide one. For a mean '
  + 'that is the device behind most days, for a line or a latest reading the device of the reading each figure stands on. '
  + 'One device is one row of the Sources page. `unknown`: the data does not say which device it was. '
  + 'Absent when it is the same one, or when nothing was compared.',
)

const DATE_RANGE = z.object({ from: z.string(), to: z.string() })

export const comparePeriods = defineTool({
  name: 'compare_periods',
  title: 'Compare two periods',
  description:
    'A metric against an earlier period: the one before, a year earlier (`against: year_earlier`) or '
    + 'yours (`againstFrom`, `againstTo`). `outcome`: `improved`, `worsened` or `changed` (neither '
    + 'is better) is beyond ordinary swings (VO2 max: a point or more); `same` does not stand out; '
    + '`unclear` may be real or chance; `not_enough` lacks data. The last three are never "no '
    + 'change". A slow swing over weeks, as resting heart rate, HRV and skin temperature can have, '
    + 'may still show as a change. Without `today`, a day not over yet counts in full. `current` and '
    + '`previous` are means, the smoothed line (weight, body composition; `previous` is on `since` if '
    + 'set) or last reading (VO2 max). `size` is `delta` in day-to-day spreads. `periodDays` is the '
    + 'asked period\'s. Report `delta` with the days and coverage of both; association, never a cause.'
    + BLENDED_DAYS_SENTENCE,
  notes:
    'A period of whole calendar months is set against as many months before it, any other against as '
    + 'many days; when `today` itself is left out, the asked period is one day the shorter. A daily '
    + 'figure counts as changed when the two means differ by at least 0.3 of the person\'s own '
    + 'day-to-day spread and by more than its weeks ordinarily swing. `unclear` is a difference of '
    + 'that size not shown to be more than those swings, or one with too few weeks to know them. '
    + 'Weight, body fat and what else a scale adds are compared on the Weight page\'s line, by its '
    + 'rule; VO2 max on the last reading of each period, from one point on. Days after `today` are '
    + 'left out, and so is `today` itself for a figure that adds up over the day, as steps and '
    + 'workouts do; `currentRange` and `previousRange` are what was compared.',
  inputSchema: {
    metric: z.string(),
    agg: z.string(),
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    source: DAILY_SOURCE,
    ...AGAINST_ARGS,
    today: LOCAL_DATE.optional().describe('Today in the person\'s own zone.'),
  },
  outputSchema: {
    current: z.number().nullable(),
    previous: z.number().nullable(),
    delta: z.number().nullable(),
    basis: z.enum(['daily-mean', 'trend-line', 'latest-reading']).describe(
      'What `current` and `previous` are: a mean of days, the smoothed line at each period\'s end, or its last reading.',
    ),
    outcome: z.enum(['improved', 'worsened', 'changed', 'unclear', 'same', 'not_enough']).describe(
      '`changed`: neither way is better. `unclear`: too large to call the same, and it may be ordinary swings. '
      + '`same`: does not stand out. None of `unclear`, `same` and `not_enough` is a finding of no change.',
    ),
    size: z.number().nullable().describe('The difference in the person\'s own day-to-day spreads. Null without a spread, and for a line or a reading.'),
    since: z.string().nullable().describe('Where the change of a trend line starts, when a long gap made it start again.'),
    currentDays: z.number(),
    previousDays: z.number(),
    periodDays: z.number(),
    currentCoverage: z.number().nullable(),
    previousCoverage: z.number().nullable(),
    currentRange: DATE_RANGE,
    previousRange: DATE_RANGE,
    suppressed: z.boolean(),
    reason: z.string().nullable(),
    currentFilledDays: FILLED_DAYS,
    previousFilledDays: FILLED_DAYS,
    currentFormulaDays: FORMULA_DAYS,
    previousFormulaDays: FORMULA_DAYS,
    device: COMPARED_DEVICE,
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    return q.comparePeriods({
      metric: args.metric, agg: args.agg, from: args.from, to: args.to, source: args.source,
      today: args.today, against: againstOf(args),
    })
  },
  remark: ({ device }) => (device === 'different' ? OTHER_DEVICE_SENTENCE : null),
})

export const trend = defineTool({
  name: 'trend',
  title: 'Trend',
  description:
    'A smoothed line over one metric\'s daily series, oldest first: calculated, not measured. For '
    + '`weight` and `body_fat` it is the Weight page\'s line, smoothed by the days between readings, '
    + 'and it starts again after more than 30 days without one. Any other metric with fewer than '
    + 'three contributing days answers an empty list: not enough data, not a flat line. Read '
    + '`summary` for the line\'s range, not only the last point. Report a shape (rising, falling, '
    + 'flat) with the days behind it.'
    + BLENDED_DAYS_SENTENCE,
  notes:
    'The line is an exponentially weighted moving average, not a stored value. For `weight` and '
    + '`body_fat` a day reads the same in every range, because the line runs over all earlier '
    + 'readings. For every other metric it is smoothed per reading from the start of the range.',
  inputSchema: {
    metric: z.string(),
    agg: z.string(),
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    source: DAILY_SOURCE,
  },
  outputSchema: {
    points: z.array(z.object({ localDate: z.string(), value: z.number() })),
    summary: SUMMARY,
    filledDays: FILLED_DAYS,
    formulaDays: FORMULA_DAYS,
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    const points = q.trend({
      metric: args.metric, agg: args.agg, from: args.from, to: args.to, source: args.source,
    })
    // Only the read of `filled` and `basis`, which the smoothed points themselves do not carry.
    const raw = q.series({
      metric: args.metric, agg: args.agg, from: args.from, to: args.to, source: args.source,
    })
    const days = daysBehindTrend(args.metric, raw.points, points)
    return {
      points, summary: summaryOf(points.map((p) => p.value)),
      filledDays: filledCountOf(days), formulaDays: formulaCountOf(days),
    }
  },
})

export const seriesTools: Tool[] = [querySeries, getDaily, getBaselines, comparePeriods, trend]
