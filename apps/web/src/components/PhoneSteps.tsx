import { useTranslation } from '../i18n/index.js'
import { CopyField } from '../setup/CopyField.js'

/** The button in README.md: it tells Obtainium which releases are the app's. */
const OBTAINIUM = 'https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%7B%22id%22%3A%22com.haelan.android%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fbardesss%2Fhaelan%22%2C%22author%22%3A%22bardesss%22%2C%22name%22%3A%22H%C3%A6lan%22%2C%22preferredApkIndex%22%3A0%2C%22additionalSettings%22%3A%22%7B%5C%22includePrereleases%5C%22%3Afalse%2C%5C%22fallbackToOlderReleases%5C%22%3Atrue%2C%5C%22filterReleaseTitlesByRegEx%5C%22%3A%5C%22%5EAndroid%5C%22%2C%5C%22verifyLatestTag%5C%22%3Afalse%7D%22%2C%22overrideSource%22%3A%22GitHub%22%7D'
/** A list, because the file has another name in every release. */
const APP_FILES = 'https://github.com/bardesss/haelan/releases?q=Android&expanded=true'

/** From no app to a phone that sends. `address` is what `phoneAddress` found. */
export function PhoneSteps({ address, username }: { address: string | null, username: string }) {
  const { t } = useTranslation()
  // Split around the name, so that it can be bold wherever the language puts it.
  const [beforeName, afterName] = t('phoneSteps.signIn', { username: '\n' }).split('\n')
  return (
    <ol className="phone-steps">
      <li>
        <b>{t('phoneSteps.getApp')}</b>
        <div className="phone-app">
          {/* scripts/render-app-qr.mjs makes it. The base path is the demo's, which is not at the root. */}
          <img className="phone-app-code" src={`${import.meta.env.BASE_URL}app-qr.svg`} alt={t('phoneSteps.qrAlt')} width={123} height={123} />
          <div>
            <p className="phone-app-scan">{t('phoneSteps.scan')}</p>
            <div className="phone-app-links">
              <a className="button button-primary" href={OBTAINIUM} target="_blank" rel="noreferrer noopener">{t('phoneSteps.obtainium')}</a>
              <a className="button" href={APP_FILES} target="_blank" rel="noreferrer noopener">{t('phoneSteps.file')}</a>
            </div>
            <p className="field-hint">{t('phoneSteps.obtainiumHint')}</p>
          </div>
        </div>
      </li>
      <li>{t('phoneSteps.allow')}</li>
      <li>{address === null ? t('phoneSteps.findAddress') : <CopyField wrap label={t('phoneSteps.address')} value={address} />}</li>
      <li>{beforeName}<b>{username}</b>{afterName}</li>
    </ol>
  )
}
