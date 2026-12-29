import { z } from 'zod'
import { LOCAL_DATE } from '../dates.ts'
import type { Tool } from '../contract.ts'
import { defineTool } from '../contract.ts'
import { roundBodyAge } from '../../routes/v1/bodyAge.ts'

const FACTOR_KEY = z.enum(['vo2Max', 'restingHeartRate', 'hrv', 'activity', 'sleepRegularity', 'strength'])

// A flat, nullable shape rather than a discriminated union on `enough`, for the reason
// recovery_index gives: TOOLS.md's generator documents only plain objects and arrays of them.
const FACTOR = z.object({
  key: FACTOR_KEY,
  value: z.number().nullable().describe('The person\'s own figure in the factor\'s unit. Null when `missing` is set.'),
  reference: z.number().nullable().describe('The reference figure, same unit: age- and sex-specific for VO₂max and resting heart rate, fixed for the others. Null when `missing` is set.'),
  years: z.number().describe('Years this factor adds (positive) or takes away (negative), within its own cap. 0 when `missing` is set.'),
  capped: z.boolean().describe('True when the factor hit its own cap, so a larger difference would not have moved it further.'),
  missing: z.enum(['tooFewDays', 'tooFewWeeks', 'noReading']).nullable().describe(
    'Null when the factor was scored. Otherwise it had too few days in the 30-day window '
    + '(`tooFewWeeks` for sleepRegularity: fewer than two of its 7-day blocks have 4 nights each), '
    + 'or none, and adds 0 years - withheld, not scored as typical.',
  ),
})

export const bodyAgeTool = defineTool({
  name: 'body_age',
  title: 'Body age',
  description:
    'The age whose mortality risk matches this person\'s resting heart rate, VO2 max, weekly '
    + 'activity, bedtime regularity and strength training over the 30 days to `asOf`. An estimate, '
    + 'not a measurement. `gap` is body age minus calendar age (negative: younger), capped, so '
    + 'factors\' `years` may not add up. `pace` is years of body age per year, null without a body '
    + 'age a year back. `changeAgainstPrevious` is over 30 days or more. `carriedBy` has at least '
    + 'half the years in the gap\'s direction, `mostRoom` adds the most. `fitnessAge` is the age this '
    + 'VO2 max is typical for, null outside 25-75. `enough: false`: report no figures, not even '
    + '`generalWorkouts`. `missing` lists what is absent (`vo2Max`: none in 180 days), null if no '
    + 'day is scored. A factor\'s `reference` is a typical or fixed figure, never their own usual; '
    + 'with `missing` set, its 0 years mean too little data, not typical. `generalWorkouts` may be '
    + 'uncounted strength training. Report it as association, never advice, risk or a clinical claim.',
  notes:
    'An estimate from published associations. VO2 max and resting heart rate are read against the '
    + 'typical value for this person\'s age and sex, the other factors against a fixed one. The '
    + 'answer is read at the most recent day with a resting heart rate or HRV, named in `asOf`. '
    + '`gap` is the sum of the factors\' `years`, held within a total cap. `carriedBy` names the '
    + 'factor holding at least half the years in the gap\'s direction, and `mostRoom` the factor '
    + 'adding the most years, the one that would give the most back at its typical value. `pace` '
    + 'runs over the last twelve months, where 1 is keeping pace and under 1 is slowing. '
    + '`changeAgainstPrevious` is the body age now minus the one at the last scored day at least 30 '
    + 'days earlier. With `enough: false`, `missing` can name birthDate, sex, or a VO2 max reading '
    + 'in the last 180 days, and every figure is null except `generalWorkouts`, which is 0 because '
    + 'nothing was counted.',
  inputSchema: {
    today: LOCAL_DATE.describe(
      "YYYY-MM-DD, today in the person's own zone. Later days do not count.",
    ),
  },
  outputSchema: {
    enough: z.boolean(),
    missing: z.array(z.enum(['birthDate', 'sex', 'vo2Max'])).nullable().describe(
      'Null when `enough` is true, and also null when there is no scored day at all. Otherwise the '
      + 'inputs a body age cannot be made without.',
    ),
    asOf: z.string().nullable().describe('YYYY-MM-DD, the last day of the 30-day window. Null when there is no scored day.'),
    calendarAge: z.number().nullable().describe('Years, 1 decimal. Null when `enough` is false.'),
    bodyAge: z.number().nullable().describe('Years, 1 decimal. Null when `enough` is false.'),
    gap: z.number().nullable().describe('Body age minus calendar age, years. Negative is younger. Null when `enough` is false.'),
    pace: z.number().nullable().describe('Null when the same month a year earlier has no body age.'),
    changeAgainstPrevious: z.number().nullable().describe(
      'Body age now minus body age at the last scored day at least 30 days earlier, years. Null when either is unavailable.',
    ),
    carriedBy: FACTOR_KEY.nullable().describe('Null when no single factor holds half the years in the gap\'s direction.'),
    mostRoom: z.object({ key: FACTOR_KEY, years: z.number() }).nullable().describe(
      'The factor adding the most years, with the years the body age would lose at its typical value: '
      + 'its own years, or less when the total cap binds. Null when no factor would give any back.',
    ),
    fitnessAge: z.number().nullable(),
    generalWorkouts: z.number().describe(
      'Workouts in the window recorded under a general type (WORKOUT, CARDIO_WORKOUT), without logged work sets and that '
      + 'the person marked neither as strength nor as not strength. The strength factor does not count them, though any may have been strength training. '
      + '0 when `enough` is false, because nothing was counted.',
    ),
    factors: z.array(FACTOR).describe('Empty when `enough` is false.'),
  },
  run: (q, args) => {
    const read = roundBodyAge(q.bodyAge({ today: args.today }))
    const { current, previous } = read
    if (current === null) {
      return {
        enough: false, missing: null, asOf: null, calendarAge: null, bodyAge: null, gap: null, pace: null,
        changeAgainstPrevious: null, carriedBy: null, mostRoom: null, fitnessAge: null, generalWorkouts: 0, factors: [],
      }
    }
    if (!current.enough) {
      return {
        enough: false, missing: current.missing, asOf: current.endDate, calendarAge: null, bodyAge: null, gap: null,
        pace: null, changeAgainstPrevious: null, carriedBy: null, mostRoom: null, fitnessAge: null, generalWorkouts: 0, factors: [],
      }
    }
    return {
      enough: true,
      missing: null,
      asOf: current.endDate,
      calendarAge: current.calendarAge,
      bodyAge: current.bodyAge,
      gap: current.gap,
      pace: read.pace,
      // Both are already rounded to a tenth, so the difference is taken again to a tenth: 0.1 + 0.2.
      changeAgainstPrevious: previous === null ? null : Math.round((current.bodyAge - previous.bodyAge) * 10) / 10,
      carriedBy: current.carriedBy,
      mostRoom: current.mostRoom,
      fitnessAge: current.fitnessAge,
      generalWorkouts: read.generalWorkouts,
      factors: current.factors.map((f) => ({
        key: f.key, value: f.value, reference: f.reference, years: f.years, capped: f.capped, missing: f.missing,
      })),
    }
  },
})

export const bodyAgeTools: Tool[] = [bodyAgeTool]
