import { z } from 'zod'
import { metricSpec } from '@haelan/core/metrics'
import { rangeSpanDays, ZONE_FORMULA_BASIS } from '@haelan/core'
import type { Against, PersonQuery } from '@haelan/core'

/**
 * `explain`'s `comparison` chain: what a period against an earlier one can and cannot say. See
 * explain.ts for the tool.
 *
 * The comparison and its outcome are compare_periods' own (PersonQuery.comparePeriods), so the two
 * cannot come to disagree about a period, a refusal or a change. Its refusals are gates here and
 * stop the walk: they are not enough data, never no change, and the finding says which. Past them
 * the chain only puts the outcome into words, by `basis`: a mean of days, a smoothed line and a
 * single reading cannot be spoken of alike.
 *
 * `unclear` does not say whether the difference is within the ordinary swings or there were too few
 * weeks to know them, so its sentence claims neither. `evidence.spread` is the baseline
 * get_baselines answers as of `from`: context, and not what the outcome was decided with. Filled and
 * estimated days are stated whichever link answers past the gates.
 */

export const COMPARISON_LINKS = ['thinDays', 'thinCoverage', 'spreadUnknown', 'withinSpread', 'moved'] as const

export type ComparisonLink = typeof COMPARISON_LINKS[number]

const FILLED = z.object({ filled: z.number(), of: z.number() })
const FORMULA = z.object({ formula: z.number(), of: z.number() })

export const COMPARISON_EVIDENCE = z.object({
  metric: z.string(),
  agg: z.string(),
  source: z.string().nullable(),
  from: z.string(),
  to: z.string(),
  previousFrom: z.string(),
  previousTo: z.string(),
  current: z.number().nullable(),
  previous: z.number().nullable(),
  delta: z.number().nullable(),
  basis: z.enum(['daily-mean', 'trend-line', 'latest-reading']),
  outcome: z.enum(['improved', 'worsened', 'changed', 'unclear', 'same', 'not_enough']),
  size: z.number().nullable().describe('As in compare_periods: null for anything but a daily mean, or without a spread.'),
  since: z.string().nullable().describe('Where the change of a trend line starts, when a long gap made it start again.'),
  periodDays: z.number().describe('Of the asked period only, without the days left out.'),
  currentDays: z.number(),
  previousDays: z.number(),
  currentCoverage: z.number().nullable(),
  previousCoverage: z.number().nullable(),
  reason: z.enum(['thin-days', 'thin-coverage', 'few-readings']).nullable(),
  currentFilledDays: FILLED,
  previousFilledDays: FILLED,
  currentFormulaDays: FORMULA,
  previousFormulaDays: FORMULA,
  spread: z.object({ spread: z.number(), n: z.number(), thin: z.boolean() }).nullable().describe(
    'The person\'s own day-to-day spread for the metric, from the 60 days before `from`. Only read past the gates, '
    + 'and not what `outcome` was decided with.',
  ),
})

type Evidence = z.infer<typeof COMPARISON_EVIDENCE>

export interface ComparisonArgs { metric: string, agg: string, from: string, to: string, source: string | undefined, today: string | undefined, against: Against }

const UNITS: Readonly<Record<string, string>> = {
  count: '', bpm: ' bpm', minutes: ' minutes', ms: ' ms', percent: '%', breaths_per_minute: ' breaths a minute',
  celsius: ' °C', kg: ' kg', meters: ' m', kcal: ' kcal',
}

/** Where a difference has another unit than the figure: 21.6% to 20.6% is a point, and not 1% less. */
const DIFFERENCE_UNITS: Readonly<Record<string, string>> = { percent: ' percentage points', minutes_from_local_midnight: ' minutes' }

/**
 * The two figures and what they differ by, as printed. Two means can differ by less than the metric's
 * own precision shows: 46.7 against 46.4 would read as 47 against 46, a whole beat. So a small
 * difference of means gets a decimal more, and one that would still print as nothing gets what it needs.
 */
