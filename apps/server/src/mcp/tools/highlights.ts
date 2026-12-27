import { z } from 'zod'
import { ConfigError, metricSpec, rangeSpanDays } from '@haelan/core'
import type { WorthNoting } from '@haelan/core'
import { LOCAL_DATE, requireToolRange } from '../dates.ts'
import type { Tool } from '../contract.ts'
import { defineTool } from '../contract.ts'
import { roundWorthNoting } from '../../routes/v1/glance.ts'

/** Each day is judged on its own, at about 10 ms a day. */
const MAX_NOTED_DAYS = 92

const unitOfMetric = (metric: string): string => metricSpec(metric)!.unit

/** The unit a workout's record is held in (SessionRecord): a distance in metres, where a day's is in millimetres. */
function unitOfWorkoutRecord(kind: string): string {
  if (kind === 'longest') return 'milliseconds'
  return kind.startsWith('fastest-') ? 'seconds' : 'meters'
}

const BEFORE = z.object({ localDate: z.string(), value: z.number() }).nullable().describe(
  'The best that already stood 30 days before this record or, when nothing is that old, the record '
  + 'just before it. Null for a first value, which beat nothing.',
)
const CLEAR = z.boolean().describe('At least 1% better than `before`. False without one.')
const IS_NEW = z.boolean().describe('Clear, and less than 30 days old on `today`.')

const markOf = (mark: { localDate: string, value: number } | null) =>
  (mark === null ? null : { localDate: mark.localDate, value: mark.value })

export const getRecordsTool = defineTool({
  name: 'get_records',
  title: 'Records',
  description:
    'This person\'s all-time records: `days` (most steps, distance, floors, energy in a day), '
    + '`workouts` (longest, furthest, most climb, fastest, per category) and `milestones`. Read '
    + '`unit` with every value: distance is millimeters for a day, meters for a workout. `before` '
    + 'is the best that stood 30 days earlier, or else the previous record; null means a first '
    + 'value, which beat nothing. `clear` is at least 1% better than `before`; short of that it is '
    + 'a near tie. `isNew` is clear and under 30 days old. Say how far back records go: `since` and '
    + '`ofDays`, or for workouts the `first` `exercise` milestone, which is the first recorded here, '
    + 'not the first ever. A `run` milestone is days in a row with steps recorded, not running.',
  notes:
    'The records of the Records page, without what that page only draws. A workout holds records in '
    + 'its own category, so a ride never beats a run. A day\'s record is a single day\'s total. Only '
    + 'records the data supports appear. In `milestones`, `count` is the 50th, 100th, ... workout '
    + '(`exercise`), the 100th, 200th, ... night (`sleep`) or each millionth step, and `run` is the '
    + 'longest run of days in a row with steps recorded, dated to its last day.',
  inputSchema: {
    today: LOCAL_DATE.describe("YYYY-MM-DD, today in the person's own zone. Only decides `isNew`."),
  },
  outputSchema: {
    days: z.array(z.object({
      metric: z.string(),
      unit: z.string(),
      value: z.number(),
      localDate: z.string(),
      before: BEFORE,
      clear: CLEAR,
      isNew: IS_NEW,
      since: z.string().describe('The first day with a value for this metric.'),
      ofDays: z.number().describe('How many days with a value the record was drawn from.'),
    })),
    workouts: z.array(z.object({
      category: z.string().describe('run, ride, walk, swim, strength, cardio or other.'),
      kind: z.string().describe('longest, furthest, most-climb, or fastest- and a distance, such as fastest-5k.'),
      unit: z.string().describe('milliseconds for longest, meters for furthest and most-climb, seconds for the fastest ones.'),
      value: z.number(),
      localDate: z.string(),
      sessionId: z.string().describe('For `get_workout`.'),
      before: BEFORE,
      clear: CLEAR,
      isNew: IS_NEW,
    })),
    milestones: z.array(z.object({
      kind: z.enum(['count', 'first', 'run']),
      localDate: z.string(),
      metric: z.string().optional().describe('exercise, sleep or steps. Absent for a run.'),
      count: z.number().optional().describe('Only for a count.'),
      days: z.number().optional().describe('Only for a run: its length.'),
    })),
  },
  run: (q, args) => {
    const { records, sessionRecords, milestones } = q.allTime({ today: args.today })
    return {
      days: records.map((r) => ({
        metric: r.metric, unit: unitOfMetric(r.metric), value: r.value, localDate: r.localDate,
        before: markOf(r.before), clear: r.clear, isNew: r.isNew, since: r.from, ofDays: r.days,
      })),
      workouts: sessionRecords.map((r) => ({
        category: r.category, kind: r.kind, unit: unitOfWorkoutRecord(r.kind), value: r.value, localDate: r.localDate,
        sessionId: r.sessionId, before: markOf(r.before), clear: r.clear, isNew: r.isNew,
      })),
      milestones,
    }
  },
})

