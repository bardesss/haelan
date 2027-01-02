import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { useSession } from '../../auth/session.js'
import { useRefusal } from '../../refusal.js'
import { CopyBlock } from '../../setup/CopyBlock.js'
import { CopyField } from '../../setup/CopyField.js'
import { isThisMachine } from '../../data/phoneAddress.js'
import { mcpTokenWorks } from '../../data/useMcpTokens.js'
import { useConnectorTokens, useCreateConnectorToken } from '../../data/useConnectorTokens.js'
import type { MintedConnectorToken } from '../../data/useConnectorTokens.js'
import { DEFAULT_LIFE, LifeField } from './TokenFacts.js'
import { OPENGYM, adapterAddress, composeFile, envFile } from './openGymFiles.js'

const SERVER_GUIDE = 'https://github.com/DuarteSantos8/openGym/blob/main/docs/SELF_HOSTING.md'
const ADAPTER_GUIDE = 'https://github.com/bardesss/haelan/blob/master/adapters/opengym/README.md'
const POLL_MS = 5_000

const unreachable = (address: string): boolean => URL.canParse(address) && isThisMachine(new URL(address).hostname)

/** What the files were made from. Component state only: the token in it is shown once (TokenPanel.tsx). */
interface Made { minted: MintedConnectorToken, openGymUrl: string }

/** From an openGym server to an adapter that sends its workouts here. */
export function OpenGymSetup() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [made, setMade] = useState<Made | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const nowMs = Date.now()

  const madeId = made?.minted.token.id
  const [connected, setConnected] = useState(false)
  const tokens = useConnectorTokens({ pollMs: made !== null && !connected ? POLL_MS : undefined })
  const row = tokens.data?.tokens.find(({ id }) => id === madeId)
  const used = row !== undefined && row.lastUsedAtMs !== null
  const ended = row !== undefined && !mcpTokenWorks(row, nowMs)
  useEffect(() => { if (used) setConnected(true) }, [used])
  // Revoked in the list below: files with a token that no longer works must not stay here to be copied.
  useEffect(() => { if (ended) { setMade(null); setConnected(false) } }, [ended])

  const has = tokens.data?.tokens.some((token) => token.sourceName === OPENGYM && mcpTokenWorks(token, nowMs)) ?? false

  const close = (): void => {
    setOpen(false)
    setMade(null)
    setConnected(false)
    toggle.current?.focus()
  }

  return (
    <section className="app-setup">
      <h2 className="label">{t('settings.apps.openGym.ready')}</h2>
      <div className="app-setup-head">
        <div>
          <h3 className="app-setup-name">{OPENGYM}</h3>
          <p className="field-hint">{t('settings.apps.openGym.what')}</p>
        </div>
        <button type="button" ref={toggle} aria-expanded={open}
          className={open || has ? 'button' : 'button button-primary'}
          onClick={() => { if (open) close(); else setOpen(true) }}>
          {t(open ? 'settings.apps.openGym.close' : has ? 'settings.apps.openGym.again' : 'settings.apps.openGym.open')}
        </button>
      </div>
      {open && <Guide made={made} connected={connected} onMade={setMade} onDone={close} />}
    </section>
  )
}

