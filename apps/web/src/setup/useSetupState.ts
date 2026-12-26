import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type { ApiError } from '../api/client.js'
import { getSetupAddress, getSetupState } from './api.js'
import type { SetupAddress, SetupState } from './api.js'

/** One entry for the whole server: this is not about one person. */
export function setupStateKey(): readonly unknown[] {
  return ['setup-state']
}

/** What the server has been set up with. Open to everyone, also without a session. */
export function useSetupState(): UseQueryResult<SetupState, ApiError> {
  return useQuery({ queryKey: setupStateKey(), queryFn: getSetupState })
}

/** The server's address, and what Google makes of `origin`. Needs a session, so it is also what
 *  tells the setup pages that there is none. */
export function useSetupAddress(origin: string, enabled: boolean): UseQueryResult<SetupAddress, ApiError> {
  return useQuery({ queryKey: ['setup-address', origin], enabled, queryFn: () => getSetupAddress(origin) })
}
