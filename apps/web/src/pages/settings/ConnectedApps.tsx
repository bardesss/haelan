import { useState } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { useSession } from '../../auth/session.js'
import { CopyField } from '../../setup/CopyField.js'
import { DEFAULT_LIFE, LifeField } from './TokenFacts.js'
import { OpenGymSetup } from './OpenGymSetup.js'
import { TokenPanel } from './TokenPanel.js'
import type { TokenFormProps } from './TokenPanel.js'
import { useConnectorTokens, useCreateConnectorToken, useRevokeConnectorToken } from '../../data/useConnectorTokens.js'

/**
 * The tokens that let an app send workouts to this account. The twin of AI access (McpTokens.tsx),
 * which says why there is no way here for an admin to make one for somebody else. Above them stands the
 * one app there is an adapter for.
 */
export function ConnectedApps() {
  const { t } = useTranslation()
  const session = useSession()
  // '' until an address was set. The path alone would read as an address and is not one.
  const baseUrl = session.data?.baseUrl ?? ''

  return (
    <>
      <OpenGymSetup />
      <TokenPanel tokens={useConnectorTokens()} create={useCreateConnectorToken()} revoke={useRevokeConnectorToken()}
        sourceOf={(row) => row.sourceName} Form={AppTokenForm}
        address={baseUrl === ''
          ? <p className="field-hint">{t('settings.apps.addressUnset')}</p>
          : <CopyField label={t('settings.apps.address')} value={`${baseUrl}/api/connect/v1`} />}
        texts={{
          intro: t('settings.apps.intro'),
          empty: t('settings.apps.empty'),
          noneWorking: t('settings.apps.noneWorking'),
          revokeConsequence: t('settings.apps.revokeConsequence'),
          secretHint: t('settings.apps.secretHint'),
        }} />
    </>
  )
}

/**
 * The app's name is asked apart from the label: the name becomes the source of its workouts and is
 * the same for each token of that app, and the label tells those tokens apart.
 */
function AppTokenForm({ firstField, send, footer }: TokenFormProps<{ label: string, sourceName: string, days: number }>) {
  const { t } = useTranslation()
  const [sourceName, setSourceName] = useState('')
  const [label, setLabel] = useState('')
  const [days, setDays] = useState<number>(DEFAULT_LIFE)
  return (
    <form className="mcp-create" onSubmit={(event) => { event.preventDefault(); send({ label, sourceName, days }) }}>
      <label className="field">
        <span className="label">{t('settings.apps.source')}</span>
        <input className="input" value={sourceName} required ref={firstField}
          onChange={(e) => setSourceName(e.currentTarget.value)} />
        <span className="field-hint">{t('settings.apps.sourceHint')}</span>
      </label>
      <label className="field">
        <span className="label">{t('settings.mcp.label')}</span>
        <input className="input" value={label} required
          onChange={(e) => setLabel(e.currentTarget.value)} />
        <span className="field-hint">{t('settings.apps.labelHint')}</span>
      </label>
      <LifeField days={days} onChange={setDays} />
      {footer}
    </form>
  )
}
