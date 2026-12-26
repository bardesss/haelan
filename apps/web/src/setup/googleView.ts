/** What /setup/google shows. */
export type GoogleView = 'console' | 'signIn' | 'address' | 'notReady'

/**
 * Two addresses count: the one haelan is open at, and the stored one, which is where Google sends
 * people back to. A key is of use only while Google accepts the stored one, and it cannot be made
 * or moved from an address Google refuses.
 */
export function googleView({ configured, isAdmin, hereAccepted, storedAccepted }: {
  /** The server has a Google key it can read. */
  configured: boolean
  isAdmin: boolean
  hereAccepted: boolean
  storedAccepted: boolean
}): GoogleView {
  if (configured && storedAccepted) return 'signIn'
  if (!isAdmin) return 'notReady'
  if (!hereAccepted) return 'address'
  return configured ? 'signIn' : 'console'
}

/** Somebody in the wizard goes on to its next page, and somebody from Settings back to Settings. */
export function inWizard(step: string, query: URLSearchParams): boolean {
  return step !== 'done' || query.get('from') === 'setup'
}
