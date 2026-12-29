export type Fetch = typeof globalThis.fetch

/** A token that is not accepted, or may not do this. Trying again changes nothing. */
export class RefusedTokenError extends Error {}

/** Haelan refuses what was sent, with its reason. */
export class RefusedBodyError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const TIMEOUT_MS = 120_000

export interface Server { name: string, url: string, token: string, fetch: Fetch }

/** One request with its JSON answer. Anything else than an answer to use is an Error that says what to do. */
export async function request(server: Server, method: 'GET' | 'POST' | 'DELETE', path: string, body?: object): Promise<Record<string, unknown>> {
  const { name, url, token } = server
  let response: Response
  let text: string
  try {
    response = await server.fetch(`${url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
      // Followed, a POST would become a GET and lose what it sends.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    text = await response.text()
  } catch (error) {
    // The reason of a failed fetch is in its cause: "fetch failed" alone says nothing.
    const { message, cause } = error as Error
    throw new Error(`${name} does not answer at ${url}: ${cause instanceof Error ? cause.message || (cause as NodeJS.ErrnoException).code : message}`)
  }
  const { status } = response
  if (status >= 300 && status < 400) {
    throw new Error(`${name} sends ${url} on to ${response.headers.get('location') ?? 'another address'}: set the address it ends at`)
  }
  let answer: unknown
  try { answer = JSON.parse(text) } catch { answer = null }
  // openGym answers { error: 'text' }, Haelan { error: { message: 'text' } }.
  const said = (answer as { error?: unknown } | null)?.error
  const reason = typeof said === 'string' ? said : (said as { message?: unknown } | undefined)?.message
  const why = typeof reason === 'string' ? `: ${reason}` : ''
  // A 403 without a reason of the server itself comes from something in between, such as a proxy.
  if (status === 401 || (status === 403 && why !== '')) throw new RefusedTokenError(`${name} does not accept the token (${status})${why}`)
  if (status === 400 || status === 413) throw new RefusedBodyError(status, typeof reason === 'string' ? reason : `status ${status}`)
  if (!response.ok) throw new Error(`${name} answers ${status}${why}`)
  if (typeof answer !== 'object' || answer === null) throw new Error(`${name} does not answer with JSON at ${url}${path}: is the address right?`)
  return answer as Record<string, unknown>
}
