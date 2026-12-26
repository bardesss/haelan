import { useState } from 'react'
import type { ReactNode } from 'react'
import { FIRST_ENTRY_DAY } from '@haelan/core/event-kinds'
import { SLEEP_TARGET_MINUTES_RANGE } from '@haelan/core/metrics'
import { useSession } from '../../auth/session.js'
import type { Session } from '../../auth/session.js'
import { RowForm, SettingRow, SettingRows } from '../../components/SettingRow.js'
import { useChangePassword, useSaveProfile } from '../../data/useProfile.js'
import type { ProfileEdit } from '../../data/useProfile.js'
import { formatDuration, formatLocalDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { startOfLine } from './settingText.js'

/** What is the reader's own: nothing here can touch somebody else, so everyone has all of it. */
export function You() {
  const session = useSession()
  const stored = session.data!
  return (
    <SettingRows>
      <ProfileRow stored={stored} />
      <PasswordRow />
      <BirthdayRow stored={stored} />
      <TimezoneRow stored={stored} />
      <SleepRow stored={stored} />
      <LogRow stored={stored} />
    </SettingRows>
  )
}

/**
 * The part of the profile one row edits. Only fields that differ from what is stored are sent, so a
 * row never writes back another one's older answer, and a zone typed back to what it was does not
 * cost a rebuild.
 */
function useProfileRow<K extends keyof ProfileEdit>(stored: Session, onSaved?: (rebuildPending: boolean) => void) {
  const { t } = useTranslation()
  type Fields = Partial<Pick<Session, K>>
  const [draft, setDraft] = useState<Fields>({})
  // Not at the save itself: Cancel forgets that one, and the server has stored it all the same.
  const save = useSaveProfile((answer, sent) => {
    setDraft((now) => Object.fromEntries(Object.entries(now)
      .filter(([name, value]) => !(name in sent) || value !== sent[name as K])) as Fields)
    onSaved?.(answer.rebuildPending)
  })
  const changes = Object.fromEntries(Object.entries(draft).filter(([name, value]) => value !== stored[name as K])) as Fields
  return {
    value: { ...stored, ...draft } as Omit<Session, K> & { [F in K]: Session[F] | undefined },
    edit: (fields: Fields) => setDraft((now) => ({ ...now, ...fields })),
    form: {
      changed: Object.keys(changes).length > 0,
      saving: save.isPending,
      saved: save.isSuccess,
      refusal: save.error === null ? undefined : t('settings.row.failed', { reason: save.error.message }),
      onSave: () => save.mutate(changes),
      onCancel: () => { setDraft({}); save.reset() },
    },
  }
}

function Field({ label, hint, children }: { label: string, hint?: ReactNode, children: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {hint !== undefined && <span className="field-hint">{hint}</span>}
    </label>
  )
}

function Switch({ label, hint, checked, onChange }: { label: string, hint: string, checked: boolean, onChange: (checked: boolean) => void }) {
  return (
    <label className="field">
      <span className="check-row">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
        <span className="label">{label}</span>
      </span>
      <span className="field-hint">{hint}</span>
    </label>
  )
}

function ProfileRow({ stored }: { stored: Session }) {
  const { t } = useTranslation()
  return (
    <SettingRow id="profile" name={t('settings.you.profile')} value={`${stored.displayName} · ${stored.username}`}>
      {() => <ProfileForm stored={stored} />}
    </SettingRow>
  )
}

function ProfileForm({ stored }: { stored: Session }) {
  const { t } = useTranslation()
  const { value, edit, form } = useProfileRow<'displayName' | 'username'>(stored)
  return (
    <RowForm {...form}>
      <Field label={t('settings.profile.displayName')} hint={t('settings.profile.displayNameHint')}>
        <input className="input" value={value.displayName} required
          onChange={(event) => edit({ displayName: event.currentTarget.value })} />
      </Field>
      <Field label={t('settings.profile.username')} hint={t('settings.profile.usernameHint')}>
        <input className="input" value={value.username} required autoComplete="username"
          onChange={(event) => edit({ username: event.currentTarget.value })} />
      </Field>
    </RowForm>
  )
}

function PasswordRow() {
  const { t } = useTranslation()
  return (
    <SettingRow id="password" name={t('settings.you.password')} value={t('settings.you.change')} forget>
      {() => <PasswordForm />}
    </SettingRow>
  )
}

function PasswordForm() {
  const { t } = useTranslation()
  const save = useChangePassword()
  const [currentPassword, setCurrent] = useState('')
  const [newPassword, setNew] = useState('')
  const clear = (): void => { setCurrent(''); setNew('') }
  return (
    <RowForm changed={currentPassword !== '' || newPassword !== ''} valid={currentPassword !== '' && newPassword !== ''}
      saving={save.isPending} saved={save.isSuccess}
      saveLabel={t('settings.profile.password.submit')} savedText={t('settings.profile.password.changed')}
      // 'forbidden' means one thing here: the current password was wrong. Everything else is in the
      // server's own words.
      refusal={save.error === null ? undefined
        : save.error.kind === 'forbidden' ? t('settings.profile.password.wrong')
          : t('settings.profile.password.failed', { reason: save.error.message })}
      onSave={() => save.mutate({ currentPassword, newPassword }, { onSuccess: clear })}
      onCancel={() => { clear(); save.reset() }}>
      <Field label={t('settings.profile.password.current')} hint={t('settings.profile.password.currentHint')}>
        <input className="input" type="password" value={currentPassword} autoComplete="current-password"
          onChange={(event) => setCurrent(event.currentTarget.value)} />
      </Field>
      <Field label={t('settings.profile.password.new')} hint={t('settings.profile.password.newHint')}>
        <input className="input" type="password" value={newPassword} autoComplete="new-password"
          onChange={(event) => setNew(event.currentTarget.value)} />
      </Field>
      <p className="field-hint">{t('settings.you.tokensStop')}</p>
    </RowForm>
  )
}

function BirthdayRow({ stored }: { stored: Session }) {
  const { t, i18n } = useTranslation()
  return (
    <SettingRow id="birthday" name={t('settings.you.birthday')} value={birthdayValue(stored, t, i18n.language)}>
      {() => <BirthdayForm stored={stored} />}
    </SettingRow>
  )
}

function birthdayValue({ birthDate, sex }: Session, t: Translate, language: string): string {
  const parts = [
    ...(birthDate === null ? [] : [formatLocalDate(birthDate, language)]),
    ...(sex === null ? [] : [t(`settings.you.${sex}`)]),
  ]
  return parts.length === 0 ? t('settings.you.birthdayNone') : startOfLine(parts.join(' · '), language)
}

function BirthdayForm({ stored }: { stored: Session }) {
  const { t } = useTranslation()
  const { value, edit, form } = useProfileRow<'birthDate' | 'sex'>(stored)
  return (
    <RowForm {...form}>
      <div className="setting-pair">
        <Field label={t('settings.profile.birthDate')}>
          <input className="input" type="date" min={FIRST_ENTRY_DAY} value={value.birthDate ?? ''}
            onChange={(event) => edit({ birthDate: event.currentTarget.value === '' ? null : event.currentTarget.value })} />
        </Field>
        <Field label={t('settings.profile.sex')}>
          <select className="input" value={value.sex ?? ''}
            onChange={(event) => edit({ sex: event.currentTarget.value === '' ? null : event.currentTarget.value as 'male' | 'female' })}>
            <option value="">{t('settings.profile.sexUnset')}</option>
            <option value="male">{t('settings.profile.sexMale')}</option>
            <option value="female">{t('settings.profile.sexFemale')}</option>
          </select>
        </Field>
      </div>
      {/* Why a health app asks for these at all. */}
      <p className="field-hint">{t('settings.profile.cardioLoadHelp')}</p>
    </RowForm>
  )
}

function TimezoneRow({ stored }: { stored: Session }) {
  const { t } = useTranslation()
  // Here and not in the form, whose save forgets it at the next one: the days are wrong until a restart.
  const [moved, setMoved] = useState(false)
  const { timezone: zone, currentTimezone: phoneZone, followPhoneZone } = stored
  const value = moved ? t('settings.you.afterRestart', { zone })
    : !followPhoneZone ? zone
      : phoneZone !== null && phoneZone !== zone ? t('settings.you.phoneZone', { zone: phoneZone })
        : t('settings.you.followsPhone', { zone })
  return (
    <SettingRow id="timezone" name={t('settings.you.timezone')} value={value}>
      {() => <TimezoneForm stored={stored} moved={moved} onMoved={() => setMoved(true)} />}
    </SettingRow>
  )
}

function TimezoneForm({ stored, moved, onMoved }: { stored: Session, moved: boolean, onMoved: () => void }) {
  const { t } = useTranslation()
  const { value, edit, form } = useProfileRow<'timezone' | 'followPhoneZone'>(stored, (pending) => { if (pending) onMoved() })
  return (
    <>
      <RowForm {...form} saved={form.saved && !moved}>
        <Switch label={t('settings.profile.followPhoneZone')} hint={t('settings.profile.followPhoneZoneHint')}
          checked={value.followPhoneZone === true} onChange={(followPhoneZone) => edit({ followPhoneZone })} />
        <Field label={t('settings.profile.timezone')} hint={t('settings.profile.timezoneHint')}>
          <input className="input" value={value.timezone} list="haelan-profile-timezones" required
            onChange={(event) => edit({ timezone: event.currentTarget.value })} />
          <datalist id="haelan-profile-timezones">
            {timezoneOptions().map((zone) => <option key={zone} value={zone} />)}
          </datalist>
        </Field>
        {/* An alert, and only while it applies: shown always, it would stop being read. */}
        {value.timezone !== stored.timezone && <p className="setting-warning" role="alert">{t('settings.profile.timezoneWarning')}</p>}
      </RowForm>
      <p className="setting-warning" role="status">{moved ? t('settings.profile.savedRebuild') : ''}</p>
    </>
  )
}

// A datalist rather than a select: the list is several hundred long, and typing three letters of
// your own city beats scrolling to it.
function timezoneOptions(): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  try {
    return supported ? supported('timeZone') : []
  } catch {
    return []
  }
}

