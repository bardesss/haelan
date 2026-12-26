import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { metricDictionary, observations, overrides, people, SAMPLE_AGG_REFS, samples, sources } from '../db/schema/index.ts'
import { applyToSamples } from '../derive/overrides.ts'
import type { SampleLike } from '../derive/rollup.ts'
import { ofHighest, ofSource } from './sourceFilter.ts'
import type { SourceFilter } from './sourceFilter.ts'

/**
 * What the Health overview may list from `observations`: ECG results and irregular rhythm alerts.
 * The table also holds moods, symptoms, ovulation tests and periods, so the kinds are fixed here
 * and no caller can ask for another.
 *
 * The one number is an ECG's average heart rate, the `ecg_heart_rate` sample its own source wrote
 * at its start.
 *
 * - **Session kinds:** none. This reads observations and samples, not sessions.
 * - **Override actions:** both, at sample scope: an excluded rate is null and a corrected one is
 *   the corrected value. An excluded day of the metric leaves the reading, as on an intraday chart.
 * - **Thinned:** no. Every event in the range.
 */
const KINDS = { ecg_classification: 'ecg', irregular_rhythm: 'irregular_rhythm' } as const
type StoredKind = keyof typeof KINDS
const ECG_RATE = 'ecg_heart_rate'

export interface HealthEvent {
  id: string
  kind: (typeof KINDS)[StoredKind]
  localDate: string
  startedAtMs: number
  startedAtOffsetMinutes: number
  endedAtMs: number | null
  endedAtOffsetMinutes: number | null
  /** An ECG's classification, as stored. Null for an alert and for an ECG without one. */
  result: string | null
  /** An ECG's average. Null for an alert and for an ECG without one. */
  heartRateBpm: number | null
}

/**
 * Newest first by the local day each is filed under, then by start, then by id for events that start
 * together. The day comes before the instant because a list shows and groups by it: after travel
 * west a later event can fall on an earlier local day, which would split a month in two.
 */
export function readHealthEvents(db: DbOrTx, input: { personId: string, from: string, to: string, sourceId?: SourceFilter }): HealthEvent[] {
  const rows = db.select({
    id: observations.id,
    kind: observations.kind,
    localDate: observations.localDate,
    startedAtMs: observations.startedAtMs,
    startedAtOffsetMinutes: observations.startedAtOffsetMinutes,
    endedAtMs: observations.endedAtMs,
    endedAtOffsetMinutes: observations.endedAtOffsetMinutes,
    result: observations.value,
    sourceId: observations.sourceId,
    rate: samples.value,
  }).from(observations)
    .innerJoin(people, eq(people.id, observations.personId))
    .innerJoin(sources, eq(sources.id, observations.sourceId))
    .leftJoin(metricDictionary, and(eq(metricDictionary.name, ECG_RATE), eq(observations.kind, 'ecg_classification' satisfies StoredKind)))
    // The five columns of samples_natural, so at most one row and an index lookup each.
    .leftJoin(samples, and(
      eq(samples.personRef, people.ref),
      eq(samples.sourceRef, sources.ref),
      eq(samples.metricRef, metricDictionary.ref),
      eq(samples.utcMs, observations.startedAtMs),
      eq(samples.aggRef, SAMPLE_AGG_REFS.raw),
    ))
    .where(and(
      eq(observations.personId, input.personId),
      inArray(observations.kind, Object.keys(KINDS)),
      gte(observations.localDate, input.from),
      lte(observations.localDate, input.to),
      ofSource(observations.sourceId, input.sourceId),
    ))
    .orderBy(desc(observations.localDate), desc(observations.startedAtMs), asc(observations.id))
    .all()
  if (rows.length === 0) return []
  // A device two routes report has its events twice.
  const listed = typeof input.sourceId === 'object'
    ? ofHighest(rows, input.sourceId, (row) => row.sourceId, (row) => `${row.localDate} ${row.kind}`) : rows

  const corrections = db.select().from(overrides)
    .where(and(eq(overrides.personId, input.personId), eq(overrides.scope, 'sample'))).all()
  return listed.map(({ kind, sourceId, rate, ...event }) => {
    const sample: SampleLike = {
      sourceId, metric: ECG_RATE, utcMs: event.startedAtMs, tzOffsetMinutes: event.startedAtOffsetMinutes, agg: 'raw', value: rate, n: 1,
    }
    return {
      ...event,
      kind: KINDS[kind as StoredKind],
      heartRateBpm: rate === null ? null : applyToSamples([sample], corrections)[0]?.value ?? null,
    }
  })
}
