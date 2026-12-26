import { useEffect, useRef } from 'react'
import { useTranslation } from '../i18n/index.js'
import { GoogleInBrowser } from '../components/InBrowser.js'
import { useSettingRow } from '../components/SettingRow.js'
import { dataTypeName } from '../data/dataTypeName.js'
import { useDataTypes, useSetDataTypes } from '../data/useDataTypes.js'
import type { MissingPermission } from '../data/useStatusPanel.js'
import { CopyField } from '../setup/CopyField.js'
import { addressMismatch } from './ConnectGoogle.js'
import { GoogleSignInSteps } from './GoogleSignInSteps.js'
import { isInAndroidApp } from './inAndroidApp.js'
import { useSession } from './session.js'

// Google's own page for the scopes a project declares. Not translated, for the reason consolePages.ts gives.
const DATA_ACCESS_URL = 'https://console.cloud.google.com/auth/scopes'
const DATA_ACCESS_LABEL = new URL(DATA_ACCESS_URL).host

/**
 * What a connected person does when Google withholds some data types: consent predates the scope,
 * or a box was left unticked. In the row Google on Settings, which is also where consent returns
 * to (`returned`).
 */
export function GooglePermissions({ missing, returned }: { missing: MissingPermission, returned: boolean }) {
  const { t } = useTranslation()
  const { baseUrl, isAdmin } = useSession().data!
  const dataTypes = useDataTypes()
  const setDataTypes = useSetDataTypes()
  const { focus } = useSettingRow()
  const skipped = useRef(false)
  const inApp = isInAndroidApp()
  // Once the types are off nothing is missing, and the button that had the focus is gone.
  useEffect(() => () => { if (skipped.current) focus() }, [focus])

  const excluded = dataTypes.items.filter((item) => item.excluded).map((item) => item.id)
  return (
    <>
      {returned && <p className="connect-detail" role="status">{t('googlePermissions.stillMissing')}</p>}
      <p className="connect-detail">{t('googlePermissions.detail')}</p>
      <ul className="permission-types">
        {missing.dataTypes.map((id) => <li key={id}>{dataTypeName(t, id)}</li>)}
      </ul>
      {/* In the app the page it names has the steps and the console part, which end back on that page. */}
      {!inApp && (
        <>
          <p className="connect-detail">{t('googlePermissions.stepsIntro')}</p>
          <GoogleSignInSteps last={t('googlePermissions.stepTick')} />
        </>
      )}
      {inApp ? <GoogleInBrowser baseUrl={baseUrl} page="/settings#google" />
        : addressMismatch(baseUrl) && <p className="connect-warning">{t('connect.wrongAddress', { baseUrl })}</p>}
      <div className="permission-actions">
        {!inApp && <a href="/oauth/start" className="button button-primary">{t('googlePermissions.give')}</a>}
        {/* Waits for the list: the PUT replaces every exclusion, so sending it without the ones
            already chosen would turn those types back on. */}
        <button type="button" className="button"
          disabled={dataTypes.isPending || dataTypes.isError || setDataTypes.isPending}
          onClick={() => { skipped.current = true; setDataTypes.mutate({ excluded: [...new Set([...excluded, ...missing.dataTypes])] }) }}>
          {t('googlePermissions.skip')}
        </button>
      </div>
      <p className="field-hint">{t('googlePermissions.skipHint')}</p>
      {setDataTypes.isError && <p className="field-error" role="alert">{t('settings.dataTypes.failed')}</p>}
      {isAdmin
        ? !inApp && (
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
    </>
  )
}
