import { Card } from '../components/Card.js'
import { PageHeader } from '../components/PageHeader.js'
import { useTranslation } from '../i18n/index.js'
import { Link } from '../router.js'

/** What Shell shows for an address no route answers to. */
export function NotFound() {
  const { t } = useTranslation()
  return (
    <div className="detail-page">
      <PageHeader title={t('notFound.title')} />
      <div className="grid">
        <Card span={12}>
          <p className="not-found-detail">{t('notFound.detail')}</p>
          <div className="form-actions">
            <Link to="/" className="button button-primary">{t('notFound.toDashboard')}</Link>
          </div>
        </Card>
      </div>
    </div>
  )
}
