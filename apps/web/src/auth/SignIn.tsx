import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from '../i18n/index.js'
import { EntryPage } from './EntryPage.js'
import { submitSignIn } from './signInRequest.js'

const FORGOT_LINK = 'https://github.com/bardesss/haelan#if-you-forget-your-password'

export function SignIn({ onSignedIn, expired = false, focusOnOpen = expired }: {
  onSignedIn: () => void
  expired?: boolean
  /** For when it takes the place of another page. */
  focusOnOpen?: boolean
}) {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const passwordField = useRef<HTMLInputElement>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setTried(true)
    setErrorKey(null)
    const result = await submitSignIn({ username, password })
    setBusy(false)
    if (result.ok) {
      onSignedIn()
      return
    }
    setErrorKey(result.messageKey)
    // Only a refusal says anything about what was typed. With the server off the password may well
    // be right, and trying again should not mean typing it again.
    if (result.messageKey === 'signIn.failed') {
      setPassword('')
      passwordField.current?.focus()
    }
  }

  return (
    <EntryPage title={t('signIn.title')} focusOnOpen={focusOnOpen}>
      {/* A note and not an alert: nothing went wrong. It has done its work at the first attempt. */}
      {expired && !tried && <p className="setup-note">{t('shell.sessionExpired')}</p>}
      {errorKey !== null && <p className="form-error" role="alert">{t(errorKey)}</p>}

      <form onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span className="label">{t('signIn.username')}</span>
          <input className="input" autoComplete="username" value={username}
            onChange={(e) => setUsername(e.target.value)} />
        </label>

        <label className="field">
          <span className="label">{t('signIn.password')}</span>
          <input ref={passwordField} className="input" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>

        <div className="form-actions">
          <button type="submit" className="button button-primary" aria-disabled={busy}>
            {busy ? t('signIn.working') : t('signIn.submit')}
          </button>
        </div>
      </form>

      <p className="entry-foot">
        {t('signIn.forgot')}{' '}
        <a href={FORGOT_LINK} target="_blank" rel="noreferrer noopener">{t('signIn.forgotLink')}</a>
      </p>
    </EntryPage>
  )
}
