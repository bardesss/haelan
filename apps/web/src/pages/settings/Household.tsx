import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { RowActions, RowForm, SettingRow, SettingRows, failedRead } from '../../components/SettingRow.js'
import type { RowAction } from '../../components/SettingRow.js'
import {
  useDisableMember, useEnableMember, useInviteAgain, useInviteMember, useMembers, useRemovePerson, useRevokeInvite,
} from '../../data/useMembers.js'
import type { InviteResult, MemberRow } from '../../data/useMembers.js'
import { useResetMemberPassword } from '../../data/useProfile.js'
import { formatSince } from '../../format.js'
import type { Translate } from '../../format.js'
import { CopyField } from '../../setup/CopyField.js'
import { shortDay, startOfLine } from './settingText.js'

/** An invite just made, and whose it is. */
type Made = InviteResult & { name: string }

/**
 * Everybody on this server, the reader's own row first: how each of them stands, and what an admin
 * can do about it. For an admin only; the server refuses these reads and writes to anyone else.
 */
export function Household() {
  const session = useSession()
  const query = useMembers()
  const under = useRef<HTMLDivElement>(null)
  const [removed, setRemoved] = useState<string | null>(null)
  const [made, setMade] = useState<Made | null>(null)

  const members = query.data?.items ?? []
  const isGone = removed !== null && !members.some((member) => member.personId === removed)
  // The row of somebody removed is gone and the focus with it, so it moves on, unless the reader
  // already did.
  useEffect(() => {
    if (!isGone) return
    setRemoved(null)
    const at = document.activeElement
    if (at === null || at === document.body) under.current?.querySelector<HTMLElement>('input, button')?.focus()
  }, [isGone])

  const failed = failedRead(query)
  if (failed !== undefined) return <ErrorState onRetry={failed.retry} error={failed.error} />
  if (query.data === undefined) return <Loading />

  const self = session.data?.personId
  const ordered = [...members.filter((member) => member.personId === self), ...members.filter((member) => member.personId !== self)]
  return (
    <>
      <SettingRows>
        {ordered.map((member) => (
          <PersonRow key={member.personId} member={member} isSelf={member.personId === self}
            onInvited={(invite) => setMade({ ...invite, name: member.displayName })}
            // Their link may still be in view, and no longer works.
            onWithdrawn={() => setMade((now) => now?.personId === member.personId ? null : now)}
            onRemoved={() => setRemoved(member.personId)} />
        ))}
      </SettingRows>
      <Invite alone={ordered.every((member) => member.personId === self)} made={made} setMade={setMade} under={under} />
    </>
  )
}

/** How a person stands, in one line. Only failing kinds are a problem: the rest can be a choice. */
export function memberLine(member: MemberRow, t: Translate, language: string, nowMs: number, timezone?: string): { text: string, problem: boolean } {
  const plain = (text: string) => ({ text, problem: false })
  if (member.state === 'expired') return plain(t('settings.household.expired'))
  if (member.state === 'disabled') return plain(t('settings.household.suspended'))
  if (member.state === 'invited') {
    return plain(member.inviteExpiresAtMs == null
      ? t('settings.household.invited')
      : t('settings.household.invitedUntil', { date: shortDay(member.inviteExpiresAtMs, timezone, language, nowMs) }))
  }
  const sync = member.sync
  if (sync === null || sync.due === 0) {
    return plain(member.lastLoginAtMs === null
      ? t('settings.members.lastLoginNever')
      : t('settings.members.lastLogin', { when: formatSince(member.lastLoginAtMs, nowMs, language) }))
  }
  const when = sync.oldestSuccessAtMs === null ? null : formatSince(sync.oldestSuccessAtMs, nowMs, language)
  if (sync.failing > 0) {
    const counts = { count: sync.failing, total: sync.due }
    return {
      text: when === null ? t('settings.household.failing', counts) : t('settings.household.failingSince', { ...counts, when }),
      problem: true,
    }
  }
  if (sync.neverSucceeded >= sync.due) return plain(t('settings.household.nothingYet'))
  if (when === null) return plain(t('settings.household.neverSynced', { count: sync.neverSucceeded, total: sync.due }))
  return plain(startOfLine(t('settings.household.synced', { when }), language))
}

