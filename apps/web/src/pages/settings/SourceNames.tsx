import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { formatLocalDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { EmptyState } from '../../components/EmptyState.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { RowForm, SettingRow, SettingRows } from '../../components/SettingRow.js'
import { sourceActivityKey, sourceLabel, useClearSourceName, useRenameSource, useSourcesWithActivity } from '../../data/useSourceNames.js'
import type { NamedSourceWithActivity } from '../../data/useSourceNames.js'
import { useSetSourcePriority, useSourcePriority } from '../../data/useSourcePriority.js'
import { useSetPanelChoice } from '../../data/useStatusPanel.js'
import { localToday } from '../../controls/range.js'
import { MIN_REPORTING_DATES } from '@haelan/core/source-cadence'
import { shownByDefault } from '@haelan/core/status-panel'

/**
 * Mirrors MAX_ALIAS_LENGTH in packages/core/src/store/sourceAliases.ts. A local constant rather
 * than an import of it: apps/web only ever imports @haelan/core's browser safe subpaths (./metrics,
 * ./target-key), never its root export, because the root pulls better-sqlite3 and drizzle into the
 * browser bundle, and a subpath carrying nothing but this one number is not worth a new public
 * entry point. The field's maxLength below is a convenience only -- the server refuses a longer
 * alias regardless of what this constant says.
 */
const MAX_ALIAS_LENGTH = 64

/**
 * Every source once, in the order that wins when two of them report the same thing. A row opens to
 * its name, its place in the status panel and its place in the order.
 *
 * A source that stopped keeps its place: its old days still count, and leaving it out of the order
 * would put it below everything else on every day it shares.
 */
export function SourceNames() {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const queryClient = useQueryClient()
  const { sources, isPending, isError, error } = useSourcesWithActivity()
  const priority = useSourcePriority()
  const setPriority = useSetSourcePriority()
  // Said rather than shown: a row changing places tells a screen reader nothing by itself.
  const [announcement, setAnnouncement] = useState('')
  // Whose move was refused, so the reason stands beside the button that was pressed.
  const [refused, setRefused] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)

  // Once listed the rows stay, also while an order that failed is asked for again: they may hold a
  // name somebody is typing. And one failure is enough to show them without waiting for the retries.
  const [listed, setListed] = useState(false)
  const waiting = isPending || (!listed && priority.isPending && priority.failureCount === 0)
  if (!waiting && !listed) setListed(true)

  if (waiting) return <Loading />
  if (sources.length === 0) {
    if (isError) {
      return (
        <ErrorState onRetry={() => {
          const personId = session.data?.personId
          if (personId !== undefined) void queryClient.refetchQueries({ queryKey: sourceActivityKey(personId), exact: true })
        }} error={error} />
      )
    }
    return <EmptyState title={t('settings.sourceNames.empty.title')} detail={t('settings.sourceNames.empty.detail')} />
  }

  const today = localToday(session.data?.effectiveTimezone)
  // The whole order as the server gave it, also what a move sends: a source left out of it would
  // lose to every other one, and the server refuses a list that is not complete.
  const order = priority.data?.order.map((entry) => entry.sourceId) ?? []
  const byId = new Map(sources.map((source) => [source.id, source]))
  const placed = order.flatMap((id, at) => {
    const source = byId.get(id)
    return source === undefined ? [] : [{ source, at }]
  })
  const unplaced = sources.filter((source) => !order.includes(source.id)).map((source) => ({ source, at: null }))

  const send = (sourceIds: string[], pressed: string, said: string, done?: () => void): void => {
    if (setPriority.isPending) return
    setRefused(null)
    setPriority.mutate(sourceIds, {
      onSuccess: () => { setAnnouncement(said); done?.() },
      onError: () => { setAnnouncement(''); setRefused(pressed) },
    })
  }
  const focusFirst = (): void => { list.current?.querySelector('button')?.focus() }
  const move = (id: string, name: string, at: number, by: -1 | 1): void => {
    const next = moved(order, at, by)
    send(next, id, t('settings.sourceOrder.moved', { name, position: at + by + 1, total: next.length }))
  }

  return (
    <div className="sources" ref={list}>
      {priority.data !== undefined && <p className="field-hint">{t('settings.sourceOrder.intro')}</p>}
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <SettingRows>
        {[...placed, ...unplaced].map(({ source, at }) => {
          const name = sourceLabel(source, t, i18n.language, today)
          return (
            <SettingRow key={source.id} level={2} name={name} muted={!source.reportingNow}
              lead={at === null ? undefined : at + 1} value={howItStands(source, t, i18n.language, today)}>
              {() => (
                <>
                  <SourceName source={source} name={name} today={today} />
                  <PanelChoice source={source} name={name} today={today} />
                  {at !== null && (
                    <>
                      {/* aria-disabled, not disabled: the pressed button keeps the focus while the
                          move is saved, and also once the row has reached the top or the bottom. */}
                      <div className="form-actions">
                        <button type="button" className="button" aria-disabled={at === 0 || setPriority.isPending || undefined}
                          aria-label={t('settings.sourceOrder.moveUp', { name })}
                          onClick={() => { if (at > 0) move(source.id, name, at, -1) }}>
                          {t('settings.sourceOrder.up')}
                        </button>
                        <button type="button" className="button" aria-disabled={at === order.length - 1 || setPriority.isPending || undefined}
                          aria-label={t('settings.sourceOrder.moveDown', { name })}
                          onClick={() => { if (at < order.length - 1) move(source.id, name, at, 1) }}>
                          {t('settings.sourceOrder.down')}
                        </button>
                      </div>
                      {refused === source.id && <p className="field-error" role="alert">{t('settings.sourceOrder.saveFailed')}</p>}
                    </>
                  )}
                  {/* In full and selectable: deep links carry the id. */}
                  <p className="source-name-detail">{`${source.displayName === '' ? source.id : source.displayName} - ${source.id}`}</p>
                </>
              )}
            </SettingRow>
          )
        })}
      </SettingRows>
      {priority.data === undefined && (
        <ErrorState error={priority.error} onRetry={() => {
          // The button goes once the order is there, and the focus with it.
          void priority.refetch().then(({ data }) => { if (data !== undefined) focusFirst() })
        }} />
      )}
      {priority.data?.configured === true && (
        <div className="form-actions">
          <button type="button" className="button" aria-disabled={setPriority.isPending || undefined}
            // The button goes once there is no order of one's own, so the focus goes to the first row.
            onClick={() => send([], RESET, t('settings.sourceOrder.resetAnnounced'), focusFirst)}>
            {t('settings.sourceOrder.reset')}
          </button>
        </div>
      )}
      {refused === RESET && <p className="field-error" role="alert">{t('settings.sourceOrder.saveFailed')}</p>}
    </div>
  )
}

