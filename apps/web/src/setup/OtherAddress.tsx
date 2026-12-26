import { useTranslation } from '../i18n/index.js'
import { saveChoice } from './choice.js'
import { CopyField } from './CopyField.js'
import { useSetupWrite } from './useSetupWrite.js'

const TAILSCALE = 'https://tailscale.com/kb/1312/serve'

/** This page at localhost, for on the computer itself. haelan speaks no https, so an https address is
 *  a proxy's, and its port says nothing about the one behind it: that is haelan's own then. */
export function onThisComputer(origin: string, path: string): string {
  const { protocol, port } = new URL(origin)
  const at = protocol === 'https:' ? '4235' : port
  return `http://localhost${at === '' ? '' : `:${at}`}${path}`
}

/** For an admin who opened haelan at an address that Google refuses. */
export function OtherAddress({ path, finished, back }: {
  /** The page to go on with at the other address. */
  path: string
  finished: boolean
  /** Null for somebody who came from Settings, where the only way on is back. */
  back: (() => void) | null
}) {
  const { t } = useTranslation()
  const { busy, refusal, run } = useSetupWrite()
  const origin = window.location.origin
  // Split around the address, so that it can be bold wherever the language puts it.
  const [before, after] = t('setup.address.intro', { address: '\n' }).split('\n')
  return (
    <>
      <p>{before}<b className="setup-address">{origin}</b>{after}</p>
      <div className="card setup-card">
        <dl className="setup-ways">
          <dt>{t('setup.address.here')}</dt>
          <dd><CopyField wrap label={t('setup.address.hereDetail')} value={onThisComputer(origin, path)} /></dd>
          <dt>{t('setup.address.tailscale')}</dt>
          <dd>{t('setup.address.tailscaleDetail')}{' '}<a href={TAILSCALE} target="_blank" rel="noreferrer noopener">{t('setup.address.tailscaleLink')}</a></dd>
          <dt>{t('setup.address.domain')}</dt>
          <dd>{t('setup.address.domainDetail')}</dd>
        </dl>
      </div>
      {refusal !== null && <p className="form-error" role="alert">{refusal}</p>}
      {back !== null && (
        <div className="form-actions">
          <button type="button" className="button button-primary" aria-disabled={busy || undefined}
            onClick={() => run(() => saveChoice({ google: false, phone: true }, finished))}>
            {t('setup.address.appOnly')}
          </button>
          <button type="button" className="button" onClick={back}>{t('setup.back')}</button>
        </div>
      )}
    </>
  )
}
