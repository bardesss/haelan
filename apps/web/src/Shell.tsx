import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Sidebar, pagesWithoutData } from './components/Sidebar.js'
import { PhoneNav } from './components/PhoneNav.js'
import { StatusControl } from './components/StatusControl.js'
import { useIsPhone } from './ui/breakpoint.js'
import { SetupApp } from './setup/SetupApp.js'
import { forgetPicks } from './setup/picks.js'
import { SignIn } from './auth/SignIn.js'
import { RedeemInvite } from './auth/RedeemInvite.js'
import { useSession } from './auth/session.js'
import { isInAndroidApp } from './auth/inAndroidApp.js'
import { useRoute, matchRoute, routeParams, navigate, subscribeToRoute } from './router.js'
import { useTranslation } from './i18n/index.js'
import { ApiError } from './api/client.js'
import { useDataTypes, useRefreshDataTypesOnPageChange } from './data/useDataTypes.js'
import { signOutAndResetSession } from './auth/signOutRequest.js'
import { ROUTES, movedTo } from './routes.js'
import { NotFound } from './pages/NotFound.js'
import { useStartAtTop } from './ui/startAtTop.js'
import { ErrorBoundary } from './components/ErrorBoundary.js'
import { Shortcuts } from './components/Shortcuts.js'