function Guide({ made, connected, onMade, onDone }: {
  made: Made | null
  connected: boolean
  onMade: (made: Made) => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const session = useSession()
  const haelanUrl = session.data?.baseUrl ?? ''
  const files = useRef<HTMLLIElement>(null)
  const isMade = made !== null
  // The form has left the page, and the focus goes to what came of it.
  useEffect(() => { if (isMade) files.current?.focus() }, [isMade])

  // Before a token is made, which would be of no use.
  if (haelanUrl === '') return <p className="app-setup-guide field-hint">{t('settings.apps.addressUnset')}</p>

  return (
    <div className="app-setup-guide">
      <p className="field-hint">
        {t('settings.apps.openGym.needs')}{' '}
        <a href={SERVER_GUIDE} target="_blank" rel="noreferrer noopener">{t('settings.apps.openGym.serverGuide')}</a>
      </p>
      {unreachable(haelanUrl) && <p className="app-setup-warning">{t('settings.apps.openGym.haelanLocal', { address: haelanUrl })}</p>}
      <ol className="phone-steps">
        <li>
          <b>{t('settings.apps.openGym.tokenTitle')}</b>
          <p>{t('settings.apps.openGym.tokenSteps')}</p>
        </li>
        <li>
          <b>{t('settings.apps.openGym.filesTitle')}</b>
          {made === null ? <FilesForm onMade={onMade} /> : (
            <>
              <p className="field-hint">{made.openGymUrl}</p>
              {unreachable(made.openGymUrl) && (
                <p className="app-setup-warning">{t('settings.apps.openGym.addressLocal', { address: made.openGymUrl })}</p>
              )}
            </>
          )}
        </li>
        <li ref={files} tabIndex={-1} className={made === null ? 'app-setup-later' : undefined}>
          <b>{t('settings.apps.openGym.saveTitle')}</b>
          {made !== null && (
            <>
              <CopyBlock name="compose.yaml"
                value={composeFile({ openGymUrl: made.openGymUrl, haelanUrl, timeZone: session.data!.effectiveTimezone })} />
              <CopyBlock name=".env" value={envFile(made.minted.secret)} />
              <p>{t('settings.apps.openGym.paste')}</p>
              <p className="field-hint">{t('settings.apps.openGym.once')}</p>
            </>
          )}
        </li>
        <li className={made === null ? 'app-setup-later' : undefined}>
          <b>{t('settings.apps.openGym.startTitle')}</b>
          {made !== null && (
            <>
              <CopyField wrap value="docker compose up -d" />
              <p role="status" className={connected ? 'app-setup-connected' : undefined}>
                {t(connected ? 'settings.apps.openGym.connected' : 'settings.apps.openGym.waiting')}
              </p>
              {!connected && (
                <>
                  <p className="field-hint">{t('settings.apps.openGym.logs')}</p>
                  <CopyField wrap value="docker compose logs" />
                </>
              )}
            </>
          )}
        </li>
      </ol>
      <div className="form-actions">
        {made !== null && (
          <button type="button" className={connected ? 'button button-primary' : 'button'} onClick={onDone}>
            {t(connected ? 'settings.apps.openGym.finish' : 'settings.mcp.secretDone')}
          </button>
        )}
        <a href={ADAPTER_GUIDE} target="_blank" rel="noreferrer noopener" className="field-hint">{t('settings.apps.openGym.help')}</a>
      </div>
    </div>
  )
}

/** Makes the haelan token, which the files need. */
function FilesForm({ onMade }: { onMade: (made: Made) => void }) {
  const { t } = useTranslation()
  const say = useRefusal()
  const create = useCreateConnectorToken()
  const [address, setAddress] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [days, setDays] = useState<number>(DEFAULT_LIFE)

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (create.isPending) return
    const openGymUrl = adapterAddress(address)
    setInvalid(openGymUrl === null)
    if (openGymUrl === null) return
    create.mutate({ label: t('settings.apps.openGym.tokenLabel'), sourceName: OPENGYM, days }, {
      onSuccess: (minted) => { onMade({ minted, openGymUrl }) },
    })
  }

  return (
    <form noValidate onSubmit={submit}>
      <label className="field">
        <span className="label">{t('settings.apps.openGym.address')}</span>
        <input className="input" type="url" autoComplete="off" placeholder="https://gym.example.com" value={address}
          aria-invalid={invalid} onChange={(e) => setAddress(e.currentTarget.value)} />
        <span className="field-hint">{t('settings.apps.openGym.addressHint')}</span>
      </label>
      {invalid && <p className="field-error" role="alert">{t('settings.apps.openGym.addressInvalid')}</p>}
      <LifeField days={days} onChange={setDays} />
      {create.isError && <p className="field-error" role="alert">{say(create.error, 'settings.mcp.failed')}</p>}
      <button type="submit" className="button button-primary" aria-disabled={create.isPending}>
        {t(create.isPending ? 'settings.apps.openGym.making' : 'settings.apps.openGym.make')}
      </button>
    </form>
  )
}
