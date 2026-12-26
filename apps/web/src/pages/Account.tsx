import { useEffect } from 'react'
import { useTranslation } from '../i18n/index.js'
import { scrollToHashTarget } from '../router.js'
import { Card } from '../components/Card.js'
import { ErrorBoundary } from '../components/ErrorBoundary.js'
import { ConnectGoogle } from '../auth/ConnectGoogle.js'
import { GooglePermissions } from '../auth/GooglePermissions.js'
import { Profile } from './settings/Profile.js'

/**
 * The reader's own account: who they are, and their connection with Google. What to sync, sources,
 * corrections and AI access each have a page behind a row on Settings.
 *
 * Reached from the person's own name in the rail foot as well as from the rail item.
 */
export function Account() {
  const { t } = useTranslation()
  // Arriving at /account#google from the status panel: the router's
  // pushState moves the URL without scrolling to the fragment, so the page asks on mount. See
  // scrollToHashTarget in router.tsx for why the browser does not do this itself here.
  useEffect(() => { scrollToHashTarget() }, [])
  return (
    <>
      <h1 style={{ fontSize: 'var(--font-size-lg)', margin: '0 0 var(--space-3)' }}>{t('account.title')}</h1>
      <div className="grid">
        {/* A person whose token was revoked lands here with somewhere to reconnect
            from: ConnectGoogle renders nothing once connected (its own doc comment), so this
            is silent for the common case. It lives here and not on the Dashboard, where a
            phone-only member would read it as an instruction seconds after choosing not to. */}
        <ConnectGoogle />
        {/* The connected half of the same question: silent unless a permission is missing, or
            Google has just sent the reader back here. Its own boundary, because it reads the
            status before it draws the Card whose boundary holds every other section here. */}
        <ErrorBoundary><GooglePermissions /></ErrorBoundary>
        <Card span={6} label={t('settings.profile.title')}>
          <Profile />
        </Card>
      </div>
    </>
  )
}
