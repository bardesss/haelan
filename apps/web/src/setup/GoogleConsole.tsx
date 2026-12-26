import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Icon } from '../components/icons.js'
import { Loading } from '../components/Loading.js'
import { SettingRow, SettingRows } from '../components/SettingRow.js'
import { useTranslation } from '../i18n/index.js'
import { getScopes, postGoogleClient } from './api.js'
import { CONSOLE_PAGES, readDone, saveDone } from './consolePages.js'
import type { ConsoleStep } from './consolePages.js'
import { CopyField } from './CopyField.js'
import { DidNotLoad } from './DidNotLoad.js'
import { useSetupWrite } from './useSetupWrite.js'

/** The part Google wants done by hand: six pages of its console, one open at a time. */
export function GoogleConsole({ redirectUri, startAt, onSaved }: {
  redirectUri: string
  /** Open this step first, for somebody who only has to paste another key. */
  startAt?: ConsoleStep
  /** The key is stored. Answers where to go, or nothing to stay. */
  onSaved: () => string | void
}) {
  const { t } = useTranslation()
  const scopes = useQuery({ queryKey: ['setup-scopes'], queryFn: getScopes, staleTime: Infinity })
  const [done, setDone] = useState(readDone)
  const [open, setOpen] = useState<ConsoleStep | null>(() =>
    startAt ?? CONSOLE_PAGES.find(({ key }) => !done.includes(key))?.key ?? 'key')
  const list = useRef<HTMLDivElement>(null)
  const goTo = useRef<number | null>(null)
  useEffect(() => {
    if (goTo.current === null) return
    list.current?.querySelectorAll<HTMLElement>('.setting-row-head')[goTo.current]?.focus()
    goTo.current = null
  })

  if (scopes.data === undefined) return scopes.isError ? <DidNotLoad onRetry={() => { void scopes.refetch() }} /> : <Loading />
  const count = scopes.data.scopes.length

  const next = (at: number): void => {
    const now = [...new Set([...done, CONSOLE_PAGES[at]!.key])]
    setDone(now)
    saveDone(now)
    setOpen(CONSOLE_PAGES[at + 1]!.key)
    goTo.current = at + 1
  }

  return (
    <>
      <p>{t('setup.google.intro')}</p>
      <div className="card setup-card" ref={list}>
        <SettingRows>
          {CONSOLE_PAGES.map(({ key, url }, at) => (
            <SettingRow key={key} level={2} name={t(`setup.google.${key}.title`, { count })}
              value={done.includes(key) ? t('setup.google.done') : ''}
              lead={done.includes(key) ? <span className="setup-check"><Icon name="check" /></span> : at + 1}
              open={open === key} onOpenChange={(is) => setOpen(is ? key : null)}>
              {() => (key === 'key' ? <MakeKey url={url} redirectUri={redirectUri} onSaved={onSaved} /> : (
                <>
                  {key === 'access' ? (
                    <>
                      <CopyField label={t('setup.google.access.paste')} value={scopes.data.scopes.join('\n')} />
                      <p className="setup-line">{t('setup.google.access.detail', { count })}</p>
                    </>
                  ) : <p className="setup-line">{t(`setup.google.${key}.detail`)}</p>}
                  <div className="form-actions">
                    <OpenPage url={url} />
                    <button type="button" className="button" onClick={() => next(at)}>{t('setup.google.next')}</button>
                  </div>
                </>
              ))}
            </SettingRow>
          ))}
        </SettingRows>
      </div>
    </>
  )
}

function OpenPage({ url }: { url: string }) {
  const { t } = useTranslation()
  return <a className="button button-primary" href={url} target="_blank" rel="noreferrer noopener">{t('setup.google.open')}</a>
}

function MakeKey({ url, redirectUri, onSaved }: { url: string, redirectUri: string, onSaved: () => string | void }) {
  const { t } = useTranslation()
  const { busy, refusal, run } = useSetupWrite()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const off = busy || clientId.trim() === '' || clientSecret.trim() === ''
  return (
    <>
      <CopyField wrap label={t('setup.google.key.redirect')} value={redirectUri} />
      <div className="form-actions"><OpenPage url={url} /></div>
      <form onSubmit={(event) => {
        event.preventDefault()
        if (off) return
        run(async () => {
          // With the address in use, which is the one Google was just told about.
          await postGoogleClient({ clientId: clientId.trim(), clientSecret: clientSecret.trim(), baseUrl: window.location.origin })
          return onSaved()
        })
      }}>
        <p className="setup-line">{t('setup.google.key.values')}</p>
        <label className="field">
          <span className="label">{t('setup.google.key.clientId')}</span>
          <input className="input" value={clientId} autoComplete="off" spellCheck={false} onChange={(e) => setClientId(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">{t('setup.google.key.clientSecret')}</span>
          <input className="input" type="password" value={clientSecret} autoComplete="off" onChange={(e) => setClientSecret(e.target.value)} />
        </label>
        {refusal !== null && <p className="field-error" role="alert">{refusal}</p>}
        <div className="form-actions">
          <button type="submit" className="button button-primary" aria-disabled={off || undefined}>
            {t(busy ? 'settings.row.saving' : 'settings.row.save')}
          </button>
        </div>
      </form>
    </>
  )
}
