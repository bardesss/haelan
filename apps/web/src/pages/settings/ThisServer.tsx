import { useState } from 'react'
import type { ReactNode } from 'react'
import type { UseMutationResult } from '@tanstack/react-query'
import type { ApiError } from '../../api/client.js'
import { isInAndroidApp } from '../../auth/inAndroidApp.js'
import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { useRefusal } from '../../refusal.js'
import type { Translate } from '../../format.js'
import { HorizonRow } from '../../components/HorizonRow.js'
import { InBrowser } from '../../components/InBrowser.js'
import { RebuildNotice } from '../../components/RebuildNotice.js'
import { RowForm, SettingRow, SettingRows, failedRead } from '../../components/SettingRow.js'
import type { SettingRowProps } from '../../components/SettingRow.js'
import { redirectUriPreview, useInstanceUrl, useSaveInstanceUrl } from '../../data/useInstanceUrl.js'
import type { InstanceUrl } from '../../data/useInstanceUrl.js'
import { useBackupNow, useMaintenanceStatus, useReclaimSpace, useSaveBackupPolicy } from '../../data/useMaintenance.js'
import type { BackupDeclineReason, MaintenanceStatus, VacuumDeclineReason } from '../../data/useMaintenance.js'
import { useRebuildHealth } from '../../data/useRebuildHealth.js'
import type { RebuildHealthStatus, RebuildPersonState } from '../../data/useRebuildHealth.js'
import { useRouteBasemapStatus, useSetRouteBasemap } from '../../data/useRouteBasemap.js'
import { useSetUpdateCheck, useUpdateStatus } from '../../data/useUpdateCheck.js'
import { withBase } from '../../router.js'
import { CopyField } from '../../setup/CopyField.js'
import { useSetupState } from '../../setup/useSetupState.js'
import { APP_VERSION, CHANGELOG_LINK, updateState } from './project.js'
import { megabytes, namedDay } from './settingText.js'

/** What the whole household shares. For an admin only: the server refuses the writes, and most of
 *  these reads, to anyone else. */
export function ThisServer() {
  const setup = useSetupState()
  return (
    <SettingRows>
      <AddressRow />
      {/* Only Google has a history to ask for: without its key this would change nothing. */}
      {setup.data?.googleClientConfigured === true && <HorizonRow />}
      <BackupsRow />
      <StorageRow />
      <UpdatesRow />
      <MapRow />
      <HistoryRow />
    </SettingRows>
  )
}

function AddressRow() {
  const { t } = useTranslation()
  const query = useInstanceUrl()
  return (
    <SettingRow id="address" name={t('settings.server.address')} value={query.data?.baseUrl} failed={failedRead(query)}>
      {() => <AddressForm stored={query.data!} />}
    </SettingRow>
  )
}

function AddressForm({ stored }: { stored: InstanceUrl }) {
  const { t } = useTranslation()
  const say = useRefusal()
  const save = useSaveInstanceUrl()
  // Null until something is typed, so that the field follows the stored address.
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? stored.baseUrl
  const redirect = redirectUriPreview(value)
  // Compared by the redirect: a slash at the end changes the field and nothing else.
  const changed = redirect !== stored.redirectUri
  return (
    <RowForm changed={changed} valid={redirect !== ''} saving={save.isPending} saved={save.isSuccess}
      saveLabel={t('settings.instanceUrl.save')}
      refusal={say(save.error, 'settings.instanceUrl.failed')}
      onSave={() => save.mutate({ baseUrl: value }, { onSuccess: () => setDraft((now) => now === value ? null : now) })}
      onCancel={() => { setDraft(null); save.reset() }}>
      <label className="field">
        <span className="label">{t('settings.instanceUrl.newLabel')}</span>
        <input className="input" inputMode="url" placeholder={t('settings.instanceUrl.placeholder')} value={value}
          onChange={(event) => setDraft(event.currentTarget.value)} />
        <span className="field-hint">{t('settings.instanceUrl.newHint')}</span>
      </label>
      {/* An alert, and only now: skipping this costs nothing today, and then nobody can connect
          Google months later. Nothing fails in between to warn them. */}
      {changed && redirect !== '' && (
        <>
          <p className="instance-url-warning" role="alert">{t('settings.server.addressFirst')}</p>
          <CopyField label={t('settings.instanceUrl.redirectLabel')} value={redirect} />
        </>
      )}
    </RowForm>
  )
}

