import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { useRefusal } from '../../refusal.js'
import { useSession } from '../../auth/session.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { RowActions } from '../../components/SettingRow.js'
import { CopyField } from '../../setup/CopyField.js'
import { DEFAULT_LIFE, LIVES, TokenFacts } from './TokenFacts.js'
import { mcpTokenWorks } from '../../data/useMcpTokens.js'
import { useConnectorTokens, useCreateConnectorToken, useRevokeConnectorToken } from '../../data/useConnectorTokens.js'
import type { ConnectorTokenRow, MintedConnectorToken } from '../../data/useConnectorTokens.js'

/**
 * The tokens that let an app send workouts to this account. The twin of AI access (McpTokens.tsx),
 * which says why there is no way here for an admin to make one for somebody else.
 *
 * The app's name is asked apart from the label: the name becomes the source of its workouts and is
 * the same for each token of that app, and the label tells those tokens apart.
 */
export function ConnectedApps() {
  const { t } = useTranslation()
  const session = useSession()
  const tokens = useConnectorTokens()
  const say = useRefusal()
  const create = useCreateConnectorToken()
  const revoke = useRevokeConnectorToken()

  // '' until an address was set. The path alone would read as an address and is not one.
  const baseUrl = session.data?.baseUrl ?? ''

  const [sourceName, setSourceName] = useState('')
  const [label, setLabel] = useState('')
  const [days, setDays] = useState<number>(DEFAULT_LIFE)
  const [creating, setCreating] = useState(false)
  const [showEnded, setShowEnded] = useState(false)
  const [revoked, setRevoked] = useState<string | null>(null)
  // Component state and never the query cache, so it is gone once it is put away.
  const [justMinted, setJustMinted] = useState<MintedConnectorToken | null>(null)

  const createButton = useRef<HTMLButtonElement>(null)
  const sourceField = useRef<HTMLInputElement>(null)
  const secretPanel = useRef<HTMLDivElement>(null)
  // The button, the form and the new token take each other's place, and so does the focus. Set by
  // the press that swaps them and read once the swap is on screen, so nothing takes it on arrival.
  const focusNext = useRef<'button' | 'form' | 'secret' | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (next === null) return
    const target = next === 'button' ? createButton.current : next === 'form' ? sourceField.current : secretPanel.current
    if (target === null) return
    focusNext.current = null
    target.focus()
  })

  const emptyForm = (): void => {
    setCreating(false)
    setSourceName('')
    setLabel('')
    setDays(DEFAULT_LIFE)
  }

  const closeForm = (): void => {
    focusNext.current = 'button'
    emptyForm()
    create.reset()
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (create.isPending) return
    create.mutate({ label, sourceName, days }, {
      onSuccess: (minted) => {
        focusNext.current = 'secret'
        setRevoked(null)
        setJustMinted(minted)
        emptyForm()
      },
    })
  }

  const dismissSecret = (): void => {
    focusNext.current = 'button'
    setJustMinted(null)
    create.reset()
  }

  const revokeToken = async (row: ConnectorTokenRow): Promise<void> => {
    setRevoked(null)
    await revoke.mutateAsync({ id: row.id })
    setRevoked(row.label)
    // The row and its buttons have left the list, so the focus goes to what is under it.
    if (justMinted?.token.id === row.id) dismissSecret()
    else (createButton.current ?? sourceField.current ?? secretPanel.current)?.focus()
  }

  if (tokens.isPending) return <Loading />
  if (tokens.data === undefined) {
    return <ErrorState onRetry={() => { void tokens.refetch() }} error={tokens.error} />
  }

  const nowMs = Date.now()
  const working = tokens.data.tokens.filter((row) => mcpTokenWorks(row, nowMs))
  const ended = tokens.data.tokens.filter((row) => !mcpTokenWorks(row, nowMs))

  return (
    <div className="mcp-tokens">
      <p className="field-hint">{t('settings.apps.intro')}</p>

      {working.length === 0
        ? <p className="field-hint">{t(ended.length === 0 ? 'settings.apps.empty' : 'settings.apps.noneWorking')}</p>
        : (
          <ul className="mcp-token-list">
            {working.map((row) => (
              <li key={row.id} className="mcp-token">
                <TokenFacts row={row} nowMs={nowMs} source={row.sourceName} />
                <RowActions actions={[{
                  label: t('settings.mcp.revoke'),
                  fullLabel: t('settings.mcp.revokeLabel', { label: row.label }),
                  run: () => revokeToken(row),
                  ask: {
                    title: t('settings.mcp.revokeQuestion'),
                    detail: t('settings.apps.revokeConsequence'),
                    confirm: t('settings.mcp.revoke'),
                  },
                }]} />
              </li>
            ))}
          </ul>
        )}
      <p className="field-hint" role="status">{revoked === null ? null : t('settings.mcp.revokedNow', { label: revoked })}</p>

      {justMinted !== null ? (
        // An alert, since whoever misses it cannot see it again. It takes the place of the button, so a
        // second token cannot push the first out of view before it was copied.
        <div className="invite-link-panel" role="alert" ref={secretPanel} tabIndex={-1}>
          {baseUrl === ''
            ? <p className="field-hint">{t('settings.apps.addressUnset')}</p>
            : <CopyField label={t('settings.apps.address')} value={`${baseUrl}/api/connect/v1`} />}
          <CopyField label={t('settings.mcp.secretTitle')} value={justMinted.secret} />
          <p className="field-hint">{t('settings.apps.secretHint')}</p>
          <div className="form-actions">
            <button type="button" className="button"
              onClick={dismissSecret}>
              {t('settings.mcp.secretDone')}
            </button>
          </div>
        </div>
      ) : creating ? (
        <form className="mcp-create" onSubmit={submit}>
          <label className="field">
            <span className="label">{t('settings.apps.source')}</span>
            <input className="input" value={sourceName} required ref={sourceField}
              onChange={(e) => setSourceName(e.currentTarget.value)} />
            <span className="field-hint">{t('settings.apps.sourceHint')}</span>
          </label>
          <label className="field">
            <span className="label">{t('settings.mcp.label')}</span>
            <input className="input" value={label} required
              onChange={(e) => setLabel(e.currentTarget.value)} />
            <span className="field-hint">{t('settings.apps.labelHint')}</span>
          </label>
          <label className="field">
            <span className="label">{t('settings.mcp.life')}</span>
            <select className="input" value={days} onChange={(e) => setDays(Number(e.currentTarget.value))}>
              {LIVES.map((life) => (
                <option key={life} value={life}>{t('settings.mcp.lifeDays', { days: life })}</option>
              ))}
            </select>
          </label>
          {create.isError && (
            <p className="field-error" role="alert">{say(create.error, 'settings.mcp.failed')}</p>
          )}
          <div className="form-actions">
            <button type="submit" className="button button-primary" aria-disabled={create.isPending}>
              {create.isPending ? t('settings.mcp.minting') : t('settings.mcp.mint')}
            </button>
            <button type="button" className="button" disabled={create.isPending} onClick={closeForm}>
              {t('settings.row.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="form-actions">
          <button type="button" className="button" ref={createButton}
            onClick={() => { focusNext.current = 'form'; setCreating(true) }}>
            {t('settings.mcp.mint')}
          </button>
        </div>
      )}

      {ended.length > 0 && (
        <div className="mcp-ended">
          <button type="button" className="button" aria-expanded={showEnded} onClick={() => setShowEnded((shown) => !shown)}>
            {t('settings.mcp.showEnded')}
          </button>
          {showEnded && (
            <ul className="mcp-token-list">
              {ended.map((row) => <li key={row.id} className="mcp-token"><TokenFacts row={row} nowMs={nowMs} source={row.sourceName} /></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
