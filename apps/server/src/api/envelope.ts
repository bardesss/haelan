import type { FastifyReply } from 'fastify'
import { ConfigError, OverrideChangedError, TransientError } from '@haelan/core'

// The shape, everywhere. There used to be a second one - every route outside /api/v1 answered
// { error: 'a string' }, sometimes with a sibling field beside it - and the cost was not the
// duplication but the silence: a client narrowing on error.kind read undefined off the string and
// fell through without saying anything. M5e-1 migrated the last of them and deleted what had grown
// to bridge the two, which was an injectable refusal in the session guard, a path-prefix branch in
// the setup gate, and a second HTTP client in the web app.
//
// `{ error: { ... } }` and nothing else. A sibling field beside `error` is how the old shape came
// back the first time; flat-surface-auth.test.ts asserts exactly these three keys on every route
// outside /api/v1, which is what stops a new route written from an old example reintroducing it.
export type ErrorKind = 'unauthorized' | 'forbidden' | 'not_found' | 'setup_incomplete' | 'conflict' | 'config' | 'transient' | 'internal'

export interface ApiErrorBody {
  error: {
    kind: ErrorKind
    /**
     * The specific reason within the kind, for a client that wants to branch on more than the
     * status. Real on the statuses requirePerson answers: `no_session`, `no_such_person` and
     * `not_your_person` each say something `kind` does not.
     *
     * Real too on a write refused because the stored override changed (`override_changed`), and on
     * a busy database and a request Fastify refuses. A placeholder on a ConfigError or a
     * TransientError, where it is a copy of `kind`. ConfigError has no code of its own to derive one from, and inventing a
     * taxonomy at this boundary would only produce codes that mean whatever the message happened
     * to say that week. Documented rather than quietly left as it was, so a client reads the
     * message on a 400 and does not build a branch on a value that will change the day core
     * grows real codes.
     */
    code: string
    message: string
  }
}

const STATUS_BY_KIND: Record<ErrorKind, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  setup_incomplete: 409,
  conflict: 409,
  config: 400,
  transient: 503,
  internal: 500,
}

export function statusFor(kind: ErrorKind): number {
  return STATUS_BY_KIND[kind]
}

export function errorBody(kind: ErrorKind, code: string, message: string): ApiErrorBody {
  return { error: { kind, code, message } }
}

/**
 * Whether a throw is SQLite saying another connection holds the write lock.
 *
 * Read off `code` rather than the message: `code` is an enumerable own property better-sqlite3
 * sets, so it survives the places an Error's message does not, and it does not move when SQLite
 * rewords itself. Both families are matched by prefix because SQLite appends a sub-reason to
 * either (`SQLITE_BUSY_SNAPSHOT`, `SQLITE_LOCKED_SHAREDCACHE`), and a list of exact codes is a
 * list that goes stale silently - the one that gets missed reinstates the outage this exists to
 * end.
 *
 * The lock this actually meets in production is the boot rebuild's: it rebuilds one person inside
 * a single transaction from its own process, so on a household of one it is held for the whole
 * rebuild.
 */
function isDatabaseBusy(error: unknown): boolean {
  const code: unknown = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED'))
}

/**
 * A throw that is Fastify refusing the request itself (bad JSON, empty body, too large, no parser
 * for the content type), before or around the route. Trusted only with an FST_ code and a 4xx
 * statusCode: any other object carrying a statusCode (an upstream client's error, say) is not
 * Fastify speaking and stays a 500.
 */
function fastifyClientError(error: unknown): { status: number, message: string } | null {
  if (!(error instanceof Error)) return null
  const { code, statusCode } = error as { code?: unknown, statusCode?: unknown }
  if (typeof code !== 'string' || !code.startsWith('FST_')) return null
  if (typeof statusCode !== 'number' || statusCode < 400 || statusCode > 499) return null
  return { status: statusCode, message: error.message }
}

/**
 * Maps whatever a core call threw to a response. ConfigError names the real problem, so its
 * message is the useful thing to show a caller. TransientError means retrying can work, which is
 * exactly what an unrecognised throw does not mean: that case is a bug in us, kept under its own
 * 'internal' kind rather than folded into 'transient', because a caller that trusts kind for
 * retry logic would otherwise hammer a deterministic failure forever. Echoing its message risks a
 * query, a path or a row leaking into a response, so it goes to the log and the caller gets a
 * bare 500.
 *
 * `detail`, not `message`: HaelanError's constructor tags the message with its own kind for the
 * log, and the body already carries that kind in a field, so echoing `message` here read back to
 * a caller as "[config] metric is required" next to kind: "config". Nothing about what is logged
 * changes; the 500 branch below still hands the whole error, tag included, to console.error.
 *
 * The `code` passed on those two branches is a copy of the kind. See ApiErrorBody for why it is a
 * placeholder here and real on the statuses requirePerson answers.
 */
export function sendCoreError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof ConfigError) {
    return reply.code(statusFor('config')).send(errorBody('config', 'config', error.detail))
  }
  if (error instanceof TransientError) {
    return reply.code(statusFor('transient')).send(errorBody('transient', 'transient', error.detail))
  }
  if (error instanceof OverrideChangedError) {
    return reply.code(statusFor('conflict')).send(errorBody('conflict', 'override_changed', error.detail))
  }
  // Ahead of the 500 below, and the one throw that is genuinely retryable without being a
  // TransientError from core: a locked database is somebody else's write transaction, and it ends
  // on its own. Under 'internal' - where it landed before, being unrecognised - a caller that
  // branches on kind is told a deterministic bug in us, so it does not retry, and every write
  // route answers a bare 500 for the length of a rebuild.
  //
  // The message is this file's own and never the driver's, for the same reason the 500 below
  // discards it: a statement, a path or a row has no business in a response body.
  if (isDatabaseBusy(error)) {
    return reply.code(statusFor('transient'))
      .send(errorBody('transient', 'database_busy', 'the instance is busy writing, so try again shortly'))
  }
  // Fastify's own refusal of a request (a form post it has no parser for, a body that is not JSON,
  // one over the size limit), thrown before the route runs. It is the caller's mistake, not a bug
  // in us, so it keeps Fastify's 4xx rather than falling to the 500 below. Under 'config', the kind
  // for a request the caller has to change, with a real code saying which change; no new kind,
  // since a client branching on kind already knows what 'config' asks of it. The message is
  // Fastify's, which names only what the caller itself sent.
  const clientError = fastifyClientError(error)
  if (clientError) {
    const code = clientError.status === 413 ? 'payload_too_large'
      : clientError.status === 415 ? 'unsupported_media_type' : 'bad_request'
    return reply.code(clientError.status).send(errorBody('config', code, clientError.message))
  }
  console.error(error)
  return reply.code(statusFor('internal')).send(errorBody('internal', 'internal_error', 'something went wrong'))
}