// One flat, nullable shape rather than a union over `kind`, for the reason recovery.ts gives above
// RECOVERY_DAY: TOOLS.md's generator documents plain objects and arrays of them, not unions.
const NOTED = z.object({
  kind: z.enum(['vital', 'record', 'weight']),
  metric: z.string().nullable().describe('Null for a workout\'s record.'),
  category: z.string().nullable().describe('The category of a workout\'s record, as in `get_records`. Null otherwise.'),
  record: z.string().nullable().describe('Which record a workout set, as `kind` in `get_records`. Null otherwise.'),
  value: z.number(),
  unit: z.string(),
  standing: z.enum(['above', 'below']).nullable().describe('For a vital: which side of this person\'s own usual. Null otherwise.'),
  direction: z.enum(['up', 'down']).nullable().describe('For a weigh-in: where the weight is heading. Null while steady or not known, and for the other kinds.'),
  gapDays: z.number().nullable().describe('For a weigh-in: days since the previous one, when 7 or more. Null otherwise.'),
  more: z.number().nullable().describe('For a record: how many other records that day set. Null otherwise.'),
})

type Noted = z.infer<typeof NOTED>

function notedOf(raw: WorthNoting): Noted {
  const item = roundWorthNoting(raw)
  const noted = (unit: string, own: Partial<Noted>): Noted => ({
    kind: item.kind, metric: null, category: null, record: null, value: item.value, unit,
    standing: null, direction: null, gapDays: null, more: null, ...own,
  })
  if (item.kind === 'vital') return noted(unitOfMetric(item.metric), { metric: item.metric, standing: item.standing })
  if (item.kind === 'weight') {
    return noted(unitOfMetric('weight'), { metric: 'weight', direction: item.direction, gapDays: item.gapDays })
  }
  return item.of === 'day'
    ? noted(unitOfMetric(item.metric), { metric: item.metric, more: item.more })
    : noted(unitOfWorkoutRecord(item.record), { category: item.category, record: item.record, more: item.more })
}

export const worthNotingTool = defineTool({
  name: 'worth_noting',
  title: 'Worth noting',
  description:
    `The days in a range (at most ${MAX_NOTED_DAYS}) that stood out, oldest first, as the dashboard `
    + 'marks them. It checks only: SpO2 well below or skin temperature well off this person\'s own '
    + 'usual; a clear record over a best that had stood 30 days (`get_records` has the others), the '
    + 'day\'s largest, with `more` counting the rest; a weigh-in where the 30-day `direction` became '
    + 'up or down, or the first in a week or more (`gapDays`). `direction` is null when steady or '
    + 'unknown, may not be new beside `gapDays`, and can flip to steady and back within days: do not '
    + 'count repeats as separate turns. Most days have nothing and are left out, but so is a day '
    + 'without readings: never call an absent day normal. Each day is judged as it stood then, so a '
    + 'record may have been beaten since. Read `unit` with every value. A vital may be an average '
    + 'over the day\'s readings: `query_series` says so in `filled`. Not a diagnosis.',
  notes:
    'A vital counts from twice its usual day-to-day spread, and from 1 point of SpO2 or 0.5 °C at '
    + 'least; high SpO2 is never named. A record has to beat a best that had stood for 30 days, by '
    + 'at least 1%. Of several records on one day the largest gain is named and `more` counts the '
    + 'others. The weight\'s direction is the smoothed line\'s over 30 days, and it becomes up or down '
    + 'from steady too, so the same direction can come back a few days later.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
  },
  outputSchema: {
    days: z.array(z.object({ localDate: z.string(), items: z.array(NOTED) })).describe('Only the days with an item.'),
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    const asked = rangeSpanDays(args.from, args.to)
    if (asked > MAX_NOTED_DAYS) {
      throw new ConfigError(`worth_noting reads at most ${MAX_NOTED_DAYS} days, and this range holds ${asked}. Ask for a shorter one.`)
    }
    return { days: q.worthNoting(args).map(({ localDate, items }) => ({ localDate, items: items.map(notedOf) })) }
  },
})

export const highlightTools: Tool[] = [getRecordsTool, worthNotingTool]
