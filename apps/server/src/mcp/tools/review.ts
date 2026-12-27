import { z } from 'zod'
import { REVIEW_AREAS } from '@haelan/core'
import type { Tool } from '../contract.ts'
import { defineTool } from '../contract.ts'
import { AGAINST_ARGS, againstOf, LOCAL_DATE, requireToolRange } from '../dates.ts'
import { COMPARED_DEVICE, OTHER_DEVICE_SENTENCE } from './series.ts'

const PERIOD = z.object({ from: z.string(), to: z.string() })

const NOW_AND_BEFORE = z.tuple([z.number(), z.number()])

const FIGURES = z.array(z.object({
  area: z.enum(REVIEW_AREAS),
  metric: z.string(),
  unit: z.string(),
  now: z.number(),
  before: z.number(),
  delta: z.number(),
  size: z.number().nullable().describe('`delta` in the person\'s own day-to-day spreads. Null for a trend line and a latest reading.'),
  basis: z.enum(['daily-mean', 'trend-line', 'latest-reading']).describe(
    'What `now` and `before` are: a mean of days, the smoothed line at each period\'s end, or its last reading.',
  ),
  days: NOW_AND_BEFORE.describe('The days or readings that count, of the period and of the one it is set against.'),
  estimatedDays: NOW_AND_BEFORE.optional().describe(
    'How many of `days` were filled from an intraday average, or estimated from age and resting heart rate. Absent without any.',
  ),
  device: COMPARED_DEVICE,
  since: z.string().optional().describe('Where a trend line started again after a long gap, and the change with it.'),
}))

export const healthReviewTool = defineTool({
  name: 'health_review',
  title: 'How is my health doing',
  description:
    'About 16 main health figures of a period against an earlier one: the one before, a year earlier '
    + '(`against: year_earlier`, for this year against last) or yours (`againstFrom`, `againstTo`). '
    + '`improved`, `worsened` and `changed` (no better side, as weight) differ by more than ordinary '
    + 'swings. `unclear` can\'t be told yet, `notEnough` lacks data: neither is "no change", nor does '
    + '`same` prove it. With so many figures one may differ by chance, and a slow swing over weeks can '
    + 'still show as a change. `size` is `delta` in the person\'s own day-to-day spreads. A `trend-line` '
    + 'is its value at the period\'s end (`before`: on `since` if set). Activity leaves today out. '
    + '`estimatedDays` of the `days` were not measured. Report the days; association, never '
    + 'a cause. There is no overall score: don\'t make a verdict out of the counts. Not in it: body '
    + 'age, which has its own tool, and the recovery index, which is scored against the last 60 days '
    + 'and so hides a lasting change.',
  notes:
    'Each figure is the one its page shows, and what counts as a change is `compare_periods`\' rule. A '
    + 'daily figure is a mean over its days, `active_minutes_per_week` and `workouts_per_week` for a week; '
    + 'weight and body fat are the Weight page\'s line, VO2 max the last reading. Days after `today` '
    + 'are left out, and so is `today` itself for steps, active minutes, hard minutes and workouts. A '
    + 'figure nobody measured in either period is in no list.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    today: LOCAL_DATE.describe('Today in the person\'s own zone.'),
    ...AGAINST_ARGS,
    areas: z.array(z.enum(REVIEW_AREAS)).optional().describe('Default all.'),
  },
  outputSchema: {
    period: PERIOD.describe('The asked period, up to `today`.'),
    against: PERIOD,
    improved: FIGURES,
    worsened: FIGURES,
    changed: FIGURES.describe('Different, where neither way is better.'),
    unclear: FIGURES.describe('Too large to call the same, and it may be ordinary swings.'),
    same: FIGURES.describe('Does not stand out, which is no proof that nothing changed.'),
    notEnough: z.array(z.object({
      area: z.enum(REVIEW_AREAS),
      metric: z.string(),
      reason: z.enum(['thin-days', 'thin-coverage', 'few-readings']).describe(
        'Too few days with a reading, too many days barely observed, or no reading to go by in one of the periods.',
      ),
      days: NOW_AND_BEFORE,
      workouts: NOW_AND_BEFORE.optional().describe('The plain number of workouts in each period, when a rate a week cannot be given.'),
    })).describe('Read in at least one of the periods, and not enough to compare.'),
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    return q.healthReview({ from: args.from, to: args.to, today: args.today, against: againstOf(args), areas: args.areas })
  },
  remark: ({ improved, worsened, changed, unclear, same }) =>
    ([improved, worsened, changed, unclear, same].some((list) => list.some((f) => f.device === 'different')) ? OTHER_DEVICE_SENTENCE : null),
})

export const reviewTools: Tool[] = [healthReviewTool]
