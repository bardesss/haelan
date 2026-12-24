import { and, eq, inArray } from 'drizzle-orm'
import { describe, it, expect } from 'vitest'
import { createTestDatabase, seedPerson, seedSession, readSamples } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { CompanionRecords, uncovered } from '../src/store/companionRecords.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { daily, samples, sources, sessions, companionDeletions, companionRecordSamples } from '../src/db/schema/index.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import { downsampleToMinute } from '../src/api/downsample.ts'
import type { SampleRow } from '../src/api/mapSamples.ts'
import { HealthClient } from '../src/api/client.ts'
import { runJob } from '../src/sync/runJob.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { RawArchive } from '../src/store/rawArchive.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { SyncStateStore } from '../src/store/syncState.ts'
import { body } from '../src/testing/payloads.ts'

describe('companion record links and tombstones', () => {
  it('the latest migration creates the record link and tombstone tables', () => {
    const ctx = createTestDatabase()
    const names = ctx.db.$client.prepare("select name from sqlite_master where type = 'table'").all()
      .map((r) => (r as { name: string }).name)
    expect(names).toEqual(expect.arrayContaining(['companion_record_samples', 'companion_deletions']))
    ctx.cleanup()
  })
})

const WEIGHT = dataTypeById('weight')!
const HEART_RATE = dataTypeById('heart-rate')!
const SLEEP = dataTypeById('sleep')!
const T0 = Date.parse('2026-08-18T07:00:00Z')

function tombstones(ctx: TestDatabase, ids: readonly string[]): Set<string> {
  const found = new Set<string>()
  for (let i = 0; i < ids.length; i += 500) {
    for (const r of ctx.db.select({ recordId: companionDeletions.recordId }).from(companionDeletions)
      .where(and(eq(companionDeletions.personId, 'p1'), inArray(companionDeletions.recordId, ids.slice(i, i + 500))))
      .all()) found.add(r.recordId)
  }
  return found
}

function row(over: Partial<SampleRow>): SampleRow {
  return {
    personId: 'p1', sourceId: 'phone', metric: 'weight', utcMs: T0, tzOffsetMinutes: 120,
    agg: 'raw', value: 80, n: 1, rawPayloadId: 'x', ...over,
  }
}

// Stores rows and their links the way ingest will: through sampleRefs, then link.
function store(ctx: TestDatabase, rows: SampleRow[], withLinks = true): void {
  const { db } = ctx
  for (const sourceId of new Set(rows.map((r) => r.sourceId))) {
    db.insert(sources).values({
      id: sourceId, personId: 'p1', externalId: sourceId, displayName: sourceId, kind: 'device', createdAtMs: 0,
    }).onConflictDoNothing().run()
  }
  const keys = new SampleKeys(db)
  // An upsert on the natural key, as ingest writes: a second record on the same key overwrites.
  for (const r of rows) {
    const stored = keys.sampleRefs({ ...r, rawPayloadId: null })
    db.insert(samples).values(stored).onConflictDoUpdate({
      target: [samples.personRef, samples.sourceRef, samples.metricRef, samples.utcMs, samples.aggRef],
      set: { value: stored.value, n: stored.n },
    }).run()
  }
  if (withLinks) new CompanionRecords(db).link('p1', rows, keys)
}

/** Counts how often each SQL text runs on this connection, until stop(). */
function countStatements(ctx: TestDatabase): { runs: Map<string, number>, stop: () => void } {
  const client = ctx.db.$client
  const prepare = client.prepare
  const runs = new Map<string, number>()
  client.prepare = ((source: string) => {
    const statement = prepare.call(client, source)
    for (const method of ['run', 'get', 'all', 'iterate'] as const) {
      const original = statement[method] as (...args: unknown[]) => unknown
      Object.defineProperty(statement, method, {
        value: (...args: unknown[]) => {
          runs.set(source, (runs.get(source) ?? 0) + 1)
          return original.apply(statement, args)
        },
      })
    }
    return statement
  }) as typeof client.prepare
  return { runs, stop: () => { client.prepare = prepare } }
}

