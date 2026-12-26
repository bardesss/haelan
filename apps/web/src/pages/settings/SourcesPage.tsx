import { useTranslation } from '../../i18n/index.js'
import { SourceNames } from './SourceNames.js'
import { SettingsSubpage } from './SettingsSubpage.js'
import { useSourcesValue } from './dataValues.js'

/** /settings/sources: what each source is called, and whose reading wins when two report the same. */
export function SourcesPage() {
  const { t } = useTranslation()
  return <SettingsSubpage title={t('settings.sourceNames.title')} value={useSourcesValue()}><SourceNames /></SettingsSubpage>
}