/** In place of a source's id, for the button under the list. */
const RESET = ''

function moved(order: readonly string[], at: number, by: -1 | 1): string[] {
  const next = [...order]
  const [item] = next.splice(at, 1)
  next.splice(at + by, 0, item!)
  return next
}

/**
 * How many days it reported, and when last. The days are what tells two sources with the same name
 * apart: six phones of one household all reported yesterday, one of them for a year.
 *
 * `stale` is a verdict and `unjudged` the lack of one, which has two causes: too little history to
 * know how often it reports, or a source that only sent food and drinks, where somebody stopped
 * logging and nothing broke (query/sourceActivity.ts).
 */
function howItStands(source: NamedSourceWithActivity, t: Translate, language: string, today: string): string {
  if (source.lastReportedDate === null) return t('settings.sourceNames.neverReported')
  const days = t('settings.sourceNames.volume', { count: source.reportingDates })
  if (source.reportingNow) {
    const ago = Math.max(0, Math.round((Date.parse(today) - Date.parse(source.lastReportedDate)) / 86_400_000))
    const when = new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-ago, 'day')
    return `${days} · ${t('settings.sourceNames.last', { when })}`
  }
  const since = { date: formatLocalDate(source.lastReportedDate, language) }
  if (source.status === 'stale') return `${days} · ${t('settings.sourceNames.stopped', since)}`
  return `${days} · ${source.reportingDates >= MIN_REPORTING_DATES
    ? t('settings.sourceNames.notLogged', since)
    : t('settings.sourceNames.unjudged', since)}`
}

