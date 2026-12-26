import { HorizonRow } from '../components/HorizonRow.js'
import { Icon } from '../components/icons.js'
import { SettingRow, SettingRows } from '../components/SettingRow.js'
import type { StatusPanel } from '../data/useStatusPanel.js'
import { formatSince } from '../format.js'
import { useTranslation } from '../i18n/index.js'
import { googleIsWrong, googleState, googleText } from '../pages/settings/GoogleRow.js'
import { useSyncValue } from '../pages/settings/dataValues.js'
import { Link } from '../router.js'
import { comingIn, useBackfillProgress } from './backfillProgress.js'
import { phoneSentAtMs } from './PhoneScreen.js'

export function nothingConnected(status: StatusPanel): boolean {
  return googleState(status.connections.find((connection) => connection.kind === 'google')) === 'none' && phoneSentAtMs(status) === null
}

/** How it stands, in the words of Settings, and the way to the dashboard. */
export function DoneScreen({ status, isAdmin, googleClientConfigured }: { status: StatusPanel, isAdmin: boolean, googleClientConfigured: boolean }) {
  const { t, i18n } = useTranslation()
  const google = status.connections.find((connection) => connection.kind === 'google')
  const state = googleState(google)
  const works = state === 'connected'
  const sync = useBackfillProgress(works)
  const percent = works ? comingIn(sync.data, Date.now()) : null
  const sentAtMs = phoneSentAtMs(status)
  const quiet = status.connections.find((connection) => connection.kind === 'phone')?.problem === 'phone_quiet'

  const googleValue = state === 'none' ? t('setup.done.notYet')
    : works && sync.isPending && sync.errorUpdateCount === 0 ? undefined
      : percent === null ? googleText(t, i18n.language, google)
        : (
          <>
            {t('setup.done.coming', { percent })}
            <span className="setup-bar" role="progressbar" aria-label={t('settings.google.title')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <span style={{ width: `${percent}%` }} />
            </span>
          </>
        )

  return (
    <>
      <p>{t(nothingConnected(status) ? 'setup.done.nothingIntro' : percent === null ? 'setup.done.intro' : 'setup.done.introComing')}</p>
      <div className="card setup-card">
        <SettingRows>
          <SettingRow level={2} name={t('settings.google.title')} lead={<Mark on={works} />} value={googleValue}
            tone={googleIsWrong(state) ? 'problem' : undefined} to={works ? undefined : '/settings#google'} />
          <SettingRow level={2} name={t('settings.phone.title')} lead={<Mark on={sentAtMs !== null && !quiet} />} tone={quiet ? 'problem' : undefined}
            value={sentAtMs === null ? t('setup.done.notYet') : t('settings.phone.lastSent', { when: formatSince(sentAtMs, Date.now(), i18n.language) })}
            to={sentAtMs === null || quiet ? '/settings#phone' : undefined} />
          {state !== 'none' && isAdmin && googleClientConfigured && <HorizonRow level={2} lead="" />}
          {state !== 'none' && <SyncRow />}
        </SettingRows>
      </div>
      <div className="form-actions">
        <Link to="/" className="button button-primary">{t('setup.done.dashboard')}</Link>
      </div>
    </>
  )
}

function Mark({ on }: { on: boolean }) {
  return on ? <span className="setup-check"><Icon name="check" /></span> : <>–</>
}

function SyncRow() {
  const { t } = useTranslation()
  const { text, bad, failed } = useSyncValue()
  return (
    <SettingRow level={2} name={t('settings.dataTypes.title')} lead="" to="/settings/sync" tone={bad ? 'problem' : undefined}
      value={failed ? '' : text ?? undefined} />
  )
}
