import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult } from '@tanstack/react-query'
import { apiSend } from '../api/client.js'
import type { ApiError } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'

/**
 * What PUT /api/profile answers: the seven fields as they were stored, and whether the timezone
 * write left this person's derived rows waiting on a rebuild.
 *
 * `rebuildPending` is a fact about the instance rather than about the request, which is why it is
 * read off the response rather than guessed at from what the panel sent: the route only marks a
 * rebuild when the stored zone actually moved, and a form that submits all three fields every time
 * cannot tell the difference from its own side.
 */
export interface SavedProfile {
  displayName: string
  username: string
  timezone: string
  birthDate: string | null
  sex: 'male' | 'female' | null
  sleepTargetMinutes: number
  sleepUseBaseline: boolean
  quickLogEnabled: boolean
  followPhoneZone: boolean
  rebuildPending: boolean
}

export interface ProfileEdit {
  displayName: string
  username: string
  timezone: string
  birthDate: string | null
  sex: 'male' | 'female' | null
  // Optional, unlike the stored answer in SavedProfile: a number input cleared mid-edit holds ''
  // rather than a number, and Number('') is 0, which is outside the range the store accepts. An
  // absent field is what the route already reads as "leave it alone" (its three answers rule), so
  // a field the reader is midway through retyping is omitted from the body rather than sent as
  // something the store would refuse. The panel's own `changed` comparison keeps the save button
  // disabled while the draft holds nothing, so the omission is a second line of defence rather
  // than the mechanism.
  sleepTargetMinutes?: number
  // Required, unlike the target above: a checkbox always holds a boolean, never the empty
  // string a cleared number input holds, so there is no mid-edit state to omit.
  sleepUseBaseline: boolean
  // Same shape as sleepUseBaseline, and for the same reason: a checkbox, never mid-edit.
  quickLogEnabled: boolean
  // Whether today follows the phone's zone. A checkbox too; cheap on the server (no rebuild).
  followPhoneZone: boolean
}

/**
 * The caller's own display name, username, timezone, birth date, sex and sleep preferences. No query beside it: GET
 * /api/auth/me already carries all five, and a second route answering the same values is a second
 * thing to keep in step. That is also why this invalidates the session key rather than one of its
 * own - the Shell, the rail and every day boundary the browser resolves read the session, and a
 * rename that left them showing the old name would look like the save had failed.
 */
export function useSaveProfile(): UseMutationResult<SavedProfile, ApiError, ProfileEdit> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input) => apiSend<SavedProfile>('PUT', '/api/profile', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session() })
      // The quickLogEnabled switch (M9c) rides on the glance's own `log` field
      // (routes/v1/glance.ts), which the dashboard has already cached under the old answer. Without
      // this a reader who just flipped the switch would need a reload before the Log button (or
      // its absence) caught up, the same gap invalidateAffected's own comment on the glance
      // describes for an override write.
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === 'person' && query.queryKey[2] === 'glance',
      })
    },
  })
}

/**
 * Replaces the caller's own password, current one included.
 *
 * Invalidates nothing: no field any screen shows changes, and the session survives on purpose (the
 * route's own comment on why). An invalidation here would only make the page flicker to say
 * nothing happened.
 *
 * A wrong current password comes back as an ApiError of kind 'forbidden', not 'unauthorized' -
 * which matters more than it looks, because queryClient.tsx signs the reader out on a 401. Getting
 * your own password wrong must not end the session you were using to change it.
 */
export function useChangePassword(): UseMutationResult<void, ApiError, { currentPassword: string, newPassword: string }> {
  return useMutation({
    mutationFn: (input) => apiSend<void>('PUT', '/api/profile/password', input),
  })
}

/**
 * An admin setting another member's password, for the member who is locked out of theirs and whom
 * this instance has no way to mail a link to.
 *
 * Invalidates nothing for the same reason the one above does not: GET /api/members reports state,
 * not passwords, so no row on the list changes. Household.tsx says so in its own result line instead.
 */
export function useResetMemberPassword(): UseMutationResult<void, ApiError, { accountId: string, password: string }> {
  return useMutation({
    mutationFn: (input) => apiSend<void>('POST', `/api/members/${input.accountId}/password`, { password: input.password }),
  })
}
