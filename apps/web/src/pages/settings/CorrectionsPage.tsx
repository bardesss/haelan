import { useTranslation } from '../../i18n/index.js'
import { OverrideList } from './OverrideList.js'
import { SettingsSubpage } from './SettingsSubpage.js'
import { useCorrectionsValue } from './dataValues.js'

/** /settings/corrections: every exclusion and correction this person made, wherever it was made. */
export function CorrectionsPage() {
  const { t } = useTranslation()
  return (
    <SettingsSubpage title={t('settings.overrides.page')} value={useCorrectionsValue()}><OverrideList /></SettingsSubpage>
  )
}
