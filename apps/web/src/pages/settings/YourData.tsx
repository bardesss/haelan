import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { SettingRow, SettingRows } from '../../components/SettingRow.js'
import { GoogleRow } from './GoogleRow.js'
import { PhoneRow } from './PhoneRow.js'
import { useAiValue, useAppsValue, useCorrectionsValue, useSourcesValue, useSyncValue } from './dataValues.js'
import type { SettingsValue } from './dataValues.js'

/** The card on Settings about the reader's own data: where it comes from, and a row for each page about it. */
export function YourData() {
  const { t } = useTranslation()
  return (
    <Card span={12} id="data" label={t('settings.cards.data')}>
      <SettingRows>
        <GoogleRow />
        <PhoneRow />
        <DataRow name={t('settings.dataTypes.title')} to="/settings/sync" value={useSyncValue()} />
        <DataRow name={t('settings.sourceNames.title')} to="/settings/sources" value={useSourcesValue()} />
        <DataRow name={t('settings.overrides.page')} to="/settings/corrections" value={useCorrectionsValue()} />
        <DataRow name={t('settings.mcp.title')} to="/settings/ai" value={useAiValue()} />
        <DataRow name={t('settings.apps.title')} to="/settings/apps" value={useAppsValue()} />
      </SettingRows>
    </Card>
  )
}

// A row that goes to a page has nowhere to put Try again: the page itself has it.
const FAILED = { retry: () => {} }

function DataRow({ name, to, value }: { name: string, to: string, value: SettingsValue }) {
  return (
    <SettingRow name={name} to={to} value={value.text ?? undefined} tone={value.bad ? 'problem' : undefined}
      failed={value.failed ? FAILED : undefined} />
  )
}
