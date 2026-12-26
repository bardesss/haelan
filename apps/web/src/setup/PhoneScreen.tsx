import { PhoneSteps } from '../components/PhoneSteps.js'
import { phoneAddress } from '../data/phoneAddress.js'
import type { StatusPanel } from '../data/useStatusPanel.js'
import { useTranslation } from '../i18n/index.js'
import { googleState } from '../pages/settings/GoogleRow.js'
import { Link } from '../router.js'

/** When a phone last sent something, or null while none has. */
export function phoneSentAtMs(status: StatusPanel | undefined): number | null {
  return status?.connections.find((connection) => connection.kind === 'phone')?.lastDeliveryAtMs ?? null
}

/** `status` is read again every few seconds by SetupApp, until the phone is there. */
export function PhoneScreen({ status, username, stored }: { status: StatusPanel | undefined, username: string, stored: string | null }) {
  const { t } = useTranslation()
  const arrived = phoneSentAtMs(status) !== null
  const google = googleState(status?.connections.find((connection) => connection.kind === 'google'))
  return (
    <>
      {google === 'connected' && <p>{t('setup.phone.intro')}</p>}
      <div className="card setup-card"><PhoneSteps address={phoneAddress(stored, window.location.origin)} username={username} /></div>
      <p className="setup-waiting" role="status" data-arrived={arrived || undefined}>{t(arrived ? 'setup.phone.arrived' : 'setup.phone.waiting')}</p>
      <div className="form-actions">
        <Link to="/setup/done" className={arrived ? 'button button-primary' : 'button'}>{t(arrived ? 'setup.continue' : 'setup.later')}</Link>
      </div>
    </>
  )
}
