import { useTranslation } from '../i18n/index.js'

/** What Google asks of somebody who signs in. `last` is about the permissions, and differs for
 *  somebody who gave some of them before. */
export function GoogleSignInSteps({ last }: { last: string }) {
  const { t } = useTranslation()
  return (
    <ol className="permission-steps">
      <li>{t('googlePermissions.stepAccount')}</li>
      <li>{t('googlePermissions.stepUnverified')}</li>
      <li>{last}</li>
    </ol>
  )
}