/** The steps of a statement's query plan that read the link table. */
function linkSteps(ctx: TestDatabase, sql: string): string[] {
  const values = Array.from(sql.matchAll(/\?/g), () => null)
  const plan = ctx.db.$client.prepare(`explain query plan ${sql}`).all(...values) as { detail: string }[]
  const steps = plan.map((step) => step.detail).filter((detail) => detail.includes('companion_record_samples'))
  expect(steps, `no step of the plan reads the links: ${sql}`).not.toEqual([])
  return steps
}

describe('CompanionRecords', () => {
  it('deleting a weight by record id removes its row and names its day', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    store(ctx, [row({ recordId: 'hc-weight-1' })])
    store(ctx, [row({ utcMs: T0 + 3_600_000, value: 81 })], false)
    const keys = new SampleKeys(ctx.db)
    const out = new CompanionRecords(ctx.db)
      .deleteRecords({ personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-1'], nowMs: 5 }, keys)
    expect(out).toEqual({ rowsDeleted: 1, localDates: ['2026-08-18'] })
    expect(readSamples(ctx.db).map((r) => r.value)).toEqual([81])
    expect(ctx.db.select().from(companionRecordSamples).all()).toEqual([])
    ctx.cleanup()
  })

  it('deleting a heart-rate record removes every aggregate of every minute it covered', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const rows = downsampleToMinute([
      row({ metric: 'heart_rate', utcMs: T0, value: 60, recordId: 'hc-hr-1' }),
      row({ metric: 'heart_rate', utcMs: T0 + 60_000, value: 70, recordId: 'hc-hr-1' }),
    ])
    store(ctx, rows)
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: HEART_RATE, recordIds: ['hc-hr-1'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out.rowsDeleted).toBe(8)
    expect(readSamples(ctx.db)).toEqual([])
    ctx.cleanup()
  })

  it('a record linked in two uploads keeps the range of both', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const minute = (offset: number) => downsampleToMinute([
      row({ metric: 'heart_rate', utcMs: T0 + offset, value: 60, recordId: 'hc-hr-1' }),
    ])
    store(ctx, minute(0))
    store(ctx, minute(10 * 60_000))
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: HEART_RATE, recordIds: ['hc-hr-1'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out.rowsDeleted).toBe(8)
    expect(readSamples(ctx.db)).toEqual([])
    ctx.cleanup()
  })

  it('a record whose earlier chunk arrives second keeps the range of both', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const minute = (offset: number) => downsampleToMinute([
      row({ metric: 'heart_rate', utcMs: T0 + offset, value: 60, recordId: 'hc-hr-1' }),
    ])
    store(ctx, minute(10 * 60_000))
    store(ctx, minute(0))
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: HEART_RATE, recordIds: ['hc-hr-1'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out.rowsDeleted).toBe(8)
    expect(readSamples(ctx.db)).toEqual([])
    ctx.cleanup()
  })

  it('another source in the same range survives the delete', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    store(ctx, [row({ recordId: 'hc-weight-1' })])
    store(ctx, [row({ sourceId: 'scale', value: 82 })], false)
    new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-1'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(readSamples(ctx.db).map((r) => [r.sourceId, r.value])).toEqual([['scale', 82]])
    ctx.cleanup()
  })

  it('deletes ids beyond the first chunk of 500', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    store(ctx, [row({ recordId: 'hc-weight-500' })])
    const ids = Array.from({ length: 501 }, (_, i) => `hc-weight-${i}`)
    const records = new CompanionRecords(ctx.db)
    const out = records.deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ids, nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out.rowsDeleted).toBe(1)
    expect(readSamples(ctx.db)).toEqual([])
    expect(tombstones(ctx, ids).size).toBe(501)
    ctx.cleanup()
  })

  it('deleting a night removes the session by its external id', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    seedSession(ctx.db, { id: 's1', personId: 'p1', kind: 'sleep', externalId: 'hc-night-1' })
    ctx.db.update(sessions).set({ localDate: '2026-08-18' }).where(eq(sessions.id, 's1')).run()
    seedSession(ctx.db, { id: 's2', personId: 'p1', kind: 'sleep', externalId: 'hc-night-2' })
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: SLEEP, recordIds: ['hc-night-1'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out).toEqual({ rowsDeleted: 1, localDates: ['2026-08-18'] })
    expect(ctx.db.select({ id: sessions.id }).from(sessions).all()).toEqual([{ id: 's2' }])
    ctx.cleanup()
  })

  it('records a tombstone even for a record it never saw', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const records = new CompanionRecords(ctx.db)
    const out = records.deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-unknown'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(tombstones(ctx, ['hc-unknown', 'other'])).toEqual(new Set(['hc-unknown']))
    ctx.cleanup()
  })

  it('a delete keeps the row a surviving record wrote on the same key', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    store(ctx, [row({ recordId: 'hc-weight-a' })])
    store(ctx, [row({ recordId: 'hc-weight-b', value: 81 })])
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-a'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(readSamples(ctx.db).map((r) => r.value)).toEqual([81])
    expect(ctx.db.select().from(companionRecordSamples).all().map((l) => l.recordId)).toEqual(['hc-weight-b'])
    ctx.cleanup()
  })

  it('a heart-rate delete keeps only the minutes a surviving record also covers', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    store(ctx, downsampleToMinute([
      row({ metric: 'heart_rate', utcMs: T0, value: 60, recordId: 'hc-hr-a' }),
      row({ metric: 'heart_rate', utcMs: T0 + 60_000, value: 70, recordId: 'hc-hr-a' }),
    ]))
    store(ctx, downsampleToMinute([
      row({ metric: 'heart_rate', utcMs: T0 + 60_000, value: 70, recordId: 'hc-hr-b' }),
    ]))
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: HEART_RATE, recordIds: ['hc-hr-a'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out.rowsDeleted).toBe(4)
    expect(new Set(readSamples(ctx.db).map((r) => r.utcMs))).toEqual(new Set([T0 + 60_000]))
    ctx.cleanup()
  })

  it('a delete of two records on one key removes the row, since neither survives', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    store(ctx, [row({ recordId: 'hc-weight-a' })])
    store(ctx, [row({ recordId: 'hc-weight-b', value: 81 })])
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-a', 'hc-weight-b'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out).toEqual({ rowsDeleted: 1, localDates: ['2026-08-18'] })
    expect(readSamples(ctx.db)).toEqual([])
    ctx.cleanup()
  })

  it('a weight moved at the source no longer covers the days between its old and new time', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const day = 86_400_000
    store(ctx, [row({ recordId: 'hc-weight-moved' })])
    store(ctx, [row({ recordId: 'hc-weight-moved', utcMs: T0 + 4 * day })])
    store(ctx, [row({ recordId: 'hc-weight-between', utcMs: T0 + 2 * day, value: 81 })])
    new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-between'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(readSamples(ctx.db).map((r) => r.utcMs)).not.toContain(T0 + 2 * day)
    ctx.cleanup()
  })

  it('a weight moved at the source takes its old row with it and names the old day', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const day = 86_400_000
    store(ctx, [row({ recordId: 'hc-weight-moved' })])
    const keys = new SampleKeys(ctx.db)
    const moved = [row({ recordId: 'hc-weight-moved', utcMs: T0 + 4 * day })]
    store(ctx, moved, false)
    const out = new CompanionRecords(ctx.db).link('p1', moved, keys)
    expect(readSamples(ctx.db).map((r) => r.utcMs)).toEqual([T0 + 4 * day])
    expect(out).toEqual({ rowsDeleted: 1, localDates: ['2026-08-18'] })
    // So a later delete of the record leaves nothing behind.
    new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-moved'], nowMs: 5 }, keys)
    expect(readSamples(ctx.db)).toEqual([])
    ctx.cleanup()
  })

  it('a moved weight keeps the old row a live record of the same source still covers', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const day = 86_400_000
    store(ctx, [row({ recordId: 'hc-weight-moved' })])
    store(ctx, [row({ recordId: 'hc-weight-other', value: 81 })])
    const keys = new SampleKeys(ctx.db)
    const moved = [row({ recordId: 'hc-weight-moved', utcMs: T0 + 4 * day })]
    store(ctx, moved, false)
    expect(new CompanionRecords(ctx.db).link('p1', moved, keys)).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(readSamples(ctx.db).map((r) => [r.utcMs, r.value])).toEqual([[T0, 81], [T0 + 4 * day, 80]])
    ctx.cleanup()
  })

  it('two weights trading instants in one upload keep both rows', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const later = T0 + 3_600_000
    store(ctx, [row({ recordId: 'hc-weight-x' }), row({ recordId: 'hc-weight-y', utcMs: later, value: 81 })])
    const keys = new SampleKeys(ctx.db)
    const swapped = [row({ recordId: 'hc-weight-x', utcMs: later }), row({ recordId: 'hc-weight-y', value: 81 })]
    store(ctx, swapped, false)
    expect(new CompanionRecords(ctx.db).link('p1', swapped, keys)).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(readSamples(ctx.db).map((r) => [r.utcMs, r.value])).toEqual([[T0, 81], [later, 80]])
    ctx.cleanup()
  })

  it('a moved weight whose stored link is wider than one instant deletes nothing', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const day = 86_400_000
    // A link widened before 2.24.0, when every metric's link widened: it spans Monday to
    // Wednesday, and a row between them may belong to a record with no link at all.
    store(ctx, [row({ recordId: 'hc-weight-old' }), row({ recordId: 'hc-weight-old', utcMs: T0 + 2 * day })])
    store(ctx, [row({ utcMs: T0 + day, value: 81 })], false)
    const keys = new SampleKeys(ctx.db)
    expect(ctx.db.select().from(companionRecordSamples).all()).toMatchObject([{ firstUtcMs: T0, lastUtcMs: T0 + 2 * day }])
    const moved = [row({ recordId: 'hc-weight-old', utcMs: T0 + 4 * day })]
    store(ctx, moved, false)
    expect(new CompanionRecords(ctx.db).link('p1', moved, keys)).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(readSamples(ctx.db).map((r) => r.utcMs)).toEqual([T0, T0 + day, T0 + 2 * day, T0 + 4 * day])
    ctx.cleanup()
  })

  it('a heart-rate record widens and deletes nothing when a chunk is sent again', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const minute = (offset: number) => downsampleToMinute([
      row({ metric: 'heart_rate', utcMs: T0 + offset, value: 60, recordId: 'hc-hr-1' }),
    ])
    store(ctx, minute(0))
    const keys = new SampleKeys(ctx.db)
    const records = new CompanionRecords(ctx.db)
    store(ctx, minute(10 * 60_000), false)
    expect(records.link('p1', minute(10 * 60_000), keys)).toEqual({ rowsDeleted: 0, localDates: [] })
    store(ctx, minute(0), false)
    expect(records.link('p1', minute(0), keys)).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(ctx.db.select().from(companionRecordSamples).all())
      .toMatchObject([{ firstUtcMs: T0, lastUtcMs: T0 + 10 * 60_000 }])
    expect(new Set(readSamples(ctx.db).map((r) => r.utcMs))).toEqual(new Set([T0, T0 + 10 * 60_000]))
    ctx.cleanup()
  })

  it('applying a deletion again keeps the row a surviving record wrote on the same key', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const records = new CompanionRecords(ctx.db)
    store(ctx, [row({ recordId: 'hc-weight-a' })])
    store(ctx, [row({ recordId: 'hc-weight-b', value: 81 })])
    const deletion = { recordId: 'hc-weight-a', dataType: 'weight', deletedAtMs: 5 }
    const out = records.applyDeletions('p1', [deletion], new SampleKeys(ctx.db))
    expect(out).toEqual({ rowsDeleted: 0, localDates: [] })
    expect(readSamples(ctx.db).map((r) => r.value)).toEqual([81])
    ctx.cleanup()
  })

  it('lifting a tombstone forgets it, beyond the first chunk of 500 too', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const records = new CompanionRecords(ctx.db)
    const ids = Array.from({ length: 501 }, (_, i) => `hc-weight-${i}`)
    records.deleteRecords({ personId: 'p1', dataType: WEIGHT, recordIds: ids, nowMs: 5 }, new SampleKeys(ctx.db))
    records.lift('p1', ids)
    expect(tombstones(ctx, ids).size).toBe(0)
    ctx.cleanup()
  })

  it('lifts the tombstones of one person only, and answers what they were', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    seedPerson(ctx.db, 'p2')
    const records = new CompanionRecords(ctx.db)
    const keys = new SampleKeys(ctx.db)
    records.deleteRecords({ personId: 'p1', dataType: WEIGHT, recordIds: ['hc-both', 'hc-one'], nowMs: 5 }, keys)
    records.deleteRecords({ personId: 'p2', dataType: WEIGHT, recordIds: ['hc-both', 'hc-two'], nowMs: 6 }, keys)
    expect(records.lift('p1', ['hc-both', 'hc-two'])).toEqual([{ recordId: 'hc-both', dataType: 'weight', deletedAtMs: 5 }])
    expect(ctx.db.select().from(companionDeletions).all().map((r) => [r.personId, r.recordId]).sort())
      .toEqual([['p1', 'hc-one'], ['p2', 'hc-both'], ['p2', 'hc-two']])
    ctx.cleanup()
  })

  it('takes the tombstones out and puts them back with their own times', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const records = new CompanionRecords(ctx.db)
    seedPerson(ctx.db, 'p2')
    const keys = new SampleKeys(ctx.db)
    const all = () => ctx.db.select().from(companionDeletions).all().map((r) => [r.personId, r.recordId, r.deletedAtMs]).sort()
    records.deleteRecords({ personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-1'], nowMs: 5 }, keys)
    records.deleteRecords({ personId: 'p1', dataType: SLEEP, recordIds: ['hc-night-1'], nowMs: 6 }, keys)
    records.deleteRecords({ personId: 'p2', dataType: WEIGHT, recordIds: ['hc-weight-1'], nowMs: 7 }, keys)
    const before = all()
    const taken = records.takeDeletions('p1')
    expect(all()).toEqual([['p2', 'hc-weight-1', 7]])
    // What a replay left behind in the meantime does not stay.
    records.deleteRecords({ personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-1', 'hc-weight-9'], nowMs: 1 }, keys)
    records.setDeletions('p1', taken)
    expect(all()).toEqual(before)
    ctx.cleanup()
  })

  it('deleting a night leaves a workout that shares its external id', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    seedSession(ctx.db, { id: 's1', personId: 'p1', kind: 'sleep', externalId: 'hc-shared' })
    seedSession(ctx.db, { id: 's2', personId: 'p1', kind: 'exercise', externalId: 'hc-shared' })
    const out = new CompanionRecords(ctx.db).deleteRecords(
      { personId: 'p1', dataType: SLEEP, recordIds: ['hc-shared'], nowMs: 5 }, new SampleKeys(ctx.db))
    expect(out.rowsDeleted).toBe(1)
    expect(ctx.db.select({ id: sessions.id }).from(sessions).all()).toEqual([{ id: 's2' }])
    ctx.cleanup()
  })

  it('applying a deletion again keeps the time of the tombstone that is there', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const records = new CompanionRecords(ctx.db)
    store(ctx, [row({ recordId: 'hc-weight-1' })])
    records.deleteRecords(
      { personId: 'p1', dataType: WEIGHT, recordIds: ['hc-weight-1'], nowMs: 5 }, new SampleKeys(ctx.db))
    store(ctx, [row({ recordId: 'hc-weight-1' })])
    const deletion = { recordId: 'hc-weight-1', dataType: 'weight', deletedAtMs: 9 }
    const out = records.applyDeletions('p1', [deletion], new SampleKeys(ctx.db))
    expect(out).toEqual({ rowsDeleted: 1, localDates: ['2026-08-18'] })
    expect(readSamples(ctx.db)).toEqual([])
    expect(ctx.db.select().from(companionDeletions).all().map((r) => r.deletedAtMs)).toEqual([5])
    ctx.cleanup()
  })

  // A range delete once asked, for every candidate row, whether any live link covered it, and that
  // scanned the whole link table per row: 200 heart-rate records took minutes inside the deletions
  // route's write transaction. Counted rather than timed, because a clock measures the machine too:
  // how often the links are read, and by which plan, is the same on an idle machine and a busy one.
  it('deleting heart-rate records reads the links once per record, never once per row', () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    const RECORDS = 20
    const MINUTES = 60
    const HOUR = 3_600_000
    store(ctx, Array.from({ length: RECORDS * MINUTES }, (_, i) => row({
      metric: 'heart_rate', recordId: `hc-hr-${Math.floor(i / MINUTES)}`,
      utcMs: T0 + Math.floor(i / MINUTES) * HOUR + (i % MINUTES) * 60_000,
    })))
    const ids = Array.from({ length: RECORDS / 2 }, (_, i) => `hc-hr-${RECORDS - 1 - i}`)
    const keys = new SampleKeys(ctx.db)
    const statements = countStatements(ctx)
    const out = new CompanionRecords(ctx.db)
      .deleteRecords({ personId: 'p1', dataType: HEART_RATE, recordIds: ids, nowMs: 5 }, keys)
    statements.stop()
    expect(out.rowsDeleted).toBe(ids.length * MINUTES)

    const onLinks = [...statements.runs].filter(([sql]) => sql.includes('companion_record_samples'))
    // Statements that reach a link by its record id or by a closed stretch of time do the same work
    // however many links there are. Any other statement walks all the links of a series.
    const bounded = (sql: string): boolean => linkSteps(ctx, sql).every((step) =>
      step.includes('record_id=?') || (step.includes('first_utc_ms>?') && step.includes('first_utc_ms<?')))
    const runs = (of: typeof onLinks): number => of.reduce((sum, [, n]) => sum + n, 0)
    // The longest link of the series, read once for the whole delete.
    expect(runs(onLinks.filter(([sql]) => !bounded(sql)))).toBe(1)
    // One overlap read per record, plus the read and the delete of the chunk's own links.
    expect(runs(onLinks.filter(([sql]) => bounded(sql)))).toBe(ids.length + 2)
    // SQLite runs a subquery once per candidate row, which the counts above cannot see.
    expect(onLinks.map(([sql]) => sql).filter((sql) => /\bsamples\b/.test(sql))).toEqual([])
    ctx.cleanup()
  })
})

