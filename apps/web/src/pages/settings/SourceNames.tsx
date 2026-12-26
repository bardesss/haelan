import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { useRefusal } from '../../refusal.js'
import { EmptyState } from '../../components/EmptyState.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { RowForm, SettingRow, SettingRows } from '../../components/SettingRow.js'
import {
  sourceActivityKey, sourceLabel, useClearSourceName, useRegroupSource, useRenameSource, useSourcesWithActivity,
} from '../../data/useSourceNames.js'
import type { Regroup, SourceGroupWithActivity } from '../../data/useSourceNames.js'
import { useSetSourcePriority, useSourcePriority } from '../../data/useSourcePriority.js'
import { useSetPanelChoice } from '../../data/useStatusPanel.js'
import { localToday } from '../../controls/range.js'
import { shownByDefault } from '@haelan/core/status-panel'
import { SourceDetail, SourceMembers, howItStands } from './SourceMembers.js'
import { arrange, orderAfterMove } from './sourceOrder.js'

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
 * Every device and app once, in the order that wins when two of them report the same thing. A row
 * opens to its name, its place in the status panel, its place in the order and the sources in it.
 *
 * The server says which sources are one device or app (core's api/sourceGroups.ts). What is said
 * here holds for all of them. The order itself stays a list of sources: a group stands at its
 * highest one, and only a move writes them together.
 *
 * One that stopped keeps its place: its old days still count, and leaving it out of the order would
 * put it below everything else on every day it shares.
 */
export function SourceNames() {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const queryClient = useQueryClient()
  const { sources, groups, isPending, isError, error } = useSourcesWithActivity()
  const priority = useSourcePriority()
  const setPriority = useSetSourcePriority()
  const regrouping = useRegroupSource()
  // Said rather than shown: a row changing places tells a screen reader nothing by itself.
  const [announcement, setAnnouncement] = useState('')
  // Whose move, or which source's way out, back or in, was refused, so the reason stands beside the button that was pressed.
  const [refused, setRefused] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // The row to go to once the groups say the source left `among`, or has company: its button is gone by then.
  const [arriving, setArriving] = useState<{ sourceId: string, among: string | null } | null>(null)
  const byId = new Map(sources.map((source) => [source.id, source]))
  // The whole order as the server gave it, also what a move sends: a source left out of it would
  // lose to every other one, and the server refuses a list that is not complete.
  const order = priority.data?.order.map((entry) => entry.sourceId) ?? []
  const { placed, unplaced, spread } = arrange(groups, order)
  const rows = [...placed, ...unplaced]
  useEffect(() => {
    if (arriving === null) return
    const at = rows.findIndex((group) => (arriving.among === null
      ? group.sourceIds.includes(arriving.sourceId) && group.sourceIds.length > 1
      : group.sourceIds.includes(arriving.among) && !group.sourceIds.includes(arriving.sourceId)))
    // Once: the lists were read again before this was set, and a later read must not move the focus.
    // The pressed button has gone by now, so a focus that is somewhere is where somebody put it.
    if (at !== -1 && (document.activeElement === null || document.activeElement === document.body)) {
      list.current?.querySelectorAll<HTMLButtonElement>('.setting-row-head')[at]?.focus()
    }
    setArriving(null)
  })

  // Once listed the rows stay, also while an order that failed is asked for again: they may hold a
  // name somebody is typing. And one failure is enough to show them without waiting for the retries.
  const [listed, setListed] = useState(false)
  const waiting = isPending || (!listed && priority.isPending && priority.failureCount === 0)
  if (!waiting && !listed) setListed(true)

  if (waiting) return <Loading />
  if (groups.length === 0) {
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
  const send = (sourceIds: string[], pressed: string, said: string, done?: () => void): void => {
    if (setPriority.isPending) return
    setRefused(null)
    setPriority.mutate(sourceIds, {
      onSuccess: () => { setAnnouncement(said); done?.() },
      onError: () => { setAnnouncement(''); setRefused(pressed) },
    })
  }
  const focusFirst = (): void => { list.current?.querySelector('button')?.focus() }
  const move = (key: string, name: string, at: number, by: -1 | 1): void => {
    send(orderAfterMove(placed, order, at, by), key, t('settings.sourceOrder.moved', { name, position: at + by + 1, total: placed.length }))
  }
  const regroup = (change: Regroup, among: string | null, said: string, done?: () => void): void => {
    if (regrouping.isPending) return
    setRefused(null)
    regrouping.mutate(change, {
      onSuccess: () => { setAnnouncement(said); setArriving({ sourceId: change.sourceId, among }); done?.() },
      onError: () => { setAnnouncement(''); setRefused(change.how === 'join' ? joining(change.sourceId) : change.sourceId) },
    })
  }

  return (
    <div className="sources" ref={list}>
      {priority.data !== undefined && <p className="field-hint">{t('settings.sourceOrder.intro')}</p>}
      {spread && <p className="field-hint">{t('settings.sourceOrder.spread')}</p>}
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <SettingRows>
        {rows.map((group, index) => {
          const name = sourceLabel(group, t, i18n.language, today)
          const members = group.ownIds.flatMap((id) => byId.get(id) ?? [])
          const count = group.sourceIds.length
          const at = index < placed.length ? index : null
          const stands = howItStands(group, t, i18n.language, today)
          return (
            <SettingRow key={group.key} level={2} name={name} muted={!group.reportingNow} lead={at === null ? undefined : at + 1}
              value={count > 1 ? `${t('settings.sourceNames.count', { count })} · ${stands}` : stands}>
              {() => (
                <>
                  <GroupLabel group={group} name={name} today={today} />
                  <PanelChoice group={group} name={name} today={today} />
                  {at !== null && (
                    <>
                      {/* aria-disabled, not disabled: the pressed button keeps the focus while the
                          move is saved, and also once the row has reached the top or the bottom. */}
                      <div className="form-actions">
                        <button type="button" className="button" aria-disabled={at === 0 || setPriority.isPending || undefined}
                          aria-label={t('settings.sourceOrder.moveUp', { name })}
                          onClick={() => { if (at > 0) move(group.key, name, at, -1) }}>
                          {t('settings.sourceOrder.up')}
                        </button>
                        <button type="button" className="button" aria-disabled={at === placed.length - 1 || setPriority.isPending || undefined}
                          aria-label={t('settings.sourceOrder.moveDown', { name })}
                          onClick={() => { if (at < placed.length - 1) move(group.key, name, at, 1) }}>
                          {t('settings.sourceOrder.down')}
                        </button>
                      </div>
                      {refused === group.key && <p className="field-error" role="alert">{t('settings.sourceOrder.saveFailed')}</p>}
                    </>
                  )}
                  <JoinRow name={name} busy={regrouping.isPending} refused={refused === joining(group.sourceIds[0]!)}
                    others={rows.filter((other) => other !== group).map((other) => (
                      { sourceId: other.sourceIds[0]!, name: sourceLabel(other, t, i18n.language, today) }))}
                    onJoin={(other, done) => regroup({ how: 'join', sourceId: group.sourceIds[0]!, with: other.sourceId }, null,
                      t('settings.sourceNames.wasJoined', { source: other.name, name }), done)} />
                  {count > 1 ? (
                    <SourceMembers alias={group.alias} members={members} joined={group.joined} today={today} busy={regrouping.isPending} refused={refused}
                      onLetGo={(sourceId, sourceName, how) => regroup({ how, sourceId },
                        group.ownIds.find((id) => id !== sourceId)!, t('settings.sourceNames.tookOut', { source: sourceName }))} />
                  ) : members.map((source) => (
                    <div key={source.id}>
                      {group.returnsTo !== null && (
                        <PutBack to={sourceLabel(group.returnsTo, t, i18n.language, today)} busy={regrouping.isPending}
                          refused={refused === source.id} onPutBack={(home) => regroup({ how: 'putBack', sourceId: source.id }, null,
                            t('settings.sourceNames.wasPutBack', { source: name, name: home }))} />
                      )}
                      <SourceDetail source={source} />
                    </div>
                  ))}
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
/** In place of a source's id, for the form that joins a row to this source's. */
const joining = (sourceId: string): string => `join ${sourceId}`

/** Makes another row part of this one, for a device that reports under two names nobody could match. */
function JoinRow({ name, others, busy, refused, onJoin }: {
  name: string
  others: readonly { sourceId: string, name: string }[]
  busy: boolean
  refused: boolean
  onJoin: (other: { sourceId: string, name: string }, done: () => void) => void
}) {
  const { t } = useTranslation()
  const ids = useId()
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const cancelled = useRef(false)
  useEffect(() => {
    if (!open && cancelled.current) button.current?.focus()
    cancelled.current = false
  }, [open])
  if (others.length === 0) return null
  if (!open) {
    return (
      <div className="form-actions">
        <button type="button" className="button" ref={button} aria-label={t('settings.sourceNames.joinWithLabel', { name })}
          onClick={() => { setPicked(''); setOpen(true) }}>
          {t('settings.sourceNames.joinWith')}
        </button>
      </div>
    )
  }
  const other = others.find((one) => one.sourceId === picked)
  return (
    <form className="source-join" onSubmit={(event) => {
      event.preventDefault()
      if (other !== undefined && !busy) onJoin(other, () => setOpen(false))
    }}>
      <label className="label" htmlFor={`${ids}row`}>{t('settings.sourceNames.join')}</label>
      <p className="field-hint" id={`${ids}hint`}>{t('settings.sourceNames.joinHint')}</p>
      <select className="input" id={`${ids}row`} aria-describedby={`${ids}hint`} autoFocus value={other === undefined ? '' : picked}
        onChange={(event) => setPicked(event.currentTarget.value)}>
        <option value="">{t('settings.sourceNames.joinPick')}</option>
        {others.map((one) => <option key={one.sourceId} value={one.sourceId}>{one.name}</option>)}
      </select>
      {refused && !busy && <p className="field-error" role="alert">{t('settings.sourceNames.saveFailed')}</p>}
      <div className="form-actions">
        <button type="submit" className="button button-primary" aria-disabled={other === undefined || busy || undefined}>
          {t('settings.sourceNames.join')}
        </button>
        <button type="button" className="button" onClick={() => { cancelled.current = true; setOpen(false) }}>
          {t('settings.row.cancel')}
        </button>
      </div>
    </form>
  )
}

/** The way back for a source that was taken out of its group. */
function PutBack({ to, busy, refused, onPutBack }: { to: string, busy: boolean, refused: boolean, onPutBack: (to: string) => void }) {
  const { t } = useTranslation()
  return (
    <>
      <div className="form-actions">
        <button type="button" className="button" aria-disabled={busy || undefined} onClick={() => onPutBack(to)}>
          {t('settings.sourceNames.putBack', { name: to })}
        </button>
      </div>
      {refused && <p className="field-error" role="alert">{t('settings.sourceNames.saveFailed')}</p>}
    </>
  )
}

/** The name is that of the device or app, so any of its sources can stand for it. */
function GroupLabel({ group, name, today }: { group: SourceGroupWithActivity, name: string, today: string }) {
  const { t, i18n } = useTranslation()
  const say = useRefusal()
  const rename = useRenameSource()
  const clear = useClearSourceName()
  const [draft, setDraft] = useState<string | null>(null)
  const alias = group.alias ?? ''
  const sourceId = group.sourceIds[0]!
  const reset = (): void => { rename.reset(); clear.reset() }

  const save = (): void => {
    const next = (draft ?? '').trim()
    reset()
    // Unless more was typed meanwhile.
    const done = { onSuccess: () => setDraft((now) => (now === draft ? null : now)) }
    // An empty field is how a name is taken away again.
    if (next === '') clear.mutate({ sourceId }, done)
    else rename.mutate({ sourceId, alias: next }, done)
  }

  return (
    <RowForm changed={draft !== null && draft.trim() !== alias} saving={rename.isPending || clear.isPending}
      saved={rename.isSuccess || clear.isSuccess}
      // Only a refused name is worth more than "try again".
      refusal={rename.error?.kind === 'config' ? say(rename.error)
        : rename.isError || clear.isError ? t('settings.sourceNames.saveFailed') : undefined}
      onSave={save} onCancel={() => { setDraft(null); reset() }}>
      <label className="field">
        <span className="label">{t('settings.sourceNames.name')}</span>
        {/* The placeholder is what it is called without a name of one's own. */}
        <input type="text" className="input" value={draft ?? alias} maxLength={MAX_ALIAS_LENGTH}
          aria-label={t('settings.sourceNames.nameLabel', { source: name })}
          placeholder={sourceLabel({ ...group, alias: null }, t, i18n.language, today)}
          onChange={(event) => setDraft(event.currentTarget.value)} />
      </label>
    </RowForm>
  )
}

/** Saves at once, apart from the name above it. */
function PanelChoice({ group, name, today }: { group: SourceGroupWithActivity, name: string, today: string }) {
  const { t } = useTranslation()
  const setChoice = useSetPanelChoice()
  const box = useRef<HTMLInputElement>(null)
  // Without a choice the panel follows its own rule, the same function, so the two cannot disagree.
  const shown = group.panelChoice ?? shownByDefault(group.lastReportedDate, today)
  const choose = (visible: boolean | null): void => {
    // A second press would race the first. Not `disabled`, which would take the focus away.
    if (setChoice.isPending) return
    setChoice.mutate({ sourceId: group.sourceIds[0]!, visible }, {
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
        {group.panelChoice !== null && (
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
