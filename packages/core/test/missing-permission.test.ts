import { describe, expect, it } from 'vitest'
import { missingPermission } from '../src/api/missingPermission.ts'
import { SCOPES } from '../src/api/oauth.ts'
import { DATA_TYPES } from '../src/api/catalogue.ts'

const ECG = 'https://www.googleapis.com/auth/googlehealth.ecg.readonly'
const IRN = 'https://www.googleapis.com/auth/googlehealth.irn.readonly'
const SYNCED = DATA_TYPES.filter((t) => t.actions.length > 0).map((t) => t.id)
const without = (...left: string[]) => SCOPES.filter((scope) => !left.includes(scope))
const NOW = 5_000
const failure = (dataType: string, lastError: string, lastErrorAtMs = NOW) => ({ dataType, lastError, lastErrorAtMs })

describe('missingPermission', () => {
  it('names the types a connection made before their scope was requested cannot read', () => {
    const answer = missingPermission({ grant: { scopes: without(ECG, IRN), obtainedAtMs: 1 }, syncedTypes: SYNCED, failures: [] })
    expect(answer.missing).toEqual({
      dataTypes: ['irregular-rhythm-notification', 'electrocardiogram'], scopes: [IRN, ECG],
    })
  })

  it('answers null when everything synced was granted', () => {
    expect(missingPermission({ grant: { scopes: [...SCOPES], obtainedAtMs: 1 }, syncedTypes: SYNCED, failures: [] }).missing).toBeNull()
  })

  it('ignores a scope whose types this person turned off', () => {
    const synced = SYNCED.filter((id) => id !== 'electrocardiogram')
    expect(missingPermission({ grant: { scopes: without(ECG), obtainedAtMs: 1 }, syncedTypes: synced, failures: [] }).missing).toBeNull()
  })

  it('claims nothing from a grant that recorded no scopes, since that is not a grant of none', () => {
    expect(missingPermission({ grant: { scopes: [], obtainedAtMs: 1 }, syncedTypes: SYNCED, failures: [] }).missing).toBeNull()
  })

  it("believes Google's refusal over a grant that lists the scope", () => {
    const answer = missingPermission({
      grant: { scopes: [...SCOPES], obtainedAtMs: 1 }, syncedTypes: SYNCED,
      failures: [failure('electrocardiogram', '[missing_scope] 403 listing electrocardiogram')],
    })
    expect(answer.missing).toEqual({ dataTypes: ['electrocardiogram'], scopes: [ECG] })
  })

  it('drops a refusal older than the grant, which a reconnect has answered', () => {
    const answer = missingPermission({
      grant: { scopes: [...SCOPES], obtainedAtMs: NOW + 1 }, syncedTypes: SYNCED,
      failures: [failure('electrocardiogram', '[missing_scope] 403 listing electrocardiogram')],
    })
    expect(answer).toEqual({ missing: null, otherFailures: [] })
  })

  it('keeps every failure that is not about permission, and removes the ones that are', () => {
    const steps = failure('steps', '[transient] 503 listing steps')
    const answer = missingPermission({
      grant: { scopes: without(ECG), obtainedAtMs: 1 }, syncedTypes: SYNCED,
      // The second is how a version without the missing_scope kind recorded the same refusal.
      failures: [steps, failure('electrocardiogram', '[schema_drift] 403 listing electrocardiogram')],
    })
    expect(answer.otherFailures).toEqual([steps])
  })
})