function figures(e: Evidence): { current: string, previous: string, difference: string } {
  const { metric, outcome } = e
  const [current, previous] = [e.current!, e.previous!]
  const own = metricSpec(metric)?.precision ?? 1
  let digits = e.basis === 'daily-mean' && Math.abs(e.delta!) < 5 / 10 ** own ? own + 1 : own
  while (outcome !== 'same' && digits < own + 3 && current.toFixed(digits) === previous.toFixed(digits)) digits += 1
  const difference = Number(current.toFixed(digits)) - Number(previous.toFixed(digits))
  const name = metricSpec(metric)?.unit ?? ''
  const unit = UNITS[name] ?? ` ${name.replaceAll('_', ' ')}`
  return {
    current: `${current.toFixed(digits)}${unit}`, previous: `${previous.toFixed(digits)}${unit}`,
    difference: `${Math.abs(difference).toFixed(digits)}${DIFFERENCE_UNITS[name] ?? unit}`,
  }
}

const currentRange = (e: Evidence): string => `${e.from} to ${e.to}`
const previousRange = (e: Evidence): string => `${e.previousFrom} to ${e.previousTo}`
const periods = (e: Evidence): string => `${currentRange(e)} against ${previousRange(e)}`

/** The days behind either period that nothing measured as such. */
function notMeasured(e: Evidence): string {
  const clause = (now: number, before: number, how: string): string => (now === 0 && before === 0
    ? ''
    : ` Of the days read, ${now} of ${e.currentFilledDays.of} in ${currentRange(e)} and ${before} of ${e.previousFilledDays.of} in `
      + `${previousRange(e)} were ${how}, not measured.`)
  return clause(e.currentFilledDays.filled, e.previousFilledDays.filled, 'filled from an intraday average')
    + clause(e.currentFormulaDays.formula, e.previousFormulaDays.formula, 'estimated from age and resting heart rate')
}

/** The two figures, in the words that are true of what they are. */
function lead(e: Evidence): string {
  const { current, previous } = figures(e)
  switch (e.basis) {
    case 'daily-mean':
      return `${e.metric} averaged ${current} from ${currentRange(e)}, against ${previous} from ${previousRange(e)}`
    case 'trend-line':
      return `The smoothed line of ${e.metric} stood at ${current} at the end of ${currentRange(e)}, against ${previous} `
        + (e.since === null ? `at the end of ${previousRange(e)}` : `on ${e.since}, where the line starts again after a long gap`)
    case 'latest-reading':
      return `The last reading of ${e.metric} in ${currentRange(e)} was ${current}, against ${previous} in ${previousRange(e)}`
  }
}

/** What haelan counts as better for the metric, which is not what this person may want. */
function betterWay(e: Evidence): string {
  if (e.outcome === 'changed') return 'haelan counts neither way as better.'
  return `haelan counts ${(e.delta! > 0) === (e.outcome === 'improved') ? 'higher' : 'lower'} as the better way for it.`
}

const NOT_NO_CHANGE = 'This is not a finding of no change.'

/** A sentence when the link accounts for the comparison, null to walk on. */
type Link = (e: Evidence) => string | null

