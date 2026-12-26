import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiError } from '../api/apiError.js'
import { apiGet, apiSend } from '../api/client.js'
import { useTranslation } from '../i18n/index.js'
import { Link } from '../router.js'
import { DidNotLoad } from '../setup/DidNotLoad.js'
import { EntryPage } from './EntryPage.js'

/** AccountStore on the server has the last word; this saves somebody the trip. */
const PASSWORD_MIN = 8

/** Unknown, used, withdrawn or too old: the server gives one answer for all four, so that a link says
 *  nothing about which ones ever existed. By its code, because a proxy has a 404 of its own. */
const isGone = (error: unknown): boolean => error instanceof ApiError && error.code === 'no_such_invite'

/**
 * The page a one-time invite link opens: step 1 of the setup of one person. It asks nothing about the
 * session, because whoever holds this link has no account yet. What comes after it is the wizard's.
 */
export function RedeemInvite({ token, onJoined }: { token: string, onJoined: () => void }) {
  const { t } = useTranslation()
  const url = `/api/invite/${encodeURIComponent(token)}`
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [tooShort, setTooShort] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [busy, setBusy] = useState(false)
  const under = useRef(false)
  const passwordField = useRef<HTMLInputElement>(null)

  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => apiGet<{ displayName: string }>(url), retry: false })
  // Remembered, because a read that failed has no error while it is tried again.
  if (!gone && isGone(invite.error)) setGone(true)

  const join = async (event: FormEvent) => {
    event.preventDefault()
    if (under.current) return
    if (password.length < PASSWORD_MIN) {
      setTooShort(true)
      passwordField.current?.focus()
      return
    }
    under.current = true
    setBusy(true)
    setRefusal(null)
    try {
      await apiSend('POST', url, { username, password })
      onJoined()
    } catch (error) {
      if (isGone(error)) setGone(true)
      // The two other rules, a username and a long enough password, were checked before sending.
      else setRefusal(t(error instanceof ApiError && error.status === 400 ? 'invite.taken' : 'signIn.unreachable'))
      under.current = false
      setBusy(false)
    }
  }

  if (gone) {
    return (
      <EntryPage title={t('invite.goneTitle')} focusOnOpen={invite.data !== undefined} intro={t('invite.gone')}>
        <div className="form-actions"><Link to="/" className="button">{t('invite.haveAccount')}</Link></div>
      </EntryPage>
    )
  }
  if (invite.data === undefined) {
    if (invite.errorUpdateCount === 0) return null
    return <EntryPage title={t('errorState.title')}><DidNotLoad onRetry={() => { void invite.refetch() }} /></EntryPage>
  }
  return (
    <EntryPage title={t('invite.title', { name: invite.data.displayName })} step={t('setup.step', { n: 1 })} intro={t('invite.intro')}>
      {refusal !== null && <p className="form-error" role="alert">{refusal}</p>}
      <form onSubmit={(event) => { void join(event) }}>
        <label className="field">
          <span className="label">{t('invite.username')}</span>
          <input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">{t('invite.password')}</span>
          <input ref={passwordField} className="input" type="password" autoComplete="new-password" value={password} aria-invalid={tooShort || undefined}
            onChange={(e) => { setPassword(e.target.value); setTooShort(false) }} />
          {tooShort
            ? <span className="field-error" role="alert">{t('invite.passwordHint')}</span>
            : <span className="field-hint">{t('invite.passwordHint')}</span>}
        </label>
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={username.trim() === ''} aria-disabled={busy || undefined}>{t('setup.continue')}</button>
        </div>
      </form>
    </EntryPage>
  )
}
