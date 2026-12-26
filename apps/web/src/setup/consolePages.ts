const CONSOLE = 'https://console.cloud.google.com'

/** The six steps at Google and the page each one is done on. Not translated: Google picks the
 *  language itself. A page that moves becomes CONSOLE alone, never a guess. */
export const CONSOLE_PAGES = [
  { key: 'project', url: `${CONSOLE}/projectcreate` },
  { key: 'api', url: `${CONSOLE}/apis/library/health.googleapis.com` },
  { key: 'describe', url: `${CONSOLE}/auth/overview` },
  { key: 'access', url: `${CONSOLE}/auth/scopes` },
  { key: 'publish', url: `${CONSOLE}/auth/audience` },
  { key: 'key', url: `${CONSOLE}/auth/clients` },
] as const

export type ConsoleStep = typeof CONSOLE_PAGES[number]['key']

const DONE = 'haelan.setup.googleSteps'

/** Which steps were ticked off, kept for this tab: a bookmark, not proof. */
export function readDone(): ConsoleStep[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(DONE) ?? '[]')
    return Array.isArray(kept) ? CONSOLE_PAGES.map((page) => page.key).filter((key) => kept.includes(key)) : []
  } catch {
    return []
  }
}

export function saveDone(done: readonly ConsoleStep[]): void {
  try {
    sessionStorage.setItem(DONE, JSON.stringify(done))
  } catch {
    // A browser that keeps nothing: after a reload the checks are gone, and nothing else.
  }
}
