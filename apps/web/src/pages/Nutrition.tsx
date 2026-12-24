import { useTranslation } from '../i18n/index.js'
import { Card } from '../components/Card.js'
import { EmptyState } from '../components/EmptyState.js'

/**
 * `/nutrition` used to render `<Dashboard />` as a placeholder (routes.tsx's own old comment said
 * so), which meant clicking Voeding in the rail showed the Dashboard's real numbers under a
 * Dashboard heading while the rail marked Nutrition current. Nutrition itself was deliberately
 * dropped from M3e-1. A logged food and a drink are both stored now (`nutrition-log` and
 * `hydration-log` in packages/core/src/api/catalogue.ts), but this page does not read either yet.
 *
 * So it carries no per-metric card and no chart. One sentence instead, in the same Card shell every
 * other page's section uses, saying what is missing and what would fill it in.
 */
export function Nutrition() {
  const { t } = useTranslation()
  return (
    <>
      <h1 style={{ fontSize: 'var(--font-size-lg)', margin: '0 0 var(--space-3)' }}>{t('nutrition.title')}</h1>
      <div className="grid">
        <Card span={12} label={t('nutrition.title')}>
          <EmptyState title={t('nutrition.empty.title')} detail={t('nutrition.empty.detail')} />
        </Card>
      </div>
    </>
  )
}
