// Spec section 13 gives each failure class one defined behaviour. A caller that has to match on
// message text to find the class will eventually treat a schema change as a rate limit.
export type ErrorKind = 'auth' | 'transient' | 'schema_drift' | 'data_quality' | 'config' | 'missing_scope' | 'conflict'

export class HaelanError extends Error {
  // Declared and assigned rather than written as a constructor parameter property. Node's
  // type stripping is strip-only and rejects parameter properties outright, so the shorthand
  // would compile here and fail to boot the server. See apps/server/test/boot.test.ts.
  readonly kind: ErrorKind

  /**
   * The message without the `[kind]` tag `message` carries.
   *
   * The tag exists for a log line, where nothing else states the class. A response body states it
   * in a field of its own, so echoing `message` there put the class in twice and a caller read
   * `"[config] metric is required"` next to `kind: "config"`. Kept as a field rather than stripped
   * back off with a regex at the boundary, so there is one place the two forms are decided.
   */
  readonly detail: string

  constructor(kind: ErrorKind, message: string, options?: { cause?: unknown }) {
    super(`[${kind}] ${message}`, options)
    this.kind = kind
    this.detail = message
    this.name = new.target.name
  }
}

export class AuthError extends HaelanError {
  constructor(message: string, options?: { cause?: unknown }) { super('auth', message, options) }
}

export class TransientError extends HaelanError {
  constructor(message: string, options?: { cause?: unknown }) { super('transient', message, options) }
}

/**
 * A 429 the client gave up on: the budget of attempts is spent, or Retry-After asks for longer
 * than it will wait. A TransientError, so it never counts toward skipping a window, but a
 * distinct class because the right response is to stop asking this person for a while, where a
 * 5xx on one window says nothing about the next.
 */
export class RateLimitedError extends TransientError {
  /** What the server asked for, or null when it sent no usable Retry-After. */
  readonly retryAfterMs: number | null

  constructor(message: string, retryAfterMs: number | null, options?: { cause?: unknown }) {
    super(message, options)
    this.retryAfterMs = retryAfterMs
  }
}

export class SchemaDriftError extends HaelanError {
  constructor(message: string, options?: { cause?: unknown }) { super('schema_drift', message, options) }
}

export class DataQualityError extends HaelanError {
  constructor(message: string, options?: { cause?: unknown }) { super('data_quality', message, options) }
}

/**
 * The refusals somebody runs into while setting haelan up, joining it, or filling in a form on
 * Settings. Each travels as `error.code`, and the web app has a sentence for every one of them in
 * both languages (apps/web/src/refusal.ts). Written here because the web app reads the type from
 * this file, which imports nothing.
 */
export type RefusalCode =
  | 'username_required' | 'username_taken' | 'password_too_short' | 'name_required' | 'unknown_timezone'
  | 'birthday_in_future' | 'source_name_taken' | 'token_label_required' | 'source_name_invalid'
  | 'backups_to_keep' | 'backup_interval'
  | 'address_unusable' | 'address_scheme' | 'address_has_login' | 'address_is_ip' | 'address_needs_https' | 'address_not_public'
  | 'not_a_client_id'
  | 'google_wrong_key' | 'google_unknown_redirect' | 'google_api_off' | 'google_permission_missing' | 'google_no_refresh_token'
  | 'google_code_expired' | 'google_unreachable'

export class ConfigError extends HaelanError {
  /** Which refusal this is, for a page that words it in the reader's own language. Most have none. */
  readonly code: RefusalCode | undefined

  constructor(message: string, options?: { cause?: unknown, code?: RefusalCode }) {
    super('config', message, options)
    this.code = options?.code
  }
}

/** What a caller expected to be stored is not what is stored: it was changed since they last read it. */
export class OverrideChangedError extends HaelanError {
  constructor(message: string, options?: { cause?: unknown }) { super('conflict', message, options) }
}

// Distinct from RevokedError (api/tokens.ts): nobody revoked anything, and the row on disk is
// exactly what putRefreshToken wrote. instance.key just cannot open it - the shape a backup
// restored onto a different machine takes, since a backup deliberately carries no key of its
// own. From this process's point of view the person is neither connected nor never-connected,
// so it gets a kind of its own rather than folding into either.
//
// `personId` is null for the household OAuth client secret, which the same key seals and which
// therefore goes unreadable in exactly the same breath as every token. It belongs to the
// household rather than to a person, so there is nobody to name; it is not a second error class
// because it is not a second condition - one key stopped opening what it sealed, and a caller
// that has learned to treat this class as "the key cannot open this" would gain nothing from
// having to learn a second name for the same sentence.
export class CredentialsUnreadableError extends AuthError {
  readonly personId: string | null

  constructor(personId: string | null, options?: { cause?: unknown }) {
    super(personId === null
      ? 'the household OAuth client secret cannot be decrypted'
      : `refresh token for person ${personId} cannot be decrypted`, options)
    this.personId = personId
  }
}

// A 4xx that is not 429 means the request was wrong, which retrying cannot fix. Treating it as
// schema drift is what puts the archived payload in front of a human instead of in a retry loop.
export function classifyHttp(status: number): 'transient' | 'schema_drift' {
  return status === 429 || status >= 500 ? 'transient' : 'schema_drift'
}

/**
 * Google accepted the token and refused this one data type, because consent did not cover it.
 * Not an AuthError: the connection works and every other type keeps syncing. Not schema drift
 * either: nothing about the request is wrong, and the person can fix it by reconnecting.
 */
export class MissingScopeError extends HaelanError {
  constructor(message: string, options?: { cause?: unknown }) { super('missing_scope', message, options) }
}

/**
 * The error for a data API answer that is not a 200. `action` names the call, for the message.
 */
export function httpError(status: number, action: string, body: string): HaelanError {
  const message = `${status} ${action}: ${body.slice(0, 200)}`
  if (status === 403 && refusesScope(body)) return new MissingScopeError(message)
  return classifyHttp(status) === 'transient' ? new TransientError(message) : new SchemaDriftError(message)
}

// Google's documented reason first. The wording second, read from the error's own message field
// and only on a 403, because the reason was not visible in the one real refusal measured
// (2026-12-24: "Required OAuth scope(s) are missing for this operation."): that body was cut
// before its details.
function refusesScope(body: string): boolean {
  let error: { message?: unknown, details?: unknown } | undefined
  try {
    error = (JSON.parse(body) as { error?: typeof error } | null)?.error
  } catch {
    return false
  }
  const details = Array.isArray(error?.details) ? error.details as Array<{ reason?: unknown } | null> : []
  return details.some((detail) => detail?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    || (typeof error?.message === 'string' && /\bscopes?\b/i.test(error.message))
}
