import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asc, eq } from 'drizzle-orm'
import { createTestDatabase, readSamples, seedOverride, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { FakeGoogle } from '../src/testing/fakeGoogle.ts'
import { samplePoint, sleepPoint } from '../src/testing/payloads.ts'
import { RawArchive } from '../src/store/rawArchive.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { SyncStateStore } from '../src/store/syncState.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { CredentialStore } from '../src/store/credentials.ts'
import { ExcludedDataTypeStore } from '../src/store/excludedDataTypes.ts'
import { PeopleStore } from '../src/store/people.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { HealthClient } from '../src/api/client.ts'
import { DATA_TYPES, DEFAULT_USER_HORIZON_DAYS, DELETION_CHECKED_TYPES } from '../src/api/catalogue.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { runSync } from '../src/sync/runSync.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import { sampleTarget, sessionTarget } from '../src/derive/targetKey.ts'
import {
  companionDeletions, companionRecordSamples, daily, overrides, sessions, sessionSegments,
} from '../src/db/schema/index.ts'

const AMS = 'Europe/Amsterdam'
const HOUR_MS = 3_600_000
const NOW = Date.parse('2026-08-19T12:00:00Z')
const FITBIT = { platform: 'FITBIT', recordingMethod: 'PASSIVELY_MEASURED' }
const DIARY = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.diary' } }

const FOOD = 'nutrition-log'
const DRINK = 'hydration-log'
const nameOf = (type: string, id: string) => `users/111/dataTypes/${type}/dataPoints/${id}`

/** One made-up entry of a checked type. `at` is its start, or for a night its end. */
function entry(
  type: string, name: string, at: string, o: { value?: number, dataSource?: Record<string, unknown> } = {},
): Record<string, unknown> {
  const offset = '7200s'
  const dataSource = o.dataSource ?? FITBIT
  const later = (ms: number) => new Date(Date.parse(at) + ms).toISOString()
  const interval = { startTime: at, startUtcOffset: offset, endTime: later(HOUR_MS / 2), endUtcOffset: offset }
  switch (type) {
    case 'weight':
      return { name, ...samplePoint({ payloadKey: 'weight', valuePath: 'weightGrams', value: o.value ?? 80_000, physicalTime: at, utcOffset: offset, dataSource }) }
    case DRINK:
      return { name, dataSource, hydrationLog: { interval, amountConsumed: { milliliters: o.value ?? 250 } } }
    case FOOD:
      return {
        name, dataSource,
        nutritionLog: {
          interval, mealType: 'LUNCH', foodDisplayName: 'Soup', energy: { kcal: o.value ?? 300 },
          nutrients: [{ nutrient: 'PROTEIN', quantity: { grams: 12 } }],
        },
      }
    case 'exercise':
      return { name, dataSource, exercise: { interval, exerciseType: 'RUNNING' } }
    case 'sleep': {
      const startTime = later(-8 * HOUR_MS)
      return sleepPoint({
        name, startTime, endTime: at, utcOffset: offset, dataSource,
        stages: [
          { type: 'LIGHT', startTime, endTime: later(-3 * HOUR_MS) },
          { type: 'DEEP', startTime: later(-3 * HOUR_MS), endTime: at },
        ],
      })
    }
    default: throw new Error(`no made-up entry for ${type}`)
  }
}

describe('a rebuild gives the live result after deletions in Google Health', () => {
  let ctx: TestDatabase
  let accounts: Record<string, FakeGoogle>
  let google: FakeGoogle
  let credentials: CredentialStore
  let queue: DeriveQueue
  let clock: number

  const connect = (personId: string) => {
    seedPerson(ctx.db, personId, { timezone: AMS })
    credentials.putRefreshToken({ personId, refreshToken: 'rt', scopes: [], nowMs: 0 })
    // Only the checked types are switched on, so a run is no longer than it has to be.
    new ExcludedDataTypeStore(ctx.db).setFor({
      personId, nowMs: 0,
      dataTypeIds: DATA_TYPES.map((t) => t.id).filter((id) => !DELETION_CHECKED_TYPES.has(id)),
    })
    accounts[personId] = new FakeGoogle()
    return accounts[personId]
  }

  beforeEach(() => {
    ctx = createTestDatabase()
    accounts = {}
    credentials = new CredentialStore(ctx.db, Buffer.alloc(32, 5))
    queue = new DeriveQueue(ctx.db)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    clock = NOW
    google = connect('p1')
  })
  afterEach(() => { ctx.cleanup(); vi.restoreAllMocks() })

  const stores = () => ({
    priority: new SourcePriorityStore(ctx.db, queue),
    overrides: new OverrideStore(ctx.db, queue),
    settings: new SettingsStore(ctx.db),
  })

  /** One ordinary sync, an hour after the last, and then the days it marked derived. */
  const sync = async () => {
    clock += HOUR_MS
    const archive = new RawArchive(ctx.db)
    const report = await runSync({
      personIds: Object.keys(accounts), trailingDays: 7, userHorizonDays: DEFAULT_USER_HORIZON_DAYS,
      deps: {
        db: ctx.db, archive, deriveQueue: queue,
        sources: new SourceRegistry(ctx.db),
        syncState: new SyncStateStore(ctx.db),
        client: new HealthClient({ accessTokenFor: async (personId) => personId }, archive, {
          fetch: async (url, init) => {
            const token = new Headers(init?.headers).get('authorization')!.replace('Bearer ', '')
            return accounts[token]!.fetch(url, init)
          },
          now: () => clock, sleep: async () => {}, random: () => 0,
        }),
        now: () => clock,
      },
    })
    expect(report.failed).toBe(0)
    const derived = runDerive({ db: ctx.db, queue, ...stores(), nowMs: clock, batch: 1000 })
    expect(derived.daysFailed).toBe(0)
    expect(queue.claim(1000)).toEqual([])
  }

  /** Everything of one person's that a figure or a page reads, with refs as ids. */
  const snapshot = (personId = 'p1') => {
    const keys = new SampleKeys(ctx.db)
    const sorted = <T>(rows: T[]) => rows
      .map((row) => [JSON.stringify(row), row] as const)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, row]) => row)
    const own = ctx.db.select().from(sessions).where(eq(sessions.personId, personId)).orderBy(asc(sessions.id)).all()
    const ids = new Set(own.map((s) => s.id))
    return {
      samples: readSamples(ctx.db, personId).map(({ rawPayloadId: _, ...row }) => row),
      sessions: own.map(({ rawPayloadId: _, ...row }) => row),
      segments: sorted(ctx.db.select().from(sessionSegments).all().filter((s) => ids.has(s.sessionId))),
      links: sorted(ctx.db.select().from(companionRecordSamples)
        .where(eq(companionRecordSamples.personRef, keys.personRef(personId))).all()
        .map((l) => ({
          recordId: l.recordId, sourceId: keys.sourceId(l.sourceRef), metric: keys.metricName(l.metricRef),
          firstUtcMs: l.firstUtcMs, lastUtcMs: l.lastUtcMs,
        }))),
      daily: sorted(ctx.db.select().from(daily).where(eq(daily.personId, personId)).all()
        .map(({ updatedAtMs: _, ...row }) => row)),
      overrides: sorted(ctx.db.select().from(overrides).where(eq(overrides.personId, personId)).all()),
    }
  }
  type Snapshot = ReturnType<typeof snapshot>

  const rebuild = () => {
    const report = runRebuild({
      db: ctx.db, archive: new RawArchive(ctx.db), peopleStore: new PeopleStore(ctx.db), ...stores(),
      nowMs: clock, force: true,
    })
    // A person whose rebuild throws keeps their rows, which would compare equal.
    expect(report.failures).toEqual([])
    expect(report.people.map((p) => p.personId).sort()).toEqual(Object.keys(accounts).sort())
    expect(report.people.map((p) => p.droppedPages)).toEqual(report.people.map(() => 0))
  }

  const expectRebuildEqual = (...personIds: string[]) => {
    const people = personIds.length === 0 ? ['p1'] : personIds
    const before = people.map((id) => snapshot(id))
    for (const live of before) expect(live.daily.length).toBeGreaterThan(0)
    rebuild()
    expect(people.map((id) => snapshot(id))).toEqual(before)
  }

  /** Every trace of an entry under its name: its session, or its link. */
  const namesIn = (s: Snapshot) => [...s.sessions.map((r) => r.externalId), ...s.links.map((l) => l.recordId)]
  const figure = (s: Snapshot, localDate: string, metric: string) =>
    s.daily.find((r) => r.localDate === localDate && r.metric === metric && r.source === 'merged')?.value
  const weightsAt = (s: Snapshot, at: string) =>
    s.samples.filter((r) => r.metric === 'weight' && r.utcMs === Date.parse(at))
  const tombstones = () => ctx.db.select().from(companionDeletions).all().map((r) => [r.personId, r.recordId]).sort()

  // Deleted entries are on Monday 17 August, the ones that stay and answer for them on the 14th.
  const GONE_AT = '2026-08-17T06:00:00Z'
  const KEPT_AT = '2026-08-14T06:00:00Z'
  const gone = (type: string) => nameOf(type, 'gone')
  const kept = (type: string) => nameOf(type, 'kept')
  const addPair = (account: FakeGoogle, type: string) =>
    account.add(type, entry(type, gone(type), GONE_AT), entry(type, kept(type), KEPT_AT))

  it('a food, a night, a workout and a weight deleted', async () => {
    const types = [FOOD, 'sleep', 'exercise', 'weight']
    for (const type of types) addPair(google, type)
    await sync()
    const whole = snapshot()
    for (const type of types) expect(namesIn(whole)).toContain(gone(type))
    for (const type of types) google.remove(gone(type))
    await sync()
    await sync()

    const live = snapshot()
    for (const type of types) {
      expect(namesIn(live)).not.toContain(gone(type))
      expect(namesIn(live)).toContain(kept(type))
    }
    expect(weightsAt(live, GONE_AT)).toEqual([])
    expect(live.samples.length).toBeGreaterThan(0)
    expect(live.segments.length).toBeGreaterThan(0)
    expect(live.daily.filter((r) => r.localDate === '2026-08-17')).toEqual([])
    expect(figure(live, '2026-08-14', 'nutrition')).toBe(300)
    expectRebuildEqual()
  })

  it('a food edited from 500 to 600 kcal and back ends at 500', async () => {
    const soup = nameOf(FOOD, 'soup')
    for (const kcal of [500, 600, 500]) {
      google.remove(soup)
      google.add(FOOD, entry(FOOD, soup, GONE_AT, { value: kcal }))
      await sync()
      expect(figure(snapshot(), '2026-08-17', 'nutrition')).toBe(kcal)
    }
    expect(snapshot().sessions).toHaveLength(1)
    expectRebuildEqual()
    expect(figure(snapshot(), '2026-08-17', 'nutrition')).toBe(500)
  })

  it('a weight moved from Monday to Tuesday and back ends on Monday', async () => {
    const scale = nameOf('weight', 'moved')
    const monday = GONE_AT
    const tuesday = '2026-08-18T06:00:00Z'
    for (const at of [monday, tuesday, monday]) {
      google.remove(scale)
      google.add('weight', entry('weight', scale, at))
      await sync()
      expect(snapshot().samples.map((r) => r.utcMs)).toEqual([Date.parse(at)])
    }
    const live = snapshot()
    expect(live.links.map((l) => l.firstUtcMs)).toEqual([Date.parse(monday)])
    expect(live.daily.filter((r) => r.localDate === '2026-08-18')).toEqual([])
    expectRebuildEqual()
  })

  it('two drinks at one moment, the second deleted, ends at the first', async () => {
    const small = nameOf(DRINK, 'small')
    const large = nameOf(DRINK, 'large')
    google.add(DRINK, entry(DRINK, small, GONE_AT, { value: 200 }), entry(DRINK, large, GONE_AT, { value: 300 }))
    await sync()
    expect(snapshot().samples.map((r) => r.value)).toEqual([300])
    google.remove(large)
    await sync()
    await sync()

    const live = snapshot()
    expect(tombstones()).toEqual([['p1', large]])
    expect(namesIn(live)).toEqual([small])
    expect(live.samples.map((r) => r.value)).toEqual([200])
    expect(figure(live, '2026-08-17', 'hydration')).toBe(200)
    expectRebuildEqual()
  })

  it('a food and a weight deleted and then listed again are there in both', async () => {
    const types = [FOOD, 'weight']
    for (const type of types) addPair(google, type)
    await sync()
    for (const type of types) google.remove(gone(type))
    await sync()
    expect(tombstones()).toHaveLength(2)
    for (const type of types) google.add(type, entry(type, gone(type), GONE_AT))
    await sync()

    const live = snapshot()
    expect(tombstones()).toEqual([])
    for (const type of types) expect(namesIn(live)).toContain(gone(type))
    expect(weightsAt(live, GONE_AT)).toHaveLength(1)
    expect(figure(live, '2026-08-17', 'nutrition')).toBe(300)
    expectRebuildEqual()
  })

  it('an excluded food and an excluded weight that are then deleted', async () => {
    for (const type of [FOOD, 'weight']) addPair(google, type)
    // Another source at the same instant, which the weight's exclusion must not move to.
    const other = nameOf('weight', 'other')
    google.add('weight', entry('weight', other, GONE_AT, { value: 81_000, dataSource: DIARY }))
    await sync()
    const whole = snapshot()
    expect(figure(whole, '2026-08-17', 'weight')).toBe(80_000)
    const food = whole.sessions.find((s) => s.externalId === gone(FOOD))!
    const weight = whole.links.find((l) => l.recordId === gone('weight'))!
    const session = sessionTarget(food.id)
    const sample = sampleTarget({ source: weight.sourceId, metric: 'weight', utcMs: Date.parse(GONE_AT) })
    seedOverride(ctx.db, { personId: 'p1', scope: 'session', targetKey: session })
    seedOverride(ctx.db, { personId: 'p1', scope: 'sample', targetKey: sample })
    await sync()
    expect(figure(snapshot(), '2026-08-17', 'nutrition')).toBeUndefined()
    expect(figure(snapshot(), '2026-08-17', 'weight')).toBe(81_000)
    for (const type of [FOOD, 'weight']) google.remove(gone(type))
    await sync()

    const live = snapshot()
    expect(namesIn(live)).not.toContain(gone(FOOD))
    expect(namesIn(live)).not.toContain(gone('weight'))
    expect(namesIn(live)).toContain(other)
    expect(figure(live, '2026-08-17', 'weight')).toBe(81_000)
    expect(live.overrides.map((o) => o.targetKey).sort()).toEqual([session, sample].sort())
    expectRebuildEqual()
  })

  it('a deletion by one of two people never changes the other', async () => {
    const theirs = connect('p2')
    const types = [FOOD, 'sleep', 'weight']
    for (const type of types) {
      addPair(google, type)
      addPair(theirs, type)
    }
    await sync()
    const untouched = snapshot('p2')
    expect(untouched.samples.length).toBeGreaterThan(0)
    expect(untouched.sessions.length).toBeGreaterThan(0)
    expect(untouched.daily.length).toBeGreaterThan(0)
    for (const type of types) google.remove(gone(type))
    await sync()
    await sync()

    expect(tombstones()).toEqual(types.map((type) => ['p1', gone(type)]).sort())
    for (const type of types) expect(namesIn(snapshot('p1'))).not.toContain(gone(type))
    expect(snapshot('p2')).toEqual(untouched)
    expectRebuildEqual('p1', 'p2')
    expect(snapshot('p2')).toEqual(untouched)
  })
})
