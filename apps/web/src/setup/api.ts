import { apiGet, apiSend } from '../api/client.js'

/** `reason` is a RefusalCode, where the server has one for it. */
export interface SetupError { code: string, message: string, reason?: string }

export interface BackfillSummary {
  dataType: string
  complete: boolean
  cursorMs: number | null
  horizonDays: number
}

export interface SyncStatus {
  /** Whose snapshot this is. See RunnerStatus.personId on the server for why it is here. */
  personId: string
  running: boolean
  reason: string | null
  startedAtMs: number | null
  lastFinishedAtMs: number | null
  userHorizonDays: number
  backfill: BackfillSummary[]
}

export interface SetupState {
  step: string
  companionMode: boolean
  /** The server has a Google key it can read. */
  googleClientConfigured: boolean
  /** The server still takes another key, because no connection that works would break. */
  googleClientReplaceable: boolean
}

export interface SetupAddress {
  /** The address the server has, null before the choice was made. */
  stored: string | null
  /** The one that was asked about, as an origin. */
  origin: string
  redirectUri: string
  /** Google accepts it. */
  registrable: boolean
  isAdmin: boolean
}

export const getSetupState = () => apiGet<SetupState>('/api/setup/state')
export const getSetupAddress = (origin: string) => apiGet<SetupAddress>(`/api/setup/address?origin=${encodeURIComponent(origin)}`)
export const getLastError = () => apiGet<SetupError>('/api/setup/last-error')
export const getSyncStatus = () => apiGet<SyncStatus>('/api/sync/status')

// Fetched rather than hard coded in this bundle, so the list on screen is the list the server
// will actually request at consent.
export const getScopes = () => apiGet<{ scopes: string[] }>('/api/setup/scopes')

export const createAccount = (body: {
  username: string, password: string, displayName: string, timezone: string
}) => apiSend<{ personId: string, step: string }>('POST', '/api/setup/account', body)

export const postSources = (body: { google: boolean, phone: boolean, baseUrl: string }) =>
  apiSend<{ step: string }>('POST', '/api/setup/sources', body)

/** The same choice on a finished server, where only the phone is something to remember. */
export const putUsesPhone = (usesPhone: boolean) => apiSend('PUT', '/api/profile', { usesPhone })

/** Asked rather than remembered: a browser that keeps nothing has to get to the phone page too. */
export const getUsesPhone = async () => (await apiGet<{ usesPhone?: boolean }>('/api/auth/me')).usesPhone === true

export const postGoogleClient = (body: { clientId: string, clientSecret: string, baseUrl: string }) =>
  apiSend<{ step: string }>('POST', '/api/setup/google-client', body)

export const postFinish = () => apiSend<{ step: string }>('POST', '/api/setup/finish', {})

// Two routes for one thing: the setup gate closes the first once setup is finished, and the second
// is closed until then.
export const saveAddress = (baseUrl: string, finished: boolean) => (finished
  ? apiSend('PUT', '/api/settings/instance-url', { baseUrl })
  : apiSend('POST', '/api/setup/address', { baseUrl }))
