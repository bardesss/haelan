import { z } from 'zod'
import { LOCAL_DATE, requireToolRange } from '../dates.ts'
import type { Tool } from '../contract.ts'
import { budgetFor, defineTool, summaryOf, DEFAULT_INTRADAY_POINTS, REDUCTION, SUMMARY } from '../contract.ts'

export const getIntraday = defineTool({
  name: 'get_intraday',
  title: 'Within a day',
  description:
    'Per-minute samples for a metric (heart rate, spo2, hrv and the like) on exactly one local '
    + 'date; ask query_series for a wider range. A busy day is downsampled to a few hundred points '
    + 'and `reduction` says so, so read `summary` for the true extremes.',
  inputSchema: {
    metric: z.string(),
    localDate: LOCAL_DATE.describe('YYYY-MM-DD'),
    points: z.number().optional(),
    source: z.string().optional().describe(
      'A source id from describe_person, never `merged` or `provider`. Omitted blends every source '
      + 'that sampled in the day.',
    ),
  },
  outputSchema: {
    points: z.array(z.object({
      sourceId: z.string(),
      utcMs: z.number(),
      min: z.number().nullable(),
      mean: z.number().nullable(),
      max: z.number().nullable(),
      n: z.number(),
      excluded: z.boolean(),
    })),
    reduction: REDUCTION,
    summary: SUMMARY,
  },
  run: (q, args) => {
    const result = q.intraday({
      metric: args.metric, localDate: args.localDate,
      points: budgetFor(args.points, DEFAULT_INTRADAY_POINTS), sourceId: args.source,
    })
    // Summarised from the unthinned read: minmax thinning keeps extremes, which biases a mean.
    const full = q.intraday({ metric: args.metric, localDate: args.localDate, points: 'all', sourceId: args.source })
    return {
      points: result.points.map((p) => ({
        sourceId: p.sourceId, utcMs: p.utcMs, min: p.min, mean: p.mean, max: p.max,
        n: p.n, excluded: p.excluded,
      })),
      reduction: result.reduction,
      summary: summaryOf(full.points.filter((p) => !p.excluded && p.mean !== null).map((p) => p.mean!)),
    }
  },
})

export const getSleep = defineTool({
  name: 'get_sleep',
  title: 'Sleep',
  description:
    'Sleep nights in a date range, one entry per night per source, with stage segments and any '
    + 'separate naps (`naps` holds their start times in ms, not durations). A night that crosses '
    + 'midnight is filed under the morning it ends on, so ask for the date the person woke up: the '
    + 'date it began on gives the night before it, or nothing, which does not mean they did not '
    + 'sleep. Read clock times at `startOffsetMinutes`, and from `offsetChangeAtMs` on at '
    + '`endOffsetMinutes`. If the offsets differ and it is null, the moment of the change is not '
    + 'known. For time asleep, stage totals and efficiency, ask get_daily for the `sleep_` metrics. '
    + 'Two sources\' entries may be the same night: never add them up.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    source: z.string().optional().describe(
      'A source id from describe_person, never `merged` or `provider`. Omitted answers every source.',
    ),
  },
  outputSchema: {
    nights: z.array(z.object({
      localDate: z.string(),
      sourceId: z.string(),
      sessionIds: z.array(z.string()),
      startMs: z.number(),
      endMs: z.number(),
      startOffsetMinutes: z.number(),
      endOffsetMinutes: z.number(),
      offsetChangeAtMs: z.number().nullable().describe(
        'The instant the clocks changed during the night: read times before it at '
        + 'startOffsetMinutes and from it on at endOffsetMinutes. Null when the offsets are the '
        + 'same, or when they differ through travel and the moment is not known.',
      ),
      naps: z.array(z.number()).describe('When each nap that did not join the night started, in ms. Not durations.'),
      segments: z.array(z.object({
        stage: z.string(), startMs: z.number(), endMs: z.number(),
      })),
      excludedSessions: z.array(z.string()),
      sessionSpans: z.array(z.object({
        id: z.string(), startMs: z.number(), endMs: z.number(),
        startOffsetMinutes: z.number(), endOffsetMinutes: z.number(),
      })),
    })),
  },
  run: (q, args) => {
    requireToolRange(args.from, args.to)
    return { nights: q.sleepNights({ from: args.from, to: args.to, sourceId: args.source }) }
  },
})

export const intradayTools: Tool[] = [getIntraday, getSleep]
