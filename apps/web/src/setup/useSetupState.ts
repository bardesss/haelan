import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type { ApiError } from '../api/client.js'
import { getSetupState } from './api.js'
import type { SetupState } from './api.js'

/** One entry for the whole server: this is not about one person. */
export function setupStateKey(): readonly unknown[] {
  return ['setup-state']
}

/** What the server has been set up with. Open to everyone, also without a session. */
export function useSetupState(): UseQueryResult<SetupState, ApiError> {
  return useQuery({ queryKey: setupStateKey(), queryFn: getSetupState })
}
