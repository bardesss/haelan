import { useState } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { useSession } from '../../auth/session.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { CopyField } from '../../setup/CopyField.js'
import { DEFAULT_LIFE, LifeField, formatWhen } from './TokenFacts.js'
import { TokenPanel } from './TokenPanel.js'
import type { TokenFormProps } from './TokenPanel.js'
import { useMcpCalls, useMcpTokens, useCreateMcpToken, useRevokeMcpToken } from '../../data/useMcpTokens.js'
import type { McpCallRow } from '../../data/useMcpTokens.js'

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
 */
export function McpTokens() {
  const { t } = useTranslation()
  const session = useSession()
  // An instance whose address was never configured (setup incomplete, or skipped) answers with ''.
  // A bare "/mcp" is worse than silence: it reads as a real endpoint and is not one.
  const baseUrl = session.data?.baseUrl ?? ''

  return (
    <TokenPanel tokens={useMcpTokens()} create={useCreateMcpToken()} revoke={useRevokeMcpToken()} Form={McpTokenForm}
      address={baseUrl === ''
        ? <p className="field-hint">{t('settings.mcp.endpointUnset')}</p>
        : <CopyField label={t('settings.mcp.endpoint')} value={`${baseUrl}/mcp`} />}
      texts={{
        intro: t('settings.mcp.intro'),
        empty: t('settings.mcp.empty'),
        noneWorking: t('settings.mcp.noneWorking'),
        revokeConsequence: t('settings.mcp.revokeConsequence'),
        secretHint: t('settings.mcp.secretHint'),
      }}>
      <h2 className="profile-subhead">{t('settings.mcp.callsTitle')}</h2>
      {/* Always, including when the list is empty. The sentence about arguments not being recorded
          is the part of this card worth reading, and hiding it behind "there are calls to show"
          would hide it from exactly the reader deciding whether to mint their first token. */}
      <p className="field-hint">{t('settings.mcp.callsHint')}</p>
      <CallsList />
    </TokenPanel>
  )
}

function McpTokenForm({ firstField, send, footer }: TokenFormProps<{ label: string, days: number }>) {
  const { t } = useTranslation()
  const [label, setLabel] = useState('')
  const [days, setDays] = useState<number>(DEFAULT_LIFE)
  return (
    <form className="mcp-create" onSubmit={(event) => { event.preventDefault(); send({ label, days }) }}>
      <label className="field">
        <span className="label">{t('settings.mcp.label')}</span>
        <input className="input" value={label} required ref={firstField}
          onChange={(e) => setLabel(e.currentTarget.value)} />
        <span className="field-hint">{t('settings.mcp.labelHint')}</span>
      </label>
      <LifeField days={days} onChange={setDays} />
      {footer}
    </form>
  )
}

// A failed fetch and an empty list must not read the same: this list is the one surface on the
// card whose job is to detect an attack rather than prevent one, and "No calls yet." over a
// dropped request would tell the one reader checking for a leaked token that nothing happened.
function CallsList() {
  const { t, i18n } = useTranslation()
  const calls = useMcpCalls()
  if (calls.data === undefined) {
    return calls.isError ? <ErrorState onRetry={() => { void calls.refetch() }} error={calls.error} /> : <Loading />
  }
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

// Literal keys rather than a template built from `outcome`, so catalogue-usage.test.ts's static
// scanner - which finds a dynamic t(`prefix.${var}`) only when the interpolation falls on a whole
// path segment - can see all three without special-casing a partial-segment interpolation like
// `outcome${suffix}`.
const OUTCOME_KEY: Record<McpCallRow['outcome'], string> = {
  ok: 'settings.mcp.outcomeOk',
  error: 'settings.mcp.outcomeError',
  refused: 'settings.mcp.outcomeRefused',
}
