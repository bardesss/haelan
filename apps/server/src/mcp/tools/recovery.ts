import { z } from 'zod'
import { LOCAL_DATE, requireToolRange } from '../dates.ts'
import { recoveryIndexSeries, bandOf } from '@haelan/core/recovery-index'
import type { RecoveryIndex } from '@haelan/core/recovery-index'
import { readRecoveryInput } from '@haelan/core'
import type { Tool } from '../contract.ts'
import { defineTool } from '../contract.ts'

const RECOVERY_INPUT_KEY = z.enum(['hrv', 'restingHeartRate', 'sleep', 'respiratoryRate'])

// A flat, nullable shape rather than a `z.discriminatedUnion('enough', ...)`: TOOLS.md's own
// generator (`scripts/generate-tools-doc.mjs`) only recurses into a field's children for a plain
// object or an array of one, and no other tool in this catalogue returns a union - a
// discriminated union here rendered as an opaque "array of union" with none of its fields
// documented. `enough` plus nulls is the same shape `compare_periods` already uses for a period
// that could not be judged (`suppressed` plus null fields) and `get_baselines` uses for a metric
// with no baseline (`baseline: null`), so a day that could not be scored answers `enough: false`
// with `score`, `band`, `inputs` and `degraded` all null - never a zero, and never silently
// absent from the array the way a filtered-out day would be.
const RECOVERY_DAY = z.object({
  localDate: z.string(),
  enough: z.boolean(),
  missing: z.array(RECOVERY_INPUT_KEY).nullable().describe(
    'Null when `enough` is true. Otherwise which required inputs were absent, too thin to judge, '
    + 'or standing on a baseline with zero spread - this day was withheld, not scored as a zero.',
  ),
  score: z.number().nullable().describe(
    '0-100, integer. Null when `enough` is false. Distance from this person\'s own baseline, not '
    + 'a readiness verdict.',
  ),
  band: z.enum(['low', 'below', 'usual', 'above', 'high']).nullable().describe('Null when `enough` is false.'),
  inputs: z.array(z.object({
    key: RECOVERY_INPUT_KEY,
    weight: z.number().describe('This input\'s share of the composite, after redistributing any absent input\'s weight.'),
    points: z.number().describe(
      'This input\'s share of the distance between score and 50, scaled by how much every '
      + 'present input moved in total - not by weight alone, so it can read smaller than weight '
      + 'would suggest on a day the inputs disagreed.',
    ),
  })).nullable().describe('Null when `enough` is false.'),
  degraded: z.array(RECOVERY_INPUT_KEY).nullable().describe(
    'Null when `enough` is false. Otherwise the optional inputs that were absent this day or could '
    + 'not be judged, on too thin or too flat a history; their weight was redistributed across the '
    + 'rest, which is why a present input\'s weight can read higher than its nominal share. Never '
    + 'includes an input listed in `reducedWeight` - that input was present, just on reduced '
    + 'evidence, not left out.',
  ),
  reducedWeight: z.array(RECOVERY_INPUT_KEY).nullable().describe(
    'Null when `enough` is false. Otherwise the optional inputs that WERE present this day but on '
    + 'less than their full evidence, and so carried less than their nominal weight rather than '
    + 'being dropped. Today this can only ever be `["sleep"]`, for a week with only duration or only '
    + 'bedtime consistency that could be judged - never treat an input named here as absent the way '
    + 'one named in `degraded` is.',
  ),
})

// `RecoveryIndexUnavailable` carries no `localDate` of its own - the date is the map key
// `recoveryIndexSeries` stores it under - so the caller's date loop hands it in here rather than
// this function reading it off `index`.
function dayOf(localDate: string, index: RecoveryIndex): z.infer<typeof RECOVERY_DAY> {
  if (!index.enough) {
    return {
      localDate, enough: false, missing: [...index.missing], score: null, band: null, inputs: null,
      degraded: null, reducedWeight: null,
    }
  }
  return {
    localDate,
    enough: true,
    missing: null,
    score: index.score,
    band: bandOf(index.score),
    inputs: index.inputs.map((input) => ({ key: input.key, weight: input.weight, points: input.points })),
    degraded: [...index.degraded],
    reducedWeight: [...index.reducedWeight],
  }
}

export const recoveryIndexTool = defineTool({
  name: 'recovery_index',
  title: 'Recovery index',
  description:
    'The recovery index per day over a date range, oldest first: HRV, resting heart rate, '
    + 'respiratory rate and the past week\'s sleep, each against this person\'s own 60-day baseline. '
    + 'The app\'s Recovery page narrowed to one source can disagree. `score` runs from 0 to 100, with '
    + '50 at this person\'s own baseline. It is not a grade: read it with `band`, which is distance '
    + 'from their own normal, never a readiness verdict. `enough: false` means the day could not be '
    + 'scored (`missing` names the inputs absent, too thin, or without spread to judge against), not '
    + 'a low score. `inputs[].points` need not add up to the distance between `score` and 50, so '
    + 'never call them a total. `degraded` inputs were absent or could not be judged; '
    + '`reducedWeight` ones were there on less evidence. `hrvFilled.filled` counts HRV readings '
    + 'behind the scores that were an intraday average, not measured: say so when not zero. Report '
    + 'it as association, never as advice, risk or a clinical claim.',
  notes:
    'The number is the one the app\'s Recovery page shows when it is left on its default, '
    + 'all-sources view: a page narrowed to one source computes over that source alone. Sleep is the '
    + 'past week\'s duration and bedtime consistency. The five bands are low, below, usual, above and '
    + 'high.\n\n'
    + 'Each scored day\'s `inputs` shows how much of that day\'s movement each of the four inputs '
    + 'carried, scaled by how much every present input moved in total. HRV is the only one of the '
    + 'four inputs that can ever be filled in from an intraday average.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
  },
  outputSchema: {
    days: z.array(RECOVERY_DAY),
    hrvFilled: z.object({
      filled: z.number(),
      of: z.number(),
    }).describe(
      'How many of the daily HRV readings behind these scores (each day\'s own reading plus its '
      + '60-day baseline) were filled in from an intraday average rather than measured, out of how '
      + 'many were used.',
    ),
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    const { input, hrvFilled } = readRecoveryInput(q, { from: args.from, to: args.to })
    const byDate = recoveryIndexSeries(input, { from: args.from, to: args.to })
    return { days: [...byDate.entries()].map(([localDate, index]) => dayOf(localDate, index)), hrvFilled }
  },
})

export const recoveryTools: Tool[] = [recoveryIndexTool]