function BackupsRow() {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const query = useMaintenanceStatus()
  const status = query.data
  const latest = status?.backups[0]
  const value = status === undefined ? undefined
    : status.keep === 0 ? t('settings.server.off')
      : latest === undefined ? t('settings.server.backupNone', { count: status.intervalHours })
        : t('settings.server.backupLast', {
          day: namedDay(latest.takenAtMs, session.data?.effectiveTimezone, i18n.language, Date.now()),
          size: megabytes(latest.bytes, i18n.language),
          keep: status.keep,
        })
  return (
    <SettingRow id="backups" name={t('settings.server.backups')} value={value} failed={failedRead(query)}
      tone={status?.keep === 0 ? 'problem' : undefined}>
      {() => (
        <>
          {session.data?.credentialsUnreadable === true && (
            <p className="field-hint">{t('settings.maintenance.credentialsUnreadable')}</p>
          )}
          <BackupPolicyForm stored={status!} />
          <BackupNow status={status!} />
        </>
      )}
    </SettingRow>
  )
}

/** Whole numbers only. An emptied field is not a zero, which would turn backups off. */
function wholeAtLeast(typed: string, floor: number): boolean {
  return typed.trim() !== '' && Number.isInteger(Number(typed)) && Number(typed) >= floor
}

function BackupPolicyForm({ stored }: { stored: MaintenanceStatus }) {
  const { t } = useTranslation()
  const say = useRefusal()
  const save = useSaveBackupPolicy()
  const [keepDraft, setKeepDraft] = useState<string | null>(null)
  const [hoursDraft, setHoursDraft] = useState<string | null>(null)
  const keep = keepDraft ?? String(stored.keep)
  const hours = hoursDraft ?? String(stored.intervalHours)
  const clear = (): void => { setKeepDraft(null); setHoursDraft(null) }
  const keepValid = wholeAtLeast(keep, 0)
  const hoursValid = wholeAtLeast(hours, 1)
  return (
    // Both numbers in one request: the server stores them together (useSaveBackupPolicy).
    <RowForm
      changed={!keepValid || !hoursValid || Number(keep) !== stored.keep || Number(hours) !== stored.intervalHours}
      valid={keepValid && hoursValid} saving={save.isPending} saved={save.isSuccess}
      saveLabel={t('settings.maintenance.policy.save')}
      refusal={say(save.error, 'settings.maintenance.policy.failed')}
      onSave={() => save.mutate({ keep: Number(keep), intervalHours: Number(hours) }, {
        onSuccess: () => {
          setKeepDraft((now) => now === keep ? null : now)
          setHoursDraft((now) => now === hours ? null : now)
        },
      })}
      onCancel={() => { clear(); save.reset() }}>
      <div className="setting-pair">
        <label className="field">
          <span className="label">{t('settings.maintenance.policy.keepLabel')}</span>
          <input className="input" type="number" min={0} step={1} inputMode="numeric" value={keep}
            onChange={(event) => setKeepDraft(event.currentTarget.value)} />
          <span className="field-hint">{t('settings.maintenance.policy.keepHint')}</span>
        </label>
        <label className="field">
          <span className="label">{t('settings.maintenance.policy.hoursLabel')}</span>
          <input className="input" type="number" min={1} step={1} inputMode="numeric" value={hours}
            onChange={(event) => setHoursDraft(event.currentTarget.value)} />
          <span className="field-hint">{t('settings.maintenance.policy.hoursHint')}</span>
        </label>
      </div>
      <p className="setting-warning" role="status">
        {keepValid && Number(keep) === 0 && stored.keep !== 0 ? t('settings.server.backupOff') : ''}
      </p>
    </RowForm>
  )
}

const BACKUP_DECLINED: Record<BackupDeclineReason, string> = {
  backups_disabled: 'settings.maintenance.declined.backupsDisabled',
  not_enough_disk: 'settings.maintenance.declined.notEnoughDisk',
  rebuild_in_progress: 'settings.maintenance.declined.rebuildInProgress',
}

const RECLAIM_DECLINED: Record<VacuumDeclineReason, string> = {
  below_fraction: 'settings.maintenance.declined.belowFraction',
  below_floor: 'settings.maintenance.declined.belowFloor',
  not_enough_disk: 'settings.maintenance.declined.notEnoughDisk',
  rebuild_in_progress: 'settings.maintenance.declined.rebuildInProgress',
}

