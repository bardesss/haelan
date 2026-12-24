import type { CredentialStore } from '../store/credentials.ts'
import { AuthError, ConfigError, SchemaDriftError, TransientError, classifyHttp } from '../errors.ts'

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const EXPIRY_MARGIN_MS = 60_000

export class RevokedError extends AuthError {
  readonly personId: string

  constructor(personId: string) {
    super(`refresh token for person ${personId} is no longer valid`)
    this.personId = personId
  }
}

export interface TokenProviderDeps {
  fetch: typeof globalThis.fetch
  now: () => number
  /** Defaults to Google's token endpoint. Overridable so a test can point refresh at a stub. */
  tokenEndpoint?: string
}

/** `refreshToken` is the one it was issued for: a reconnect stores another, perhaps of another account. */
interface CachedToken { accessToken: string, expiresAtMs: number, refreshToken: string }

function parseErrorBody(body: string): { error?: string } | null {
  try {
    const parsed: unknown = JSON.parse(body)
    return typeof parsed === 'object' && parsed !== null ? parsed as { error?: string } : null
  } catch {
    return null
  }
}

export class TokenProvider {
  readonly #cache = new Map<string, CachedToken>()
  readonly #credentials: CredentialStore
  readonly #deps: TokenProviderDeps

  constructor(
    credentials: CredentialStore,
    deps: TokenProviderDeps = { fetch: globalThis.fetch, now: Date.now },
  ) {
    this.#credentials = credentials
    this.#deps = deps
  }

  async accessTokenFor(personId: string): Promise<string> {
    // The stored credential is the source of truth and is read before the cache on every
    // call: a revocation from another path (admin disconnect, another process, a future
    // wizard flow) must stop this instance from handing out data now, not once the cached
    // token happens to expire.
    const stored = this.#credentials.getRefreshToken(personId)
    if (!stored) throw new ConfigError(`person ${personId} is not connected`)
    if (stored.revokedAtMs !== null) {
      this.#cache.delete(personId)
      throw new RevokedError(personId)
    }

    const cached = this.#cache.get(personId)
    if (cached?.refreshToken === stored.refreshToken && cached.expiresAtMs > this.#deps.now() + EXPIRY_MARGIN_MS) return cached.accessToken

    const client = this.#credentials.getClientFor(personId)
    let res: Response
    try {
      res = await this.#deps.fetch(this.#deps.tokenEndpoint ?? TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: client.clientId,
          client_secret: client.clientSecret,
          refresh_token: stored.refreshToken,
          grant_type: 'refresh_token',
        }),
      })
    } catch (err) {
      // The network, as in client.ts: transient, so sync never counts it against a day. Name and
      // message only, so neither the endpoint nor the refresh token reaches a stored error.
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
      throw new TransientError(`network: ${detail}`, { cause: err })
    }

    if (!res.ok) {
      const body = await res.text()
      // Only invalid_grant means the person must reconsent. A 5xx means Google is having a bad
      // day, and marking them revoked for that would send the household to the consent screen
      // for no reason. Parsed strictly on the error field, not matched as a substring of the
      // whole body: an unrelated error whose description happens to mention the phrase must
      // not revoke. Ambiguous bodies (unparsable, or no error field) also must not revoke,
      // since wrongly revoking costs a household member their connection while wrongly not
      // revoking only costs a retry.
      const parsed = parseErrorBody(body)
      if (parsed?.error === 'invalid_grant') {
        this.#credentials.markRevoked(personId, this.#deps.now())
        this.#cache.delete(personId)
        throw new RevokedError(personId)
      }
      const kind = classifyHttp(res.status)
      const message = `token refresh failed ${res.status}: ${body.slice(0, 200)}`
      throw kind === 'transient' ? new TransientError(message) : new AuthError(message)
    }

    const json: unknown = await res.json()
    if (
      typeof json !== 'object' || json === null
      || !('access_token' in json) || typeof json.access_token !== 'string' || json.access_token === ''
      || !('expires_in' in json) || typeof json.expires_in !== 'number' || !Number.isFinite(json.expires_in)
    ) {
      throw new SchemaDriftError('token response was malformed')
    }

    this.#cache.set(personId, {
      accessToken: json.access_token,
      expiresAtMs: this.#deps.now() + json.expires_in * 1000,
      refreshToken: stored.refreshToken,
    })
    return json.access_token
  }
}
