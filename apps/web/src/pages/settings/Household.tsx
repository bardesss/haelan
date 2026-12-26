import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { RowActions, RowForm, SettingRow, SettingRows, failedRead } from '../../components/SettingRow.js'
import type { RowAction } from '../../components/SettingRow.js'
import {
  useDisableMember, useEnableMember, useInviteMember, useMembers, useRevokeInvite,
} from '../../data/useMembers.js'
import type { InviteResult, MemberRow } from '../../data/useMembers.js'
import { useResetMemberPassword } from '../../data/useProfile.js'
import { formatSince } from '../../format.js'
import type { Translate } from '../../format.js'
import { CopyField } from '../../setup/CopyField.js'
import { shortDay, startOfLine } from './settingText.js'

/**
 * Everybody on this server, the reader's own row first: how each of them stands, and what an admin
 * can do about it. For an admin only; the server refuses these reads and writes to anyone else.
 */
export function Household() {
  const session = useSession()
  const query = useMembers()
  const inviteButton = useRef<HTMLButtonElement>(null)
  const [withdrawn, setWithdrawn] = useState<string | null>(null)

  const members = query.data?.items ?? []
  const isGone = members.some((member) => member.personId === withdrawn && member.state === 'expired')
  // A withdrawn invite stays in the list as a row without a button, so the focus moves on.
  useEffect(() => {
    if (!isGone) return
    setWithdrawn(null)
    inviteButton.current?.focus()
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
            onWithdrawn={() => setWithdrawn(member.personId)} />
        ))}
      </SettingRows>
      <Invite alone={ordered.every((member) => member.personId === self)} button={inviteButton} />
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

function PersonRow({ member, isSelf, onWithdrawn }: { member: MemberRow, isSelf: boolean, onWithdrawn: () => void }) {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const line = memberLine(member, t, i18n.language, Date.now(), session.data?.effectiveTimezone)
  const opens = !isSelf && member.state !== 'expired'
  return (
    <SettingRow
      name={member.displayName}
      badge={member.isAdmin ? t(isSelf ? 'settings.household.selfAdmin' : 'settings.household.admin') : undefined}
      lead={<span className="avatar">{member.displayName.slice(0, 1)}</span>}
      value={line.text} tone={line.problem ? 'problem' : undefined} forget>
      {opens ? () => <PersonActions member={member} onWithdrawn={onWithdrawn} /> : undefined}
    </SettingRow>
  )
}

function PersonActions({ member, onWithdrawn }: { member: MemberRow, onWithdrawn: () => void }) {
  const { t, i18n } = useTranslation()
  const disable = useDisableMember()
  const enable = useEnableMember()
  const revoke = useRevokeInvite()
  const [resetting, setResetting] = useState(false)
  const { accountId, inviteId, displayName: name } = member

  const reset: RowAction = {
    label: t('settings.members.reset'), run: () => setResetting(true),
  }
  const actions: RowAction[] = []
  if (member.state === 'invited' && inviteId !== null) {
    actions.push({
      label: t('settings.household.withdraw'),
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
      label: t('settings.members.suspend'),
      run: () => disable.mutateAsync({ accountId }),
      ask: {
        title: t('settings.household.suspendTitle', { name }),
        detail: t('settings.household.suspendDetail', { name }),
        confirm: t('settings.household.suspendConfirm', { name }),
      },
    })
  }
  if (member.state === 'disabled' && accountId !== null) {
    actions.push({ label: t('settings.members.restore'), run: () => enable.mutateAsync({ accountId }) }, reset)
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
      onSave={() => reset.mutate({ accountId, password }, { onSuccess: () => setPassword('') })}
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
function Invite({ alone, button }: { alone: boolean, button: RefObject<HTMLButtonElement | null> }) {
  const { t, i18n } = useTranslation()
  const invite = useInviteMember()
  const [asking, setAsking] = useState(false)
  const [name, setName] = useState('')
  const [made, setMade] = useState<InviteResult | null>(null)
  const link = useRef<HTMLDivElement>(null)
  const back = useRef(false)

  useEffect(() => { if (made !== null) link.current?.querySelector('button')?.focus() }, [made])
  useEffect(() => {
    if (asking || made !== null || !back.current) return
    back.current = false
    button.current?.focus()
  }, [asking, made, button])

  if (made !== null) {
    return (
      <div className="setting-under" ref={link}>
        <CopyField label={t('settings.members.linkTitle')} value={`${window.location.origin}/invite/${made.token}`} />
        <p className="field-hint">{t('settings.members.linkOnce')}</p>
        <p className="field-hint">
          {t('settings.members.expiresOn', {
            date: new Date(made.expiresAtMs).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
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
      <div className="setting-under">
        <RowForm changed={name.trim() !== ''} saving={invite.isPending} saved={false}
          saveLabel={t('settings.members.create')}
          refusal={invite.error?.message}
          onSave={() => invite.mutate({ displayName: name }, {
            onSuccess: (result) => { setMade(result); setAsking(false); setName('') },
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
    <div className="setting-under">
      {alone && <p className="field-hint">{t('settings.household.alone')}</p>}
      <button type="button" className="button" ref={button} onClick={() => setAsking(true)}>{t('settings.members.invite')}</button>
    </div>
  )
}
