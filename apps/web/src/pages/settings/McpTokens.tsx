import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { useSession } from '../../auth/session.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { mcpTokenWorks, useMcpCalls, useMcpTokens, useCreateMcpToken, useRevokeMcpToken } from '../../data/useMcpTokens.js'
import type { McpCallRow, McpTokenRow, MintedToken } from '../../data/useMcpTokens.js'

// The same three the server accepts, and the same default. Two copies of a closed set, which the
// route's own 400 is the backstop for: a select offering a fourth would be refused rather than
// silently clamped.
const LIVES = [30, 90, 365] as const
const DEFAULT_LIFE = 90

/**
 * The tokens that let an agent on another machine read this account, and the calls they made.
 *
 * Not admin gated: this is the reader's own credential. There is deliberately no path by which an admin could mint one for
 * somebody else - an admin resetting a member's password is loud, because the member's own
 * password stops working, and a token minted on their behalf would be the same access silently.
 *
 * The call list is the only part of this unit that detects an attack rather than preventing one,
 * and an audit trail nobody looks at detects nothing. That is why the last-used stamp sits on the
 * token's own row rather than buried in the list, and why the list is twenty rows rather than a
 * thousand.
 *
 * Tokens that work are listed; ones that ended wait behind a button, since nothing can be done
 * about them any more. Revoke asks first: an agent stops at once and the token cannot come back.
 */