function BackupNow({ status }: { status: MaintenanceStatus }) {
  const { t, i18n } = useTranslation()
  const say = useRefusal()
  const backup = useBackupNow()
  const latest = status.backups[0]
  const inApp = isInAndroidApp()
  // With backups off the server declines every one, so there is no button for it.
  if (status.keep === 0 && latest === undefined) return null
  return (
    <div className="setting-more">
      <div className="form-actions">
        {status.keep > 0 && (
          <button type="button" className="button" aria-disabled={backup.isPending || undefined}
            onClick={() => { if (!backup.isPending) backup.mutate() }}>
            {t(backup.isPending ? 'settings.maintenance.backingUp' : 'settings.maintenance.backupNow')}
          </button>
        )}
        {/* A plain link: the session is a cookie, so the browser may fetch it, and the file goes to
            disk instead of through memory. */}
        {latest !== undefined && !inApp && (
          <a className="button" download href={`/api/settings/maintenance/backups/${encodeURIComponent(latest.name)}/download`}>
            {t('settings.server.backupDownload')}
          </a>
        )}
      </div>
      {backup.isError && <p className="field-error" role="alert">{say(backup.error, 'settings.row.failed')}</p>}
      <p className="setting-row-saved" role="status">
        {!backup.isSuccess ? ''
          : backup.data.ran
            ? t('settings.maintenance.backupResult', { name: backup.data.name, size: megabytes(backup.data.bytes, i18n.language) })
            : t(BACKUP_DECLINED[backup.data.reason])}
      </p>
      {latest !== undefined && inApp && (
        <InBrowser text={t('inBrowser.backup')} address={`${window.location.origin}${withBase('/settings')}#backups`} />
      )}
      {latest !== undefined && <p className="field-hint">{t('settings.maintenance.backups.downloadNote')}</p>}
    </div>
  )
}

function StorageRow() {
  const { t, i18n } = useTranslation()
  const query = useMaintenanceStatus()
  const status = query.data
  return (
    <SettingRow id="storage" name={t('settings.server.storage')} failed={failedRead(query)}
      value={status && t('settings.server.storageValue', {
        size: megabytes(status.bloat.fileBytes, i18n.language), empty: megabytes(status.bloat.freeBytes, i18n.language),
      })}>
      {() => <FreeUpSpace blocked={status!.vacuumBlocked} />}
    </SettingRow>
  )
}

function FreeUpSpace({ blocked }: { blocked: boolean }) {
  const { t, i18n } = useTranslation()
  const say = useRefusal()
  const reclaim = useReclaimSpace()
  // Not after a press: the server found the disk too full just now, and says so under the button.
  if (blocked && reclaim.isIdle) return <p className="field-error">{t('settings.maintenance.declined.notEnoughDisk')}</p>
  return (
    <>
      <p className="field-hint">{t('settings.server.storageDetail')}</p>
      <div className="form-actions">
        <button type="button" className="button" aria-disabled={reclaim.isPending || undefined}
          onClick={() => { if (!reclaim.isPending) reclaim.mutate() }}>
          {t(reclaim.isPending ? 'settings.maintenance.reclaiming' : 'settings.maintenance.reclaim')}
        </button>
      </div>
      {reclaim.isError && <p className="field-error" role="alert">{say(reclaim.error, 'settings.row.failed')}</p>}
      <p className="setting-row-saved" role="status">
        {!reclaim.isSuccess ? ''
          : !reclaim.data.ran ? t(RECLAIM_DECLINED[reclaim.data.reason])
            // Not checkpointed: the space is free, and the file shrinks only later.
            : t(reclaim.data.checkpointed ? 'settings.maintenance.reclaimedResult' : 'settings.maintenance.reclaimedPendingResult', {
              mb: megabytes(reclaim.data.reclaimedBytes, i18n.language),
            })}
      </p>
    </>
  )
}

function UpdatesRow() {
  const { t } = useTranslation()
  const query = useUpdateStatus()
  const save = useSetUpdateCheck()
  const state = query.data && updateState(query.data, APP_VERSION)
  return (
    <SettingRow id="updates" name={t('settings.server.updates')} failed={failedRead(query)}
      value={state && t(`settings.server.update.${state}`, { version: query.data?.latest })}
      tone={state === 'available' ? 'news' : undefined}>
      {() => (
        <SwitchForm stored={query.data!.enabled} save={save} label={t('settings.about.update.toggle')} detail={t('settings.about.update.sends')}>
          <p className="field-hint">
            <a className="setting-link" href={CHANGELOG_LINK} target="_blank" rel="noreferrer">{t('settings.about.changelog')}</a>
          </p>
        </SwitchForm>
      )}
    </SettingRow>
  )
}

