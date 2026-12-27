import type { IncomingMessage } from 'node:http'

const BOTH = 'application/json, text/event-stream'
const TAKES_JSON = new Set(['application/json', 'application/*', '*/*'])

/** Whether one Accept entry asks for JSON. `q=0` is a refusal of the type it is on. */
function takesJson(entry: string): boolean {
  const [type, ...parameters] = entry.split(';').map((part) => part.trim().toLowerCase())
  return TAKES_JSON.has(type!) && !parameters.some((p) => /^q\s*=\s*0(\.0*)?$/.test(p))
}

/**
 * Completes the Accept header of a client that asks for JSON, before the SDK's transport sees it.
 *
 * The transport answers 406 unless both `application/json` and `text/event-stream` are accepted,
 * although this server always answers JSON. A client that would take JSON, or that sends no
 * Accept at all, gets the header written out in full. Anything else is left to the 406.
 *
 * Both `headers` and `rawHeaders` are written because the transport goes through
 * `@hono/node-server`, which reads `headers` to look up one header such as Accept and
 * `rawHeaders` to build the full list. `rawHeaders` holds name and value by turns, with names in
 * whatever case was sent.
 */
export function completeAccept(raw: IncomingMessage): void {
  const entries: string[] = []
  const others: string[] = []
  for (let i = 0; i < raw.rawHeaders.length; i += 2) {
    const name = raw.rawHeaders[i]!
    const value = raw.rawHeaders[i + 1]!
    if (name.toLowerCase() === 'accept') entries.push(...value.split(','))
    else others.push(name, value)
  }

  // No entries means no Accept was sent, since even an empty header gives one.
  if (entries.length > 0 && !entries.some(takesJson)) return

  raw.headers.accept = BOTH
  raw.rawHeaders = [...others, 'accept', BOTH]
}
