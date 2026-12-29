import { createHash } from 'node:crypto'
import { valueAt } from './parse.ts'
import type { Instant } from './parse.ts'

// What every mapper that writes a `sessions` row shares: its id, its local date and its attributes.

// Derived from the natural key rather than random, so the trailing re-fetch window upserts the
// same night instead of accumulating a copy of it every run.
export const stableId = (...parts: string[]) =>
  createHash('sha256').update(parts.join(' ')).digest('hex').slice(0, 32)

export function localDateAt(instant: Instant): string {
  return new Date(instant.utcMs + instant.tzOffsetMinutes * 60_000).toISOString().slice(0, 10)
}

// One shape covers every kind but food, which shares no field with the others and has its
// own in mapFood.ts, rather than a per-kind attrs structure. A sleep point
// resolves the exercise fields to null and vice versa; tier 2 still knows what kind of
// exercise a session was, and shortAwakenings survives instead of being silently dropped
// between tier 1 and the stage segments it deliberately does not become.
//
// M8a widened this from seven keys to fourteen. Five of the seven added fields - splits,
// exerciseEvents, activeDuration, displayName and exerciseMetadata.hasGps - were confirmed
// against a four-point sample in probe/findings/field-map.md; none of them reached tier 2, so
// a detail page could not be answered from the sessions table at all. A fuller read-only probe
// taken 2026-09-11, over 197 distinct sessions, replaced that sample: `notes` is observed
// there - rare, 4 of 197 - so it is mapped because the archive holds it, not only because the
// v4 schema does. `splitSummaries` is still mapped for the schema alone; it is absent from all
// 197 sessions, and every `splitType` this household's devices have ever recorded is
// `DISTANCE`, so no manual lap has ever appeared. `?? null` rather than a presence test:
// valueAt already answers undefined for a path the payload does not have, and null is what
// every other key here uses for the same absence. An empty array the provider really sent
// survives as an empty array, which is a different statement from a provider that sent no
// array at all.
export function sessionAttrsOf(payload: unknown): Record<string, unknown> {
  return {
    type: valueAt(payload, 'type') ?? null,
    mainSleep: valueAt(payload, 'metadata.mainSleep') ?? null,
    stagesStatus: valueAt(payload, 'metadata.stagesStatus') ?? null,
    summary: valueAt(payload, 'summary') ?? null,
    metricsSummary: valueAt(payload, 'metricsSummary') ?? null,
    shortAwakenings: valueAt(payload, 'shortAwakenings') ?? null,
    exerciseType: valueAt(payload, 'exerciseType') ?? null,
    splits: valueAt(payload, 'splits') ?? null,
    splitSummaries: valueAt(payload, 'splitSummaries') ?? null,
    exerciseEvents: valueAt(payload, 'exerciseEvents') ?? null,
    activeDuration: valueAt(payload, 'activeDuration') ?? null,
    displayName: valueAt(payload, 'displayName') ?? null,
    notes: valueAt(payload, 'notes') ?? null,
    exerciseMetadata: valueAt(payload, 'exerciseMetadata') ?? null,
    routeConsentRequired: valueAt(payload, 'routeConsentRequired') ?? null,
  }
}
