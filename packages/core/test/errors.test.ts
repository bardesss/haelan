import { describe, expect, it } from 'vitest'
import { HaelanError, AuthError, TransientError, SchemaDriftError, ConfigError, MissingScopeError, classifyHttp, httpError } from '../src/errors.ts'
import { RevokedError } from '../src/api/tokens.ts'

describe('the error taxonomy', () => {
  it('carries a kind a caller can branch on without reading the message', () => {
    expect(new AuthError('nope').kind).toBe('auth')
    expect(new TransientError('later').kind).toBe('transient')
    expect(new SchemaDriftError('what is this').kind).toBe('schema_drift')
    expect(new ConfigError('missing client').kind).toBe('config')
  })

  it('keeps every kind an instance of one base, so a catch can narrow once', () => {
    for (const e of [new AuthError('a'), new TransientError('b'), new SchemaDriftError('c'), new ConfigError('d')]) {
      expect(e).toBeInstanceOf(HaelanError)
      expect(e).toBeInstanceOf(Error)
    }
  })

  it('makes RevokedError an auth failure, because that is what it is', () => {
    const e = new RevokedError('p1')
    expect(e).toBeInstanceOf(AuthError)
    expect(e.kind).toBe('auth')
    expect(e.personId).toBe('p1')
  })

  it('preserves the cause, so the original failure is not lost', () => {
    const cause = new Error('socket hang up')
    expect(new TransientError('upstream', { cause }).cause).toBe(cause)
  })

  it('classifies 429 and 5xx as transient, because retrying them is the defined behaviour', () => {
    for (const status of [429, 500, 502, 503, 504]) expect(classifyHttp(status), String(status)).toBe('transient')
  })

  it('classifies a 4xx that is not 429 as schema drift, because retrying will not help', () => {
    for (const status of [400, 403, 404, 422]) expect(classifyHttp(status), String(status)).toBe('schema_drift')
  })

  // Both wordings Google uses for it: the first from a data read on a live account, the second from
  // its shared auth layer.
  it('tells a missing scope apart from every other refusal', () => {
    for (const message of ['Required OAuth scope(s) are missing for this operation.', 'Request had insufficient authentication scopes.']) {
      const error = httpError(403, 'listing electrocardiogram', JSON.stringify({ error: { code: 403, message, status: 'PERMISSION_DENIED' } }))
      expect(error).toBeInstanceOf(MissingScopeError)
      expect(error.kind).toBe('missing_scope')
      expect(error.detail).toContain('403 listing electrocardiogram: ')
    }
    const byReason = JSON.stringify({ error: { message: 'x', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } })
    expect(httpError(403, 'listing steps', byReason).kind).toBe('missing_scope')
  })

  it('leaves a 403 about anything else, or one it cannot read, as schema drift', () => {
    const disabled = JSON.stringify({ error: { message: 'Google Health API has not been used in project 1', details: [{ reason: 'SERVICE_DISABLED' }] } })
    for (const body of [disabled, '<html>scope</html>', '', 'null']) expect(httpError(403, 'listing steps', body).kind, body).toBe('schema_drift')
    expect(httpError(400, 'listing steps', JSON.stringify({ error: { message: 'bad scope' } })).kind).toBe('schema_drift')
    expect(httpError(503, 'listing steps', '').kind).toBe('transient')
  })

  it('names its kind in the message, so a log line carries the class', () => {
    expect(String(new TransientError('upstream said no'))).toContain('transient')
  })

  // The tag above is for a log line. A response body states the kind in a field of its own, so
  // anything rendering an error for a person to read needs the message without it: a 400 read
  // back as "[config] metric is required" next to kind: "config".
  it('carries the message without the kind tag too, for a surface that states the kind itself', () => {
    expect(new ConfigError('metric is required').detail).toBe('metric is required')
    expect(new ConfigError('metric is required').message).toBe('[config] metric is required')
  })
})
