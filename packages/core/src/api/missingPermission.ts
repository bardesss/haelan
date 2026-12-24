import { dataTypeById } from './catalogue.ts'
import type { MissingPermission, StatusFailure } from './statusPanel.ts'

const SCOPE_PREFIX = 'https://www.googleapis.com/auth/'
const MISSING_SCOPE_TAG = '[missing_scope] '

export interface MissingPermissionInput {
  /** What consent granted, as Google listed it, and when. */
  grant: { scopes: readonly string[], obtainedAtMs: number }
  /** The data types sync fetches from Google for this person: what they turned off is not missing. */
  syncedTypes: readonly string[]
  failures: readonly StatusFailure[]
}

/**
 * Which synced data types Google will not hand over because consent did not include them, apart
 * from the failures that have another cause.
 *
 * The grant is asked first because it is the whole answer in one row, and it changes the moment
 * somebody reconnects. A `missing_scope` refusal adds what the grant cannot know: permission taken
 * away afterwards in the Google account. Only a refusal newer than the grant counts, or a
 * reconnect would go on reading as unanswered until the next sync.
 *
 * A grant listing no scopes at all is one Google answered without a `scope` field, not one that
 * grants nothing, so it names no type.
 */
export function missingPermission(input: MissingPermissionInput): { missing: MissingPermission | null, otherFailures: StatusFailure[] } {
  const granted = new Set(input.grant.scopes)
  const refusals = input.failures.filter((failure) => failure.lastError?.startsWith(MISSING_SCOPE_TAG))
  const refused = new Set(refusals
    .filter((failure) => (failure.lastErrorAtMs ?? 0) >= input.grant.obtainedAtMs)
    .map((failure) => failure.dataType))

  const dataTypes: string[] = []
  const scopes = new Set<string>()
  for (const id of input.syncedTypes) {
    const type = dataTypeById(id)
    if (type === undefined) continue
    const scope = SCOPE_PREFIX + type.scope
    if (!refused.has(id) && (granted.size === 0 || granted.has(scope))) continue
    dataTypes.push(id)
    scopes.add(scope)
  }

  const named = new Set([...dataTypes, ...refusals.map((failure) => failure.dataType)])
  return {
    missing: dataTypes.length === 0 ? null : { dataTypes, scopes: [...scopes] },
    otherFailures: input.failures.filter((failure) => !named.has(failure.dataType)),
  }
}
