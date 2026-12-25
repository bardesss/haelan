import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import { RawArchive } from '../src/store/rawArchive.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { SyncStateStore } from '../src/store/syncState.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import { dayWindows, startOfLocalDay } from '../src/sync/windows.ts'
import { RateLimitedError, TransientError } from '../src/errors.ts'
import { runBackfill } from '../src/sync/runBackfill.ts'
import type { HealthClient, ListInput, ListResult } from '../src/api/client.ts'
import type { JobDeps } from '../src/sync/runJob.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

// 2026-03-01T12:00:00Z, a Sunday, comfortably away from a DST boundary in Europe/Amsterdam.
const NOW_MS = 1_772_366_400_000
const DAY_MS = 86_400_000
const AMS = 'Europe/Amsterdam'

let fixture: TestDatabase
let syncState: SyncStateStore

beforeEach(() => {
  fixture = createTestDatabase()
  seedPerson(fixture.db, 'p1', { timezone: AMS })
  syncState = new SyncStateStore(fixture.db)
})
afterEach(() => fixture.cleanup())

interface RecordedWindow { startMs: number, endMs: number }

// A client that records the window it was asked for and answers with nothing. runJob's own
// tests cover mapping; what a backfill test has to see is which windows were walked, in which
// order, and where the walk stopped.
function buildDeps(ctx: TestDatabase): {
  deps: JobDeps & { client: { failNextWith: Error | null, unreadablePages: number } }
  windows: RecordedWindow[]
} {
  const windows: RecordedWindow[] = []
  const client = {
    failNextWith: null as Error | null,
    unreadablePages: 0,
    async listDataPoints(input: ListInput): Promise<ListResult> {
      windows.push({ startMs: input.windowStartMs, endMs: input.windowEndMs })
      if (client.failNextWith) {
        const error = client.failNextWith
        client.failNextWith = null
        throw error
      }
      return { payloadIds: [], bodies: [], repeated: [], fetchEpisodeId: 'call', pointCount: 0, unreadablePages: client.unreadablePages ?? 0, pagesFetched: 1, attempts: 1, lastRetriedStatus: null }
    },
  }
  const deps = {
    db: ctx.db,
    archive: new RawArchive(ctx.db),
    sources: new SourceRegistry(ctx.db),
    syncState: new SyncStateStore(ctx.db),
    client: client as unknown as HealthClient & { failNextWith: Error | null, unreadablePages: number },
    now: () => NOW_MS,
  } as JobDeps & { client: { failNextWith: Error | null, unreadablePages: number } }
  return { deps, windows }
}

