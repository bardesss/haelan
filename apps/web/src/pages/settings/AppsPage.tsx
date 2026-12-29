import { useTranslation } from '../../i18n/index.js'
import { ConnectedApps } from './ConnectedApps.js'
import { SettingsSubpage } from './SettingsSubpage.js'
import { useAppsValue } from './dataValues.js'

/** /settings/apps: the tokens that let an app send workouts to this account. */
export function AppsPage() {
  const { t } = useTranslation()
  return <SettingsSubpage title={t('settings.apps.title')} value={useAppsValue()}><ConnectedApps /></SettingsSubpage>
}
