import { describe, expect, it } from 'vitest'
import { composeStatus, shownByDefault } from '../src/api/statusPanel.ts'
import type { StatusInput } from '../src/api/statusPanel.ts'

const RUN = { running: false, lastFinishedAtMs: 1_000, lastRowsWritten: 0, lastFailed: 0, cooldownRemainingMs: 0 }
function input(over: Partial<StatusInput> = {}): StatusInput {
  return {
    today: '2026-09-24', nowMs: 10_000_000,
    google: { state: 'connected' }, run: RUN,
    phone: { lastUploadAtMs: null, sourceIds: new Set() },
    apps: { lastDeliveryAtMs: null, sourceIds: new Set() },
    activity: [], names: new Map(), choices: new Map(), syncFailures: [],
    ...over,
  }
}
const seen = (
  sourceId: string, lastReportedDate: string | null, status: 'reporting' | 'stale' | 'unjudged' = 'reporting',
  continuedElsewhere = false, routineMetrics: string[] = [],
) => ({ sourceId, lastReportedDate, status, continuedElsewhere, routineMetrics })

describe('shownByDefault', () => {
  it('shows a date exactly on the 30-day boundary', () => {
    expect(shownByDefault('2026-08-25', '2026-09-24')).toBe(true)
  })

  it('hides a date one day past the 30-day boundary', () => {
    expect(shownByDefault('2026-08-24', '2026-09-24')).toBe(false)
  })

  it('hides a null lastReportedDate', () => {
    expect(shownByDefault(null, '2026-09-24')).toBe(false)
  })
})