/** What the list has to know of something done in a row. */
interface PersonDone {
  onInvited: (invite: InviteResult) => void
  onWithdrawn: () => void
  onRemoved: () => void
}

function PersonRow({ member, isSelf, ...done }: { member: MemberRow, isSelf: boolean } & PersonDone) {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const line = memberLine(member, t, i18n.language, Date.now(), session.data?.effectiveTimezone)
  return (
    <SettingRow
      name={member.displayName}
      badge={member.isAdmin ? t(isSelf ? 'settings.household.selfAdmin' : 'settings.household.admin') : undefined}
      lead={<span className="avatar">{member.displayName.slice(0, 1)}</span>}
      value={line.text} tone={line.problem ? 'problem' : undefined} forget>
      {isSelf ? undefined : () => <PersonActions member={member} {...done} />}
    </SettingRow>
  )
}

function PersonActions({ member, onInvited, onWithdrawn, onRemoved }: { member: MemberRow } & PersonDone) {
  const { t, i18n } = useTranslation()
  const disable = useDisableMember()
  const enable = useEnableMember()
  const revoke = useRevokeInvite()
  const again = useInviteAgain()
  const remove = useRemovePerson()
  const [resetting, setResetting] = useState(false)
  const { personId, accountId, inviteId, displayName: name } = member

  // Two people's rows can be open at once, with the same buttons in them.
  const named = (label: string) => ({ label, fullLabel: `${label}: ${name}` })
  const reset: RowAction = { ...named(t('settings.members.reset')), run: () => setResetting(true) }
  const inviteAgain: RowAction = {
    ...named(t('settings.household.again')), run: () => again.mutateAsync({ personId }).then(onInvited),
  }
  const actions: RowAction[] = []
  if (member.state === 'expired') {
    actions.push(inviteAgain, {
      ...named(t('settings.household.remove')),
      run: () => remove.mutateAsync({ personId }).then(onRemoved),
      ask: {
        title: t('settings.household.removeTitle', { name }),
        detail: t('settings.household.removeDetail', { name }),
        confirm: t('settings.household.removeConfirm', { name }),
      },
    })
  }
  if (member.state === 'invited' && inviteId !== null) {
    actions.push({
      ...inviteAgain,
      // For a link that got lost. Whoever still has it cannot use it any more.
      ask: {
        title: t('settings.household.againTitle', { name }),
        detail: t('settings.household.againDetail'),
        confirm: t('settings.household.again'),
      },
    }, {
      ...named(t('settings.household.withdraw')),
      run: () => revoke.mutateAsync({ inviteId }).then(onWithdrawn),
      ask: {
        title: t('settings.household.withdrawTitle', { name }),
        detail: t('settings.household.withdrawDetail'),
        confirm: t('settings.household.withdraw'),
      },
    })
  }
  if (member.state === 'active' && accountId !== null) {
    actions.push(reset, {
      ...named(t('settings.members.suspend')),
      run: () => disable.mutateAsync({ accountId }),
      ask: {
        title: t('settings.household.suspendTitle', { name }),
        detail: t('settings.household.suspendDetail', { name }),
        confirm: t('settings.household.suspendConfirm', { name }),
      },
    })
  }
  if (member.state === 'disabled' && accountId !== null) {
    actions.push({ ...named(t('settings.members.restore')), run: () => enable.mutateAsync({ accountId }) }, reset)
  }

  return (
    <>
      {accountId !== null && (
        <p className="field-hint">
          {member.lastLoginAtMs === null
            ? t('settings.household.signedInNever', { username: member.username })
            : t('settings.household.signedIn', {
              username: member.username, when: formatSince(member.lastLoginAtMs, Date.now(), i18n.language),
            })}
        </p>
      )}
      {/* Only for somebody with an account: an invited person has no password to set. */}
      {resetting && accountId !== null
        ? <ResetPassword accountId={accountId} name={name} />
        : <RowActions actions={actions} />}
    </>
  )
}

