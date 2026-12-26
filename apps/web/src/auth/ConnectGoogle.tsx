import { useTranslation } from '../i18n/index.js'
import { useSession } from './session.js'

/**
 * True when the browser cannot receive Google's redirect back to this instance.
 *
 * Origins, not raw strings: a stored base URL carrying a trailing slash or a path would compare
 * unequal to window.location.origin as a string while still redirecting to the same place consent
 * actually needs, which would warn on an instance where the flow works. An address that fails to
 * parse at all is treated as a mismatch rather than ignored, because it cannot receive a redirect
 * either, and that failure mode is exactly the one this warning exists to catch before consent
 * starts rather than after Google has already recorded a grant against it.
 */
export function addressMismatch(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).origin !== window.location.origin
  } catch {
    return true
  }
}

/**
 * The way to Google, in the row Google on Settings, under the reason to go there.
 *
 * The link is there even when the address looks wrong: the address on screen now need not be the
 * one they open this from next.
 */
export function ConnectGoogle({ detail }: { detail: string }) {
  const { t } = useTranslation()
  const { baseUrl } = useSession().data!
  return (
    <>
      <p className="connect-detail">{detail}</p>
      {addressMismatch(baseUrl) && <p className="connect-warning">{t('connect.wrongAddress', { baseUrl })}</p>}
      <a href="/oauth/start" className="button button-primary connect-action">{t('connect.action')}</a>
    </>
  )
}
