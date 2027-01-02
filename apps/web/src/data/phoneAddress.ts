/** On a phone or in a container these mean that phone or container itself, or nothing (0.0.0.0 and [::], which servers print). */
export function isThisMachine(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || ['[::1]', '[::]', '0.0.0.0'].includes(host) || /^127(\.\d+){3}$/.test(host)
}

function worksOnPhone(address: string): boolean {
  if (!URL.canParse(address)) return false
  const { protocol, hostname } = new URL(address)
  return /^https?:$/.test(protocol) && !isThisMachine(hostname)
}

/** The address to enter in the app: the stored one, else the one haelan is open at now (`current`),
 *  else null, when neither can be reached from a phone. */
export function phoneAddress(stored: string | null, current: string): string | null {
  if (stored !== null && worksOnPhone(stored)) return stored
  return worksOnPhone(current) ? current : null
}
