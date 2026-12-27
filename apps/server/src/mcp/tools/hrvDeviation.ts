import { z } from 'zod'
import { LOCAL_DATE, requireToolRange } from '../dates.ts'
import {
  BASELINE_WINDOW_DAYS, HRV_DEVIATION_LOOKBACK_DAYS, HRV_DEVIATION_MIN_RUN, HRV_WEEK_DAYS, HRV_WEEK_MIN_READINGS,
  readHrvDeviation, roundHrvDeviationDay,
} from '@haelan/core'
import type { HrvDeviationDay } from '@haelan/core'
import type { Tool } from '../contract.ts'
import { defineTool } from '../contract.ts'

// A flat, nullable day rather than a discriminated union, for the reason recovery.ts gives above
// RECOVERY_DAY: TOOLS.md's generator documents plain objects and arrays of them, not unions. A day
// that could not be judged answers `measured: false` with its `reason` and nulls, never absent.
export const HRV_DAY = z.object({
  localDate: z.string(),
  measured: z.boolean(),
  reason: z.enum(['thin-week', 'thin-baseline', 'flat-baseline']).nullable().describe(
    `Null when \`measured\` is true. thin-week: fewer than ${HRV_WEEK_MIN_READINGS} HRV readings in the ${HRV_WEEK_DAYS} days ending here. `
    + `thin-baseline: too few days in the ${BASELINE_WINDOW_DAYS} before that week. flat-baseline: those ${BASELINE_WINDOW_DAYS} days did not vary at all.`,
  ),
  rolling: z.number().nullable().describe(`The ${HRV_WEEK_DAYS}-day average HRV in ms, averaged on the log scale. Null when not measured.`),
  low: z.number().nullable().describe('The low edge of this person\'s own band for that average, in ms. Null when not measured.'),
  high: z.number().nullable().describe('The high edge, in ms. Null when not measured.'),
  side: z.enum(['below', 'within', 'above']).nullable().describe('Null when not measured.'),
})

export const HRV_RUN = z.object({
  side: z.enum(['below', 'above']),
  days: z.number().describe(`Measured days in a row the ${HRV_WEEK_DAYS}-day average has been on this side. Days without enough readings are skipped, not counted.`),
  capped: z.boolean().describe(`True when the run is longer than the ${HRV_DEVIATION_LOOKBACK_DAYS} days looked back over.`),
  since: z.string(),
  sideNights: z.number().describe(`Of the readings in the last ${HRV_WEEK_DAYS} days, how many were outside the band on this side. Out of \`weekReadings\`, not out of ${HRV_WEEK_DAYS}.`),
  weekReadings: z.number().describe(`How many HRV readings the last ${HRV_WEEK_DAYS} days hold, \`to\` and the ${HRV_WEEK_DAYS - 1} before it. Fewer than ${HRV_WEEK_DAYS} when nights are missing.`),
  filledDays: z.number().describe('Days in the run whose HRV was an intraday average standing in for a measured reading.'),
}).nullable()

/**
 * One day of the answer, rounded by the helper the HTTP routes use, so its side is judged on the
 * numbers it is sent with and agrees with /hrv-deviation on a day that sits on its band's edge.
 */
export function hrvDayOf(raw: HrvDeviationDay): z.infer<typeof HRV_DAY> {
  const day = roundHrvDeviationDay(raw)
  if (!day.measured) {
    return { localDate: day.localDate, measured: false, reason: day.reason, rolling: null, low: null, high: null, side: null }
  }
  return {
    localDate: day.localDate, measured: true, reason: null,
    rolling: day.rolling, low: day.band.low, high: day.band.high, side: day.side,
  }
}

export const hrvDeviationTool = defineTool({
  name: 'hrv_deviation',
  title: 'HRV against your usual',
  description:
    `The ${HRV_WEEK_DAYS}-day average of heart rate variability against this person's own band, `
    + 'per day over a date range, oldest first, and `run`: whether it has stayed on one side for at '
    + `least ${HRV_DEVIATION_MIN_RUN} measured days in a row as of \`to\` (null when not). \`rolling\`, `
    + '`low` and `high` are in ms. Neither side is a verdict: above is not "recovered" and below is '
    + 'not a diagnosis, only distance from their own usual. `measured: false` had too little to '
    + 'judge (see `reason`), which is not a low reading. `run.days` skips days without enough '
    + 'readings. When `run.capped`, the run may have begun before `since`. `sideNights` is out of '
    + `\`weekReadings\`, not ${HRV_WEEK_DAYS}. \`run.filledDays\` counts days on an intraday average, `
    + 'not a measured one: say so when not zero. Report it as association, never as advice, risk or '
    + 'a clinical claim.',
  notes:
    'Both directions are reported. `rolling`, `low`, `high` and `side` are null where `measured` '
    + 'is false.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive. The run is read as of this day.'),
  },
  outputSchema: {
    days: z.array(HRV_DAY),
    run: HRV_RUN,
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    const { days, run } = readHrvDeviation(q, { from: args.from, to: args.to })
    return { days: days.map(hrvDayOf), run }
  },
})

export const hrvDeviationTools: Tool[] = [hrvDeviationTool]