function SourceName({ source, name, today }: { source: NamedSourceWithActivity, name: string, today: string }) {
  const { t, i18n } = useTranslation()
  const rename = useRenameSource()
  const clear = useClearSourceName()
  const [draft, setDraft] = useState<string | null>(null)
  const alias = source.alias ?? ''
  const reset = (): void => { rename.reset(); clear.reset() }

  const save = (): void => {
    const next = (draft ?? '').trim()
    reset()
    // Unless more was typed meanwhile.
    const done = { onSuccess: () => setDraft((now) => (now === draft ? null : now)) }
    // An empty field is how a name is taken away again.
    if (next === '') clear.mutate({ sourceId: source.id }, done)
    else rename.mutate({ sourceId: source.id, alias: next }, done)
  }

  return (
    <RowForm changed={draft !== null && draft.trim() !== alias} saving={rename.isPending || clear.isPending}
      saved={rename.isSuccess || clear.isSuccess}
      // The server's own words for a name that is taken; it says nothing useful about the rest.
      refusal={rename.error?.kind === 'config' ? rename.error.message
        : rename.isError || clear.isError ? t('settings.sourceNames.saveFailed') : undefined}
      onSave={save} onCancel={() => { setDraft(null); reset() }}>
      <label className="field">
        <span className="label">{t('settings.sourceNames.name')}</span>
        {/* The placeholder is what it is called without a name of one's own. */}
        <input type="text" className="input" value={draft ?? alias} maxLength={MAX_ALIAS_LENGTH}
          aria-label={t('settings.sourceNames.nameLabel', { source: name })}
          placeholder={sourceLabel({ ...source, alias: null }, t, i18n.language, today)}
          onChange={(event) => setDraft(event.currentTarget.value)} />
      </label>
    </RowForm>
  )
}

/** Saves at once, apart from the name above it. */
function PanelChoice({ source, name, today }: { source: NamedSourceWithActivity, name: string, today: string }) {
  const { t } = useTranslation()
  const setChoice = useSetPanelChoice()
  const box = useRef<HTMLInputElement>(null)
  // Without a choice the panel follows its own rule, the same function, so the two cannot disagree.
  const shown = source.panelChoice ?? shownByDefault(source.lastReportedDate, today)
  const choose = (visible: boolean | null): void => {
    // A second press would race the first. Not `disabled`, which would take the focus away.
    if (setChoice.isPending) return
    setChoice.mutate({ sourceId: source.id, visible }, {
      // The way back is gone once it was taken, and the focus with it.
      onSuccess: () => { if (visible === null) box.current?.focus() },
    })
  }
  return (
    <>
      <div className="source-panel">
        <label className="source-panel-toggle">
          <input type="checkbox" ref={box} checked={shown} aria-disabled={setChoice.isPending || undefined}
            aria-label={t('settings.sourceNames.showInPanelLabel', { source: name })}
            onChange={(event) => choose(event.currentTarget.checked)} />
          {t('settings.sourceNames.showInPanel')}
        </label>
        {source.panelChoice !== null && (
          <button type="button" className="source-panel-default" aria-disabled={setChoice.isPending || undefined}
            aria-label={t('settings.sourceNames.panelDefaultLabel', { source: name })} onClick={() => choose(null)}>
            {t('settings.sourceNames.panelDefault')}
          </button>
        )}
      </div>
      {setChoice.isError && <p className="field-error" role="alert">{t('settings.sourceNames.saveFailed')}</p>}
    </>
  )
}