function ResetPassword({ accountId, name }: { accountId: string, name: string }) {
  const { t } = useTranslation()
  const reset = useResetMemberPassword()
  const [password, setPassword] = useState('')
  return (
    <RowForm changed={password !== ''} saving={reset.isPending} saved={reset.isSuccess}
      saveLabel={t('settings.members.resetSubmit')} savedText={t('settings.members.resetDone', { name })}
      refusal={reset.error?.message}
      onSave={() => reset.mutate({ accountId, password }, { onSuccess: () => setPassword((now) => now === password ? '' : now) })}
      onCancel={() => setPassword('')}>
      <label className="field">
        <span className="label">{t('settings.members.resetLabel', { name })}</span>
        <input className="input" type="password" autoFocus autoComplete="new-password" value={password}
          onChange={(event) => setPassword(event.currentTarget.value)} />
        <span className="field-hint">{t('settings.members.resetHint')}</span>
      </label>
    </RowForm>
  )
}

/** The button under the list, then the form, then the link. The link is readable this one time: the
 *  server keeps only a hash of it, so it stays until the reader says it is copied. */
function Invite({ alone, made, setMade, under }: {
  alone: boolean
  made: Made | null
  setMade: (made: Made | null) => void
  under: RefObject<HTMLDivElement | null>
}) {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const invite = useInviteMember()
  const [asking, setAsking] = useState(false)
  const [name, setName] = useState('')
  const back = useRef(false)

  useEffect(() => { if (made !== null) under.current?.querySelector('button')?.focus() }, [made, under])
  useEffect(() => {
    if (asking || made !== null || !back.current) return
    back.current = false
    under.current?.querySelector('button')?.focus()
  }, [asking, made, under])

  if (made !== null) {
    return (
      <div className="setting-under" ref={under}>
        {/* Keyed, or a second link would still say that the first was copied. */}
        <CopyField key={made.token} label={t('settings.members.linkTitle', { name: made.name })} value={`${window.location.origin}/invite/${made.token}`} />
        <p className="field-hint">{t('settings.members.linkOnce')}</p>
        <p className="field-hint">
          {t('settings.members.expiresOn', {
            date: new Date(made.expiresAtMs).toLocaleString(i18n.language, {
              dateStyle: 'medium', timeStyle: 'short', timeZone: session.data?.effectiveTimezone,
            }),
          })}
        </p>
        <div className="form-actions">
          <button type="button" className="button" onClick={() => { back.current = true; setMade(null) }}>
            {t('settings.household.copied')}
          </button>
        </div>
      </div>
    )
  }
  if (asking) {
    return (
      <div className="setting-under" ref={under}>
        <RowForm changed={name.trim() !== ''} saving={invite.isPending} saved={false}
          saveLabel={t('settings.members.create')}
          refusal={invite.error?.message}
          onSave={() => invite.mutate({ displayName: name }, {
            onSuccess: (result) => { setMade({ ...result, name: name.trim() }); setAsking(false); setName('') },
          })}
          onCancel={() => { back.current = true; setAsking(false); setName(''); invite.reset() }}>
          <label className="field">
            <span className="label">{t('settings.members.displayName')}</span>
            <input className="input" autoFocus value={name} onChange={(event) => setName(event.currentTarget.value)} />
            <span className="field-hint">{t('settings.members.timezoneInherited')}</span>
          </label>
        </RowForm>
      </div>
    )
  }
  return (
    <div className="setting-under" ref={under}>
      {alone && <p className="field-hint">{t('settings.household.alone')}</p>}
      <button type="button" className="button" onClick={() => setAsking(true)}>{t('settings.members.invite')}</button>
    </div>
  )
}
