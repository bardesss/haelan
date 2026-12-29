import { useTranslation } from '../../i18n/index.js'
import { mcpTokenWorks } from '../../data/useMcpTokens.js'
import type { McpTokenRow } from '../../data/useMcpTokens.js'

// The parts of TokenPanel.tsx and of the forms its two pages bring.

// The same three the server accepts, and the same default. Two copies of a closed set, which the
// route's own 400 is the backstop for: a select offering a fourth would be refused rather than
// silently clamped.
const LIVES = [30, 90, 365] as const
export const DEFAULT_LIFE = 90

export const formatWhen = (ms: number, language: string): string =>
  new Date(ms).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })

/** How long a new token lasts. */
export function LifeField({ days, onChange }: { days: number, onChange: (days: number) => void }) {
  const { t } = useTranslation()
  return (
    <label className="field">
      <span className="label">{t('settings.mcp.life')}</span>
      <select className="input" value={days} onChange={(e) => onChange(Number(e.currentTarget.value))}>
        {LIVES.map((life) => (
          <option key={life} value={life}>{t('settings.mcp.lifeDays', { days: life })}</option>
        ))}
      </select>
    </label>
  )
}

/** One token in a list. `source` is the name an app sends under; a token for an AI agent has none. */
export function TokenFacts({ row, nowMs, source }: { row: McpTokenRow, nowMs: number, source?: string }) {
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
      {source !== undefined && <span className="field-hint">{t('settings.apps.sourceIs', { name: source })}</span>}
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

// Why a token died, beside when. A password change revokes every token on the account on its
// owner's behalf, and without the reason a member whose agent went dark saw only a date - nothing
// connecting it to a reset they may not even have done themselves. Pressing Revoke needs no
// explanation, and a row revoked before the server recorded reasons gets none either.
const REVOKED_KEY: Record<NonNullable<McpTokenRow['revokedReason']>, string> = {
  manual: 'settings.mcp.revoked',
  password_changed: 'settings.mcp.revokedPasswordChanged',
  password_reset: 'settings.mcp.revokedPasswordReset',
}
