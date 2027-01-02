import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { apiGet, apiSend } from '../api/client.js'
import type { ApiError } from '../api/client.js'
import { queryKeys } from '../api/queryKeys.js'
import { useSession } from '../auth/session.js'
import type { McpTokenRow } from './useMcpTokens.js'

/** What a token for an AI agent has, and the name its workouts get as their source. `mcpTokenWorks` counts for both. */
export interface ConnectorTokenRow extends McpTokenRow { sourceName: string }

export interface MintedConnectorToken { token: ConnectorTokenRow, secret: string }

/** With the person in it, for the reason mcpTokensKey gives. */
export function connectorTokensKey(personId: string): readonly unknown[] { return queryKeys.resource(personId, 'connector-tokens') }

/** `pollMs` reads the list again that often, for a page that waits until a token is used. */
export function useConnectorTokens({ pollMs }: { pollMs?: number } = {}): UseQueryResult<{ tokens: ConnectorTokenRow[] }> {
  const personId = useSession().data?.personId
  return useQuery({
    queryKey: connectorTokensKey(personId ?? ''),
    queryFn: () => apiGet<{ tokens: ConnectorTokenRow[] }>('/api/profile/connector-tokens'),
    enabled: personId !== undefined,
    refetchInterval: pollMs ?? false,
  })
}

/** The secret is in this answer and in no other. The page keeps it in its own state, and nothing writes it to the cache. */
export function useCreateConnectorToken(): UseMutationResult<MintedConnectorToken, ApiError, { label: string, sourceName: string, days: number }> {
  const queryClient = useQueryClient()
  const personId = useSession().data?.personId
  return useMutation({
    mutationFn: (input) => apiSend<MintedConnectorToken>('POST', '/api/profile/connector-tokens', input),
    // The mutation cache holds the answer too, and by default for five minutes after it was let go.
    gcTime: 0,
    onSuccess: () => {
      if (personId !== undefined) void queryClient.invalidateQueries({ queryKey: connectorTokensKey(personId) })
    },
  })
}

export function useRevokeConnectorToken(): UseMutationResult<void, ApiError, { id: string }> {
  const queryClient = useQueryClient()
  const personId = useSession().data?.personId
  return useMutation({
    mutationFn: (input) => apiSend<void>('DELETE', `/api/profile/connector-tokens/${input.id}`),
    // Written at once: a list that cannot be read again must not go on calling this token a working one.
    onSuccess: (_answer, { id }) => {
      if (personId === undefined) return
      queryClient.setQueryData<{ tokens: ConnectorTokenRow[] }>(connectorTokensKey(personId), (known) => known && {
        ...known,
        tokens: known.tokens.map((row) => (row.id === id ? { ...row, revokedAtMs: Date.now(), revokedReason: 'manual' as const } : row)),
      })
      void queryClient.invalidateQueries({ queryKey: connectorTokensKey(personId) })
    },
  })
}
