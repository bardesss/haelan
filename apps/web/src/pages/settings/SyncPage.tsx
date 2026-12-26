import { useTranslation } from '../../i18n/index.js'
import { DataTypes } from './DataTypes.js'
import { SettingsSubpage } from './SettingsSubpage.js'
import { useSyncValue } from './dataValues.js'

/** /settings/sync: which kinds of data are fetched for this person. Their own choice, never an admin's. */
export function SyncPage() {
  const { t } = useTranslation()
  return <SettingsSubpage title={t('settings.dataTypes.title')} value={useSyncValue()}><DataTypes /></SettingsSubpage>
}
