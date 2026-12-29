import { useEffect, useRef, useState } from 'react'
import type { ComponentType, ReactNode, RefObject } from 'react'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type { ApiError } from '../../api/client.js'
import { useTranslation } from '../../i18n/index.js'
import { useRefusal } from '../../refusal.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { RowActions } from '../../components/SettingRow.js'
import { CopyField } from '../../setup/CopyField.js'
import { TokenFacts } from './TokenFacts.js'
import { mcpTokenWorks } from '../../data/useMcpTokens.js'
import type { McpTokenRow } from '../../data/useMcpTokens.js'

interface Minted<Row> { token: Row, secret: string }

/** What a page's form is given. It is taken down once it is closed or sent, and what was typed goes with it. */
export interface TokenFormProps<Input> {
  /** For the first field, which takes the focus when the form opens. */
  firstField: RefObject<HTMLInputElement | null>
  send: (input: Input) => void
  /** The refusal and the buttons, for under the fields. */
  footer: ReactNode
}

/**
 * The tokens of one kind: making one, showing its secret once, and revoking. AI access (McpTokens.tsx)
 * and Connected apps (ConnectedApps.tsx) each bring their own calls, form and texts.
 *
 * Tokens that work are listed; ones that ended wait behind a button, since nothing can be done
 * about them any more. Revoke asks first: whatever uses the token stops at once, and the token
 * cannot come back.
 */
export function TokenPanel<Row extends McpTokenRow, Input>({ tokens, create, revoke, sourceOf, Form, address, texts, children }: {
  tokens: UseQueryResult<{ tokens: Row[] }>
  create: UseMutationResult<Minted<Row>, ApiError, Input>
  revoke: UseMutationResult<void, ApiError, { id: string }>
  /** The name an app sends under. */
  sourceOf?: (row: Row) => string
  /** One and the same component on every render, or what was typed is lost. */
  Form: ComponentType<TokenFormProps<Input>>
  /** Where to use a new token, shown above its secret: whoever copies only the secret has nowhere to send it. */
  address: ReactNode
  texts: { intro: string, empty: string, noneWorking: string, revokeConsequence: string, secretHint: string }
  /** What else the page shows once the tokens are read. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const say = useRefusal()
  const [creating, setCreating] = useState(false)
  const [showEnded, setShowEnded] = useState(false)
  const [revoked, setRevoked] = useState<string | null>(null)
  // Component state, never the query cache. A cached secret is one that reappears on a later
  // render of a screen the reader thought they had left, on a value the server will never send
  // again and cannot be asked for.
  const [justMinted, setJustMinted] = useState<Minted<Row> | null>(null)

  const createButton = useRef<HTMLButtonElement>(null)
  const firstField = useRef<HTMLInputElement>(null)
  const secretPanel = useRef<HTMLDivElement>(null)
  // The button, the form and the new token take each other's place, and so does the focus. Set by
  // the press that swaps them and read once the swap is on screen, so nothing takes it on arrival.
  const focusNext = useRef<'button' | 'form' | 'secret' | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (next === null) return
    const target = next === 'button' ? createButton.current : next === 'form' ? firstField.current : secretPanel.current
    if (target === null) return
    focusNext.current = null
    target.focus()
  })

  const closeForm = (): void => {
    focusNext.current = 'button'
    setCreating(false)
    create.reset()
  }

  const send = (input: Input): void => {
    if (create.isPending) return
    create.mutate(input, {
      onSuccess: (minted) => {
        focusNext.current = 'secret'
        setRevoked(null)
        setJustMinted(minted)
        setCreating(false)
      },
    })
  }

  const dismissSecret = (): void => {
    focusNext.current = 'button'
    setJustMinted(null)
    create.reset()
  }

  const revokeToken = async (row: Row): Promise<void> => {
    setRevoked(null)
    await revoke.mutateAsync({ id: row.id })
    setRevoked(row.label)
    // The row and its buttons have left the list, so the focus goes to what is under it.
    if (justMinted?.token.id === row.id) dismissSecret()
    else (createButton.current ?? firstField.current ?? secretPanel.current)?.focus()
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
      <p className="field-hint">{texts.intro}</p>

      {working.length === 0
        ? <p className="field-hint">{ended.length === 0 ? texts.empty : texts.noneWorking}</p>
        : (
          <ul className="mcp-token-list">
            {working.map((row) => (
              <li key={row.id} className="mcp-token">
                <TokenFacts row={row} nowMs={nowMs} source={sourceOf?.(row)} />
                <RowActions actions={[{
                  label: t('settings.mcp.revoke'),
                  fullLabel: t('settings.mcp.revokeLabel', { label: row.label }),
                  run: () => revokeToken(row),
                  ask: {
                    title: t('settings.mcp.revokeQuestion'),
                    detail: texts.revokeConsequence,
                    confirm: t('settings.mcp.revoke'),
                  },
                }]} />
              </li>
            ))}
          </ul>
        )}
      <p className="field-hint" role="status">{revoked === null ? null : t('settings.mcp.revokedNow', { label: revoked })}</p>

      {justMinted !== null ? (
        // role="alert" rather than a quiet caption: this is the one thing on the panel whose cost
        // is paid entirely by somebody who did not read it in time. It takes the place of the button,
        // so a second token cannot push the first out of view before it was copied.
        <div className="invite-link-panel" role="alert" ref={secretPanel} tabIndex={-1}>
          {address}
          <CopyField label={t('settings.mcp.secretTitle')} value={justMinted.secret} />
          <p className="field-hint">{texts.secretHint}</p>
          <div className="form-actions">
            <button type="button" className="button"
              onClick={dismissSecret}>
              {t('settings.mcp.secretDone')}
            </button>
          </div>
        </div>
      ) : creating ? (
        <Form firstField={firstField} send={send} footer={(
          <>
            {/* The server's own words where this app has none: a refused life names the three that are
                allowed, which is the only part that tells the reader what to pick instead. */}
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
          </>
        )} />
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
              {ended.map((row) => <li key={row.id} className="mcp-token"><TokenFacts row={row} nowMs={nowMs} source={sourceOf?.(row)} /></li>)}
            </ul>
          )}
        </div>
      )}

      {children}
    </div>
  )
}