function MapRow() {
  const { t } = useTranslation()
  const query = useRouteBasemapStatus()
  const save = useSetRouteBasemap()
  return (
    <SettingRow id="map" name={t('settings.server.map')} failed={failedRead(query)}
      value={query.data && t(query.data.enabled ? 'settings.server.on' : 'settings.server.off')}>
      {() => (
        <SwitchForm stored={query.data!.enabled} save={save}
          label={t('settings.about.routeBasemap.toggle')} detail={t('settings.about.routeBasemap.sends')} />
      )}
    </SettingRow>
  )
}

/** One switch, with what turning it on shows to somebody outside this house, read before Save. */
function SwitchForm({ stored, save, label, detail, children }: {
  stored: boolean
  save: UseMutationResult<unknown, ApiError, { enabled: boolean }>
  label: string
  detail: string
  children?: ReactNode
}) {
  const say = useRefusal()
  const [draft, setDraft] = useState<boolean | null>(null)
  const checked = draft ?? stored
  return (
    <RowForm changed={checked !== stored} saving={save.isPending} saved={save.isSuccess} refusal={say(save.error)}
      onSave={() => save.mutate({ enabled: checked }, { onSuccess: () => setDraft((now) => now === checked ? null : now) })}
      onCancel={() => { setDraft(null); save.reset() }}>
      <label className="check-row setting-switch">
        <input type="checkbox" checked={checked} onChange={(event) => setDraft(event.currentTarget.checked)} />
        <span>{label}</span>
      </label>
      <p className="field-hint">{detail}</p>
      {children}
    </RowForm>
  )
}

/** Part of this person's history is missing. Waiting for a rebuild is not that: nothing failed, and
 *  an empty result that is about to be worked out again does not count either. */
function isIncomplete(person: RebuildPersonState): boolean {
  return person.quarantined || person.droppedPages > 0 || (person.producedNothing && !person.awaitingRebuild)
}

/** Everybody the notices inside have something to say about, and what the row says of them. */
export function historyLine({ people, rebuildInFlight }: RebuildHealthStatus, t: Translate): {
  text: string, problem: boolean, affected: RebuildPersonState[]
} {
  const affected = people.filter((person) => isIncomplete(person) || person.awaitingRebuild)
  const incomplete = people.filter(isIncomplete)
  if (incomplete.length > 0) {
    return {
      text: incomplete.length === 1
        ? t('settings.server.incompleteFor', { name: incomplete[0]!.displayName })
        : t('settings.server.incomplete', { count: incomplete.length }),
      problem: true, affected,
    }
  }
  if (affected.length > 0) return { text: t(rebuildInFlight ? 'settings.server.rebuilding' : 'settings.server.waiting'), problem: false, affected }
  // Nobody has ever had a rebuild: "complete" would be a claim about something that never ran.
  const never = people.every((person) => person.lastSuccessAtMs === null && person.lastErrorAtMs === null)
  return { text: t(never ? 'settings.server.nothing' : 'settings.server.complete'), problem: false, affected }
}

/** Exported for rebuild-surfaces.test.tsx, which holds it to the control row's notice. */
export function HistoryRow() {
  const { t } = useTranslation()
  const query = useRebuildHealth()
  const line = query.data && historyLine(query.data, t)
  let inside: SettingRowProps['children']
  if (line !== undefined && line.affected.length > 0) {
    inside = () => line.affected.map((person) => (
      <RebuildNotice key={person.personId} voice="admin" personName={person.displayName}
        rebuildInFlight={query.data!.rebuildInFlight}
        quarantined={person.quarantined} awaitingRebuild={person.awaitingRebuild}
        droppedPages={person.droppedPages} producedNothing={person.producedNothing} drops={person.drops}
        lastError={person.lastError} lastErrorAtMs={person.lastErrorAtMs} lastSuccessAtMs={person.lastSuccessAtMs} />
    ))
  }
  return (
    <SettingRow id="history" name={t('settings.server.history')} value={line?.text} failed={failedRead(query)}
      tone={line?.problem ? 'problem' : undefined} startOpen={line?.problem}>
      {inside}
    </SettingRow>
  )
}
