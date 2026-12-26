import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FIRST_ENTRY_DAY } from '@haelan/core/event-kinds'
import { SLEEP_TARGET_MINUTES_RANGE } from '@haelan/core/metrics'
import { useTranslation } from '../../i18n/index.js'
import { useSession } from '../../auth/session.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { queryKeys } from '../../api/queryKeys.js'
import { formatDuration } from '../../format.js'
import { useChangePassword, useSaveProfile } from '../../data/useProfile.js'
import type { ProfileEdit } from '../../data/useProfile.js'

// The third copy of this, and still not a shared module, for the reason Members.tsx gave when it
// held the second: there is no timezone module in this app, only Intl, and a helper extracted to
// be shared by three screens that do not otherwise know about each other buys nothing but an
// import. Offered as a datalist rather than a select for AccountStep.tsx's own reason - the list
// is several hundred long and typing three letters of your own city beats scrolling to it.
function timezoneOptions(): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  try {
    return supported ? supported('timeZone') : []
  } catch {
    return []
  }
}

/**
 * The caller's own account: the name on their pages, the name they sign in with, the zone their
 * days are measured in, and their password.
 *
 * Not admin gated, unlike every other section below it on this page. Those change the instance;
 * this changes the person reading it, and the two routes behind it act on the account their own
 * session resolves to rather than on one named in the request, so there is nothing here an admin
 * would be needed for and nothing a member could reach that is not theirs.
 *
 * The timezone warning is the point of the panel rather than decoration on it. Day boundaries are
 * computed per person, and `daily` is keyed by the local date the old zone produced, so moving
 * this column files every derived row under a day that is no longer theirs until a rebuild from
 * the archive replays them. That is minutes of work and it happens at the next start, so it is
 * said before the button rather than reported after it.
 */
