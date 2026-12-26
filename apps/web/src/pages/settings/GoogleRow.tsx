import type { TFunction } from 'i18next'
import { ConnectGoogle } from '../../auth/ConnectGoogle.js'
import { GooglePermissions } from '../../auth/GooglePermissions.js'
import { SettingRow, failedRead } from '../../components/SettingRow.js'
import { failureKind } from '../../components/StatusPanel.js'
import { useStatusSnapshot } from '../../data/useStatusPanel.js'
import type { StatusConnection } from '../../data/useStatusPanel.js'
import { formatSince } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { readQuery, useRoute } from '../../router.js'

type GoogleState = 'none' | 'revoked' | 'unreadable' | 'missing' | 'failing' | 'connected'

/** A missing permission before a failing sync, which the server names first: it is the one of the two
 *  that can be put right here. */
export function googleState(google: StatusConnection | undefined): GoogleState {
  if (google === undefined) return 'none'
  if (google.problem === 'revoked') return 'revoked'
  if (google.problem === 'credentials_unreadable') return 'unreadable'
  if (google.missingPermission != null) return 'missing'
  return google.problem === 'sync_failed' ? 'failing' : 'connected'
}

export const googleIsWrong = (state: GoogleState): boolean => state !== 'none' && state !== 'connected'

/** How Google stands, in a few words. */
export function googleText(t: TFunction, language: string, google: StatusConnection | undefined): string {
  const state = googleState(google)
  if (state === 'missing') return t('settings.google.missing', { count: google!.missingPermission!.dataTypes.length })
  if (state !== 'connected') return t(`settings.google.${state}`)
  // Before the first sync has ended there is no time to give.
  if (google!.lastDeliveryAtMs === null) return t('settings.google.connected')
  return t('settings.google.synced', { when: formatSince(google!.lastDeliveryAtMs, Date.now(), language) })
}

/** From the same answer as the status panel, so the two never say something different. */
export function GoogleRow() {
  const { t, i18n } = useTranslation()
  const status = useStatusSnapshot()
  // Where the server sends somebody whom Google just sent back (routes/oauth.ts).
  const returned = readQuery(useRoute().split('?')[1] ?? '').get('google') === 'connected'
  const google = status.data?.connections.find((connection) => connection.kind === 'google')
  const state = googleState(google)
  const missing = google?.missingPermission ?? null
  const refused = google?.failures?.some((failure) => failureKind(failure.lastError) === 'auth') === true

  const value = status.data === undefined ? undefined : googleText(t, i18n.language, google)

  return (
    <SettingRow id="google" name={t('settings.google.title')} value={value} failed={failedRead(status)}
      tone={googleIsWrong(state) ? 'problem' : undefined}>
      {() => (state === 'missing' ? <GooglePermissions missing={missing!} returned={returned} />
        : state === 'failing' || state === 'connected' ? (
          <>
            {returned && <p className="connect-detail" role="status">{t('googlePermissions.allGranted')}</p>}
            {/* The status panel sends somebody whose sign-in Google refuses here, to connect again. Just
                back from doing so the old refusal is still in the status, until the next sync. */}
            {state === 'failing' && refused ? !returned && <ConnectGoogle detail={t('settings.google.failingDetail')} />
              : state === 'failing' ? <p className="connect-detail">{t('settings.google.failingDetail')}</p>
                : !returned && <p className="connect-detail">{t('settings.google.connectedDetail')}</p>}
          </>
        ) : <ConnectGoogle detail={t(state === 'unreadable' ? 'connect.restoreDetail' : 'connect.detail')} />)}
    </SettingRow>
  )
}