export function Shell() {
  const { t } = useTranslation()
  const route = useRoute()
  const isPhone = useIsPhone()
  const inAndroidApp = isInAndroidApp()
  const session = useSession()
  const queryClient = useQueryClient()
  const hash = useSyncExternalStore(subscribeToRoute, () => window.location.hash, () => '')

  // An invite link is a deliberate destination on its own, not one of ROUTES' pages (routes.tsx's
  // own comment says why the signed-in table can never carry it): a member holding this link has
  // no account yet, so the token in the URL, not the session, decides whether this screen renders.
  const inviteToken = routeParams('/invite/:token', route)?.token ?? null

  // The sign-in page then takes the place of the page of the invite, for "I already have an account".
  const [beganAtInvite] = useState(inviteToken !== null)

  // Reading data alone would be wrong for the reason the big comment below spells out (query-core
  // keeps it forever after one success), but data together with a null error is reliable: that
  // combination exists only once a fetch has actually settled without failing, which is what
  // "already looking at a signed-in session" means here. The pending default (no error yet, no
  // data yet) and a stale display name sitting behind a fresh error both read false, which is
  // exactly what keeps the join screen up through both those states below.
  const signedIn = session.data !== undefined && session.error === null

  // Looked up under the new address straight away, so no other page flashes in between; the
  // address itself follows in the effect below. An invite in the hands of somebody signed in leads to
  // the dashboard: they have an account. Undefined for an address no page has.
  const moved = inviteToken !== null && signedIn ? '/' : movedTo(route, hash)
  const active = ROUTES.find((r) => matchRoute(r.path, moved?.split('#')[0] ?? route))
  const page = active?.path ?? 'not-found'

  // The pages this person has nothing to see on, which the menu leaves out (pagesWithoutData has the
  // rule, also for an answer still loading or failed). Read here rather than inside Sidebar because
  // the rail is rendered by several tests, and a hook in there would put a request behind every one
  // of them.
  const dataTypes = useDataTypes()
  const hiddenPages = pagesWithoutData(dataTypes.answer)
  useRefreshDataTypesOnPageChange(page)
  useStartAtTop(page)

  // query-core keeps state.data across a failed refetch, so session.data stays defined forever
  // after one successful load: it is never reliable evidence of being signed in. The error is,
  // so every branch below reads it first. 401 means no session, which is the sign-in screen's
  // job even when a stale display name is still sitting in the cache. 409 means an empty volume,
  // which is the wizard's job. Anything else (unreachable, a 5xx, or a status the client has no
  // name for) is a real failure and belongs on screen with a retry, rather than becoming a
  // redirect loop between the two other screens or quietly presenting a login form for an
  // instance that cannot check a password right now.
  const errorKind = session.error instanceof ApiError ? session.error.kind : null
  const setupIncomplete = errorKind === 'setup_incomplete'
  const [signOutError, setSignOutError] = useState<string | null>(null)

  // Not called from the render body: pushState is a side effect, and StrictMode's double-invoked
  // initial render would push the same entry to the history stack twice back to back.
  useEffect(() => {
    // Skipped on an invite path: an invited member has no account yet, so a fresh instance
    // answering setup_incomplete is not this reader's cue to build one. Redirecting here would
    // bounce them into the wizard before the join screen below ever got a chance to render.
    if (setupIncomplete && inviteToken === null) navigate('/setup/account')
  }, [setupIncomplete, inviteToken])

  // Replaced rather than pushed, or Back would land on the old address and be sent on again.
  useEffect(() => {
    if (moved !== null) navigate(moved, { replace: true })
  }, [moved])

  // Ahead of every other branch, including the isPending guard below: the join screen depends on
  // the token in the URL, so there is no reason to wait for the session query to settle, or to
  // fall through to the sign-in or wizard screens further down, before showing it. Only that a link
  // is closed waits for the session, in RedeemInvite. Joining goes on in the wizard, at the choice of where the data comes from.
  if (inviteToken !== null && !signedIn) {
    return (
      <RedeemInvite
        token={inviteToken}
        sessionKnown={session.isFetched}
        onJoined={() => {
          // Whatever was read or picked in this tab so far was not by this person.
          forgetPicks()
          queryClient.removeQueries()
          navigate('/setup/sources', { replace: true })
        }}
      />
    )
  }

  if (session.isPending) return null

  if (errorKind === 'unauthorized') {
    return (
      <SignIn
        // Stale data surviving alongside the error is exactly what marks this as a session that
        // expired mid-visit rather than an ordinary first load with nothing signed in yet.
        expired={session.data !== undefined}
        focusOnOpen={beganAtInvite}
        onSignedIn={() => {
          // The whole cache, not just the session query: any page query that was sitting in an
          // error state behind the now-expired session needs to refetch too, not stay broken
          // behind a session that is valid again. What is still under way was sent with the old
          // session: asking again would only join it and take its 401, so it is let go first.
          void queryClient.cancelQueries().then(() => queryClient.invalidateQueries())
        }}
      />
    )
  }

  if (setupIncomplete) return null

  // Keyed on session.error rather than errorKind: an error that is not an ApiError (a bug
  // somewhere upstream, not a mapped HTTP failure) still needs a screen. errorKind is null for
  // that shape, and a branch keyed on it would fall through to session.data === undefined below
  // and render nothing, forever, rather than a retry screen the reader can at least act on.
  if (session.error !== null) {
    return (
      <main className="signin">
        <div className="card">
          <h1>{t('shell.error.title')}</h1>
          <p>{t('shell.error.detail')}</p>
          <div className="form-actions">
            <button type="button" className="button button-primary" onClick={() => { void session.refetch() }}>
              {t('shell.error.retry')}
            </button>
          </div>
        </div>
      </main>
    )
  }

  if (session.data === undefined) return null

  // What the rail and the phone's bar both need, written once.
  const nav = {
    active: active?.rail ?? active?.path ?? '',
    person: session.data.displayName,
    hiddenPages,
    signOutError,
    onSignOut: () => {
      setSignOutError(null)
      // See signOutRequest.ts for why this resets rather than clears the cache: clearing
      // silently leaves the mounted useSession observer reporting the old session forever.
      void signOutAndResetSession(queryClient).then((result) => {
        // A request that never reached the server (an unreachable instance, a dropped
        // connection) should leave the signed-in state exactly as it was rather than
        // silently doing nothing: the reader needs to know the click did not work.
        if (!result.ok) setSignOutError(t('shell.signOutFailed'))
      })
    },
  }

  return (
    <div className={isPhone ? 'layout layout-phone' : 'layout'}>
      {/* The rail's own boundary, kept apart from the page's below. A throw here costs the reader
          navigation and sign out, not the page they came for; the two boundaries are separate so
          neither failure takes both.

          Left out entirely inside the Android app. There the page sits under the app's own bar,
          which already carries the title and the way back to the glance. Navigating elsewhere and
          syncing are the app's jobs, not this page's. */}
      {!inAndroidApp && <ErrorBoundary>
        {isPhone
          ? <PhoneNav {...nav} onMoreClosed={() => setSignOutError(null)} />
          // Built here rather than inside the rail, because StatusControl reads queries and the
          // rail is mounted by tests that provide no client. Here a client is guaranteed, and the
          // control renders once for the whole app instead of once per page, which is also what
          // makes it the one place a finished sync refreshes the page from.
          : <Sidebar {...nav} status={<StatusControl />} />}
      </ErrorBoundary>}
      {/* A backstop for what a card's own boundary cannot catch within a page: the page's own
          layout, its control row, anything above its cards. A reader hitting this one has lost
          the page rather than one card. */}
      {/* Keyed on the matched pattern so that moving to another page remounts the boundary and
          clears a failure from the last one. Keyed on the full route it would also remount on
          every ?range= or ?on= change and throw away a page that is working. */}
      <main className="main"><ErrorBoundary key={page}>{active?.element ?? <NotFound />}</ErrorBoundary></main>
      {/* "/" to go to a page by name and "?" for the list of keys, on every signed-in page. Given
          the same hidden pages as the rail, so the go-to box offers exactly the pages the rail does. */}
      <Shortcuts hiddenPages={hiddenPages} />
    </div>
  )
}

export function App() {
  const inSetup = useRoute().startsWith('/setup')
  // Coming from Settings or an invite is a new screen, and not a page being opened.
  const [wasInShell, setWasInShell] = useState(false)
  if (!inSetup && !wasInShell) setWasInShell(true)
  return inSetup ? <SetupApp fromShell={wasInShell} /> : <Shell />
}