function SleepRow({ stored }: { stored: Session }) {
  const { t, i18n } = useTranslation()
  const duration = formatDuration(stored.sleepTargetMinutes, i18n.language)
  return (
    <SettingRow id="sleep" name={t('settings.you.sleep')}
      value={stored.sleepUseBaseline ? t('settings.you.sleepAverage', { duration }) : duration}>
      {() => <SleepForm stored={stored} />}
    </SettingRow>
  )
}

function SleepForm({ stored }: { stored: Session }) {
  const { t, i18n } = useTranslation()
  const { value, edit, form } = useProfileRow<'sleepTargetMinutes' | 'sleepUseBaseline'>(stored)
  // Undefined while the field is empty, which is not a target of zero.
  const minutes = value.sleepTargetMinutes
  return (
    <RowForm {...form} valid={minutes !== undefined}>
      <Field label={t('settings.profile.sleepTarget')}
        hint={`${t('settings.profile.sleepTargetHint')} ${minutes === undefined
          ? t('settings.profile.sleepTargetUnreadable')
          : t('settings.profile.sleepTargetReadback', { duration: formatDuration(minutes, i18n.language) })}`}>
        {/* step 1: with a step of 15 the browser refuses 470, which the server takes. */}
        <input className="input" type="number" inputMode="numeric" step={1}
          min={SLEEP_TARGET_MINUTES_RANGE.min} max={SLEEP_TARGET_MINUTES_RANGE.max} value={minutes ?? ''}
          onChange={(event) => edit({ sleepTargetMinutes: event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value) })} />
      </Field>
      <Switch label={t('settings.profile.sleepUseBaseline')} hint={t('settings.profile.sleepUseBaselineHint')}
        checked={value.sleepUseBaseline === true} onChange={(sleepUseBaseline) => edit({ sleepUseBaseline })} />
    </RowForm>
  )
}

function LogRow({ stored }: { stored: Session }) {
  const { t } = useTranslation()
  const save = useSaveProfile()
  const on = save.isPending ? save.variables.quickLogEnabled === true : stored.quickLogEnabled
  return (
    <SettingRow id="log" name={t('settings.you.log')} value={t(on ? 'settings.you.logOn' : 'settings.server.off')}
      check={{
        checked: on,
        onChange: (quickLogEnabled) => { if (!save.isPending) save.mutate({ quickLogEnabled }) },
        refusal: save.error === null ? undefined : t('settings.row.failed', { reason: save.error.message }),
      }} />
  )
}
