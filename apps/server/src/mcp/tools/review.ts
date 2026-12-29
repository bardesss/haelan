import { z } from 'zod'
import { REVIEW_AREAS } from '@haelan/core'
import type { Tool } from '../contract.ts'
import { defineTool } from '../contract.ts'
import { AGAINST_ARGS, againstOf, LOCAL_DATE, requireToolRange } from '../dates.ts'
import { COMPARED_DEVICE } from './series.ts'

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

/** Also true when only some areas were asked for, and when today, still running, holds all there is. */
const NOTHING_MEASURED_SENTENCE =
  'Nothing that counts for these figures was measured in either period, which is not the same as no change.'

/** One sentence for a whole list of figures, so it says which of them it is about. */
const DIFFERENT_DEVICE_SENTENCE =
  'Where `device` is `different`, the two figures come mainly from different devices, which can make a difference or hide one.'

export const healthReviewTool = defineTool({
  name: 'health_review',
  title: 'How is my health doing',
  description:
    'About 16 health figures of a period against an earlier one: the one before, a year earlier '
    + '(`against: year_earlier`) or yours (`againstFrom`, `againstTo`). `improved`, `worsened` and '
    + '`changed` (no better side, as weight) differ by more than ordinary swings (VO2 max: by a point '
    + 'or more). `unclear` can\'t be told yet, `notEnough` lacks data: neither is "no change". `same` '
    + 'does not stand out, which is no proof either. One of many may differ by chance, and a slow '
    + 'swing over weeks can show as a change. `size` is `delta` in the person\'s own day-to-day '
    + 'spreads. `_per_week` is a daily mean times 7; active minutes include light ones. A `trend-line` '
    + 'is its value at the period\'s end (`before`: on `since` if set). Activity leaves today out. '
    + '`estimatedDays` of `days` [now, before] were not measured. Association, never a cause. No overall score: '
    + 'don\'t make a verdict out of the counts. Left out: body age (own tool) and the recovery index, '
    + 'scored against the last 60 days, which hides a lasting change.',
  notes:
    'The figures are the pages\' own, and what counts as a change is `compare_periods`\' rule. A daily '
    + 'figure is a mean over its days; weight and body fat are the Weight page\'s line, VO2 max the last '
    + 'reading. Some differ from what a page prints: a page gives workouts as a count, today\'s included; '
    + 'its earlier VO2 max is not the last one of the earlier period; it rounds weight to 100 grams, '
    + 'where this tool gives whole grams; the breathing rate here is the one during sleep where the rate '
    + 'over the day has too few days; and a figure here gets more decimals where rounding would '
    + 'misstate a small difference. A refused `workouts_per_week` still gives the plain number of '
    + 'workouts, or null for a period without steps or a workout on any day that is over. Days after `today` are left out, and so is `today` itself for '
    + 'steps, active minutes, hard minutes and workouts. A figure nobody measured in either period is '
    + 'in no list.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    today: LOCAL_DATE.describe('Today in the person\'s own zone.'),
    ...AGAINST_ARGS,
    areas: z.array(z.enum(REVIEW_AREAS)).min(1).optional().describe('Default all.'),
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
      workouts: z.tuple([z.number().nullable(), z.number().nullable()]).optional().describe(
        'The plain number of workouts in each period, when a rate a week cannot be given. Null for a period with neither steps nor a workout on any day before `today`, '
        + 'as before the first reading or on today alone: that is not zero workouts.',
      ),
    })).describe('Read in at least one of the periods, and not enough to compare.'),
    strength: z.object({
      workouts: z.number(),
      readWith: z.literal('get_strength_sessions'),
    }).nullable().describe(
      'How many workouts of `period` have logged sets, reps or kg, and the tool that reads them. '
      + 'Excluded workouts are not counted. Null when none has.',
    ),
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    const review = q.healthReview({ from: args.from, to: args.to, today: args.today, against: againstOf(args), areas: args.areas })
    const workouts = q.strengthCount(review.period)
    return { ...review, strength: workouts === 0 ? null : { workouts, readWith: 'get_strength_sessions' as const } }
  },
  remark: ({ improved, worsened, changed, unclear, same, notEnough }) => {
    const figures = [improved, worsened, changed, unclear, same].flat()
    if (figures.length + notEnough.length === 0) return NOTHING_MEASURED_SENTENCE
    return figures.some((f) => f.device === 'different') ? DIFFERENT_DEVICE_SENTENCE : null
  },
})

export const reviewTools: Tool[] = [healthReviewTool]
