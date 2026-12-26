import type { ConsentPath } from '@haelan/core'

export const CALLBACK_PATH = '/oauth/callback'

export interface RedirectCandidate {
  uri: string
  /**
   * The address to store, which is `uri` without the callback path. It exists because the
   * caller's raw input is not safe to store: `homelab.example.com` is registrable, since this
   * reads a bare host as https, but storing it verbatim makes redirectUriFor build
   * `homelab.example.com/oauth/callback`, a string with no scheme that Google rejects. Storing
   * what was validated rather than what was typed keeps the two from disagreeing.
   */
  origin: string
  /**
   * Which label this is, not the label itself. The server has no locale - it renders nothing and
   * knows nothing about who is reading - so it names the case and the web app translates it under
   * its own `setup.redirect.` namespace. Sending the English text instead is what put
   * "This machine" in front of a Dutch wizard; sending a full catalogue path instead would make
   * the server the owner of the web app's key layout.
   */
  labelKey: string
  registrable: boolean
  /** Google's rule, quoted, when the value cannot be registered. */
  reason?: string
}

// Quoted from developers.google.com/identity/protocols/oauth2/web-server and confirmed against
// the live console in probe/findings/console-steps.md rather than recalled.
const RULE_SCHEME = 'Redirect URIs must use the HTTPS scheme, not plain HTTP. Localhost URIs (including localhost IP address URIs) are exempt from this rule.'
const RULE_IP = 'Hosts cannot be raw IP addresses. Localhost IP addresses are exempted from this rule.'
const RULE_TLD = 'Host TLDs (Top Level Domains) must belong to the public suffix list.'

const THIS_MACHINE = 'thisMachine'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
// A colon that is not followed by a port, so `homelab.example.com:8443` stays a host.
const OTHER_SCHEME = /^(?!https?:\/\/)[a-z][a-z0-9+.-]*:(?!\d)/i
// An @ before the first slash: a name or password in front of the host.
const USERINFO = /^(https?:\/\/)?[^/\\?#]*@/i
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export function loopbackCandidates(port: number): RedirectCandidate[] {
  return [
    { uri: `http://localhost:${port}${CALLBACK_PATH}`, origin: `http://localhost:${port}`, labelKey: THIS_MACHINE, registrable: true },
    { uri: `http://127.0.0.1:${port}${CALLBACK_PATH}`, origin: `http://127.0.0.1:${port}`, labelKey: 'literalLoopback', registrable: true },
  ]
}

export function candidateFor(hostOrUrl: string): RedirectCandidate {
  const trimmed = hostOrUrl.trim()
  const labelKey = 'proxyOrTailscale'
  if (trimmed === '') return { uri: '', origin: '', labelKey, registrable: false, reason: 'Enter a hostname.' }

  // A bare hostname is read as https, because https is the only thing Google will register for
  // a non loopback host. Guessing http would produce a value the console refuses.
  const hasScheme = /^https?:\/\//i.test(trimmed)
  const parsed = safeUrl(hasScheme ? trimmed : `https://${trimmed}`)
  if (!parsed) return { uri: '', origin: '', labelKey, registrable: false, reason: 'That is not a hostname a URL can be built from.' }

  const host = parsed.hostname
  const isLoopback = LOOPBACK.has(host)
  const origin = `${parsed.protocol}//${parsed.host}`
  const uri = `${origin}${CALLBACK_PATH}`

  if (isLoopback) return { uri, origin, labelKey: THIS_MACHINE, registrable: true }
  if (IPV4.test(host)) return { uri, origin, labelKey, registrable: false, reason: RULE_IP }
  if (parsed.protocol !== 'https:') return { uri, origin, labelKey, registrable: false, reason: RULE_SCHEME }
  // The real public suffix list is not shipped here, so this is a shape check and Google stays
  // the authority. It exists to catch .local and bare labels before consent, not to reproduce
  // the list.
  if (host.endsWith('.local') || !/\.[a-z]{2,}$/i.test(host)) {
    return { uri, origin, labelKey, registrable: false, reason: RULE_TLD }
  }
  return { uri, origin, labelKey, registrable: true }
}

/**
 * candidateFor for a value that is going to be stored, or shown as one that could be. candidateFor
 * reads anything without http(s) in front as a bare host, so `ftp://haelan.example.com` would come
 * out as an address on a host called "ftp", and it drops a name or password before the host, so an
 * email address would come out as its domain. Here neither has an origin at all. An address Google
 * refuses still has one: a server that only the phone uses may live there.
 */
export function addressFor(input: string): RedirectCandidate {
  const trimmed = input.trim()
  if (OTHER_SCHEME.test(trimmed)) return { ...candidateFor(''), reason: 'The address has to start with http:// or https://.' }
  if (USERINFO.test(trimmed)) return { ...candidateFor(''), reason: 'The address cannot hold a name or password.' }
  return candidateFor(input)
}

/** The settings row requires one. Worked out from the address, so nobody has to be asked. */
export function consentPathFor(origin: string): ConsentPath {
  const host = safeUrl(origin)?.hostname ?? ''
  if (LOOPBACK.has(host)) return 'localhost'
  return host.endsWith('.ts.net') ? 'tailscale' : 'proxy'
}

export function redirectUriFor(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${CALLBACK_PATH}`
}

function safeUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}