export function Profile() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const session = useSession()
  const save = useSaveProfile()
  const password = useChangePassword()

  // Null until the reader types, so all three fields follow the session through a save and its
  // invalidation with no second effect pushing values back into state. The same device
  // InstanceUrl.tsx uses, one object instead of one string: a draft of '' is a field deliberately
  // cleared and must not read as untouched.
  const [draft, setDraft] = useState<ProfileEdit | null>(null)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')

  if (session.isPending) return <Loading />
  if (session.isError || session.data === undefined) {
    return (
      <ErrorState onRetry={() => {
        void queryClient.refetchQueries({ queryKey: queryKeys.session(), exact: true })
      }} error={session.error} />
    )
  }

  const current: ProfileEdit = {
    displayName: session.data.displayName,
    username: session.data.username,
    timezone: session.data.timezone,
    birthDate: session.data.birthDate,
    sex: session.data.sex,
    sleepTargetMinutes: session.data.sleepTargetMinutes,
    sleepUseBaseline: session.data.sleepUseBaseline,
    quickLogEnabled: session.data.quickLogEnabled,
    followPhoneZone: session.data.followPhoneZone,
  }
  const value = draft ?? current
  const edit = (patch: Partial<ProfileEdit>): void => setDraft({ ...value, ...patch })

  // Compared against what is stored, not against whether the field was touched, because that is
  // the same comparison the route makes before it marks anything for a rebuild. A zone typed back
  // to what it already was costs nothing and must not be warned about.
  //
  // The sleep target's comparison is gated on the draft holding a number at all, which no other
  // field needs: an empty number input is not a different target, it is a field with nothing in it
  // yet, and reading that as a change would light the save button over a body that carries no
  // sleepTargetMinutes at all.
  const zoneWouldMove = value.timezone !== current.timezone
  const changed = value.displayName !== current.displayName
    || value.username !== current.username
    || zoneWouldMove
    || value.birthDate !== current.birthDate
    || value.sex !== current.sex
    || (value.sleepTargetMinutes !== undefined && value.sleepTargetMinutes !== current.sleepTargetMinutes)
    || value.sleepUseBaseline !== current.sleepUseBaseline
    || value.quickLogEnabled !== current.quickLogEnabled
    || value.followPhoneZone !== current.followPhoneZone

  // Named only while it changes something: a phone zone equal to the home zone is followed
  // invisibly, and with the switch off nothing is followed at all.
  const phoneZone = session.data.currentTimezone
  const followedZone = value.followPhoneZone && phoneZone !== null && phoneZone !== current.timezone ? phoneZone : null

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    save.mutate(value, { onSuccess: () => setDraft(null) })
  }

  const submitPassword = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    password.mutate({ currentPassword, newPassword }, {
      onSuccess: () => {
        setCurrentPassword('')
        setNewPassword('')
      },
    })
  }

  return (
    <div className="profile">
      <form onSubmit={submit}>
        <label className="field">
          <span className="label">{t('settings.profile.displayName')}</span>
          <input className="input" value={value.displayName} required
            onChange={(e) => edit({ displayName: e.currentTarget.value })} />
          <span className="field-hint">{t('settings.profile.displayNameHint')}</span>
        </label>

        <label className="field">
          <span className="label">{t('settings.profile.username')}</span>
          <input className="input" value={value.username} required autoComplete="username"
            onChange={(e) => edit({ username: e.currentTarget.value })} />
          <span className="field-hint">{t('settings.profile.usernameHint')}</span>
        </label>

        {/* Above the home zone it leaves alone, and without the warning that field carries: this
            moves only which day "today" is read as, so nothing derived goes stale and nothing
            rebuilds (PeopleStore.setFollowPhoneZone). */}
        <label className="field">
          <span className="check-row">
            <input type="checkbox" checked={value.followPhoneZone}
              onChange={(e) => edit({ followPhoneZone: e.currentTarget.checked })} />
            <span className="label">{t('settings.profile.followPhoneZone')}</span>
          </span>
          <span className="field-hint">{t('settings.profile.followPhoneZoneHint')}</span>
          {followedZone !== null && (
            <span className="field-hint">{t('settings.profile.followingPhoneZone', { zone: followedZone })}</span>
          )}
        </label>

        <label className="field">
          <span className="label">{t('settings.profile.timezone')}</span>
          <input className="input" value={value.timezone} list="haelan-profile-timezones" required
            onChange={(e) => edit({ timezone: e.currentTarget.value })} />
          <datalist id="haelan-profile-timezones">
            {timezoneOptions().map((zone) => <option key={zone} value={zone} />)}
          </datalist>
          <span className="field-hint">{t('settings.profile.timezoneHint')}</span>
        </label>

        {/* Only while the zone is actually different, and role="alert" rather than a quiet caption:
            this is the one instruction on the panel whose cost is paid by somebody who did not
            read it, and showing it permanently is how it stops being read. */}
        {zoneWouldMove && (
          <p className="profile-warning" role="alert">{t('settings.profile.timezoneWarning')}</p>
        )}

        {/* No rebuild warning on either control below, unlike the timezone one above: body
            age and cardio load are computed at read time, and a moved birthday, which the stored
            workout heart rate zones come from, has the server derive the workout days again by
            itself (routes/profile.ts). Both are clearable back to an empty value - an
            explicit `null` in the draft, not the absent field the other three controls send. */}
        <label className="field">
          <span className="label">{t('settings.profile.birthDate')}</span>
          <input className="input" type="date" min={FIRST_ENTRY_DAY} value={value.birthDate ?? ''}
            onChange={(e) => edit({ birthDate: e.currentTarget.value === '' ? null : e.currentTarget.value })} />
        </label>

        <label className="field">
          <span className="label">{t('settings.profile.sex')}</span>
          <select className="input" value={value.sex ?? ''}
            onChange={(e) => edit({ sex: e.currentTarget.value === '' ? null : e.currentTarget.value as 'male' | 'female' })}>
            <option value="">{t('settings.profile.sexUnset')}</option>
            <option value="male">{t('settings.profile.sexMale')}</option>
            <option value="female">{t('settings.profile.sexFemale')}</option>
          </select>
        </label>

        {/* This sentence is the reason the two controls above are allowed to exist at all: a
            health app asking for a birthday and a sex without saying why is worse than the
            feature it is collected for is worth. */}
        <p className="field-hint">{t('settings.profile.cardioLoadHelp')}</p>

        {/* Minutes, not hours, because that is the unit the column stores and every other sleep
            figure in this app is a number of minutes (sleep.asleepMinutes and its neighbours all
            read "Minutes"). An hours field would be the one control on the panel whose unit is not
            the unit of the thing it writes, and 7.5 hours becoming 450 on the way out is a
            conversion with a rounding decision hidden inside it. The hint reads the value back as
            a duration instead, which is where the reader's own thinking actually is, and it says
            "8h 00m" for 480 without either side of the form doing arithmetic the other does not.
            No rebuild warning, unlike the timezone above and for the same reason the two fields
            above carry none: nothing derived reads this, so nothing goes stale when it moves. */}
        <label className="field">
          <span className="label">{t('settings.profile.sleepTarget')}</span>
          {/* step 1, not 15: with min 60 the browser takes the step base from min, so step 15
              refused anything but 60 + 15n and a reader typing 470 got a native bubble about the
              two nearest valid values, while the route and setSleepTargetMinutes would both have
              stored 470. The store accepts any whole minute, so the form does too. */}
          <input className="input" type="number" inputMode="numeric" step={1}
            min={SLEEP_TARGET_MINUTES_RANGE.min} max={SLEEP_TARGET_MINUTES_RANGE.max}
            value={value.sleepTargetMinutes ?? ''}
            onChange={(e) => edit({
              // '' rather than Number(''), which is 0, is the whole reason this control carries an
              // absent value in its draft type while every other field here carries a string. A
              // cleared number input is not a statement that the target is zero minutes: it is a
              // field the reader is midway through retyping, and the panel's own `changed`
              // comparison keeps the save button disabled until it holds a number again rather
              // than sending a value the store would refuse.
              sleepTargetMinutes: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value),
            })} />
          <span className="field-hint">
            {t('settings.profile.sleepTargetHint')}{' '}
            {value.sleepTargetMinutes === undefined
              ? t('settings.profile.sleepTargetUnreadable')
              : t('settings.profile.sleepTargetReadback', { duration: formatDuration(value.sleepTargetMinutes, i18n.language) })}
          </span>
        </label>

        {/* On unless the reader says otherwise, and always changeable back: following the baseline
            is the behaviour for somebody who has never opened Settings, so the switch has to read
            as a choice rather than as a default the reader never made. The target above stays the
            zero line while the baseline is thin or absent, and becomes the permanent one the
            moment this is switched off, which is why the two controls sit beside each other rather
            than on separate panels. */}
        <label className="field">
          <span className="check-row">
            <input type="checkbox" checked={value.sleepUseBaseline}
              onChange={(e) => edit({ sleepUseBaseline: e.currentTarget.checked })} />
            <span className="label">{t('settings.profile.sleepUseBaseline')}</span>
          </span>
          <span className="field-hint">{t('settings.profile.sleepUseBaselineHint')}</span>
        </label>

        {/* Off by default (Session.quickLogEnabled's own comment says why), and the switch that
            decides whether the dashboard offers a Log button at all (M9c). */}
        <label className="field">
          <span className="check-row">
            <input type="checkbox" checked={value.quickLogEnabled}
              onChange={(e) => edit({ quickLogEnabled: e.currentTarget.checked })} />
            <span className="label">{t('settings.profile.quickLog')}</span>
          </span>
          <span className="field-hint">{t('settings.profile.quickLogHint')}</span>
        </label>

        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={save.isPending || !changed}>
            {save.isPending ? t('settings.profile.saving') : t('settings.profile.save')}
          </button>
        </div>
      </form>

      {/* The server's own sentence, not one of this panel's: a refused username comes back naming
          the name that is taken, and replacing that with "that did not work" would throw away the
          only part telling the reader what to type instead. Same choice InstanceUrl.tsx makes. */}
      {save.isError && (
        <p className="field-error" role="alert">{t('settings.profile.failed', { reason: save.error.message })}</p>
      )}
      {save.isSuccess && !save.isPending && (
        <p className="profile-result" role="status">
          {save.data.rebuildPending ? t('settings.profile.savedRebuild') : t('settings.profile.saved')}
        </p>
      )}

      {/* A rule above it, not only a heading: read as one panel, these two forms look like one
          save button and a stray second one, and somebody who types a password beside their name
          and presses the top button sends half of what they filled in and is told it saved. The
          boundary is the same one .member-row and .session-row separate a list with. */}
      <form className="profile-password" onSubmit={submitPassword}>
        <h3 className="profile-subhead">{t('settings.profile.password.title')}</h3>
        <label className="field">
          <span className="label">{t('settings.profile.password.current')}</span>
          <input className="input" type="password" value={currentPassword} required autoComplete="current-password"
            onChange={(e) => setCurrentPassword(e.currentTarget.value)} />
          <span className="field-hint">{t('settings.profile.password.currentHint')}</span>
        </label>
        <label className="field">
          <span className="label">{t('settings.profile.password.new')}</span>
          <input className="input" type="password" value={newPassword} required autoComplete="new-password"
            onChange={(e) => setNewPassword(e.currentTarget.value)} />
          <span className="field-hint">{t('settings.profile.password.newHint')}</span>
        </label>
        <div className="form-actions">
          <button type="submit" className="button" disabled={password.isPending}>
            {password.isPending ? t('settings.profile.password.submitting') : t('settings.profile.password.submit')}
          </button>
        </div>
      </form>

      {/* One refusal gets its own sentence rather than the server's. 'forbidden' on this route
          means exactly one thing - the current password was wrong - and it is the refusal a reader
          will actually meet, so it is worth saying in their own language. Everything else falls
          back to what the instance said. */}
      {password.isError && (
        <p className="field-error" role="alert">
          {password.error.kind === 'forbidden'
            ? t('settings.profile.password.wrong')
            : t('settings.profile.password.failed', { reason: password.error.message })}
        </p>
      )}
      {password.isSuccess && !password.isPending && (
        <p className="profile-result" role="status">{t('settings.profile.password.changed')}</p>
      )}

      {/* The only place in the app that says the companion app exists. The wizard's companion step
          is seen once, by whoever set the instance up, so a member who joined by invite and an
          admin who took the Google path and later wants a phone have both never met it.

          Unconditional on purpose. Hiding it once a phone has sent something would tidy it away
          from the person who most needs it next: whoever is replacing a lost phone, or adding a
          second one, on the day that happens.

          The address comes off the session rather than the admin-only instance-url route, because
          every member needs it and only an admin can read that one. The Android-only sentence is
          first because it is the one fact that makes the four steps below irrelevant. */}
      <section className="profile-phone">
        <h3 className="profile-subhead">{t('settings.profile.phone.title')}</h3>
        <p className="field-hint">{t('settings.profile.phone.intro')}</p>
        <ol className="profile-phone-steps">
          {/* The link sits on its own line rather than trailing the sentence, and carries a real
              touch target rather than being excused from the 44px rule as an inline link. It is
              the one thing on this card somebody is meant to act on, and the rail this app holds
              every other control to applies to it for the same reason. */}
          <li>
            {t('settings.profile.phone.step1')}
            <a className="profile-phone-link"
              href="https://github.com/bardesss/haelan#the-android-companion-app"
              target="_blank" rel="noreferrer noopener">
              {t('settings.profile.phone.step1Link')}
            </a>
          </li>
          <li>{t('settings.profile.phone.step2')}</li>
          <li>
            {t('settings.profile.phone.step3')}{' '}
            <code className="copy-value">{session.data.baseUrl}</code>
          </li>
          <li>{t('settings.profile.phone.step4')}</li>
        </ol>
      </section>
    </div>
  )
}
