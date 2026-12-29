import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult } from '@tanstack/react-query'
import { apiSend } from '../api/client.js'
import type { ApiError } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import type { Session } from '../auth/session.js'
import { connectorTokensKey } from './useConnectorTokens.js'
import { mcpTokensKey } from './useMcpTokens.js'

/** What one row of Settings saves. The route leaves a field that is not sent as it is. */
export type ProfileEdit = Partial<Pick<Session,
  | 'displayName' | 'username' | 'timezone' | 'birthDate' | 'sex'
  | 'sleepTargetMinutes' | 'sleepUseBaseline' | 'quickLogEnabled' | 'followPhoneZone'>>

/** Every field as stored now, and whether a new zone left this person's days waiting for a rebuild:
 *  known only to the server, which compares with what it had. */
export type SavedProfile = Required<ProfileEdit> & { rebuildPending: boolean }

/**
 * Saves part of the caller's own profile. There is no query beside it: the session carries these
 * fields, and the whole app reads them there. `onSaved` runs once the server has stored it.
 */
export function useSaveProfile(onSaved?: (saved: SavedProfile, sent: ProfileEdit) => void): UseMutationResult<SavedProfile, ApiError, ProfileEdit> {
  const queryClient = useQueryClient()
  const rereadSession = (): void => { void queryClient.invalidateQueries({ queryKey: queryKeys.session() }) }
  return useMutation({
    mutationFn: (input) => apiSend<SavedProfile>('PUT', '/api/profile', input),
    onSuccess: (saved, input) => {
      // The stored values at once, so a row never shows the old one again while the session is read.
      // Only what was sent: the rest of this answer can be older than another row's save.
      const stored = Object.fromEntries((Object.keys(input) as (keyof ProfileEdit)[]).map((name) => [name, saved[name]]))
      queryClient.setQueryData<Session>(queryKeys.session(), (known) => known && { ...known, ...stored })
      rereadSession()
      // The Log button stands or falls with a field of the glance (routes/v1/glance.ts).
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === 'person' && query.queryKey[2] === 'glance',
      })
      // Body age says what is missing, and links here for it.
      if (input.birthDate !== undefined || input.sex !== undefined) {
        void queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] === 'person' && query.queryKey[2] === 'body-age',
        })
      }
      onSaved?.(saved, input)
    },
    // The route stores the name before it can refuse the username. Not when the server was never
    // reached: the reading would fail too, and the shell then puts its error screen over the form.
    onError: (error, input) => {
      if (error.status !== null && error.status < 500 && input.displayName !== undefined && input.username !== undefined) rereadSession()
    },
  })
}

/**
 * Replaces the caller's own password, current one included.
 *
 * The session survives on purpose (the route's own comment on why), but the tokens of AI agents
 * and connected apps do not, so both lists are read again.
 *
 * A wrong current password comes back as an ApiError of kind 'forbidden', not 'unauthorized' -
 * which matters more than it looks, because queryClient.tsx signs the reader out on a 401. Getting
 * your own password wrong must not end the session you were using to change it.
 */
export function useChangePassword(): UseMutationResult<void, ApiError, { currentPassword: string, newPassword: string }> {
  const queryClient = useQueryClient()
  const personId = useSession().data?.personId
  return useMutation({
    mutationFn: (input) => apiSend<void>('PUT', '/api/profile/password', input),
    onSuccess: () => {
      if (personId === undefined) return
      void queryClient.invalidateQueries({ queryKey: mcpTokensKey(personId) })
      void queryClient.invalidateQueries({ queryKey: connectorTokensKey(personId) })
    },
  })
}

/**
 * An admin setting another member's password, for the member who is locked out of theirs and whom
 * this instance has no way to mail a link to.
 *
 * Invalidates nothing: GET /api/members reports state,
 * not passwords, so no row on the list changes. Household.tsx says so in its own result line instead.
 */
export function useResetMemberPassword(): UseMutationResult<void, ApiError, { accountId: string, password: string }> {
  return useMutation({
    mutationFn: (input) => apiSend<void>('POST', `/api/members/${input.accountId}/password`, { password: input.password }),
  })
}
