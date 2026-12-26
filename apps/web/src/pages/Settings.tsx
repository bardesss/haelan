import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../i18n/index.js'
import { useSession } from '../auth/session.js'
import { Card } from '../components/Card.js'
import { PageHeader } from '../components/PageHeader.js'
import { SettingRow, SettingRows } from '../components/SettingRow.js'
import { SettingsColumns } from '../components/SettingsColumns.js'
import { useMembers } from '../data/useMembers.js'
import { useRebuildHealth } from '../data/useRebuildHealth.js'
import { useUpdateStatus } from '../data/useUpdateCheck.js'
import { navigate, readQuery, useRoute } from '../router.js'
import { PageSettled, useHashArrival } from '../ui/hashArrival.js'
import { APP_VERSION, PROJECT_LINKS, updateState } from './settings/project.js'
import { Household } from './settings/Household.js'
import { ThisServer } from './settings/ThisServer.js'
import { YourData } from './settings/YourData.js'

/** Every setting on one page, as cards of rows. The admin's cards are left out for a member, who
 *  then sends none of their requests either. */
export function Settings() {
  const session = useSession()
  const isAdmin = session.data?.isAdmin
  useOldTabs(isAdmin)
  if (session.data === undefined) return null
  return isAdmin === true ? <AdminSettings /> : <Page left={null} right={<YourData />} />
}

function AdminSettings() {
  // The two that can still make a card longer once they answer.
  const members = useMembers()
  const history = useRebuildHealth()
  return (
    <PageSettled.Provider value={!members.isPending && !history.isPending}>
      <Page left={<YourData />} right={<AdminCards />} />
    </PageSettled.Provider>
  )
}

function AdminCards() {
  const { t } = useTranslation()
  useHashArrival('household', true)
  useHashArrival('server', true)
  return (
    <>
      <Card span={12} id="household" label={t('settings.cards.household')}><Household /></Card>
      <Card span={12} id="server" label={t('settings.cards.server')}><ThisServer /></Card>
    </>
  )
}

/** The card You, with `left` under it and `right` beside it. */
function Page({ left, right }: { left: ReactNode, right: ReactNode }) {
  const { t } = useTranslation()
  const session = useSession()
  const { displayName: name, username, isAdmin } = session.data!
  return (
    <div className="dashboard">
      <PageHeader title={t('settings.title')} line={isAdmin ? t('settings.adminLine', { name }) : name} />
      <SettingsColumns
        left={(
          <>
            <Card span={12} label={t('settings.cards.you')}>
              <SettingRows>
                <SettingRow name={t('account.title')} value={`${name} · ${username}`} to="/account" />
              </SettingRows>
            </Card>
            {left}
          </>
        )}
        right={right}
      />
      <LastLine />
    </div>
  )
}

/** The version and the project's own pages, for everyone. An update is on an admin's own row. */
function LastLine() {
  const { t } = useTranslation()
  const session = useSession()
  const update = useUpdateStatus().data
  useHashArrival('about', true)
  const isOut = session.data?.isAdmin === false && update !== undefined && updateState(update, APP_VERSION) === 'available'
  return (
    <p className="settings-about" id="about">
      <span>{t('settings.about.version', { version: APP_VERSION })}</span>
      {isOut && <b>{t('settings.server.update.available', { version: update.latest })}</b>}
      {PROJECT_LINKS.map((link) => (
        <a key={link.href} href={link.href} target="_blank" rel="noreferrer">{t(link.nameKey)}</a>
      ))}
    </p>
  )
}

const PLACE_OF_TAB: Readonly<Record<string, { hash: string, adminOnly: boolean }>> = {
  members: { hash: '#household', adminOnly: true },
  instance: { hash: '#server', adminOnly: true },
  info: { hash: '#about', adminOnly: false },
}

/** Where an address from when this page had tabs is now, or null for one without a tab. */
export function placeOfOldTab(route: string, hash: string, isAdmin: boolean): string | null {
  const query = readQuery(route.split('?')[1] ?? '')
  const tab = query.get('tab')
  if (tab === null) return null
  query.delete('tab')
  const place = PLACE_OF_TAB[tab]
  const target = hash !== '' ? hash : place !== undefined && (isAdmin || !place.adminOnly) ? place.hash : ''
  const rest = query.toString()
  return `/settings${rest === '' ? '' : `?${rest}`}${target}`
}

function useOldTabs(isAdmin: boolean | undefined): void {
  const route = useRoute()
  useEffect(() => {
    if (isAdmin === undefined) return
    const place = placeOfOldTab(route, window.location.hash, isAdmin)
    // Replaced, or Back would land on the old address and be sent on again.
    if (place !== null) navigate(place, { replace: true })
  }, [route, isAdmin])
}
