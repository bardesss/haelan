import { useTranslation } from '../../i18n/index.js'
import { McpTokens } from './McpTokens.js'
import { SettingsSubpage } from './SettingsSubpage.js'
import { useAiValue } from './dataValues.js'

/** /settings/ai: the tokens that let an agent read this account, and the calls they made. */
export function AiPage() {
  const { t } = useTranslation()
  return <SettingsSubpage title={t('settings.mcp.title')} value={useAiValue()}><McpTokens /></SettingsSubpage>
}
