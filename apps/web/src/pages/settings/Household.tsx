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

/** An invite just made, whose it is, and the row it was asked for in. */
type Made = InviteResult & { name: string, from: Element | null }

/**
 * Everybody on this server, the reader's own row first: how each of them stands, and what an admin
 * can do about it. For an admin only; the server refuses these reads and writes to anyone else.
 */
export function Household() {
  const session = useSession()
  const query = useMembers()
  const under = useRef<HTMLDivElement>(null)
  const [removed, setRemoved] = useState<string | null>(null)
  // One for each person: a link nobody copied yet is not lost by inviting somebody else.
  const [made, setMade] = useState<readonly Made[]>([])
  const forget = (personId: string) => setMade((now) => now.filter((one) => one.personId !== personId))
  const add = (one: Made) => setMade((now) => [...now.filter((other) => other.personId !== one.personId), one])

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
            onInvited={(invite, from) => add({ ...invite, name: member.displayName, from })}
            // Their link may still be in view, and no longer works.
            onWithdrawn={() => forget(member.personId)}
            onRemoved={() => { forget(member.personId); setRemoved(member.personId) }} />
        ))}
      </SettingRows>
      <Invite alone={ordered.every((member) => member.personId === self)} made={made} add={add} forget={forget} under={under} />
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
  onInvited: (invite: InviteResult, from: Element | null) => void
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
  const place = useRef<HTMLDivElement>(null)
  const { personId, accountId, inviteId, displayName: name } = member

  // Two people's rows can be open at once, with the same buttons in them.
  const named = (label: string) => ({ label, fullLabel: `${label}: ${name}` })
  const reset: RowAction = { ...named(t('settings.members.reset')), run: () => setResetting(true) }
  const inviteAgain: RowAction = {
    ...named(t('settings.household.again')),
    run: () => {
      const from = place.current?.closest('.setting-row') ?? null
      return again.mutateAsync({ personId }).then((invite) => onInvited(invite, from))
    },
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
        // Keyed: a question belongs to how the person stood when it was asked.
        : <div ref={place}><RowActions key={member.state} actions={actions} /></div>}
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
 *  server keeps only a hash of it, so it stays until the reader says it is copied. One asked for in a
 *  row can come while the form is open, and then stands above it. */
function Invite({ alone, made, add, forget, under }: {
  alone: boolean
  made: readonly Made[]
  add: (made: Made) => void
  forget: (personId: string) => void
  under: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const invite = useInviteMember()
  const [asking, setAsking] = useState(false)
  const [name, setName] = useState('')
  const back = useRef(false)
  const newest = made.at(-1)
  const seen = useRef(new Set<string>())

  // On the link that was just made, unless the reader meanwhile went on somewhere else. Not again
  // when a later one goes and leaves this one last.
  useEffect(() => {
    if (newest === undefined || seen.current.has(newest.token)) return
    seen.current.add(newest.token)
    const at = document.activeElement
    if (at !== null && at !== document.body && at.closest('[data-made]') === null && newest.from?.contains(at) !== true) return
    under.current?.querySelector<HTMLElement>(`[data-made="${newest.token}"] button`)?.focus()
  }, [newest, under])
  useEffect(() => {
    if (asking || !back.current) return
    back.current = false
    under.current?.querySelector('button')?.focus()
  }, [asking, made, under])

  return (
    <div ref={under}>
      {made.map((one) => (
        <MadeLink key={one.token} made={one} onCopied={() => { back.current = true; forget(one.personId) }} />
      ))}
      {asking ? <div className="setting-under">
        <RowForm changed={name.trim() !== ''} saving={invite.isPending} saved={false}
          saveLabel={t('settings.members.create')}
          refusal={invite.error?.message}
          onSave={() => invite.mutate({ displayName: name }, {
            onSuccess: (result) => { add({ ...result, name: name.trim(), from: null }); setAsking(false); setName('') },
          })}
          onCancel={() => { back.current = true; setAsking(false); setName(''); invite.reset() }}>
          <label className="field">
            <span className="label">{t('settings.members.displayName')}</span>
            <input className="input" autoFocus value={name} onChange={(event) => setName(event.currentTarget.value)} />
            <span className="field-hint">{t('settings.members.timezoneInherited')}</span>
          </label>
        </RowForm>
      </div> : made.length === 0 && <div className="setting-under">
        {alone && <p className="field-hint">{t('settings.household.alone')}</p>}
        <button type="button" className="button" onClick={() => setAsking(true)}>{t('settings.members.invite')}</button>
      </div>}
    </div>
  )
}

function MadeLink({ made, onCopied }: { made: Made, onCopied: () => void }) {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const copied = t('settings.household.copied')
  const label = t('settings.members.linkTitle', { name: made.name })
  return (
    <div className="setting-under" data-made={made.token} role="group" aria-label={label}>
      <CopyField label={label} value={`${window.location.origin}/invite/${made.token}`} />
      <p className="field-hint">{t('settings.members.linkOnce')}</p>
      <p className="field-hint">
        {t('settings.members.expiresOn', {
          date: new Date(made.expiresAtMs).toLocaleString(i18n.language, {
            dateStyle: 'medium', timeStyle: 'short', timeZone: session.data?.effectiveTimezone,
          }),
        })}
      </p>
      <div className="form-actions">
        <button type="button" className="button" aria-label={`${copied}: ${made.name}`} onClick={onCopied}>{copied}</button>
      </div>
    </div>
  )
}