// Food is written as a sync writes it, because the sessions' own writer is what notices a changed
// day. The phone's upload has the same rule in the ingest route, tested in v1-ingest.test.ts.
describe('a day of food whose entries change', () => {
  const FOOD = dataTypeById('nutrition-log')!
  const foodAt = (name: string, startTime: string, kcal: number) => ({
    name,
    dataSource: { platform: 'HEALTH_CONNECT', application: { packageName: 'food.app' } },
    nutritionLog: {
      interval: { startTime, startUtcOffset: '0s', endTime: startTime, endUtcOffset: '0s' },
      energy: { kcal }, mealType: 'LUNCH',
    },
  })

  const withFood = () => {
    const ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1', { timezone: 'UTC' })
    const { db } = ctx
    const archive = new RawArchive(db)
    const queue = new DeriveQueue(db)
    const derive = () => runDerive({
      db, queue, priority: new SourcePriorityStore(db, queue), overrides: new OverrideStore(db, queue),
      settings: new SettingsStore(db), nowMs: 1,
    })
    return {
      ctx, queue, derive,
      sync: async (...points: unknown[]) => {
        await runJob({
          personId: 'p1', dataType: FOOD, timezone: 'UTC',
          fromMs: Date.parse('2026-08-18T00:00:00Z'), toMs: Date.parse('2026-08-19T00:00:00Z'),
          deps: {
            db, archive, sources: new SourceRegistry(db), syncState: new SyncStateStore(db), deriveQueue: queue,
            client: new HealthClient({ accessTokenFor: async () => 'at' }, archive, {
              fetch: async () => new Response(body(points), { status: 200 }),
              now: () => 1_000_000, sleep: async () => {}, random: () => 0,
            }),
            now: () => Date.parse('2026-08-20T12:00:00Z'),
          },
        })
        derive()
      },
      merged: () => db.select().from(daily).where(eq(daily.source, 'merged')).all()
        .map((r) => [r.localDate, r.metric, r.value]).sort(),
    }
  }

  it('takes an entry deleted by the phone out of its day', async () => {
    const { ctx, queue, derive, sync, merged } = withFood()
    await sync(foodAt('hc-food-1', '2026-08-18T12:00:00Z', 420), foodAt('hc-food-2', '2026-08-18T12:00:00Z', 80))
    expect(merged()).toEqual([['2026-08-18', 'nutrition', 500], ['2026-08-18', 'nutrition_lunch', 500]])

    const remove = (recordId: string) => {
      const out = new CompanionRecords(ctx.db).deleteRecords(
        { personId: 'p1', dataType: FOOD, recordIds: [recordId], nowMs: 5 }, new SampleKeys(ctx.db))
      expect(out).toEqual({ rowsDeleted: 1, localDates: ['2026-08-18'] })
      for (const localDate of out.localDates) queue.markDirty({ personId: 'p1', localDate, nowMs: 5 })
      derive()
    }
    remove('hc-food-1')
    expect(merged()).toEqual([['2026-08-18', 'nutrition', 80], ['2026-08-18', 'nutrition_lunch', 80]])
    remove('hc-food-2')
    expect(merged()).toEqual([])
    ctx.cleanup()
  })

  it('moves an edited entry to its new day and clears the old one', async () => {
    const { ctx, sync, merged } = withFood()
    await sync(foodAt('hc-food-1', '2026-08-18T12:00:00Z', 420))
    await sync(foodAt('hc-food-1', '2026-08-19T12:00:00Z', 400))
    expect(merged()).toEqual([['2026-08-19', 'nutrition', 400], ['2026-08-19', 'nutrition_lunch', 400]])
    ctx.cleanup()
  })
})

describe('uncovered', () => {
  it('takes covered ranges out of a closed range, whatever their order and overlap', () => {
    expect(uncovered(0, 10, [])).toEqual([{ first: 0, last: 10 }])
    expect(uncovered(0, 10, [{ first: 3, last: 4 }])).toEqual([{ first: 0, last: 2 }, { first: 5, last: 10 }])
    expect(uncovered(0, 10, [{ first: 6, last: 20 }, { first: -5, last: 2 }, { first: 1, last: 3 }]))
      .toEqual([{ first: 4, last: 5 }])
    expect(uncovered(0, 10, [{ first: -1, last: 10 }])).toEqual([])
    expect(uncovered(0, 10, [{ first: 10, last: 10 }, { first: 0, last: 0 }])).toEqual([{ first: 1, last: 9 }])
  })
})
