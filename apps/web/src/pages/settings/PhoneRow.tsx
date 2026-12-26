import { useSession } from '../../auth/session.js'
import { SettingRow, failedRead } from '../../components/SettingRow.js'
import { useStatusSnapshot } from '../../data/useStatusPanel.js'
import { formatSince } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'

/** The steps are there for everyone, also with a phone in use: somebody replacing a lost one needs
 *  them on that very day. */
export function PhoneRow() {
  const { t, i18n } = useTranslation()
  const status = useStatusSnapshot()
  const phone = status.data?.connections.find((connection) => connection.kind === 'phone')
  const sentAtMs = phone?.lastDeliveryAtMs ?? null
  const value = status.data === undefined ? undefined
    : sentAtMs === null ? t('settings.phone.none')
      : t('settings.phone.lastSent', { when: formatSince(sentAtMs, Date.now(), i18n.language) })
  return (
    <SettingRow id="phone" name={t('settings.phone.title')} value={value} failed={failedRead(status)}
      tone={phone?.problem === 'phone_quiet' ? 'problem' : undefined}>
      {() => <PhoneSteps />}
    </SettingRow>
  )
}

function PhoneSteps() {
  const { t } = useTranslation()
  const session = useSession()
  return (
    <>
      <p className="field-hint">{t('settings.phone.intro')}</p>
      <ol className="phone-steps">
        <li>
          {t('settings.phone.step1')}
          <a className="phone-steps-link" href="https://github.com/bardesss/haelan#the-android-companion-app"
            target="_blank" rel="noreferrer noopener">{t('settings.phone.step1Link')}</a>
        </li>
        <li>{t('settings.phone.step2')}</li>
        <li>{t('settings.phone.step3')}{' '}<code className="copy-value">{session.data!.baseUrl}</code></li>
        <li>{t('settings.phone.step4')}</li>
      </ol>
    </>
  )
}
