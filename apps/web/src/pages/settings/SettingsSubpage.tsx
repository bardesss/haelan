import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Link } from '../../router.js'
import { Card } from '../../components/Card.js'
import { PageHeader } from '../../components/PageHeader.js'
import type { SettingsValue } from './dataValues.js'

/** A page behind a row of Settings: its name, the row's own value as the line, the way back, and one card. */
export function SettingsSubpage({ title, value, children }: { title: string, value: SettingsValue, children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="detail-page">
      <PageHeader title={title} line={value.line ?? undefined}
        nav={(
          <div className="day-nav">
            <Link to="/settings" className="button day-nav-back">{t('settings.title')}</Link>
          </div>
        )} />
      <div className="grid"><Card span={12}>{children}</Card></div>
    </div>
  )
}