export function McpTokens() {
  const { t } = useTranslation()
  const session = useSession()
  const tokens = useMcpTokens()
  const create = useCreateMcpToken()
  const revoke = useRevokeMcpToken()

  // An instance whose address was never configured (setup incomplete, or skipped) answers with ''.
  // A bare "/mcp" is worse than silence: it reads as a real endpoint and is not one.
  const baseUrl = session.data?.baseUrl ?? ''
  const endpoint = baseUrl === '' ? '' : `${baseUrl}/mcp`

  const [label, setLabel] = useState('')
  const [days, setDays] = useState<number>(DEFAULT_LIFE)
  const [creating, setCreating] = useState(false)
  const [showEnded, setShowEnded] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [revoked, setRevoked] = useState<string | null>(null)
  // Component state, never the query cache. A cached secret is one that reappears on a later
  // render of a screen the reader thought they had left, on a value the server will never send
  // again and cannot be asked for.
  const [justMinted, setJustMinted] = useState<MintedToken | null>(null)

  const createButton = useRef<HTMLButtonElement>(null)
  const labelField = useRef<HTMLInputElement>(null)
  const secretPanel = useRef<HTMLDivElement>(null)
  // The button, the form and the new token take each other's place, and so does the focus. Set by
  // the press that swaps them and read once the swap is on screen, so nothing takes it on arrival.
  const cancelled = useRef<string | null>(null)
  const focusNext = useRef<'button' | 'form' | 'secret' | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (next === null) return
    const target = next === 'button' ? createButton.current : next === 'form' ? labelField.current : secretPanel.current
    if (target === null) return
    focusNext.current = null
    target.focus()
  })

  const closeForm = (): void => {
    focusNext.current = 'button'
    setCreating(false)
    setLabel('')
    setDays(DEFAULT_LIFE)
    create.reset()
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (create.isPending) return
    create.mutate({ label, days }, {
      onSuccess: (minted) => {
        focusNext.current = 'secret'
        setJustMinted(minted)
        setCreating(false)
        setLabel('')
        setDays(DEFAULT_LIFE)
      },
    })
  }

  const revokeToken = (row: McpTokenRow): void => {
    if (revoke.isPending) return
    revoke.mutate({ id: row.id }, {
      onSuccess: () => {
        // The row and its buttons are about to leave the list, so the focus goes to what is under it.
        setAsking(null)
        setRevoked(row.label)
        const fallback = createButton.current ?? labelField.current ?? secretPanel.current
        fallback?.focus()
      },
    })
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
      <p className="field-hint">{t('settings.mcp.intro')}</p>

      {working.length === 0
        ? <p className="field-hint">{t(ended.length === 0 ? 'settings.mcp.empty' : 'settings.mcp.noneWorking')}</p>
        : (
          <ul className="mcp-token-list">
            {working.map((row) => (
              <li key={row.id} className="mcp-token">
                <TokenFacts row={row} nowMs={nowMs} />
                {asking === row.id
                  ? (
                    <RevokeQuestion row={row} isPending={revoke.isPending}
                      failure={revoke.isError && revoke.variables.id === row.id ? revoke.error.message : null}
                      onRevoke={() => revokeToken(row)}
                      onCancel={() => { cancelled.current = row.id; setAsking(null); revoke.reset() }} />
                  )
                  : (
                    <button type="button" className="button"
                      aria-label={t('settings.mcp.revokeLabel', { label: row.label })}
                      // Back from the question on Cancel, the focus returns to where it was asked.
                      ref={(button) => {
                        if (button === null || cancelled.current !== row.id) return
                        cancelled.current = null
                        button.focus()
                      }}
                      onClick={() => { setRevoked(null); revoke.reset(); setAsking(row.id) }}>
                      {t('settings.mcp.revoke')}
                    </button>
                  )}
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
          {/* Above the token's own field: the two things a client config needs sit together, and
              a member who copies only the secret and skips the address has nowhere to send it. */}
          {endpoint === ''
            ? <p className="field-hint">{t('settings.mcp.endpointUnset')}</p>
            : (
              <div className="copy-field">
                <span className="label">{t('settings.mcp.endpoint')}</span>
                <code className="copy-value">{endpoint}</code>
                <button type="button" className="button"
                  onClick={() => { void navigator.clipboard.writeText(endpoint) }}>
                  {t('setup.copyField.copy')}
                </button>
              </div>
            )}
          <div className="copy-field">
            <span className="label">{t('settings.mcp.secretTitle')}</span>
            <code className="copy-value">{justMinted.secret}</code>
            <button type="button" className="button"
              onClick={() => { void navigator.clipboard.writeText(justMinted.secret) }}>
              {t('setup.copyField.copy')}
            </button>
          </div>
          <p className="field-hint">{t('settings.mcp.secretHint')}</p>
          <div className="form-actions">
            <button type="button" className="button"
              onClick={() => { focusNext.current = 'button'; setJustMinted(null) }}>
              {t('settings.mcp.secretDone')}
            </button>
          </div>
        </div>
      ) : creating ? (
        <form className="mcp-create" onSubmit={submit}>
          <label className="field">
            <span className="label">{t('settings.mcp.label')}</span>
            <input className="input" value={label} required ref={labelField}
              onChange={(e) => setLabel(e.currentTarget.value)} />
            <span className="field-hint">{t('settings.mcp.labelHint')}</span>
          </label>
          <label className="field">
            <span className="label">{t('settings.mcp.life')}</span>
            <select className="input" value={days} onChange={(e) => setDays(Number(e.currentTarget.value))}>
              {LIVES.map((life) => (
                <option key={life} value={life}>{t('settings.mcp.lifeDays', { days: life })}</option>
              ))}
            </select>
          </label>
          {/* The server's own sentence, not one of this panel's: a refused life names the three that
              are allowed, and replacing that with "that did not work" throws away the only part that
              tells the reader what to pick instead. Same choice Profile.tsx makes. */}
          {create.isError && (
            <p className="field-error" role="alert">{t('settings.mcp.failed', { reason: create.error.message })}</p>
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
              {ended.map((row) => <li key={row.id} className="mcp-token"><TokenFacts row={row} nowMs={nowMs} /></li>)}
            </ul>
          )}
        </div>
      )}

      <h2 className="profile-subhead">{t('settings.mcp.callsTitle')}</h2>
      {/* Always, including when the list is empty. The sentence about arguments not being recorded
          is the part of this card worth reading, and hiding it behind "there are calls to show"
          would hide it from exactly the reader deciding whether to mint their first token. */}
      <p className="field-hint">{t('settings.mcp.callsHint')}</p>
      <CallsList />
    </div>
  )
}

const formatWhen = (ms: number, language: string): string =>
  new Date(ms).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })

// A failed fetch and an empty list must not read the same: this list is the one surface on the
// card whose job is to detect an attack rather than prevent one, and "No calls yet." over a
// dropped request would tell the one reader checking for a leaked token that nothing happened.
function CallsList() {
  const { t, i18n } = useTranslation()
  const calls = useMcpCalls()
  if (calls.isPending) return <Loading />
  if (calls.isError) return <ErrorState onRetry={() => { void calls.refetch() }} error={calls.error} />
  if (calls.data.calls.length === 0) return <p className="field-hint">{t('settings.mcp.callsEmpty')}</p>
  return (
    <ul className="mcp-call-list">
      {calls.data.calls.map((call) => (
        <li key={call.id}>
          {formatWhen(call.atMs, i18n.language)} · {call.tool ?? '—'} · {call.rowCount ?? '—'} · {t(OUTCOME_KEY[call.outcome])}
        </li>
      ))}
    </ul>
  )
}

