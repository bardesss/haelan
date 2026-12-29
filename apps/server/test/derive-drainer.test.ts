import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  AccountStore, ConnectorTokenStore, McpCallLog, McpTokenStore, PeopleStore, SessionStore,
  SettingsStore, SourceRegistry, SyncStateStore, openHaelan,
} from '@haelan/core'
import type { Instance } from '@haelan/core'
import type { Stores } from '../src/app.ts'
import { DRAIN_TICK_MS, drainOnce, shouldDrain } from '../src/derive/drainer.ts'
import { DrainLoop } from '../src/derive/drainLoop.ts'

describe('shouldDrain', () => {
  it('stands down while a rebuild holds the write lock', () => {
    // The boot rebuild holds the write lock for its whole run, so a second writer on the file is
    // an outage rather than a slow request.
    expect(shouldDrain({ rebuildRunning: true, queueSize: 500 })).toBe(false)
  })

  it('stays idle when nothing is queued', () => {
    expect(shouldDrain({ rebuildRunning: false, queueSize: 0 })).toBe(false)
  })

  it('drains when there is work and no rebuild', () => {
    expect(shouldDrain({ rebuildRunning: false, queueSize: 1 })).toBe(true)
  })
})

// A real instance and a real Stores, built the same way app.ts builds them, rather than a mock
// of either: drainOnce's own two jobs, the eligibility gate and the error containment, are only
// honestly checked by watching what a real DeriveQueue and a real runDerive actually did, not by
// asserting a mock was called.
function withInstance<T>(fn: (instance: Instance, stores: Stores) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'haelan-drainer-'))
  const instance = openHaelan(dir, {})
  const stores: Stores = {
    accounts: new AccountStore(instance.db),
    people: new PeopleStore(instance.db),
    sessions: new SessionStore(instance.db),
    settings: new SettingsStore(instance.db),
    credentials: instance.credentials,
    syncState: new SyncStateStore(instance.db),
    sources: new SourceRegistry(instance.db),
    archive: instance.archive,
    excludedDataTypes: instance.excludedDataTypes,
    mcpTokens: new McpTokenStore(instance.db),
    mcpCalls: new McpCallLog(instance.db),
    connectorTokens: new ConnectorTokenStore(instance.db),
    // Like credentials and archive above: the instance already owns one of these, and app.ts's
    // own construction hands the same instance-owned store on rather than building a second.
    rebuildState: instance.rebuildState,
  }
  // Closed before the directory is removed, in that order, inside one finally: an open handle
  // still on the file is what turns rmSync's cleanup into the real failure here rather than
  // whatever the test actually asserted.
  try {
    return fn(instance, stores)
  } finally {
    instance.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('drainOnce', () => {
  it('excludes a person needing a rebuild from what it derives', () => {
    withInstance((instance, stores) => {
      stores.people.create({ id: 'p1', displayName: 'Robin', timezone: 'Europe/Amsterdam', nowMs: 0 })
      stores.people.create({ id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', nowMs: 0 })
      // p2's derived rows were built by an older mapper: the same state stampBuiltVersions
      // simulates for the sync runner's own quarantine test.
      stores.people.stampBuiltVersions({ id: 'p2', mappingVersion: 0, derivationVersion: 0 })
      instance.deriveQueue.markDirty({ personId: 'p1', localDate: '2026-08-22', nowMs: 1 })
      instance.deriveQueue.markDirty({ personId: 'p2', localDate: '2026-08-22', nowMs: 2 })

      const daysDerived = drainOnce({ instance, stores, nowMs: () => 3, rebuildRunning: () => false })

      expect(daysDerived).toBe(1)
      // p1's day is gone from the queue, which only happens if runDerive claimed and cleared it.
      // p2's day is still exactly where markDirty left it, which only happens if runDerive was
      // never given p2's id to claim. Neither fact is visible from the return value alone.
      expect(instance.deriveQueue.claim(10)).toEqual([{ personId: 'p2', localDate: '2026-08-22' }])
    })
  })

  it('does not touch the queue while a rebuild is running', () => {
    withInstance((instance, stores) => {
      stores.people.create({ id: 'p1', displayName: 'Robin', timezone: 'Europe/Amsterdam', nowMs: 0 })
      instance.deriveQueue.markDirty({ personId: 'p1', localDate: '2026-08-22', nowMs: 1 })

      const daysDerived = drainOnce({ instance, stores, nowMs: () => 2, rebuildRunning: () => true })

      expect(daysDerived).toBe(0)
      // The stronger half of this test: not just that the count says nothing happened, but that
      // the day is still queued, which is the only way to tell "returned 0 without running" apart
      // from "ran, and happened to derive nothing".
      expect(instance.deriveQueue.claim(10)).toEqual([{ personId: 'p1', localDate: '2026-08-22' }])
    })
  })

  it('logs a day that will not derive and still derives the others', () => {
    withInstance((instance, stores) => {
      stores.people.create({ id: 'p1', displayName: 'Robin', timezone: 'Europe/Amsterdam', nowMs: 0 })
      instance.deriveQueue.markDirty({ personId: 'p1', localDate: '2026-08-21', nowMs: 1 })
      instance.deriveQueue.markDirty({ personId: 'p1', localDate: '2026-08-22', nowMs: 2 })
      instance.db.$client.exec(
        "CREATE TRIGGER poison BEFORE DELETE ON derive_queue WHEN OLD.local_date = '2026-08-21' "
        + "BEGIN SELECT RAISE(ABORT, 'poisoned day'); END",
      )
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        expect(drainOnce({ instance, stores, nowMs: () => 3, rebuildRunning: () => false })).toBe(1)
        expect(logged).toHaveBeenCalledWith('drainer: deriving p1 2026-08-21 failed, poisoned day')
      } finally {
        logged.mockRestore()
      }
    })
  })

  it('returns zero rather than throwing when derivation fails', () => {
    withInstance((instance, stores) => {
      stores.people.create({ id: 'p1', displayName: 'Robin', timezone: 'Europe/Amsterdam', nowMs: 0 })
      instance.deriveQueue.markDirty({ personId: 'p1', localDate: '2026-08-22', nowMs: 1 })

      // A settings read that fails for real, reached from inside runDerive itself once it is
      // called, rather than a mock of drainOnce or of runDerive. This is the same collaborator
      // the sync runner and the annotations drain route read through; here it is broken on
      // purpose to stand in for whatever a real derivation defect would throw.
      const brokenSettings = { get: () => { throw new Error('settings read failed') } } as unknown as Instance['settings']

      const daysDerived = drainOnce({
        instance: { ...instance, settings: brokenSettings },
        stores,
        nowMs: () => 2,
        rebuildRunning: () => false,
      })

      expect(daysDerived).toBe(0)
    })
  })
})

describe('DrainLoop', () => {
  // Fake timers rather than a real one, the same reason maintenance/tick.test.ts uses them: a
  // real setInterval costs 10 to 14ms a call on this machine, and DRAIN_TICK_MS is 30 seconds, so
  // a test that actually waited on it would be both slow and flaky. Driving the fake clock proves
  // the schedule and the stop, without either.
  it('ticks on the schedule and goes quiet once stopped', () => {
    let ticks = 0
    const loop = new DrainLoop({
      instance: { deriveQueue: { size: () => { ticks++; return 0 } } } as never,
      stores: { people: { list: () => [] } } as never,
      nowMs: () => 0,
      rebuildRunning: () => false,
    })
    vi.useFakeTimers()
    try {
      loop.start()
      expect(ticks).toBe(0)
      vi.advanceTimersByTime(DRAIN_TICK_MS)
      expect(ticks).toBe(1)
      vi.advanceTimersByTime(DRAIN_TICK_MS)
      expect(ticks).toBe(2)

      loop.stop()
      vi.advanceTimersByTime(DRAIN_TICK_MS * 3)
      expect(ticks).toBe(2)
    } finally {
      loop.stop()
      vi.useRealTimers()
    }
  })

  // start() is called once from index.ts today, but the guard is what keeps a future second call
  // (a restart of a component that already holds a loop, say) from leaking a timer stop() can no
  // longer reach - the same guard MaintenanceTick.start() carries for the same reason.
  it('does not arm a second timer if started twice', () => {
    const loop = new DrainLoop({
      instance: { deriveQueue: { size: () => 0 } } as never,
      stores: { people: { list: () => [] } } as never,
      nowMs: () => 0,
      rebuildRunning: () => false,
    })
    vi.useFakeTimers()
    try {
      loop.start()
      loop.start()
      expect(vi.getTimerCount()).toBe(1)
    } finally {
      loop.stop()
      vi.useRealTimers()
    }
  })
})
