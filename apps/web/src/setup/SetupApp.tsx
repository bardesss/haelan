import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { addressMismatch } from '../auth/ConnectGoogle.js'
import { EntryPage } from '../auth/EntryPage.js'
import { useSession } from '../auth/session.js'
import { SignIn } from '../auth/SignIn.js'
import { ApiError } from '../api/client.js'
import { Loading } from '../components/Loading.js'
import { useStatusSnapshot } from '../data/useStatusPanel.js'
import { useTranslation } from '../i18n/index.js'
import { Link, navigate, readQuery, useRoute } from '../router.js'
import { AccountStep } from './AccountStep.js'
import { getLastError } from './api.js'
import { ownWords } from '../refusal.js'
import { callbackCodeOf, refusalMessage } from './callbackError.js'
import { DidNotLoad } from './DidNotLoad.js'
import { DoneScreen, nothingConnected } from './DoneScreen.js'
import { GoogleConsole } from './GoogleConsole.js'
import { GoogleSignIn } from './GoogleSignIn.js'
import { googleView, inWizard } from './googleView.js'
import { OtherAddress } from './OtherAddress.js'
import { PhoneScreen, phoneSentAtMs } from './PhoneScreen.js'
import { readPicks, savePicks, stepLabel } from './picks.js'
import { SourcesStep } from './SourcesStep.js'
import { useSetupAddress, useSetupState } from './useSetupState.js'

// Exported for apps/web/test/layout-routes.test.ts, which holds the boot layout harness's
// declared screen list against these two: a page added here without a screen added there is a
// wizard screen nothing measures at 375px, which is the exact gap that harness exists to close.
export const STEPS = [
  { step: 'account', path: '/setup/account' },
  { step: 'sources', path: '/setup/sources' },
  { step: 'google-client', path: '/setup/google' },
  { step: 'consent', path: '/setup/google' },
] as const

/** What somebody can open for themselves once the server is set up. */
export const PERSON_PATHS = ['/setup/sources', '/setup/google', '/setup/phone', '/setup/done'] as const
type SetupPath = '/setup/account' | typeof PERSON_PATHS[number]

const POLL_MS = 5000

/** The page to show. The server names the step, so a reload halfway, an old address and a database
 *  that was put back all end up where there is something to do. */
export function pathFor(step: string, asked: string): SetupPath {
  if (step === 'done') return PERSON_PATHS.find((path) => path === asked) ?? '/setup/done'
  // Back, for as long as the choice can still be made again.
  if ((step === 'google-client' || step === 'consent') && asked === '/setup/sources') return asked
  return STEPS.find((entry) => entry.step === step)?.path ?? '/setup/sources'
}

const unauthorized = (query: Pick<UseQueryResult<unknown, Error>, 'error'>): boolean => query.error instanceof ApiError && query.error.status === 401

/** Whether the first answer is still to come. Not `isPending`: a read that failed is pending again at
 *  every new attempt, and the page would come and go with it. */
const firstAnswer = (read: UseQueryResult<unknown, Error>): boolean => read.isPending && read.errorUpdateCount === 0

