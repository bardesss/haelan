import type { PageControlsState } from '../controls/usePageControls.js'
import { useTranslation } from '../i18n/index.js'
import { useRoute, withBase, withQuery } from '../router.js'
import { CopyField } from '../setup/CopyField.js'

/** An address only the computer itself can open. */
function isLoopback(address: string): boolean {
  return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(address).hostname)
}

/**
 * Inside the Android app, in place of a link the app cannot follow: Google opens in the phone's own
 * browser, which is not signed in here, and a download goes nowhere. It names the page to open there.
 */
export function InBrowser({ text, address }: {
  text: string
  /** Complete, with its origin. */
  address: string
}) {
  const { t } = useTranslation()
  return (
    <div className="in-browser">
      <CopyField wrap label={text} value={address} />
      {isLoopback(address) && <p className="field-hint">{t('setup.address.here')}</p>}
    </div>
  )
}

/** For Google, `page` at the address Google sends people back to: the sign-in has to start there. */
export function GoogleInBrowser({ baseUrl, page }: { baseUrl: string, page: string }) {
  const { t } = useTranslation()
  let origin = window.location.origin
  try { origin = new URL(baseUrl).origin } catch { /* no address to go by, so this one */ }
  return <InBrowser text={t('inBrowser.google')} address={origin + page} />
}

/** For the export: this page with its period written out, since one left out is remembered per browser. */
export function ExportInBrowser({ controls }: { controls: PageControlsState }) {
  const { t } = useTranslation()
  const route = useRoute()
  const page = withQuery(route, { range: controls.tab, on: controls.anchor, source: controls.source })
  return <InBrowser text={t('inBrowser.export')} address={window.location.origin + withBase(page)} />
}