describe('runBackfill', () => {
  it('walks backwards from today rather than forwards from the horizon', async () => {
    const { deps, windows } = buildDeps(fixture)
    await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 3, deps,
    })
    expect(windows).toHaveLength(3)
    // Descending: the most recent day is fetched first, so an interrupted backfill has the
    // data a dashboard is most likely to be asked for.
    expect(windows[0]!.startMs).toBeGreaterThan(windows[1]!.startMs)
    expect(windows[1]!.startMs).toBeGreaterThan(windows[2]!.startMs)
  })

  it('records the cursor after every window, so a restart resumes rather than restarts', async () => {
    const { deps, windows } = buildDeps(fixture)
    await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 3, deps,
    })
    const cursor = syncState.get('p1', 'weight')?.backfillCursorMs
    expect(cursor).toBe(windows.at(-1)!.startMs)
  })

  it('resumes from the stored cursor instead of starting at today again', async () => {
    // A stored cursor is always a local midnight; a mid-day one would read as written under another zone.
    const cursor = startOfLocalDay(NOW_MS - 10 * DAY_MS, AMS)
    syncState.setBackfillCursor({ personId: 'p1', dataType: 'weight', cursorMs: cursor, nowMs: NOW_MS })
    const { deps, windows } = buildDeps(fixture)
    await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 2, deps,
    })
    expect(windows[0]!.endMs).toBe(cursor)
  })

  for (const zone of ['America/New_York', 'Asia/Tokyo']) {
    it(`leaves no gap when the person moves from Amsterdam to ${zone} mid backfill`, async () => {
      const cursor = startOfLocalDay(NOW_MS - 10 * DAY_MS, AMS)
      syncState.setBackfillCursor({ personId: 'p1', dataType: 'weight', cursorMs: cursor, nowMs: NOW_MS })
      const { deps, windows } = buildDeps(fixture)
      await runBackfill({
        personId: 'p1', timezone: zone, dataType: dataTypeById('weight')!,
        nowMs: NOW_MS, horizonDays: 1825, batchDays: 2, deps,
      })
      expect(windows[0]!.startMs).toBe(startOfLocalDay(cursor - 1, zone))
      expect(windows[0]!.endMs).toBeGreaterThanOrEqual(cursor)
      expect(windows[1]!.endMs).toBe(windows[0]!.startMs)
    })
  }

  it('still leaves today alone on a first run, with no stored cursor', async () => {
    const { deps, windows } = buildDeps(fixture)
    await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 1, deps,
    })
    expect(windows[0]!.endMs).toBe(startOfLocalDay(NOW_MS, AMS))
  })

  it('stops at the horizon it was handed rather than one baked into the type', async () => {
    const { deps, windows } = buildDeps(fixture)
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 2, batchDays: 50, deps,
    })
    expect(windows.length).toBeLessThanOrEqual(3)
    expect(result).toMatchObject({ complete: true, stoppedBecause: 'horizon' })
    expect(syncState.get('p1', 'weight')?.backfillCompleteAtMs).not.toBeNull()
  })

  it('does nothing once the backfill is already complete', async () => {
    syncState.markBackfillComplete({ personId: 'p1', dataType: 'weight', nowMs: NOW_MS })
    const { deps, windows } = buildDeps(fixture)
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 3, deps,
    })
    expect(windows).toHaveLength(0)
    expect(result).toMatchObject({ complete: true, stoppedBecause: 'horizon' })
  })

  it('yields after batchDays so one type cannot hold the runner for an hour', async () => {
    const { deps, windows } = buildDeps(fixture)
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 4, deps,
    })
    expect(windows).toHaveLength(4)
    expect(result).toMatchObject({ complete: false, stoppedBecause: 'batch' })
    expect(syncState.get('p1', 'weight')?.backfillCompleteAtMs ?? null).toBeNull()
  })

  it('never moves the high water mark backwards', async () => {
    syncState.recordSuccess({ personId: 'p1', dataType: 'weight', highWaterMs: NOW_MS, nowMs: NOW_MS })
    const { deps } = buildDeps(fixture)
    await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 3, deps,
    })
    // recordSuccess takes the max, and every backfill window is in the past. A mark that went
    // backwards here would make the trailing sync re-fetch the whole gap every night.
    expect(syncState.get('p1', 'weight')?.highWaterMs).toBe(NOW_MS)
  })

  it('stops the walk when a window fails rather than marching to the horizon on errors', async () => {
    const { deps, windows } = buildDeps(fixture)
    deps.client.failNextWith = new Error('boom')
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 10, deps,
    })
    expect(result.stoppedBecause).toBe('error')
    expect(windows.length).toBeLessThan(10)
  })

  it('stops the walk with rate_limited when the client gave up on a 429', async () => {
    const { deps, windows } = buildDeps(fixture)
    deps.client.failNextWith = new RateLimitedError('429', null)
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 10, deps,
    })
    expect(result.stoppedBecause).toBe('rate_limited')
    expect(result.complete).toBe(false)
    expect(windows).toHaveLength(1)
  })

  it('walks past a window sync already skipped instead of stopping on it', async () => {
    const { deps, windows } = buildDeps(fixture)
    const cursorMs = startOfLocalDay(NOW_MS - 10 * DAY_MS, AMS)
    syncState.setBackfillCursor({ personId: 'p1', dataType: 'weight', cursorMs, nowMs: NOW_MS })
    const bad = dayWindows({ fromMs: cursorMs - DAY_MS - 3_600_000, toMs: cursorMs, timezone: AMS })
      .filter((w) => w.endMs <= cursorMs).at(-1)!
    for (let run = 0; run < 3; run++) {
      syncState.recordWindowFailure({
        personId: 'p1', dataType: 'weight',
        window: { startMs: bad.startMs, endMs: bad.endMs, localDate: bad.localDate },
        error: new TransientError('boom'), nowMs: NOW_MS,
      })
    }
    deps.client.failNextWith = new Error('boom')
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 3, deps,
    })
    expect(result.stoppedBecause).toBe('batch')
    expect(windows).toHaveLength(3)
  })

  it('skips a type the API cannot list at all', async () => {
    const { deps, windows } = buildDeps(fixture)
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('floors')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 10, deps,
    })
    expect(windows).toHaveLength(0)
    expect(result.complete).toBe(true)
  })

  it('reports every window it finished to a progress subscriber', async () => {
    const { deps } = buildDeps(fixture)
    const seen: string[] = []
    deps.onProgress = (event) => seen.push(event.kind)
    await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 2, deps,
    })
    expect(seen.filter((kind) => kind === 'window_done')).toHaveLength(2)
  })

  it('does not lose a window because a subscriber threw', async () => {
    const { deps, windows } = buildDeps(fixture)
    deps.onProgress = () => { throw new Error('the SSE client went away') }
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 2, deps,
    })
    expect(windows).toHaveLength(2)
    expect(result.stoppedBecause).toBe('batch')
  })
  it('stops walking back when a window comes back unreadable', async () => {
    // A backfill is one shot: it marks itself complete and never returns. Marching backwards
    // through five years of days while every response is a shape we cannot read would advance
    // the cursor over all of them and then declare the history collected.
    const { deps, windows } = buildDeps(fixture)
    deps.client.unreadablePages = 1
    const result = await runBackfill({
      personId: 'p1', timezone: AMS, dataType: dataTypeById('weight')!,
      nowMs: NOW_MS, horizonDays: 1825, batchDays: 20, deps,
    })
    expect(windows).toHaveLength(1)
    expect(result.stoppedBecause).toBe('error')
    expect(result.complete).toBe(false)
  })

})
