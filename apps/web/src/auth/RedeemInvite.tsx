import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/apiError.js'
import { apiGet, apiSend } from '../api/client.js'
import { useTranslation } from '../i18n/index.js'
import { useRefusal } from '../refusal.js'
import { Link } from '../router.js'
import { DidNotLoad } from '../setup/DidNotLoad.js'
import { EntryPage } from './EntryPage.js'

/** AccountStore on the server has the last word; this saves somebody the trip. */
const PASSWORD_MIN = 8

/**
 * Why a link cannot be used, null for any other failure. Gone is unknown, used, withdrawn or too old:
 * the server gives one answer for all four, so that a link says nothing about which ones ever existed.
 * By its code, because a proxy has a 404 of its own. A server whose setup is not finished takes nobody.
 */
function closedBy(error: unknown): 'gone' | 'notReady' | null {
  if (!(error instanceof ApiError)) return null
  return error.code === 'no_such_invite' ? 'gone' : error.kind === 'setup_incomplete' ? 'notReady' : null
}

/**
 * The page a one-time invite link opens: step 1 of the setup of one person. It shows without
 * waiting for the session, because whoever holds this link has no account yet. What comes after it is
 * the wizard's.
 */
export function RedeemInvite({ token, sessionKnown, onJoined }: {
  token: string
  /** Whether somebody is signed in has been answered, or could not be. */
  sessionKnown: boolean
  onJoined: () => void
}) {
  const { t } = useTranslation()
  const say = useRefusal()
  const url = `/api/invite/${encodeURIComponent(token)}`
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [tooShort, setTooShort] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const under = useRef(false)
  const passwordField = useRef<HTMLInputElement>(null)

  const queryClient = useQueryClient()
  const inviteKey = ['invite', token]
  // Joining was tried here and no answer came, or the server broke off, so the account may be there
  // all the same.
  const unanswered = useRef(false)
  // A closed link is an answer and not a failure, so that it is still known on Back.
  const invite = useQuery({
    queryKey: inviteKey, retry: false,
    queryFn: async () => {
      try {
        return await apiGet<{ displayName: string }>(url)
      } catch (error) {
        const closed = closedBy(error)
        if (closed === null) throw error
        // What is known from joining here says more than the server can.
        const maybe = unanswered.current || queryClient.getQueryData(inviteKey) === 'maybeJoined'
        return closed === 'gone' && maybe ? 'maybeJoined' : closed
      }
    },
  })

  const join = async (event: FormEvent) => {
    event.preventDefault()
    if (under.current) return
    setRefusal(null)
    if (password.length < PASSWORD_MIN) {
      setTooShort(true)
      passwordField.current?.focus()
      return
    }
    under.current = true
    setBusy(true)
    try {
      await apiSend('POST', url, { username, password })
      onJoined()
    } catch (error) {
      const closed = closedBy(error)
      if (closed !== null) queryClient.setQueryData(inviteKey, closed === 'gone' && unanswered.current ? 'maybeJoined' : closed)
      else {
        // A 400 is about what was filled in, so the link was still good. Any other refusal says
        // nothing about an earlier press.
        if (!(error instanceof ApiError) || error.code === null || (error.status ?? 500) >= 500) unanswered.current = true
        else if (error.status === 400) unanswered.current = false
        setRefusal(error instanceof ApiError && error.code !== null ? say(error)! : t('signIn.unreachable'))
      }
      under.current = false
      setBusy(false)
    }
  }

  if (invite.data === 'maybeJoined') {
    return (
      <EntryPage title={t('invite.goneTitle')} intro={t('invite.maybeJoined')}>
        <div className="form-actions"><Link to="/" className="button">{t('signIn.title')}</Link></div>
      </EntryPage>
    )
  }
  if (invite.data === 'gone') {
    // Somebody signed in goes to the dashboard, and would read this first about the link they used.
    if (!sessionKnown) return null
    return (
      <EntryPage title={t('invite.goneTitle')} intro={t('invite.gone')}>
        <div className="form-actions"><Link to="/" className="button">{t('invite.haveAccount')}</Link></div>
      </EntryPage>
    )
  }
  if (invite.data === 'notReady') {
    return (
      <EntryPage title={t('invite.notReadyTitle')} intro={t('invite.notReady')}>
        <div className="form-actions">
          <button type="button" className="button" onClick={() => { void invite.refetch() }}>{t('errorState.retry')}</button>
        </div>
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