const LINKS: Record<ComparisonLink, Link> = {
  thinDays: (e) => {
    if (e.reason === 'few-readings') {
      if (e.since !== null) {
        return `Not enough data to compare ${periods(e)}: after a long gap the line starts again on ${e.since}, with too few `
          + `readings since. ${NOT_NO_CHANGE}`
      }
      return `Not enough data to compare ${periods(e)}: too few readings, ${e.currentDays} and ${e.previousDays}. ${NOT_NO_CHANGE}`
    }
    if (e.reason !== 'thin-days') return null
    if (e.periodDays === 0) {
      return `Not enough data to compare: ${e.from} is still running, so it is left out and no day remains. ${NOT_NO_CHANGE}`
    }
    return `Not enough data to compare ${periods(e)}: ${e.currentDays} of the ${e.periodDays} days and ${e.previousDays} of the `
      + `${rangeSpanDays(e.previousFrom, e.previousTo)} have a usable reading, and each period needs seven in ten. ${NOT_NO_CHANGE}`
  },
  thinCoverage: (e) => {
    if (e.reason !== 'thin-coverage') return null
    return `Not enough data to compare ${periods(e)}: too many of the days that carry a reading were barely observed. ${NOT_NO_CHANGE}`
  },
  spreadUnknown: (e) => {
    if (e.outcome !== 'unclear' || e.size !== null || e.basis !== 'daily-mean') return null
    return `${lead(e)}: a difference of ${figures(e).difference}. The days in the two periods say too little about how this figure `
      + `normally varies to weigh that, so whether it is a change is not judged; it is not a finding of no change.${notMeasured(e)}`
  },
  withinSpread: (e) => {
    const { difference } = figures(e)
    if (e.outcome === 'same') {
      return `${lead(e)}: a difference of ${difference}, which does not stand out. That is not proof that nothing changed.${notMeasured(e)}`
    }
    if (e.outcome !== 'unclear') return null
    return `${lead(e)}: a difference of ${difference}. That has not been shown to be more than ordinary swings, so it may be `
      + `chance; it is not a finding of no change.${notMeasured(e)}`
  },
  moved: (e) => {
    const change = `${lead(e)}: ${e.delta! > 0 ? 'higher' : 'lower'} by ${figures(e).difference}`
    const weighed = e.basis === 'latest-reading'
      ? 'and haelan counts one point or more as a change. It was not weighed against ordinary swings.'
      : 'more than this figure\'s ordinary swings.'
    // Core weighs a mean of days against how its weeks differ, and a slow swing can outrun those.
    const slow = e.basis === 'daily-mean'
      ? ' A slow swing over weeks, as resting heart rate, HRV and skin temperature can have, may still show as a change.'
      : ''
    return `${change}, ${weighed} ${betterWay(e)}${slow}${notMeasured(e)}`
  },
}

export function walkComparison(q: PersonQuery, args: ComparisonArgs): {
  finding: string, stoppedAt: ComparisonLink, walked: ComparisonLink[], evidence: Evidence
} {
  const { metric, agg, source } = args
  const insight = q.comparePeriods(args)
  const { currentRange: { from, to }, previousRange } = insight
  // Counted over the same two windows compare_periods itself reopens.
  const countsOf = (range: { from: string, to: string }) => {
    const { points } = q.series({ metric, agg, from: range.from, to: range.to, source })
    return {
      filled: { filled: points.filter((p) => p.filled).length, of: points.length },
      formula: { formula: points.filter((p) => p.basis === ZONE_FORMULA_BASIS).length, of: points.length },
    }
  }
  const [now, before] = [countsOf({ from, to }), countsOf(previousRange)]
  const baseline = insight.suppressed ? null : q.baseline({ metric, agg, on: from, source })
  const evidence: Evidence = {
    metric, agg, source: source ?? null, from, to, previousFrom: previousRange.from, previousTo: previousRange.to,
    current: insight.current, previous: insight.previous, delta: insight.delta,
    basis: insight.basis, outcome: insight.outcome, size: insight.size, since: insight.since, periodDays: insight.periodDays,
    currentDays: insight.currentDays, previousDays: insight.previousDays,
    currentCoverage: insight.currentCoverage, previousCoverage: insight.previousCoverage, reason: insight.reason,
    currentFilledDays: now.filled, previousFilledDays: before.filled,
    currentFormulaDays: now.formula, previousFormulaDays: before.formula,
    spread: baseline === null ? null : { spread: baseline.spread, n: baseline.n, thin: baseline.thin },
  }

  const walked: ComparisonLink[] = []
  for (const link of COMPARISON_LINKS) {
    walked.push(link)
    const finding = LINKS[link](evidence)
    if (finding !== null) return { finding, stoppedAt: link, walked, evidence }
  }
  throw new Error('the comparison chain ended without a finding')
}
