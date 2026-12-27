import { z } from 'zod'
import { ConfigError, MAX_RANGE_DAYS, rangeSpanDays, requireBoundedSpan, requireDate, spanBeyondLimit } from '@haelan/core'
import type { Against } from '@haelan/core'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Whether a string names a day that exists, answered by core's own requireDate rather than a
 * second copy of its rule (the YYYY-MM-DD shape, then a round trip through the calendar that
 * refuses a thirtieth of February and keeps a real leap day), so the HTTP routes and the tools
 * cannot drift on what a date is.
 */
export function isCalendarDate(value: string): boolean {
  try {
    requireDate('date', value)
    return true
  } catch {
    return false
  }
}

/**
 * Every date a tool takes, so a malformed one is refused by the SDK's own input validation with a
 * message naming the field, rather than reaching date arithmetic and surfacing to the agent as a
 * raw RangeError. Callers add their own `.describe()`, which keeps the refinement.
 */
export const LOCAL_DATE = z.string()
  .regex(ISO_DATE, 'must be a YYYY-MM-DD local date')
  .refine(isCalendarDate, 'is not a date on the calendar')

/**
 * The cross field half, which a tool's input shape cannot carry: the shape is a raw shape (see
 * contract.ts), so a refinement across `from` and `to` has nowhere to attach there. Each ranged
 * tool runs it first thing in `run` through requireToolRange instead. The ceiling is core's
 * MAX_RANGE_DAYS, the one the HTTP routes bound by, so an agent cannot ask for more work than
 * the web app can.
 */
export const DATE_RANGE = z.object({ from: LOCAL_DATE, to: LOCAL_DATE }).superRefine(({ from, to }, ctx) => {
  if (!isCalendarDate(from) || !isCalendarDate(to)) return
  if (from > to) {
    ctx.addIssue({ code: 'custom', message: `from '${from}' is after to '${to}'` })
    return
  }
  const beyond = spanBeyondLimit(from, to)
  if (beyond !== null) ctx.addIssue({ code: 'custom', message: beyond })
})

/** Refuses a malformed, inverted or too wide range as a ConfigError the adapter hands the agent as prose. */
export function requireToolRange(from: string, to: string): void {
  const result = DATE_RANGE.safeParse({ from, to })
  if (result.success) return
  throw new ConfigError(result.error.issues
    .map((issue) => (issue.path.length === 0 ? issue.message : `${issue.path.join('.')} ${issue.message}`))
    .join('; '))
}

/** Points per day, or per calendar week or month, for each tool that answers over time. */
export const BY_ARGS = {
  by: z.enum(['day', 'week', 'month']).optional(),
  today: LOCAL_DATE.optional().describe('Give it with `by` if the range reaches today.'),
}

/** The period to compare with, for each tool that sets one period against an earlier one. */
export const AGAINST_ARGS = {
  against: z.enum(['before', 'year_earlier']).optional().describe('Default `before`.'),
  againstFrom: LOCAL_DATE.optional().describe('With `againstTo`, instead of `against`.'),
  againstTo: LOCAL_DATE.optional(),
}

/**
 * How far back a chosen period may start, in days up to the end of the asked one. It is as far as
 * `before` can reach with the longest range: the comparison walks every day in between.
 */
const MAX_COMPARE_DAYS = 2 * MAX_RANGE_DAYS

/** Which earlier period AGAINST_ARGS ask for. Core refuses one that overlaps the asked period. */
export function againstOf(args: {
  to: string, against?: 'before' | 'year_earlier', againstFrom?: string, againstTo?: string
}): Against {
  const { to, against, againstFrom, againstTo } = args
  if (againstFrom === undefined && againstTo === undefined) return { kind: against ?? 'before' }
  if (against !== undefined) throw new ConfigError('give against, or a period of your own, not both')
  if (againstFrom === undefined || againstTo === undefined) throw new ConfigError('againstFrom and againstTo go together')
  requireDate('againstFrom', againstFrom)
  requireDate('againstTo', againstTo)
  if (againstFrom > againstTo) throw new ConfigError(`againstFrom '${againstFrom}' is after againstTo '${againstTo}'`)
  requireBoundedSpan(againstFrom, againstTo, 'the period to compare with')
  if (rangeSpanDays(againstFrom, to) > MAX_COMPARE_DAYS) {
    throw new ConfigError(`the period to compare with may start at most ${MAX_COMPARE_DAYS} days before to '${to}', got againstFrom '${againstFrom}'`)
  }
  return { kind: 'chosen', from: againstFrom, to: againstTo }
}
