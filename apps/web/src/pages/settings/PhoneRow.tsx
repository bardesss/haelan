import { useSession } from '../../auth/session.js'
import { PhoneSteps } from '../../components/PhoneSteps.js'
import { SettingRow, failedRead } from '../../components/SettingRow.js'
import { phoneAddress } from '../../data/phoneAddress.js'
import { useStatusSnapshot } from '../../data/useStatusPanel.js'
import { formatSince } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'

/** The steps are there for everyone, also with a phone in use: somebody replacing a lost one needs
 *  them on that very day. */
export function PhoneRow() {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const status = useStatusSnapshot()
  const phone = status.data?.connections.find((connection) => connection.kind === 'phone')
  const sentAtMs = phone?.lastDeliveryAtMs ?? null
  const value = status.data === undefined ? undefined
    : sentAtMs === null ? t('settings.phone.none')
      : t('settings.phone.lastSent', { when: formatSince(sentAtMs, Date.now(), i18n.language) })
  return (
    <SettingRow id="phone" name={t('settings.phone.title')} value={value} failed={failedRead(status)}
      tone={phone?.problem === 'phone_quiet' ? 'problem' : undefined}>
      {() => (
        <>
          <p className="field-hint">{t('settings.phone.intro')}</p>
          <PhoneSteps address={phoneAddress(session.data!.baseUrl, window.location.origin)} username={session.data!.username} />
        </>
      )}
    </SettingRow>
  )
}