describe('composeStatus', () => {
  it('shows no connection a household does not have', () => {
    const panel = composeStatus(input({ google: { state: 'none' } }))
    expect(panel.connections).toEqual([])
    expect(panel.sync).toBeNull()
  })

  it('drops Google-attributed devices without counting them hidden when Google state is none', () => {
    const panel = composeStatus(input({
      google: { state: 'none' },
      activity: [seen('old-google-device', '2026-09-20')],
    }))
    expect(panel.connections).toEqual([])
    expect(panel.hiddenDevices).toBe(0)
  })

  it('puts a device under the phone when the phone delivered it, and everything else under Google', () => {
    const panel = composeStatus(input({
      phone: { lastUploadAtMs: 9_000_000, sourceIds: new Set(['hc-watch']) },
      activity: [seen('fitbit-watch', '2026-09-24'), seen('hc-watch', '2026-09-23')],
    }))
    expect(panel.connections.map((c) => [c.kind, c.devices.map((d) => d.sourceId)]))
      .toEqual([['google', ['fitbit-watch']], ['phone', ['hc-watch']]])
  })

  it('shows a source by default only if it reported in the last 30 days', () => {
    const panel = composeStatus(input({ activity: [seen('recent', '2026-08-26'), seen('old', '2026-08-24')] }))
    expect(panel.connections[0]!.devices.map((d) => d.sourceId)).toEqual(['recent'])
    expect(panel.hiddenDevices).toBe(1)
  })

  it('lets an explicit choice override the default either way', () => {
    const panel = composeStatus(input({
      activity: [seen('recent', '2026-09-24'), seen('old', '2025-01-01')],
      choices: new Map([['recent', false], ['old', true]]),
    }))
    expect(panel.connections[0]!.devices.map((d) => [d.sourceId, d.choice])).toEqual([['old', true]])
  })

  it('counts a stale visible device as a problem, and a continued or hidden one as none', () => {
    const panel = composeStatus(input({
      activity: [
        seen('dead', '2026-09-01', 'stale'),
        seen('renamed', '2026-09-01', 'stale', true),
        seen('hiddenDead', '2026-09-01', 'stale'),
      ],
      choices: new Map([['hiddenDead', false]]),
    }))
    expect(panel.connections[0]!.devices.map((d) => [d.sourceId, d.stale])).toEqual([['dead', true], ['renamed', false]])
    expect(panel.problems).toBe(1)
  })

  it('flags a revoked Google connection and keeps its Sync out', () => {
    const panel = composeStatus(input({ google: { state: 'revoked' } }))
    expect(panel.connections[0]).toMatchObject({ kind: 'google', problem: 'revoked' })
    expect(panel.problems).toBe(1)
  })

  it('flags a run that had failures', () => {
    const panel = composeStatus(input({ run: { ...RUN, lastFailed: 2 } }))
    expect(panel.connections[0]!.problem).toBe('sync_failed')
  })

  it('flags a phone that has not uploaded for more than a day', () => {
    const quiet = composeStatus(input({ phone: { lastUploadAtMs: 10_000_000 - 24 * 3_600_000 - 1, sourceIds: new Set() } }))
    const fine = composeStatus(input({ phone: { lastUploadAtMs: 10_000_000 - 24 * 3_600_000, sourceIds: new Set() } }))
    expect(quiet.connections.find((c) => c.kind === 'phone')!.problem).toBe('phone_quiet')
    expect(fine.connections.find((c) => c.kind === 'phone')!.problem).toBeNull()
  })

  it('names devices by their alias-resolved name and orders them most recent first', () => {
    const panel = composeStatus(input({
      activity: [seen('a', '2026-09-20'), seen('b', '2026-09-24')],
      names: new Map([['a', 'Scale'], ['b', 'Watch']]),
    }))
    expect(panel.connections[0]!.devices.map((d) => d.name)).toEqual(['Watch', 'Scale'])
  })

  it('lists what a stale device reported routinely, and nothing for a device that is not stale', () => {
    // 'renamed' carries a routine list too, since continuedElsewhere was judged over it, and
    // 'reporting' is handed one to prove the gate is the verdict rather than the input's shape.
    const panel = composeStatus(input({
      activity: [
        seen('dead', '2026-09-01', 'stale', false, ['heart_rate', 'steps']),
        seen('renamed', '2026-09-01', 'stale', true, ['steps']),
        seen('fine', '2026-09-24', 'reporting', false, ['steps']),
      ],
    }))
    expect(panel.connections[0]!.devices.map((d) => [d.sourceId, d.metrics])).toEqual([
      ['fine', []], ['dead', ['heart_rate', 'steps']], ['renamed', []],
    ])
  })

  it('lists the failing data types on the Google connection, newest error first', () => {
    const panel = composeStatus(input({
      run: { ...RUN, lastFailed: 3 },
      // Neither in time order nor in the reverse of it, and the answer is not alphabetical either,
      // so no accidental order - input, reversed or by id - can pass for newest first.
      syncFailures: [
        { dataType: 'steps', lastError: '[transient] 503 listing steps', lastErrorAtMs: 1_000 },
        // Never timestamped: a row that somehow counts failures with no error time sorts last
        // rather than first, since "newest" cannot be claimed for it.
        { dataType: 'sleep', lastError: null, lastErrorAtMs: null },
        { dataType: 'weight', lastError: '[schema_drift] 400 listing weight', lastErrorAtMs: 3_000 },
      ],
    }))
    expect(panel.connections[0]!.failures).toEqual([
      { dataType: 'weight', lastError: '[schema_drift] 400 listing weight', lastErrorAtMs: 3_000 },
      { dataType: 'steps', lastError: '[transient] 503 listing steps', lastErrorAtMs: 1_000 },
      { dataType: 'sleep', lastError: null, lastErrorAtMs: null },
    ])
  })

  it('carries an empty failures list on Google when nothing fails, and none on the phone', () => {
    const panel = composeStatus(input({ phone: { lastUploadAtMs: 9_000_000, sourceIds: new Set() } }))
    expect(panel.connections.map((c) => [c.kind, c.failures])).toEqual([['google', []], ['phone', undefined]])
  })

  const MISSING = { dataTypes: ['electrocardiogram'], scopes: ['https://www.googleapis.com/auth/googlehealth.ecg.readonly'] }

  it('says a permission is missing when nothing else is wrong', () => {
    const panel = composeStatus(input({ missingPermission: MISSING }))
    expect(panel.connections[0]).toMatchObject({ problem: 'missing_permission', missingPermission: MISSING })
    expect(panel.problems).toBe(1)
  })

  it('lets a failed sync or a dead connection name the problem first', () => {
    const failed = composeStatus(input({ run: { ...RUN, lastFailed: 1 }, missingPermission: MISSING }))
    expect(failed.connections[0]).toMatchObject({ problem: 'sync_failed', missingPermission: MISSING })
    // Reconnecting is already the answer to a revoked grant, so its scopes are not a second one.
    const revoked = composeStatus(input({ google: { state: 'revoked' }, missingPermission: MISSING }))
    expect(revoked.connections[0]).toMatchObject({ problem: 'revoked', missingPermission: null })
  })

  it('does not reorder the caller\'s own failures array', () => {
    const failures = [
      { dataType: 'steps', lastError: 'a', lastErrorAtMs: 1 },
      { dataType: 'sleep', lastError: 'b', lastErrorAtMs: 2 },
    ]
    composeStatus(input({ syncFailures: failures }))
    expect(failures.map((f) => f.dataType)).toEqual(['steps', 'sleep'])
  })
})

