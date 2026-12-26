import { useTranslation } from '../i18n/index.js'

/** In place of a setup page whose reading failed. There is no shell around it to say so. */
export function DidNotLoad({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <>
      <p role="alert">{t('signIn.unreachable')}</p>
      <div className="form-actions">
        <button type="button" className="button" onClick={onRetry}>{t('errorState.retry')}</button>
      </div>
    </>
  )
}
