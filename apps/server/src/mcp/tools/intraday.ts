import { z } from 'zod'
import { LOCAL_DATE, requireToolRange } from '../dates.ts'
import type { Tool } from '../contract.ts'
import { budgetFor, defineTool, summaryOf, DEFAULT_INTRADAY_POINTS, REDUCTION, SUMMARY } from '../contract.ts'

export const getIntraday = defineTool({
  name: 'get_intraday',
  description:
    'Per-minute samples for a metric on one local date — heart rate, spo2, hrv and the like. Takes '
    + 'exactly one local date, because that is what this reads; ask query_series for a coarser view '
    + 'over a wider range instead. Returns at most a few hundred points: a busy day is downsampled '
    + 'and `reduction` says so, so read `summary` for the true extremes rather than assuming the '
    + 'points are every minute.',
  inputSchema: {
    metric: z.string(),
    localDate: LOCAL_DATE.describe('YYYY-MM-DD'),
    points: z.number().optional(),
    source: z.string().optional().describe(
      'A source id from describe_person, to read one device on its own. Omitted blends every '
      + 'source that sampled in the day. Unlike the daily tools this takes a source id only: '
      + '`merged` and `provider` name a reconciled day, and samples are never either.',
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
  description:
    'Sleep nights in a local date range, one entry per night per source, with their stage segments '
    + 'and any naps that did not join the night. A night that crosses midnight is filed under the '
    + 'morning it ends on, not the evening it started — asking for "last night" against the date it '
    + 'began on gets an honest empty answer with nothing here to explain it, so use the date the '
    + 'person woke up.',
  inputSchema: {
    from: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    to: LOCAL_DATE.describe('YYYY-MM-DD, inclusive'),
    source: z.string().optional().describe(
      'A source id from describe_person, to read one device on its own. Omitted answers one entry '
      + 'per night per source. A source id only: `merged` and `provider` name a reconciled day, '
      + 'and a night is one device\'s recording.',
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
      naps: z.array(z.number()),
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