describe('composeStatus, one line per device', () => {
  const group = (name: string, sourceIds: string[], ownIds = sourceIds) => ({ name, defaultName: null, sourceIds, ownIds })
  const both = (over: Partial<StatusInput>) => composeStatus(input({
    phone: { lastUploadAtMs: 9_000_000, sourceIds: new Set(['hc']) },
    groups: [group('Watch', ['g', 'hc'])], ...over,
  }))
  const lines = (panel: ReturnType<typeof composeStatus>) =>
    panel.connections.map((c) => [c.kind, c.devices.map((d) => [d.sourceId, d.name, d.lastReportedDate])])

  it('puts a device under the connection that brought its last day in', () => {
    expect(lines(both({ activity: [seen('g', '2026-09-20'), seen('hc', '2026-09-23')] })))
      .toEqual([['google', []], ['phone', [['hc', 'Watch', '2026-09-23']]]])
    expect(lines(both({ activity: [seen('g', '2026-09-24'), seen('hc', '2026-09-23')] })))
      .toEqual([['google', [['g', 'Watch', '2026-09-24']]], ['phone', []]])
    // On one day the source highest in the order, which is the first of the group.
    expect(lines(both({ activity: [seen('hc', '2026-09-23'), seen('g', '2026-09-23')] }))[0]![1]).toHaveLength(1)
  })

  it('is quiet only when none of its sources reports', () => {
    const half = both({ activity: [seen('g', '2026-09-23', 'stale', false, ['steps']), seen('hc', '2026-09-20')] })
    expect([half.problems, half.connections[0]!.devices[0]!.stale, half.connections[0]!.devices[0]!.metrics]).toEqual([0, false, []])
    const whole = both({ activity: [seen('g', '2026-09-10', 'stale', false, ['steps']), seen('hc', '2026-09-01', 'stale', false, ['weight'])] })
    expect([whole.problems, whole.connections[0]!.devices[0]!.metrics]).toEqual([1, ['steps']])
  })

  it('counts a hidden device once, and goes by the choice of the row it is on', () => {
    const activity = [seen('g', '2026-09-23'), seen('hc', '2026-09-23')]
    expect(both({ activity, choices: new Map([['g', false], ['hc', false]]) }).hiddenDevices).toBe(1)
    const joined = [group('Watch', ['g', 'hc'], ['g'])]
    expect(both({ activity, groups: joined, choices: new Map([['hc', false]]) }).hiddenDevices).toBe(0)
    expect(both({ activity, groups: joined, choices: new Map([['g', false]]) }).hiddenDevices).toBe(1)
    expect(both({ activity: [seen('g', '2025-01-01')] }).hiddenDevices).toBe(1)
  })

  it('leaves out the source of a connection that is gone', () => {
    const panel = both({ google: { state: 'none' }, activity: [seen('g', '2026-09-24'), seen('hc', '2026-09-23')] })
    expect(lines(panel)).toEqual([['phone', [['hc', 'Watch', '2026-09-23']]]])
    expect(both({ google: { state: 'none' }, activity: [seen('g', '2026-09-24')] }).hiddenDevices).toBe(0)
  })
})

