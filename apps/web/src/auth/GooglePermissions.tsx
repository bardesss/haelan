import { useEffect } from 'react'
import { useTranslation } from '../i18n/index.js'
import { Card } from '../components/Card.js'
import { dataTypeName } from '../data/dataTypeName.js'
import { useDataTypes, useSetDataTypes } from '../data/useDataTypes.js'
import { useStatusSnapshot } from '../data/useStatusPanel.js'
import { readQuery, scrollToHashTarget, useRoute } from '../router.js'
import { CopyField } from '../setup/CopyField.js'
import { addressMismatch } from './ConnectGoogle.js'
import { useSession } from './session.js'

// Google's own page for the scopes a project declares. Not translated, for GoogleStep's reason.
const DATA_ACCESS_URL = 'https://console.cloud.google.com/auth/scopes'
const DATA_ACCESS_LABEL = new URL(DATA_ACCESS_URL).host

/**
 * What a connected person does when Google withholds some data types: consent predates the scope,
 * or a box was left unticked. ConnectGoogle beside this covers having no working connection at
 * all, and renders nothing in the one state this renders in.
 *
 * Also where consent returns to (`?google=connected`, routes/oauth.ts), so the reader learns on
 * the same card whether it worked. That is said only while the status agrees the connection is up.
 */
export function GooglePermissions() {
  const { t } = useTranslation()
  const session = useSession()
  const status = useStatusSnapshot()
  const dataTypes = useDataTypes()
  const setDataTypes = useSetDataTypes()
  const returned = readQuery(useRoute().split('?')[1] ?? '').get('google') === 'connected'

  const google = status.data?.connections.find((connection) => connection.kind === 'google')
  const missing = google?.missingPermission ?? null
  const broken = google === undefined || google.problem === 'revoked' || google.problem === 'credentials_unreadable'
  const shown = session.data !== undefined && !broken && (missing !== null || returned)

  // The status arrives after the page mounted and scrolled, so this asks for its own target.
  useEffect(() => { if (shown) scrollToHashTarget('google') }, [shown])

  if (!shown || session.data === undefined) return null
  if (missing === null) {
    return (
      <Card span={12} label={t('googlePermissions.title')} id="google">
        <p className="connect-detail" role="status">{t('googlePermissions.allGranted')}</p>
      </Card>
    )
  }

  const { baseUrl, isAdmin } = session.data
  const excluded = dataTypes.items.filter((item) => item.excluded).map((item) => item.id)
  return (
    <Card span={12} label={t('googlePermissions.title')} id="google">
      {returned && <p className="connect-detail" role="status">{t('googlePermissions.stillMissing')}</p>}
      <p className="connect-detail">{t('googlePermissions.detail')}</p>
      <ul className="permission-types">
        {missing.dataTypes.map((id) => <li key={id}>{dataTypeName(t, id)}</li>)}
      </ul>
      <p className="connect-detail">{t('googlePermissions.stepsIntro')}</p>
      <ol className="permission-steps">
        <li>{t('googlePermissions.stepAccount')}</li>
        <li>{t('googlePermissions.stepUnverified')}</li>
        <li>{t('googlePermissions.stepTick')}</li>
      </ol>
      {addressMismatch(baseUrl) && <p className="connect-warning">{t('connect.wrongAddress', { baseUrl })}</p>}
      <div className="permission-actions">
        <a href="/oauth/start" className="button button-primary">{t('googlePermissions.give')}</a>
        {/* Waits for the list: the PUT replaces every exclusion, so sending it without the ones
            already chosen would turn those types back on. */}
        <button type="button" className="button"
          disabled={dataTypes.isPending || dataTypes.isError || setDataTypes.isPending}
          onClick={() => setDataTypes.mutate({ excluded: [...new Set([...excluded, ...missing.dataTypes])] })}>
          {t('googlePermissions.skip')}
        </button>
      </div>
      <p className="field-hint">{t('googlePermissions.skipHint')}</p>
      {setDataTypes.isError && <p className="field-error">{t('settings.dataTypes.failed')}</p>}
      {isAdmin
        ? (
          <details className="permission-console">
            <summary>{t('googlePermissions.consoleTitle')}</summary>
            <ol className="permission-steps">
              <li>
                {t('googlePermissions.consoleOpen')}{' '}
                <a href={DATA_ACCESS_URL} target="_blank" rel="noreferrer">{DATA_ACCESS_LABEL}</a>
              </li>
              <li>
                {t('googlePermissions.consoleAdd')}
                <CopyField label={t('googlePermissions.consoleScopes', { count: missing.scopes.length })} value={missing.scopes.join('\n')} />
              </li>
              <li>{t('googlePermissions.consoleSave')}</li>
            </ol>
          </details>
        )
        : <p className="field-hint">{t('googlePermissions.askAdmin')}</p>}
    </Card>
  )
}
