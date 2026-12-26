import { useState } from 'react'
import type { ReactNode } from 'react'
import { addressMismatch } from '../auth/ConnectGoogle.js'
import { isInAndroidApp } from '../auth/inAndroidApp.js'
import { GoogleSignInSteps } from '../auth/GoogleSignInSteps.js'
import { GoogleInBrowser } from '../components/InBrowser.js'
import { useTranslation } from '../i18n/index.js'
import { ApiError } from '../api/client.js'
import { getUsesPhone, postFinish, saveAddress } from './api.js'
import type { SetupAddress } from './api.js'
import { CopyField } from './CopyField.js'
import { useSetupWrite } from './useSetupWrite.js'

/** The way to Google, for everyone once the household has a key. */
export function GoogleSignIn({ address, storedAccepted, finished, wizard, failed, leave, onOtherKey }: {
  address: SetupAddress
  /** Google accepts the stored address. */
  storedAccepted: boolean
  finished: boolean
  wizard: boolean
  /** An attempt went wrong; the reason stands above. */
  failed: boolean
  /** Back to where somebody came from, for whoever is not in the wizard. */
  leave: ReactNode
  /** Undefined where the key is not theirs to change, or can no longer be changed. */
  onOtherKey?: () => void
}) {
  const { t } = useTranslation()
  const { busy, refusal, run } = useSetupWrite()
  const [moved, setMoved] = useState(false)
  const query = wizard ? '?from=setup' : ''
  const stored = address.stored ?? ''
  const elsewhere = addressMismatch(stored)
  // The app leaves for a browser either way, so it names the stored address whenever that one works.
  // The page there has the steps, and "this address" on the button below would read as the one named.
  const inBrowser = isInAndroidApp() && (!elsewhere || storedAccepted)

  const later = () => run(async () => {
    if (!finished) {
      await postFinish().catch((cause: unknown) => {
        // Finished in another tab meanwhile, which is what was asked.
        if (!(cause instanceof ApiError && cause.status === 409)) throw cause
      })
    }
    return await getUsesPhone() ? '/setup/phone' : '/setup/done'
  })

  return (
    <>
      {!inBrowser && (
        <>
          <p>{t('setup.signIn.asks')}</p>
          <div className="card setup-card"><GoogleSignInSteps last={t('setup.signIn.tick')} /></div>
        </>
      )}
      {elsewhere && !inBrowser && (
        <p className="connect-warning">{storedAccepted ? t('connect.wrongAddress', { baseUrl: stored }) : t('setup.signIn.refused', { stored })}</p>
      )}
      {moved && !elsewhere && <CopyField wrap label={t('setup.signIn.addRedirect')} value={address.redirectUri} />}
      {inBrowser && <GoogleInBrowser baseUrl={stored} page={`/setup/google${query}`} />}
      {refusal !== null && <p className="form-error" role="alert">{refusal}</p>}
      <div className="form-actions">
        {!inBrowser && (!elsewhere
          ? <a className="button button-primary" href={`/oauth/start${query}`}>{t(failed ? 'setup.signIn.again' : 'setup.signIn.go')}</a>
          : storedAccepted && <a className="button button-primary setup-address" href={`${new URL(stored).origin}/setup/google${query}`}>{stored}</a>)}
        {elsewhere && !inBrowser && address.isAdmin && address.registrable && (
          <button type="button" className="button" aria-disabled={busy || undefined}
            onClick={() => run(async () => { await saveAddress(window.location.origin, finished); setMoved(true) })}>
            {t('setup.signIn.useAddress')}
          </button>
        )}
        {/* Closing setup is the admin's, and until then there is no other page to go to. */}
        {!wizard ? leave : (finished || address.isAdmin) && (
          <button type="button" className="button" aria-disabled={busy || undefined} onClick={later}>{t('setup.later')}</button>
        )}
      </div>
      {onOtherKey !== undefined && (
        <p className="entry-foot"><button type="button" className="log-link setup-quiet" onClick={onOtherKey}>{t('setup.signIn.otherKey')}</button></p>
      )}
    </>
  )
}