describe('a connected app', () => {
  const TODAY = '2026-09-24'
  const apps = { lastDeliveryAtMs: 9_500_000, sourceIds: new Set(['gym']) }
  const lines = (over: Partial<StatusInput>) => composeStatus(input({ apps, ...over })).connections
    .map((c) => [c.kind, c.devices.map((d) => d.sourceId)])

  it('has a connection of its own beside Google and the phone', () => {
    const over = {
      phone: { lastUploadAtMs: 9_000_000, sourceIds: new Set(['hc']) },
      activity: [seen('watch', TODAY), seen('hc', TODAY), seen('gym', TODAY)],
    }
    expect(lines(over)).toEqual([['google', ['watch']], ['phone', ['hc']], ['apps', ['gym']]])
    const panel = composeStatus(input({ apps, ...over }))
    expect(panel.connections[2]).toEqual({
      kind: 'apps', lastDeliveryAtMs: 9_500_000, problem: null, devices: [expect.objectContaining({ sourceId: 'gym' })],
    })
    expect(panel.problems).toBe(0)
  })

  it.each(['connected', 'revoked', 'credentials_unreadable'] as const)('is not under Google when that is %s', (state) => {
    expect(lines({ google: { state }, activity: [seen('gym', TODAY)] })).toEqual([['google', []], ['apps', ['gym']]])
  })

  it('is the one connection when nothing else is there, with nothing to sync', () => {
    const over = { google: { state: 'none' as const }, activity: [seen('old-google-device', TODAY), seen('gym', TODAY)] }
    expect(lines(over)).toEqual([['apps', ['gym']]])
    expect(composeStatus(input({ apps, ...over }))).toMatchObject({ sync: null, problems: 0, hiddenDevices: 0 })
  })

  it('is one problem when it went quiet, and none of Google', () => {
    const panel = composeStatus(input({ apps, activity: [seen('gym', '2026-09-01', 'stale', false, ['workout_count'])] }))
    expect(panel.connections.map((c) => [c.kind, c.problem])).toEqual([['google', null], ['apps', null]])
    expect(panel.connections[1]!.devices).toMatchObject([{ stale: true, metrics: ['workout_count'] }])
    expect(panel.problems).toBe(1)
  })

  it('is hidden by choice or after 30 days, and the connection stays, as that of the phone does', () => {
    const over = { google: { state: 'none' as const }, activity: [seen('gym', TODAY)], choices: new Map([['gym', false]]) }
    expect(lines(over)).toEqual([['apps', []]])
    expect(composeStatus(input({ apps, ...over })).hiddenDevices).toBe(1)
    expect(lines({ activity: [seen('gym', '2026-08-24')] })).toEqual([['google', []], ['apps', []]])
  })

  // The app also writes to Health Connect, or the person joined the two rows.
  describe('in one row with a source of the phone', () => {
    const row = (gym: ReturnType<typeof seen>, hc: ReturnType<typeof seen>, choices = new Map<string, boolean>()) => composeStatus(input({
      apps, google: { state: 'none' }, phone: { lastUploadAtMs: 9_000_000, sourceIds: new Set(['hc']) },
      activity: [gym, hc], choices,
      groups: [{ name: 'openGym', defaultName: null, sourceIds: ['hc', 'gym'], ownIds: ['hc', 'gym'] }],
    }))
    const of = (panel: ReturnType<typeof row>) => panel.connections.map((c) => [c.kind, c.devices.map((d) => [d.sourceId, d.name, d.lastReportedDate])])

    it('has a line under each', () => {
      expect(of(row(seen('gym', '2026-09-20'), seen('hc', TODAY))))
        .toEqual([['phone', [['hc', 'openGym', TODAY]]], ['apps', [['gym', 'openGym', '2026-09-20']]]])
    })

    it('shows the one that is still there when the other stopped long ago, and hides none', () => {
      const panel = row(seen('gym', TODAY), seen('hc', '2026-03-01', 'stale'))
      expect(of(panel)).toEqual([['phone', []], ['apps', [['gym', 'openGym', TODAY]]]])
      expect(panel).toMatchObject({ problems: 0, hiddenDevices: 0 })
    })

    it('is hidden from both, as one source', () => {
      const panel = row(seen('gym', TODAY), seen('hc', TODAY), new Map([['gym', false], ['hc', false]]))
      expect(of(panel)).toEqual([['phone', []], ['apps', []]])
      expect(panel.hiddenDevices).toBe(1)
    })
  })
})
