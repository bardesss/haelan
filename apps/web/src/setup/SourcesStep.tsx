import { useId, useState } from 'react'
import { Icon } from '../components/icons.js'
import { useTranslation } from '../i18n/index.js'
import { navigate } from '../router.js'
import { saveChoice } from './choice.js'
import { readPicks } from './picks.js'
import type { Picks } from './picks.js'
import { useSetupWrite } from './useSetupWrite.js'

/** Ticked by the address ("?google&phone", from the page about another address), or on Back. */
function ticked(query: URLSearchParams): Picks {
  if (query.has('google') || query.has('phone')) return { google: query.has('google'), phone: query.has('phone') }
  return readPicks() ?? { google: false, phone: false }
}

export function SourcesStep({ finished, isAdmin, googleClientConfigured, registrable, query, onOtherAddress }: {
  finished: boolean
  isAdmin: boolean
  googleClientConfigured: boolean
  /** Google accepts the address haelan is open at. */
  registrable: boolean
  query: URLSearchParams
  onOtherAddress: (picks: Picks) => void
}) {
  const { t } = useTranslation()
  const { busy, refusal, run } = useSetupWrite()
  const [chosen, setChosen] = useState(() => ticked(query))
  const googleReady = isAdmin || googleClientConfigured
  const picks = { google: chosen.google && googleReady, phone: chosen.phone }

  return (
    <>
      <p>{t('setup.sources.intro')}</p>
      <form onSubmit={(event) => {
        event.preventDefault()
        // Nothing is stored: on the address that does work, the choice is made again.
        if (!finished && picks.google && !registrable) onOtherAddress(picks)
        else run(async () => {
          const next = await saveChoice(picks, finished)
          // The browser's Back should show this choice, not the one the address began with.
          if (query.size > 0) navigate('/setup/sources', { replace: true })
          return next
        })
      }}>
        {/* What it gives and takes is of no use to somebody who cannot pick it. */}
        <SourceCard icon="cloud" name={t('setup.sources.google')} detail={t('setup.sources.googleFor')}
          facts={!googleReady ? [] : [
            t('setup.sources.googleHistory'), t('setup.sources.googleExtras'),
            t(googleClientConfigured ? 'setup.sources.googleAccount' : 'setup.sources.googleProject'),
          ]}
          checked={picks.google} onChange={(google) => setChosen({ ...chosen, google })}
          off={googleReady ? undefined : t('setup.google.notReady')} />
        <SourceCard icon="phone" name={t('setup.sources.app')} detail={t('setup.sources.appFor')}
          facts={[t('setup.sources.appHistory'), t('setup.sources.appRoutes'), t('setup.sources.appInstall')]}
          checked={picks.phone} onChange={(phone) => setChosen({ ...chosen, phone })} />
        {picks.google && picks.phone && <p className="setup-line">{t('setup.sources.together')}</p>}
        {refusal !== null && <p className="form-error" role="alert">{refusal}</p>}
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={!picks.google && !picks.phone} aria-disabled={busy || undefined}>
            {t('setup.continue')}
          </button>
        </div>
      </form>
    </>
  )
}

function SourceCard({ icon, name, detail, facts, checked, onChange, off }: {
  icon: string
  name: string
  detail: string
  facts: string[]
  checked: boolean
  onChange: (checked: boolean) => void
  /** Why it cannot be ticked. */
  off?: string
}) {
  const ids = useId()
  return (
    <label className="source-card" data-off={off !== undefined || undefined}>
      <span className="source-card-head">
        <span className="source-card-icon" aria-hidden="true"><Icon name={icon} /></span>
        <span className="source-card-name" id={`${ids}name`}>{name}</span>
        <input type="checkbox" checked={checked} disabled={off !== undefined} aria-labelledby={`${ids}name`}
          aria-describedby={`${ids}about`} onChange={(event) => onChange(event.currentTarget.checked)} />
      </span>
      <span className="source-card-about" id={`${ids}about`}>
        {off !== undefined && <span className="source-card-off">{off}</span>}
        <span className="source-card-detail">{detail}</span>
        {facts.map((fact) => <span className="source-card-fact" key={fact}>{fact}</span>)}
      </span>
    </label>
  )
}