export function SetupApp({ fromShell = false }: { fromShell?: boolean }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const route = useRoute()
  const [askedPath = '', search = ''] = route.split('?')
  const asked = askedPath.replace(/\/+$/, '')
  const query = readQuery(search)

  const state = useSetupState()
  const step = state.data?.step
  const finished = step === 'done'
  const path = step === undefined ? null : pathFor(step, asked)
  useEffect(() => {
    if (path !== null && path !== asked) navigate(path, { replace: true })
  }, [path, asked])

  const address = useSetupAddress(window.location.origin, step !== undefined && step !== 'account')
  const session = useSession(finished)
  const status = useStatusSnapshot({
    enabled: finished && (path === '/setup/phone' || path === '/setup/done'),
    everyMs: (now) => (path === '/setup/phone' && phoneSentAtMs(now) !== null ? false : POLL_MS),
  })
  const configured = state.data?.googleClientConfigured === true
  // A visit that began before setup was finished stays the wizard until its last page, also when the
  // server says done halfway: at "Do this later", and as soon as a key is stored on a backup that was
  // put back without its instance.key.
  const [began, setBegan] = useState(false)
  if (!began && step !== undefined && !finished) setBegan(true)
  const stored = address.data?.stored ?? null
  const elsewhere = stored !== null && addressMismatch(stored)
  const storedAddress = useSetupAddress(stored ?? '', path === '/setup/google' && configured && elsewhere)

  const code = path === '/setup/google' ? callbackCodeOf(route) : null
  const callbackWords = code === null ? null : code === 'access_denied' ? t('setup.signIn.denied') : refusalMessage(code, window.location.origin, t)
  const lastError = useQuery({ queryKey: ['setup-last-error', route], enabled: code !== null && callbackWords === null, queryFn: getLastError, staleTime: 0 })

  // A page that stands in for the one at this address, until Back.
  const [detour, setDetour] = useState<{ at: SetupPath, to: 'address' | 'key' } | null>(null)
  if (detour !== null && path !== null && detour.at !== path) setDetour(null)
  const detourTo = detour?.at === path ? detour.to : null

  const [signedIn, setSignedIn] = useState(false)
  const [shownTitle, setShownTitle] = useState<string | null>(null)

  // Every step but the first needs a session, and the first one makes one, so a wizard walked in one
  // go never gets here. A reload after the session ended does, another browser, and a database put
  // back without its instance.key. The server leaves /api/auth/login open during setup for this
  // (apps/server/src/routes/setupGate.ts).
  if (unauthorized(address) || (finished && unauthorized(session))) {
    return <SignIn expired={address.data !== undefined || session.data !== undefined} onSignedIn={() => { setSignedIn(true); setShownTitle(null); void queryClient.resetQueries() }} />
  }

  const wizard = began || (step !== undefined && inWizard(step, query))
  const screen = ((): { title: string, step?: 'account' | 'sources' | 'google' | 'phone', body: ReactNode } | 'waiting' | { failed: () => void } => {
    const missing = (...reads: UseQueryResult<unknown, Error>[]): 'waiting' | { failed: () => void } => {
      const failed = reads.filter((read) => !firstAnswer(read) && read.data === undefined)
      return failed.length === 0 ? 'waiting' : { failed: () => { for (const read of failed) void read.refetch() } }
    }
    if (state.data === undefined || path === null) return missing(state)
    if (path === '/setup/account') return { title: t('setup.account.title'), step: 'account', body: <AccountStep /> }
    if (address.data === undefined) return missing(address)
    const { isAdmin, registrable, redirectUri } = address.data
    const toSettings = <Link to="/settings#google" className="button">{t('setup.backToSettings')}</Link>
    const back = () => { setDetour(null); navigate('/setup/sources') }

    switch (path) {
      case '/setup/sources': {
        if (detourTo === 'address') {
          const picks = readPicks()
          return {
            title: t('setup.address.title'), step: 'google',
            body: <OtherAddress path={`/setup/sources?google${picks?.phone === true ? '&phone' : ''}`} finished={finished} back={() => setDetour(null)} />,
          }
        }
        return {
          title: t('setup.sources.title'), step: 'sources',
          body: <SourcesStep finished={finished} isAdmin={isAdmin} googleClientConfigured={configured} registrable={registrable} query={query}
            onOtherAddress={(picks) => { savePicks(picks); setDetour({ at: path, to: 'address' }) }} />,
        }
      }
      case '/setup/google': {
        if (configured && elsewhere && storedAddress.data === undefined) return missing(storedAddress)
        const storedAccepted = stored !== null && (elsewhere ? storedAddress.data?.registrable === true : registrable)
        const view = googleView({ configured, isAdmin, hereAccepted: registrable, storedAccepted })
        const label = wizard ? 'google' as const : undefined
        const reason = code === null ? null : callbackWords ?? (lastError.data === undefined && !lastError.isError ? null
          : (ownWords(lastError.data?.reason, t) ?? (lastError.data?.message || t('setup.genericError'))))
        const alert = reason === null ? null : <p className="form-error" role="alert">{reason}</p>
        const leave = wizard ? <button type="button" className="button" onClick={back}>{t('setup.back')}</button> : toSettings
        const mayMakeKey = isAdmin && registrable && state.data.googleClientReplaceable

        if (view === 'address') {
          const picks = readPicks()
          return {
            title: t('setup.address.title'), step: label,
            body: (
              <>
                {alert}
                <OtherAddress finished={finished} back={wizard ? back : null}
                  path={finished ? `/setup/google${wizard ? '?from=setup' : ''}` : `/setup/sources?google${picks?.phone === true ? '&phone' : ''}`} />
                {!wizard && <div className="form-actions">{toSettings}</div>}
              </>
            ),
          }
        }
        if (view === 'notReady') {
          return {
            title: t('setup.google.title'), step: label,
            // Until setup is finished the choice is the admin's, so there is nowhere to go back to.
            body: <><p>{t('setup.google.notReady')}</p>{finished && <div className="form-actions">{leave}</div>}</>,
          }
        }
        if (view === 'console' || (detourTo === 'key' && mayMakeKey)) {
          const replacing = view !== 'console'
          return {
            title: t('setup.google.title'), step: label,
            body: (
              <>
                {alert}
                <GoogleConsole redirectUri={redirectUri} startAt={replacing ? 'key' : undefined} onSaved={() => {
                  setDetour(null)
                  // Leaves the reason of the last attempt behind: it was about the old key.
                  if (code !== null) return `/setup/google${finished && wizard ? '?from=setup' : ''}`
                }} />
                <div className="form-actions">
                  {replacing ? <button type="button" className="button" onClick={() => setDetour(null)}>{t('setup.back')}</button> : leave}
                </div>
              </>
            ),
          }
        }
        return {
          title: t('setup.signIn.title'), step: label,
          body: (
            <>
              {alert}
              <GoogleSignIn address={address.data} storedAccepted={storedAccepted} finished={finished} wizard={wizard} failed={code !== null}
                leave={toSettings} onOtherKey={mayMakeKey ? () => setDetour({ at: path, to: 'key' }) : undefined} />
            </>
          ),
        }
      }
      case '/setup/phone': {
        if (session.data === undefined) return missing(session)
        // A status that cannot be read is no reason to hold back the steps.
        if (firstAnswer(status)) return 'waiting'
        return {
          title: t('setup.phone.title'), step: 'phone',
          body: <PhoneScreen status={status.data} username={session.data.username} stored={stored} />,
        }
      }
      case '/setup/done': {
        if (session.data === undefined || status.data === undefined) return missing(session, status)
        return {
          title: t(nothingConnected(status.data) ? 'setup.done.nothingTitle' : 'setup.done.title'),
          body: <DoneScreen status={status.data} isAdmin={isAdmin} googleClientConfigured={configured} />,
        }
      }
    }
  })()

  // The last page stays in place while the next one is read, so its title is the only thing that
  // changes, and the focus goes there once.
  const title = screen === 'waiting' ? shownTitle : 'failed' in screen ? t('errorState.title') : screen.title
  if (title !== shownTitle) setShownTitle(title)
  if (title === null) return null
  const label = screen !== 'waiting' && 'step' in screen && screen.step !== undefined ? stepLabel(screen.step, readPicks()) : null
  return (
    <EntryPage title={title} focusOnOpen={signedIn || (fromShell && path !== '/setup/account')}
      step={label === null ? undefined : label.of === null ? t('setup.step', { n: label.n }) : t('setup.stepOf', { n: label.n, of: label.of })}>
      {screen === 'waiting' ? <Loading /> : 'failed' in screen ? <DidNotLoad onRetry={screen.failed} /> : screen.body}
    </EntryPage>
  )
}
