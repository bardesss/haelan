import { useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useTranslation } from '../i18n/index.js'
import { Link, useRoute } from '../router.js'
import { Icon } from './icons.js'
import { SETTINGS_ITEM, pagesWithoutData, railGroupsFor, railIconName } from './Sidebar.js'
import type { RailItem } from './Sidebar.js'
import type { StatusPanelState } from './useStatusPanelState.js'

// The first group of the rail, whole: the bar is the same five for everybody, whatever is hidden.
const TABS: readonly RailItem[] = railGroupsFor(new Set())[0]!.items

/**
 * The navigation on a phone: the pages looked at every day in a bar along the bottom, and
 * everything else behind More.
 *
 * More is a modal <dialog>, which gives it Escape, Android's back and an inert page behind it. All
 * outside a modal is inert, the bar included, so the dialog draws the bar again under its sheet:
 * a second press on More closes it, and the other tabs still lead somewhere. Its contents exist
 * only while it is open, so the page never has two navigations.
 */
export function BottomBar({ active, person, onSignOut, signOutError, onMoreClosed, hiddenPages, status, onOpenStatus, moreRef }: {
  /** A path of the rail, or '' for an address no page has. */
  active: string
  person: string
  onSignOut: () => void
  signOutError?: string | null
  /** For the shell to forget a sign out that failed: it belongs to the visit it happened in. */
  onMoreClosed?: () => void
  hiddenPages?: ReadonlySet<string>
  status?: Pick<StatusPanelState, 'loaded' | 'state' | 'problems' | 'problemsText'>
  onOpenStatus?: () => void
  /** More, for the status sheet to give focus back to. */
  moreRef: RefObject<HTMLButtonElement | null>
}) {
  const { t } = useTranslation()
  const route = useRoute()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const groups = railGroupsFor(hiddenPages ?? pagesWithoutData(undefined)).filter((group) => group.labelKey !== null)

  // showModal and close are imperative, so the state is the source of truth and this makes the
  // element agree, guarded both ways because showModal on an open dialog throws.
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  // Escape closes a <dialog> without telling React; its own close event covers that and every
  // other way it can close.
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const onClose = () => setOpen(false)
    element.addEventListener('close', onClose)
    return () => element.removeEventListener('close', onClose)
  }, [])

  useEffect(() => { setOpen(false) }, [route])

  // Focus back to More, which the browser does not do for a dialog closed by Escape. Only after it
  // was open: on a mount there is nothing to give back.
  const wasOpen = useRef(false)
  const closed = useRef(onMoreClosed)
  closed.current = onMoreClosed
  useEffect(() => {
    if (wasOpen.current && !open) {
      moreRef.current?.focus({ preventScroll: true })
      closed.current?.()
    }
    wasOpen.current = open
  }, [open, moreRef])

  const current = (path: string) => (active === path ? 'page' : undefined)
  const tabs = TABS.map((item) => (
    <Link key={item.path} to={item.path} className="bottom-tab" aria-current={current(item.path)}>
      <Icon name={railIconName(item.path)} /><span className="bottom-tab-label">{t(item.nameKey)}</span>
    </Link>
  ))
  const problemsText = status?.problemsText ?? null
  const moreName = problemsText === null ? undefined : t('sidebar.moreWithState', { state: problemsText })
  const moreBody: ReactNode = (
    <>
      <span className="bottom-tab-icon">
        <Icon name="more" />
        {problemsText !== null && <span className="status-dot" aria-hidden="true" />}
      </span>
      <span className="bottom-tab-label">{t('sidebar.more')}</span>
    </>
  )

  // Any link in it, by the bubble rather than through the route: the page already open changes no
  // route, and the sheet would stay over it with nothing said.
  function onPress(event: React.MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a[href]') !== null) setOpen(false)
  }

  return (
    <>
      <nav className="bottom-bar" aria-label={t('sidebar.sectionsLabel')}>
        {tabs}
        <button ref={moreRef} type="button" className="bottom-tab" data-testid="more-open" aria-haspopup="dialog"
          aria-label={moreName}
          aria-current={active !== '' && !TABS.some((item) => item.path === active) ? 'true' : undefined}
          onClick={() => setOpen(true)}>
          {moreBody}
        </button>
      </nav>
      {/* The dialog fills the screen and its contents stand at the bottom, so a click whose target
          is the dialog itself landed beside the sheet. */}
      <dialog ref={dialog} className="more-dialog" aria-label={t('sidebar.more')}
        onClick={(event) => { if (event.target === dialog.current) setOpen(false) }}>
        {open && (
          <nav className="more-nav" aria-label={t('sidebar.sectionsLabel')} onClick={onPress}>
            <div className="more-sheet">
              {groups.map((group) => (
                <div key={group.labelKey}>
                  <h2 className="more-heading">{t(group.labelKey!)}</h2>
                  <div className="more-tiles">
                    {group.items.map((item) => (
                      <Link key={item.path} to={item.path} className="more-tile" aria-current={current(item.path)}>
                        <Icon name={railIconName(item.path)} /><span>{t(item.nameKey)}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
              <div className="more-rows">
                <Link to={SETTINGS_ITEM.path} className="more-row" aria-current={current(SETTINGS_ITEM.path)}>
                  <Icon name={railIconName(SETTINGS_ITEM.path)} /><span>{t(SETTINGS_ITEM.nameKey)}</span>
                </Link>
                <button type="button" className="more-row" data-testid="more-status" aria-haspopup="dialog"
                  onClick={() => { setOpen(false); onOpenStatus?.() }}>
                  <Icon name="status" /><span>{t('status.title')}</span>
                  {status?.loaded === true && (
                    <span className="more-state" data-problem={status.state === problemsText ? 'true' : undefined}>{status.state}</span>
                  )}
                </button>
                <div className="more-row" data-testid="more-person">
                  <span className="avatar" aria-hidden="true">{person.slice(0, 1)}</span>
                  <span className="more-name">{person}</span>
                  <button type="button" className="more-sign-out" data-testid="more-sign-out" onClick={onSignOut}>
                    {t('shell.signOut')}
                  </button>
                </div>
                {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
              </div>
            </div>
            <div className="bottom-tabs">
              {tabs}
              <button type="button" className="bottom-tab" data-testid="more-close" aria-expanded="true"
                aria-label={moreName} onClick={() => setOpen(false)}>
                {moreBody}
              </button>
            </div>
          </nav>
        )}
      </dialog>
    </>
  )
}
