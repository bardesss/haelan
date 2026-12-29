import { Records } from './pages/Records.js'
import type { ReactNode } from 'react'
import { matchRoute } from './router.js'
import { Dashboard } from './pages/Dashboard.js'
import { Activity } from './pages/Activity.js'
import { Sleep } from './pages/Sleep.js'
import { Recovery } from './pages/Recovery.js'
import { BodyAge } from './pages/BodyAge.js'
import { Health } from './pages/Health.js'
import { Weight } from './pages/Weight.js'
import { Nutrition } from './pages/Nutrition.js'
import { Logbook } from './pages/Logbook.js'
import { Settings } from './pages/Settings.js'
import { SyncPage } from './pages/settings/SyncPage.js'
import { SourcesPage } from './pages/settings/SourcesPage.js'
import { CorrectionsPage } from './pages/settings/CorrectionsPage.js'
import { AiPage } from './pages/settings/AiPage.js'
import { AppsPage } from './pages/settings/AppsPage.js'
import { WorkoutDetail } from './pages/WorkoutDetail.js'
import { NightDetail } from './pages/NightDetail.js'

/** `rail` names the rail item a route belongs under, for the routes the rail cannot list itself.
 *  A parameterised path can never be a rail destination (there is no session id to link to), and
 *  without this the reader would stand on a workout page with nothing in the rail marked current.
 *  The pages behind a row of Settings are reached from that row, so they name it too. */
export interface Route { path: string, element: ReactNode, rail?: string }

export const WORKOUT_ROUTE = '/activity/:sessionId'
export const NIGHT_ROUTE = '/sleep/night/:localDate'

// `/` renders Dashboard because it is the Dashboard, which is a different thing from every other
// entry here, each of which owns one page component. `/settings` was the exception to that until
// M3c-12 gave it one; `/nutrition` was the last remaining placeholder, rendering Dashboard's own
// component until this task gave it Nutrition.tsx's honest empty page instead. The rail in Sidebar.tsx lists its own paths rather than being generated from this
// table, and stays that way: M3e closes with this milestone, and Sidebar.tsx's own comment on
// RAIL_PATHS says the collapsible rail leaves that derivation untouched. A test enforces that the
// two path sets match, so an edit to either cannot silently leave the other with a route nothing
// links to or a rail item pointing nowhere. That comparison is over the paths without a `rail` of their own,
// since M8b: shell.test.tsx's own comment on that case says why a `:` segment is excluded.
export const ROUTES: readonly Route[] = [
  { path: '/', element: <Dashboard /> },
  { path: '/records', element: <Records /> },
  { path: '/activity', element: <Activity /> },
  { path: '/sleep', element: <Sleep /> },
  { path: '/recovery', element: <Recovery /> },
  { path: '/body-age', element: <BodyAge /> },
  { path: '/health', element: <Health /> },
  { path: '/weight', element: <Weight /> },
  { path: '/nutrition', element: <Nutrition /> },
  { path: '/logbook', element: <Logbook /> },
  { path: '/settings', element: <Settings /> },
  { path: '/settings/sync', element: <SyncPage />, rail: '/settings' },
  { path: '/settings/sources', element: <SourcesPage />, rail: '/settings' },
  { path: '/settings/corrections', element: <CorrectionsPage />, rail: '/settings' },
  { path: '/settings/ai', element: <AiPage />, rail: '/settings' },
  { path: '/settings/apps', element: <AppsPage />, rail: '/settings' },
  { path: WORKOUT_ROUTE, element: <WorkoutDetail />, rail: '/activity' },
  { path: NIGHT_ROUTE, element: <NightDetail />, rail: '/sleep' },
]

/** Addresses a page used to have, and where it is now, so an old bookmark still opens it. Apart from
 *  ROUTES, because every unparameterised path there has to be in the rail and in the layout check. */
export const MOVED: Readonly<Record<string, string>> = { '/notes': '/logbook' }

/**
 * The new address of an old one, or null. The hash is asked for apart, since a route leaves it out.
 * /account keeps what stands after its ? and #: Google sends people back to it with both when the
 * server is older than the page, and they name the row to open and what to say in it.
 */
export function movedTo(route: string, hash: string): string | null {
  if (matchRoute('/account', route)) {
    if (hash === '#sources') return '/settings/sources'
    const query = route.split('?')[1]
    return `/settings${query === undefined ? '' : `?${query}`}${hash}`
  }
  return Object.entries(MOVED).find(([from]) => matchRoute(from, route))?.[1] ?? null
}
