import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { getSyncStatus } from './api.js'
import type { BackfillSummary, SyncStatus } from './api.js'

const DAY_MS = 86_400_000
const KEY = ['setup-sync'] as const

/** How far back one kind has come, as a part of how far it has to go. */
export function reached({ complete, cursorMs, horizonDays }: BackfillSummary, nowMs: number): number {
  if (complete) return 1
  // It has not started.
  if (cursorMs === null) return 0
  return Math.max(0, Math.min(1, (nowMs - cursorMs) / DAY_MS / horizonDays))
}

/** The average as a whole percentage. 100 is for when every kind is in, not for nearly. */
export function overallProgress(types: readonly { complete: boolean, fraction: number }[]): number {
  if (types.length === 0) return 0
  if (types.every((type) => type.complete)) return 100
  return Math.min(99, Math.floor(100 * types.reduce((sum, type) => sum + type.fraction, 0) / types.length))
}

/** The percentage of the history that is in, or null when nothing is on its way. */
export function comingIn(sync: SyncStatus | undefined, nowMs: number): number | null {
  if (sync === undefined || sync.backfill.length === 0) return null
  const percent = overallProgress(sync.backfill.map((type) => ({ complete: type.complete, fraction: reached(type, nowMs) })))
  return percent === 100 ? null : percent
}

export function useBackfillProgress(enabled: boolean): UseQueryResult<SyncStatus> {
  const queryClient = useQueryClient()
  // EventSource for live progress, with the status route as the fallback: a proxy that
  // buffers the stream would otherwise leave the page frozen at whatever it first drew.
  const query = useQuery({ queryKey: KEY, enabled, queryFn: getSyncStatus, staleTime: 0, refetchInterval: 5000 })
  useEffect(() => {
    if (!enabled) return
    const stream = new EventSource('/api/sync/events')
    stream.onmessage = (event) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(event.data as string)
      } catch {
        parsed = null
      }
      // The stream sends a whole snapshot when it opens, and single events after that.
      if (typeof parsed === 'object' && parsed !== null && 'backfill' in parsed) queryClient.setQueryData(KEY, parsed as SyncStatus)
      else void queryClient.invalidateQueries({ queryKey: KEY })
    }
    return () => { stream.close() }
  }, [enabled, queryClient])
  return query
}
