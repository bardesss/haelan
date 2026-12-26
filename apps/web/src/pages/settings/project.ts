import { isNewer } from '../../data/useUpdateCheck.js'
import type { UpdateStatus } from '../../data/useUpdateCheck.js'

/** The version this bundle was built from. */
export const APP_VERSION: string = __APP_VERSION__

export const CHANGELOG_LINK = 'https://github.com/bardesss/haelan/releases'

/** The project's own pages. A self-hosted app has no feedback channel of its own. */
export const PROJECT_LINKS = [
  { href: 'https://github.com/bardesss/haelan#readme', nameKey: 'settings.about.documentation' },
  { href: CHANGELOG_LINK, nameKey: 'settings.about.changelog' },
  { href: 'https://github.com/bardesss/haelan/issues', nameKey: 'settings.about.issues' },
] as const

/** Which of five things is true about newer releases. Not asking, no answer yet and no way to reach
 *  GitHub each say something else than "up to date". */
export type UpdateState = 'off' | 'unknown' | 'unreachable' | 'current' | 'available'

export function updateState(status: Pick<UpdateStatus, 'enabled' | 'latest' | 'reachable'>, current: string): UpdateState {
  if (!status.enabled) return 'off'
  if (!status.reachable) return 'unreachable'
  if (status.latest === null) return 'unknown'
  return isNewer(status.latest, current) ? 'available' : 'current'
}