function TokenFacts({ row, nowMs }: { row: McpTokenRow, nowMs: number }) {
  const { t, i18n } = useTranslation()
  const when = (ms: number): string => formatWhen(ms, i18n.language)
  // Expiry and revocation are different facts about a token and the row says which: a member
  // looking for why an agent stopped working is served by "revoked on the 3rd" and misled by a
  // single greyed-out row that could mean either. A token nobody revoked can also have run out on
  // its own, and "Expires <a past date>" reads as a lie. Revocation wins when both are true, since
  // it is the more specific fact.
  const lifeLine = row.revokedAtMs !== null
    ? t(REVOKED_KEY[row.revokedReason ?? 'manual'], { when: when(row.revokedAtMs) })
    : mcpTokenWorks(row, nowMs)
      ? t('settings.mcp.expires', { when: when(row.expiresAtMs) })
      : t('settings.mcp.expired', { when: when(row.expiresAtMs) })
  return (
    <div className="mcp-token-facts">
      <span className="mcp-token-name">{row.label}</span>
      <span className="field-hint">{t('settings.mcp.created', { when: when(row.createdAtMs) })}</span>
      <span className="field-hint">{lifeLine}</span>
      <span className="field-hint">
        {row.lastUsedAtMs === null
          ? t('settings.mcp.neverUsed')
          : t('settings.mcp.lastUsed', { when: when(row.lastUsedAtMs) })}
      </span>
    </div>
  )
}

/** Takes the button's place in the token's own row. Nothing is sent before the press on the red one. */
function RevokeQuestion({ row, isPending, failure, onRevoke, onCancel }: {
  row: McpTokenRow, isPending: boolean, failure: string | null, onRevoke: () => void, onCancel: () => void
}) {
  const { t } = useTranslation()
  const cancel = useRef<HTMLButtonElement>(null)
  // On Cancel, so a second Enter straight after the first undoes rather than confirms.
  useEffect(() => { cancel.current?.focus() }, [])
  const questionId = `revoke-${row.id}`
  return (
    <div className="mcp-revoke" role="group" aria-labelledby={questionId}>
      <p id={questionId}><strong>{t('settings.mcp.revokeQuestion')}</strong> {t('settings.mcp.revokeConsequence')}</p>
      <div className="form-actions">
        <button type="button" className="button button-danger" aria-disabled={isPending}
          aria-label={t('settings.mcp.revokeLabel', { label: row.label })} onClick={onRevoke}>
          {isPending ? t('settings.mcp.revoking') : t('settings.mcp.revoke')}
        </button>
        <button type="button" className="button" ref={cancel} disabled={isPending} onClick={onCancel}>
          {t('settings.row.cancel')}
        </button>
      </div>
      {failure !== null && (
        <p className="field-error" role="alert">{t('settings.mcp.revokeFailed', { reason: failure })}</p>
      )}
    </div>
  )
}

// Why a token died, beside when. A password change revokes every token on the account on its
// owner's behalf, and without the reason a member whose agent went dark saw only a date - nothing
// connecting it to a reset they may not even have done themselves. Pressing Revoke needs no
// explanation, and a row revoked before the server recorded reasons gets none either.
const REVOKED_KEY: Record<NonNullable<McpTokenRow['revokedReason']>, string> = {
  manual: 'settings.mcp.revoked',
  password_changed: 'settings.mcp.revokedPasswordChanged',
  password_reset: 'settings.mcp.revokedPasswordReset',
}

// Literal keys rather than a template built from `outcome`, so catalogue-usage.test.ts's static
// scanner - which finds a dynamic t(`prefix.${var}`) only when the interpolation falls on a whole
// path segment - can see all three without special-casing a partial-segment interpolation like
// `outcome${suffix}`.
const OUTCOME_KEY: Record<McpCallRow['outcome'], string> = {
  ok: 'settings.mcp.outcomeOk',
  error: 'settings.mcp.outcomeError',
  refused: 'settings.mcp.outcomeRefused',
}
