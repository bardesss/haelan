import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, readSamples, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { FakeGoogle, jsonAnswer, notFound } from '../src/testing/fakeGoogle.ts'
import type { GoogleRequest } from '../src/testing/fakeGoogle.ts'
import { samplePoint, sleepPoint } from '../src/testing/payloads.ts'
import { COMPANION_SOURCE, RawArchive } from '../src/store/rawArchive.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { ConnectorWorkouts } from '../src/store/connectorWorkouts.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { mapWindowSamples } from '../src/api/mapSamples.ts'
import { PeopleStore } from '../src/store/people.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SettingsStore } from '../src/store/settings.ts'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { SyncStateStore } from '../src/store/syncState.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { CredentialStore } from '../src/store/credentials.ts'
import { ExcludedDataTypeStore } from '../src/store/excludedDataTypes.ts'
import { HealthClient } from '../src/api/client.ts'
import { RevokedError, TokenProvider } from '../src/api/tokens.ts'
import { DATA_TYPES, DEFAULT_USER_HORIZON_DAYS, DELETION_CHECKED_TYPES, dataTypeById } from '../src/api/catalogue.ts'
import { sessionKindOf } from '../src/api/mapSessions.ts'
import { runSync } from '../src/sync/runSync.ts'
import { runBackfill } from '../src/sync/runBackfill.ts'
import {
  companionDeletions, companionRecordSamples, rawPayloads, samples, sessionRoutes, sessionSegments, sessionSets, sessions, syncState,
} from '../src/db/schema/index.ts'

const AMS = 'Europe/Amsterdam'
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const NOW = Date.parse('2026-08-19T12:00:00Z')
const FITBIT = { platform: 'FITBIT', recordingMethod: 'PASSIVELY_MEASURED' }
const DIARY = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.diary' } }

const FOOD = 'nutrition-log'
const DRINK = 'hydration-log'
const nameOf = (type: string, id: string, user = '111') => `users/${user}/dataTypes/${type}/dataPoints/${id}`

interface PointOptions { offset?: string, dataSource?: Record<string, unknown>, value?: number }

/** One made-up entry of a checked type. `at` is its start, or for a night its end. */
function entry(type: string, name: string | null, at: string, o: PointOptions = {}): Record<string, unknown> {
  const offset = o.offset ?? '7200s'
  const dataSource = o.dataSource ?? FITBIT
  const named = name === null ? {} : { name }
  const later = (ms: number) => new Date(Date.parse(at) + ms).toISOString()
  const interval = { startTime: at, startUtcOffset: offset, endTime: later(HOUR_MS / 2), endUtcOffset: offset }
  const sample = (payloadKey: string, valuePath: string, value: number) =>
    ({ ...named, ...samplePoint({ payloadKey, valuePath, value: o.value ?? value, physicalTime: at, utcOffset: offset, dataSource }) })
  switch (type) {
    case 'weight': return sample('weight', 'weightGrams', 80_000)
    case 'body-fat': return sample('bodyFat', 'percentage', 20)
    case 'height': return sample('height', 'heightMillimeters', 1800)
    case DRINK: return { ...named, dataSource, hydrationLog: { interval, amountConsumed: { milliliters: o.value ?? 250 } } }
    case FOOD: return { ...named, dataSource, nutritionLog: { interval, foodDisplayName: 'Soup', energy: { kcal: o.value ?? 300 } } }
    case 'exercise': return { ...named, dataSource, exercise: { interval, exerciseType: 'RUNNING' } }
    case 'sleep': {
      const startTime = later(-8 * HOUR_MS)
      const { name: _, ...night } = sleepPoint({
        startTime, endTime: at, utcOffset: offset, dataSource, stages: [{ type: 'LIGHT', startTime, endTime: at }],
      })
      return { ...named, ...night }
    }
    default: throw new Error(`no made-up entry for ${type}`)
  }
}

describe('entries deleted in Google Health', () => {
  let ctx: TestDatabase
  let google: FakeGoogle
  let accounts: Record<string, FakeGoogle>
  let credentials: CredentialStore
  let queue: DeriveQueue
  let errors: ReturnType<typeof vi.spyOn>
  let clock: number
  let revoked: boolean

  beforeEach(() => {
    ctx = createTestDatabase()
    google = new FakeGoogle()
    accounts = { p1: google }
    credentials = new CredentialStore(ctx.db, Buffer.alloc(32, 5))
    queue = new DeriveQueue(ctx.db)
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    clock = NOW
    revoked = false
    connect('p1')
  })
  afterEach(() => { ctx.cleanup(); vi.restoreAllMocks() })

  const switchOff = (personId: string, ...types: string[]) => new ExcludedDataTypeStore(ctx.db).setFor({
    personId, nowMs: 0,
    dataTypeIds: [...DATA_TYPES.map((t) => t.id).filter((id) => !DELETION_CHECKED_TYPES.has(id)), ...types],
  })
  const reconnect = (personId = 'p1') =>
    credentials.putRefreshToken({ personId, refreshToken: 'rt', scopes: [], nowMs: clock })
  // Only the checked types are switched on, so a run is no longer than it has to be.
  const connect = (personId: string) => {
    seedPerson(ctx.db, personId, { timezone: AMS })
    credentials.putRefreshToken({ personId, refreshToken: 'rt', scopes: [], nowMs: 0 })
    switchOff(personId)
  }

  const deps = (tokens: Pick<TokenProvider, 'accessTokenFor'> = {
    accessTokenFor: async (personId) => {
      if (revoked) throw new RevokedError(personId)
      return personId
    },
  }) => {
    const archive = new RawArchive(ctx.db)
    return {
      db: ctx.db, archive, deriveQueue: queue,
      sources: new SourceRegistry(ctx.db),
      syncState: new SyncStateStore(ctx.db),
      client: new HealthClient(tokens, archive, {
        fetch: async (url, init) => {
          const token = new Headers(init?.headers).get('authorization')!.replace('Bearer ', '')
          return accounts[token]!.fetch(url, init)
        },
        now: () => clock, sleep: async () => {}, random: () => 0,
      }),
      now: () => clock,
    }
  }
  /** One ordinary sync, an hour after the last, with an empty derive queue before it. */
  const sync = async (o: { personIds?: string[], shouldStop?: () => boolean, tokens?: TokenProvider } = {}) => {
    clock += HOUR_MS
    queue.clear(queue.claim(1000))
    return runSync({
      personIds: o.personIds ?? ['p1'], trailingDays: 7, userHorizonDays: DEFAULT_USER_HORIZON_DAYS, deps: deps(o.tokens),
      ...(o.shouldStop ? { shouldStop: o.shouldStop } : {}),
    })
  }

  /** Whether the entry's row is stored: its session, or the reading at the instant it is linked to. */
  const stored = (type: string, name: string, personId = 'p1'): boolean => {
    const t = dataTypeById(type)!
    if (t.target === 'sessions') {
      return ctx.db.select().from(sessions).all()
        .some((s) => s.personId === personId && s.kind === sessionKindOf(t) && s.externalId === name)
    }
    const links = ctx.db.select().from(companionRecordSamples).where(eq(companionRecordSamples.recordId, name)).all()
    return readSamples(ctx.db, personId).some((r) => r.metric === t.metric && links.some((l) => l.firstUtcMs === r.utcMs))
  }
  const tombstones = () => ctx.db.select().from(companionDeletions).all().map((r) => [r.personId, r.dataType, r.recordId])
  const marked = (personId = 'p1') => queue.claim(1000).filter((e) => e.personId === personId).map((e) => e.localDate).sort()
  const expectKept = (type: string, name: string) => {
    expect(stored(type, name)).toBe(true)
    expect(tombstones()).toEqual([])
  }
  const gets = (name: string) => google.asked.filter((asked) => asked === name).length

  // Every entry a test deletes is on 17 August, a Monday, and the ones that stay are on the 14th.
  const GONE_AT = '2026-08-17T06:00:00Z'
  const KEPT_AT = '2026-08-14T06:00:00Z'
  const gone = (type: string) => nameOf(type, 'gone')
  const kept = (type: string) => nameOf(type, 'kept')

  /** An entry and one that stays, both synced, and the first then deleted at Google. */
  const deletedAtGoogle = async (type: string) => {
    google.add(type, entry(type, gone(type), GONE_AT), entry(type, kept(type), KEPT_AT))
    await sync()
    expect(stored(type, gone(type))).toBe(true)
    expect(stored(type, kept(type))).toBe(true)
    expect(google.asked).toEqual([])
    google.remove(gone(type))
  }
  /** Answers one kind of request in its own way and leaves the rest to the account. */
  const answer = (when: (request: GoogleRequest) => boolean, response: () => Response) => {
    google.override = (request) => when(request) ? response() : undefined
  }
  const named = (name: string) => (request: GoogleRequest) => request.name === name
  const listOfGoneDay = (type: string) => (request: GoogleRequest) =>
    request.kind === 'list' && request.dataType === type && request.filter!.includes('>= "2026-08-17')

  describe('are removed', () => {
    it.each([...DELETION_CHECKED_TYPES])('%s: the row goes, the tombstone stays and the day is recalculated', async (type) => {
      await deletedAtGoogle(type)
      await sync()
      expect(stored(type, gone(type))).toBe(false)
      expect(stored(type, kept(type))).toBe(true)
      expect(tombstones()).toEqual([['p1', type, gone(type)]])
      expect(marked()).toContain('2026-08-17')
      expect(google.asked).toEqual([kept(type), gone(type), kept(type)])
      expect(errors).not.toHaveBeenCalled()
    })

    it('takes the stages of a night along and marks the days beside it', async () => {
      await deletedAtGoogle('sleep')
      expect(ctx.db.select().from(sessionSegments).all()).toHaveLength(2)
      await sync()
      expect(ctx.db.select().from(sessionSegments).all()).toHaveLength(1)
      expect(marked()).toEqual(expect.arrayContaining(['2026-08-16', '2026-08-17', '2026-08-18']))
    })

    it('takes the route of a workout along', async () => {
      await deletedAtGoogle('exercise')
      const workout = ctx.db.select().from(sessions).where(eq(sessions.externalId, gone('exercise'))).get()!
      ctx.db.insert(sessionRoutes).values({
        id: 'r1', sessionId: workout.id, ordinal: 0, atMs: workout.startMs, latitude: 1, longitude: 2,
      }).run()
      await sync()
      expect(ctx.db.select().from(sessionRoutes).all()).toEqual([])
    })

    it('reaches as far back as a sync after an outage does', async () => {
      clock = NOW - 9 * DAY_MS
      google.add(FOOD, entry(FOOD, gone(FOOD), '2026-08-09T06:00:00Z'), entry(FOOD, kept(FOOD), KEPT_AT))
      await sync()
      google.remove(gone(FOOD))
      // The last good sync of the type is 14 days ago, so the next one starts there.
      ctx.db.update(syncState).set({ highWaterMs: NOW - 14 * DAY_MS }).where(eq(syncState.dataType, FOOD)).run()
      clock = NOW
      await sync()
      expect(stored(FOOD, gone(FOOD))).toBe(false)
    })

    it('counts an unchanged day as listed again after the person connected again', async () => {
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT), entry(FOOD, kept(FOOD), KEPT_AT))
      await sync()
      clock += HOUR_MS
      reconnect()
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expect(tombstones()).toEqual([['p1', FOOD, gone(FOOD)]])
    })

    it('finds an entry whose own day is a fetched one while its moment is outside the fetched days', async () => {
      // 01:00 on the 12th in Kiribati is 13:00 on the 11th in Amsterdam, before the oldest fetched day.
      google.add(DRINK,
        entry(DRINK, gone(DRINK), '2026-08-11T11:00:00Z', { offset: '50400s' }), entry(DRINK, kept(DRINK), KEPT_AT))
      await sync()
      expect(stored(DRINK, gone(DRINK))).toBe(true)
      google.remove(gone(DRINK))
      await sync()
      expect(stored(DRINK, gone(DRINK))).toBe(false)
    })

    it('removes 25 at once', async () => {
      const many = Array.from({ length: 25 }, (_, i) => nameOf(FOOD, `gone-${i}`))
      google.add(FOOD, ...many.map((name) => entry(FOOD, name, GONE_AT)), entry(FOOD, kept(FOOD), KEPT_AT))
      await sync()
      for (const name of many) google.remove(name)
      await sync()
      expect(ctx.db.select().from(sessions).all().map((s) => s.externalId)).toEqual([kept(FOOD)])
      expect(tombstones()).toHaveLength(25)
    })

    it('tries a second control when the first is itself gone', async () => {
      const newest = nameOf(FOOD, 'newest')
      google.add(FOOD, entry(FOOD, newest, '2026-08-18T06:00:00Z'))
      await deletedAtGoogle(FOOD)
      answer(named(newest), notFound)
      await sync()
      expect(google.asked).toEqual([newest, kept(FOOD), gone(FOOD), kept(FOOD)])
      expect(tombstones()).toEqual([['p1', FOOD, gone(FOOD)]])
    })

    it('lets an entry from before the fetched days answer for its source', async () => {
      clock = NOW - 9 * DAY_MS
      google.add(FOOD, entry(FOOD, kept(FOOD), '2026-08-08T06:00:00Z'))
      await sync()
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT))
      clock = NOW
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expect(tombstones()).toEqual([['p1', FOOD, gone(FOOD)]])
    })

    it('removes only the entries of a source that has a control', async () => {
      const lonely = nameOf(FOOD, 'lonely')
      google.add(FOOD, entry(FOOD, lonely, GONE_AT, { dataSource: DIARY }))
      await deletedAtGoogle(FOOD)
      google.remove(lonely)
      await sync()
      expect(stored(FOOD, lonely)).toBe(true)
      expect(google.asked).not.toContain(lonely)
      expect(tombstones()).toEqual([['p1', FOOD, gone(FOOD)]])
    })

    it("leaves another person's entries alone, also when they have the same names", async () => {
      connect('p2')
      accounts['p2'] = new FakeGoogle()
      for (const type of [FOOD, DRINK]) {
        accounts['p2'].add(type, entry(type, gone(type), GONE_AT), entry(type, kept(type), KEPT_AT))
      }
      google.add(DRINK, entry(DRINK, gone(DRINK), GONE_AT), entry(DRINK, kept(DRINK), KEPT_AT))
      await sync({ personIds: ['p2'] })
      await deletedAtGoogle(FOOD)
      google.remove(gone(DRINK))
      await sync()
      expect(tombstones()).toEqual([['p1', DRINK, gone(DRINK)], ['p1', FOOD, gone(FOOD)]])
      expect(stored(FOOD, gone(FOOD), 'p2')).toBe(true)
      expect(stored(DRINK, gone(DRINK), 'p2')).toBe(true)
      expect(marked('p2')).toEqual([])
      expect(accounts['p2'].asked).toEqual([])
    })
  })

  describe('are never removed', () => {
    it('when a connected app sent them, whatever Google lists for their day', async () => {
      await deletedAtGoogle('exercise')
      // A missing entry is only asked for with a control of its source, so one is from before the fetched days.
      const workouts = [['w1', GONE_AT], ['w2', '2026-08-01T06:00:00Z']].map(([id, startedAt]) => ({
        id: id!, startedAt: startedAt!, endedAt: startedAt!.replace('06:00', '06:45'),
        exercises: [{ name: 'kettlebell swing', sets: [{ set: 1, kg: 24, reps: 15 }] }],
      }))
      ctx.db.transaction((tx) => new ConnectorWorkouts(tx, new SourceRegistry(ctx.db))
        .write({ personId: 'p1', sourceName: 'openGym', nowMs: clock, workouts }))
      await sync()
      // Google's own workout of that day did go, so the day was listed completely.
      expect(tombstones()).toEqual([['p1', 'exercise', gone('exercise')]])
      expect(stored('exercise', 'connector:opengym:w1')).toBe(true)
      expect(stored('exercise', 'connector:opengym:w2')).toBe(true)
      expect(ctx.db.select().from(sessionSets).all()).toHaveLength(2)
      expect(google.asked).toEqual([kept('exercise'), gone('exercise'), kept('exercise')])
    })

    it('when the list of their day fails', async () => {
      await deletedAtGoogle(FOOD)
      answer(listOfGoneDay(FOOD), () => new Response('{}', { status: 500 }))
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it.each([
      ['fails', () => new Response('{}', { status: 500 })],
      ['cannot be read', () => new Response('<html>', { status: 200 })],
    ])('when a second page of their day %s', async (_, response) => {
      google.add(FOOD, entry(FOOD, nameOf(FOOD, 'a'), GONE_AT), entry(FOOD, nameOf(FOOD, 'b'), GONE_AT))
      await deletedAtGoogle(FOOD)
      google.pageSize = 1
      answer((request) => listOfGoneDay(FOOD)(request) && request.pageToken !== null, response)
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it('when a list meets the rate limit', async () => {
      await deletedAtGoogle(FOOD)
      // The day after, so the deleted entry's own day did arrive complete.
      answer((r) => r.kind === 'list' && r.dataType === FOOD && r.filter!.includes('>= "2026-08-18'),
        () => new Response('{}', { status: 429 }))
      const report = await sync()
      expect(report.rateLimitedPersonIds).toEqual(['p1'])
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it('when the permission for the type is missing', async () => {
      await deletedAtGoogle(FOOD)
      answer((r) => r.kind === 'list' && r.dataType === FOOD, () => jsonAnswer(403, {
        error: { code: 403, status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] },
      }))
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it('when the connection was revoked', async () => {
      await deletedAtGoogle(FOOD)
      revoked = true
      await sync()
      expectKept(FOOD, gone(FOOD))
    })

    it('when the type is switched off', async () => {
      await deletedAtGoogle(FOOD)
      switchOff('p1', FOOD)
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it('when every list comes back empty while the entries are still there', async () => {
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT))
      google.add(FOOD, entry(FOOD, kept(FOOD), KEPT_AT))
      clock = NOW - 9 * DAY_MS
      google.add(FOOD, entry(FOOD, nameOf(FOOD, 'old'), '2026-08-08T06:00:00Z'))
      await sync()
      clock = NOW
      await sync()
      answer((r) => r.kind === 'list', () => jsonAnswer(200, {}))
      await sync()
      expect(gets(gone(FOOD))).toBe(1)
      expectKept(FOOD, gone(FOOD))
      expectKept(FOOD, kept(FOOD))
    })

    it.each<[string, () => Response]>([
      ['the entry', () => jsonAnswer(200, entry(FOOD, gone(FOOD), GONE_AT))],
      ['a 200 that names nothing', () => jsonAnswer(200, {})],
      ['400', () => jsonAnswer(400, { error: { code: 400, status: 'INVALID_ARGUMENT' } })],
      ['401', () => jsonAnswer(401, { error: { code: 401, status: 'UNAUTHENTICATED' } })],
      ['403', () => jsonAnswer(403, { error: { code: 403, status: 'PERMISSION_DENIED' } })],
      ['404 as a web page', () => new Response('<html>Not Found</html>', { status: 404 })],
      ['500', () => new Response('{}', { status: 500 })],
      ['no network', () => { throw new TypeError('fetch failed') }],
    ])('when the question is answered with %s', async (_, response) => {
      await deletedAtGoogle(FOOD)
      answer(named(gone(FOOD)), response)
      const report = await sync()
      expect(gets(gone(FOOD))).toBeGreaterThan(0)
      expectKept(FOOD, gone(FOOD))
      expect(report.failed).toBe(0)
      expect(report.rateLimitedPersonIds).toEqual([])
    })

    it('when the question meets the rate limit, which also ends the run of that person only', async () => {
      connect('p2')
      accounts['p2'] = new FakeGoogle()
      await deletedAtGoogle('weight')
      answer(named(gone('weight')), () => new Response('{}', { status: 429 }))
      google.requests.length = 0
      const report = await sync({ personIds: ['p1', 'p2'] })
      expect(report.rateLimitedPersonIds).toEqual(['p1'])
      expectKept('weight', gone('weight'))
      expect(google.requests.at(-1)!.name).toBe(gone('weight'))
      expect(new Set(google.requests.map((r) => r.dataType))).not.toContain(FOOD)
      expect(new Set(accounts['p2'].requests.map((r) => r.dataType))).toContain(FOOD)
    })

    it('when the question gets no answer at all, twice', async () => {
      await deletedAtGoogle(FOOD)
      answer(named(gone(FOOD)), () => { throw new TypeError('fetch failed') })
      await sync()
      expect(gets(gone(FOOD))).toBe(2)
      expectKept(FOOD, gone(FOOD))
      expect(errors).not.toHaveBeenCalled()
    })

    it('when the answer breaks off on every attempt, even on a 404', async () => {
      await deletedAtGoogle(FOOD)
      answer(named(gone(FOOD)), () => {
        const broken = notFound()
        vi.spyOn(broken, 'text').mockRejectedValue(new TypeError('terminated'))
        return broken
      })
      const report = await sync()
      expect(gets(gone(FOOD))).toBe(5)
      expectKept(FOOD, gone(FOOD))
      expect(report.failed).toBe(0)
      expect(errors).not.toHaveBeenCalled()
    })

    it('when a question throws, and the sync goes on with the next type', async () => {
      await deletedAtGoogle('weight')
      vi.spyOn(HealthClient.prototype, 'askDataPoint').mockRejectedValueOnce(new Error('terminated'))
      google.requests.length = 0
      await sync()
      expectKept('weight', gone('weight'))
      expect(errors).toHaveBeenCalledWith(expect.stringContaining('[transient] Error: terminated'))
      expect(new Set(google.requests.map((r) => r.dataType))).toContain(FOOD)
    })

    it('when one of three has no clear answer', async () => {
      const others = [nameOf(FOOD, 'gone-2'), nameOf(FOOD, 'gone-3')]
      google.add(FOOD, ...others.map((name) => entry(FOOD, name, GONE_AT)))
      await deletedAtGoogle(FOOD)
      for (const name of others) google.remove(name)
      let asked = 0
      answer((r) => [gone(FOOD), ...others].includes(r.name ?? '') && ++asked === 3,
        () => jsonAnswer(403, { error: { status: 'PERMISSION_DENIED' } }))
      await sync()
      expect(asked).toBe(3)
      for (const name of [gone(FOOD), ...others]) expectKept(FOOD, name)
    })

    it('when nothing of the same source can serve as a control', async () => {
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT))
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it('when the name is stored under two sources and only one of them has a control', async () => {
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT), entry(FOOD, kept(FOOD), KEPT_AT))
      await sync()
      google.remove(gone(FOOD))
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT, { dataSource: DIARY }))
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expect(ctx.db.select().from(sessions).where(eq(sessions.externalId, gone(FOOD))).all()).toHaveLength(2)
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([kept(FOOD)])
    })

    it('when their link spans more than one moment', async () => {
      await deletedAtGoogle('weight')
      // As links of one reading could be before 2.24.0.
      ctx.db.update(companionRecordSamples).set({ lastUtcMs: Date.parse(GONE_AT) + HOUR_MS })
        .where(eq(companionRecordSamples.recordId, gone('weight'))).run()
      await sync()
      expectKept('weight', gone('weight'))
      expect(google.asked).toEqual([])
    })

    it('when the only control belongs to another Google user', async () => {
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT), entry(FOOD, nameOf(FOOD, 'kept', '222'), KEPT_AT))
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it('when Google says not found for the control too', async () => {
      await deletedAtGoogle(FOOD)
      answer((r) => r.kind === 'get', notFound)
      await sync()
      expect(google.asked).toEqual([kept(FOOD)])
      expectKept(FOOD, gone(FOOD))
    })

    it('when the control has no clear answer', async () => {
      await deletedAtGoogle(FOOD)
      answer(named(kept(FOOD)), () => jsonAnswer(403, {}))
      await sync()
      expect(google.asked).toEqual([kept(FOOD)])
      expectKept(FOOD, gone(FOOD))
    })

    it('when the control is not found after the questions', async () => {
      await deletedAtGoogle(FOOD)
      answer((r) => r.name === kept(FOOD) && gets(kept(FOOD)) === 2, notFound)
      await sync()
      expect(google.asked).toEqual([kept(FOOD), gone(FOOD), kept(FOOD)])
      expectKept(FOOD, gone(FOOD))
    })

    it.each([
      [26, 'more than 25 of 26 missing entries are gone'],
      [101, '101 entries are missing at once'],
    ])('when %i are deleted at once', async (count, reason) => {
      const many = Array.from({ length: count }, (_, i) => nameOf(FOOD, `gone-${i}`))
      google.add(FOOD, ...many.map((name) => entry(FOOD, name, GONE_AT)), entry(FOOD, kept(FOOD), KEPT_AT))
      await sync()
      for (const name of many) google.remove(name)
      await sync()
      expect(ctx.db.select().from(sessions).all()).toHaveLength(count + 1)
      expect(tombstones()).toEqual([])
      if (count > 100) expect(google.asked).toEqual([])
      expect(errors.mock.calls).toEqual([
        [`sync: held back nutrition-log removals for p1: ${reason}`],
      ])
    })

    /** Makes the entry's stored row point at an upload from the phone that carries the same name. */
    const writtenByPhone = (type: string, name: string) => {
      const { id } = new RawArchive(ctx.db).put({
        personId: 'p1', dataType: type, requestParams: { source: COMPANION_SOURCE, dataType: type },
        windowStartMs: 0, windowEndMs: 1, fetchedAtMs: clock, httpStatus: 200,
        body: JSON.stringify({ dataPoints: [entry(type, name, GONE_AT)] }),
      })
      const { ref } = ctx.db.select({ ref: rawPayloads.ref }).from(rawPayloads).where(eq(rawPayloads.id, id)).get()!
      ctx.db.update(sessions).set({ rawPayloadId: id }).where(eq(sessions.externalId, name)).run()
      ctx.db.update(samples).set({ rawPayloadRef: ref }).where(eq(samples.utcMs, Date.parse(GONE_AT))).run()
    }

    it.each(['weight', 'exercise'])('when it cannot be read who wrote the %s last', async (type) => {
      await deletedAtGoogle(type)
      ctx.db.update(rawPayloads).set({ requestParams: 'damaged' }).run()
      await sync()
      expectKept(type, gone(type))
      expect(google.asked).toEqual([])
    })

    it.each(['weight', 'exercise'])('when the phone wrote the %s last', async (type) => {
      await deletedAtGoogle(type)
      writtenByPhone(type, gone(type))
      await sync()
      expectKept(type, gone(type))
      expect(google.asked).toEqual([])
    })

    it.each([
      ['a phone id', '7d0f7c52-0000-4000-8000-000000000000'],
      ['a name of another type', nameOf('exercise', 'gone')],
    ])('when they carry %s', async (_, name) => {
      google.add('sleep', entry('sleep', name, GONE_AT), entry('sleep', kept('sleep'), KEPT_AT))
      await sync()
      google.remove(name)
      await sync()
      expectKept('sleep', name)
      expect(google.asked).toEqual([])
      expect(errors).not.toHaveBeenCalled()
    })

    it('when Google gave them no name', async () => {
      google.add('exercise', entry('exercise', null, GONE_AT), entry('exercise', kept('exercise'), KEPT_AT))
      await sync()
      answer(listOfGoneDay('exercise'), () => jsonAnswer(200, {}))
      await sync()
      expect(ctx.db.select().from(sessions).all()).toHaveLength(2)
      expect(tombstones()).toEqual([])
      expect(google.asked).toEqual([])
    })

    it('when they are older than the fetched days', async () => {
      clock = NOW - 9 * DAY_MS
      google.add(FOOD, entry(FOOD, gone(FOOD), '2026-08-08T06:00:00Z'))
      await sync()
      google.add(FOOD, entry(FOOD, kept(FOOD), KEPT_AT))
      clock = NOW
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it.each([
      ['before', HOUR_MS], ['at the moment', 0],
    ])('when they were last listed %s the person connected again', async (_, after) => {
      await deletedAtGoogle(FOOD)
      clock += after
      reconnect()
      await sync()
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    // The names say `users/me`, so nothing in them tells the two accounts apart.
    it.each(['list request', 'token refresh'])('when the person connects another account during a %s', async (during) => {
      const mine = nameOf(FOOD, 'gone', 'me')
      const theirs = nameOf(FOOD, 'kept', 'me')
      const oldAccount = new FakeGoogle()
      const newAccount = new FakeGoogle()
      accounts = { 'at-old': oldAccount, 'at-new': newAccount }
      // On the oldest day a sync fetches, which the first request of a run asks for.
      oldAccount.add(FOOD, entry(FOOD, mine, '2026-08-12T10:00:00Z'))
      newAccount.add(FOOD, entry(FOOD, theirs, KEPT_AT))
      switchOff('p1', ...[...DELETION_CHECKED_TYPES].filter((type) => type !== FOOD))
      credentials.putClient({ clientId: 'cid', clientSecret: 'secret', nowMs: 0 })
      credentials.putRefreshToken({ personId: 'p1', refreshToken: 'old', scopes: [], nowMs: 0 })
      let connected = false
      const connectNew = () => {
        if (connected) return
        connected = true
        clock += 1000
        credentials.putRefreshToken({ personId: 'p1', refreshToken: 'new', scopes: [], nowMs: clock })
        clock += 1000
      }
      const tokens = () => new TokenProvider(credentials, {
        now: () => clock,
        fetch: async (_, init) => {
          const refreshToken = new URLSearchParams(String(init?.body)).get('refresh_token')!
          if (during === 'token refresh') connectNew()
          return jsonAnswer(200, { access_token: `at-${refreshToken}`, expires_in: 3600 })
        },
      })
      oldAccount.override = () => {
        if (during === 'list request') connectNew()
        return undefined
      }

      await sync({ tokens: tokens() })
      expect(connected).toBe(true)
      expect(oldAccount.requests).toHaveLength(1)
      expect(stored(FOOD, mine)).toBe(true)
      expect(stored(FOOD, theirs)).toBe(true)
      await sync({ tokens: tokens() })
      expectKept(FOOD, mine)
      expect(newAccount.asked).toEqual([])
    })

    it('when a second row of the same name is from before the person connected again', async () => {
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT), entry(FOOD, kept(FOOD), KEPT_AT, { dataSource: DIARY }))
      await sync()
      clock += HOUR_MS
      reconnect()
      google.remove(gone(FOOD))
      google.add(FOOD, entry(FOOD, gone(FOOD), GONE_AT, { dataSource: DIARY }))
      await sync()
      google.remove(gone(FOOD))
      await sync()
      expect(ctx.db.select().from(sessions).where(eq(sessions.externalId, gone(FOOD))).all()).toHaveLength(2)
      expectKept(FOOD, gone(FOOD))
    })

    it.each<[string, () => void]>([
      ['connects again', () => reconnect()],
      ['is disconnected', () => credentials.markRevoked('p1', clock)],
    ])('when the person %s during the questions', async (_, happens) => {
      await deletedAtGoogle(FOOD)
      google.override = (request) => {
        if (request.name === gone(FOOD)) happens()
        return undefined
      }
      await sync()
      // Every question was asked and answered, so only the check at the removal is left.
      expect(google.asked).toEqual([kept(FOOD), gone(FOOD), kept(FOOD)])
      expectKept(FOOD, gone(FOOD))
    })

    it('when the phone writes them during the questions', async () => {
      await deletedAtGoogle('weight')
      google.override = (request) => {
        if (request.name === gone('weight')) writtenByPhone('weight', gone('weight'))
        return undefined
      }
      await sync()
      expect(google.asked).toHaveLength(3)
      expectKept('weight', gone('weight'))
    })

    it.each([1, 2])('when the server stops after %i questions', async (questions) => {
      await deletedAtGoogle(FOOD)
      await sync({ shouldStop: () => google.asked.length >= questions })
      expect(google.asked).toHaveLength(questions)
      expectKept(FOOD, gone(FOOD))
    })

    it('by a backfill of history', async () => {
      await deletedAtGoogle(FOOD)
      const result = await runBackfill({
        personId: 'p1', timezone: AMS, dataType: dataTypeById(FOOD)!, nowMs: clock, horizonDays: 30, deps: deps(),
      })
      expect(result.windowsFetched).toBeGreaterThan(5)
      expectKept(FOOD, gone(FOOD))
      expect(google.asked).toEqual([])
    })

    it.each(['weight', FOOD])('when a %s moved to another day', async (type) => {
      await deletedAtGoogle(type)
      google.add(type, entry(type, gone(type), '2026-08-15T06:00:00Z'))
      await sync()
      expectKept(type, gone(type))
      expect(google.asked).toEqual([])
      const rows = type === FOOD ? ctx.db.select().from(sessions).all() : readSamples(ctx.db)
      expect(rows).toHaveLength(2)
    })

    it('when a drink from another time zone falls before the oldest fetched day', async () => {
      // 05:00 UTC on the 12th is the 12th in Amsterdam and still the evening of the 11th in Hawaii.
      google.add(DRINK,
        entry(DRINK, gone(DRINK), '2026-08-12T05:00:00Z', { offset: '-36000s' }), entry(DRINK, kept(DRINK), KEPT_AT))
      clock = NOW - DAY_MS
      await sync()
      google.remove(gone(DRINK))
      clock = NOW
      await sync()
      expectKept(DRINK, gone(DRINK))
      expect(google.asked).toEqual([])
    })
  })

  describe('a reading the phone and Google both wrote under one source', () => {
    const READINGS = ['weight', 'body-fat', 'height', DRINK]
    const RECORD = '7d0f7c52-0000-4000-8000-000000000001'
    const OTHER = '7d0f7c52-0000-4000-8000-000000000002'

    /** What the ingest route does with an upload: archive, lift, write and link in one transaction. */
    const upload = (type: string, records: Array<string | null>, at = GONE_AT, personId = 'p1', source: Record<string, unknown> = FITBIT) => {
      clock += 60_000
      const dataType = dataTypeById(type)!
      const body = JSON.stringify({
        dataPoints: records.map((id) => ({ ...entry(type, id, at), dataSource: undefined })), dataSource: source,
      })
      ctx.db.transaction((tx) => {
        const keys = new SampleKeys(tx)
        const sourceId = new SourceRegistry(tx).resolve(personId, source, clock)
        const atMs = Date.parse(at)
        const { id } = new RawArchive(tx).put({
          personId, dataType: type, requestParams: { source: COMPANION_SOURCE, dataType: type, dataSource: sourceId },
          windowStartMs: atMs, windowEndMs: atMs + 1, fetchedAtMs: clock, httpStatus: 200, body, deduplicate: 'latest',
        })
        new CompanionRecords(tx).lift(personId, records.filter((r) => r !== null))
        const rows = mapWindowSamples({ dataType, personId, resolveSource: () => sourceId, pages: [{ body, rawPayloadId: id }] })
        for (const row of rows) {
          const refs = keys.sampleRefs(row)
          tx.insert(samples).values(refs).onConflictDoUpdate({
            target: [samples.personRef, samples.sourceRef, samples.metricRef, samples.utcMs, samples.aggRef],
            set: { value: refs.value, rawPayloadRef: refs.rawPayloadRef },
          }).run()
        }
        new CompanionRecords(tx).link(personId, rows, keys)
      })
    }
    /** What the deletions route does. */
    const deleteOnPhone = (type: string, record = RECORD, personId = 'p1') => {
      clock += 60_000
      new CompanionRecords(ctx.db).deleteRecords(
        { personId, dataType: dataTypeById(type)!, recordIds: [record], nowMs: clock }, new SampleKeys(ctx.db),
      )
    }
    const readings = (type: string, personId = 'p1') => readSamples(ctx.db, personId)
      .filter((r) => r.metric === dataTypeById(type)!.metric && r.utcMs === Date.parse(GONE_AT))
    const googleLists = (type: string) =>
      google.add(type, entry(type, gone(type), GONE_AT), entry(type, kept(type), KEPT_AT))
    /** Kept, and never even asked for. */
    const expectReadingKept = (type: string) => {
      expect(readings(type)).toHaveLength(1)
      expect(google.asked).not.toContain(gone(type))
      expect(tombstones().map(([, , id]) => id)).not.toContain(gone(type))
    }
    const rebuiltEqualsLive = () => {
      const state = () => ({
        samples: readSamples(ctx.db).map(({ rawPayloadId: _, ...row }) => row),
        links: ctx.db.select().from(companionRecordSamples).all().map((l) => [l.recordId, l.firstUtcMs]).sort(),
      })
      const live = state()
      const report = runRebuild({
        db: ctx.db, archive: new RawArchive(ctx.db), peopleStore: new PeopleStore(ctx.db),
        priority: new SourcePriorityStore(ctx.db, queue), overrides: new OverrideStore(ctx.db, queue),
        settings: new SettingsStore(ctx.db), nowMs: clock, force: true,
      })
      expect(report.failures).toEqual([])
      expect(state()).toEqual(live)
    }

    it.each(READINGS)('%s: goes when the phone deletes it first and Google later', async (type) => {
      googleLists(type)
      await sync()
      upload(type, [RECORD])
      google.remove(gone(type))
      deleteOnPhone(type)
      expect(readings(type)).toHaveLength(1)
      await sync()
      expect(readings(type)).toEqual([])
      expect(tombstones().map(([, , id]) => id).sort()).toEqual([RECORD, gone(type)].sort())
      expect(marked()).toContain('2026-08-17')
      rebuiltEqualsLive()
      expect(readings(type)).toEqual([])
    })

    it.each(READINGS)('%s: goes when Google deletes it first and the phone later', async (type) => {
      googleLists(type)
      await sync()
      upload(type, [RECORD])
      google.remove(gone(type))
      await sync()
      expectReadingKept(type)
      deleteOnPhone(type)
      expect(readings(type)).toHaveLength(1)
      await sync()
      expect(readings(type)).toEqual([])
      rebuiltEqualsLive()
    })

    const MOVED_AT = '2026-08-18T06:00:00Z'
    const everywhere = (type: string) => readSamples(ctx.db)
      .filter((r) => r.metric === dataTypeById(type)!.metric && r.utcMs !== Date.parse(KEPT_AT)).map((r) => r.utcMs)

    it.each(READINGS)('%s: goes when the phone moved its record and Google deleted the entry', async (type) => {
      googleLists(type)
      await sync()
      upload(type, [RECORD])
      upload(type, [RECORD], MOVED_AT)
      expect(readings(type)).toHaveLength(1)
      google.remove(gone(type))
      await sync()
      expect(everywhere(type)).toEqual([Date.parse(MOVED_AT)])
      expect(tombstones()).toEqual([['p1', type, gone(type)]])
      expect(marked()).toContain('2026-08-17')
      rebuiltEqualsLive()
    })

    it('goes when the phone moved its record and Google has the entry there under a new name', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      upload('weight', [RECORD], MOVED_AT)
      google.remove(gone('weight'))
      google.add('weight', entry('weight', nameOf('weight', 'renamed'), MOVED_AT))
      await sync()
      expect(everywhere('weight')).toEqual([Date.parse(MOVED_AT)])
      rebuiltEqualsLive()
    })

    it('goes when one record of the upload moved away and the other was deleted', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD, OTHER])
      upload('weight', [RECORD], MOVED_AT)
      google.remove(gone('weight'))
      deleteOnPhone('weight', OTHER)
      await sync()
      expect(everywhere('weight')).toEqual([Date.parse(MOVED_AT)])
      rebuiltEqualsLive()
    })

    it.each<[string, () => void]>([
      ['the phone moved its record away and back', () => {
        upload('weight', [RECORD], MOVED_AT)
        upload('weight', [RECORD])
      }],
      ['a second record of the phone stands there', () => {
        upload('weight', [OTHER])
        upload('weight', [RECORD])
        upload('weight', [RECORD], MOVED_AT)
      }],
      ['another record of the upload still stands there', () => {
        upload('weight', [RECORD, OTHER])
        upload('weight', [RECORD], MOVED_AT)
      }],
      ['the link of the record spans the moment', () => {
        ctx.db.update(companionRecordSamples).set({ firstUtcMs: Date.parse(GONE_AT) - 1, lastUtcMs: Date.parse(MOVED_AT) })
          .where(eq(companionRecordSamples.recordId, RECORD)).run()
      }],
      ['the record moved to another source only', () => upload('weight', [RECORD], MOVED_AT, 'p1', DIARY)],
      ['the record was deleted and came back under another source', () => {
        deleteOnPhone('weight')
        upload('weight', [RECORD], MOVED_AT, 'p1', DIARY)
      }],
      ['an upload without an id was there too', () => {
        upload('weight', [null])
        upload('weight', [RECORD])
        upload('weight', [RECORD], MOVED_AT)
      }],
    ])('stays when %s', async (reason, uploads) => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      uploads()
      expect(readings('weight')).toHaveLength(1)
      google.remove(gone('weight'))
      await sync()
      expect(readings('weight')).toHaveLength(1)
      // The next sync does not change its mind.
      await sync()
      expect(readings('weight')).toHaveLength(1)
      // The second record keeps the reading through its own link, so Google's entry can go.
      expect(tombstones()).toEqual(reason === 'a second record of the phone stands there'
        ? [['p1', 'weight', gone('weight')]] : [])
    })

    it('stays when the phone moved its record and Google still lists the entry', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      upload('weight', [RECORD], MOVED_AT)
      await sync()
      expectReadingKept('weight')
      expect(everywhere('weight')).toHaveLength(2)
      rebuiltEqualsLive()
    })

    it('stays when the phone deletes it and Google still lists it', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      deleteOnPhone('weight')
      await sync()
      await sync()
      expectReadingKept('weight')
      rebuiltEqualsLive()
    })

    it('stays when it is missing from the list and Google still has it', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      deleteOnPhone('weight')
      answer((r) => r.kind === 'list' && r.dataType === 'weight' && r.filter!.includes('>= "2026-08-16T22'),
        () => jsonAnswer(200, {}))
      await sync()
      expect(gets(gone('weight'))).toBe(1)
      expect(readings('weight')).toHaveLength(1)
    })

    it.each<[string, () => void]>([
      ['a second record of the upload was not deleted', () => upload('weight', [RECORD, OTHER])],
      ['the upload also holds a reading without an id', () => upload('weight', [RECORD, null])],
      ['an earlier upload holds a reading without an id', () => { upload('weight', [null]); upload('weight', [RECORD]) }],
      ['the upload cannot be read', () => {
        upload('weight', [RECORD])
        const { id } = new RawArchive(ctx.db).put({
          personId: 'p1', dataType: 'weight', requestParams: { source: COMPANION_SOURCE },
          windowStartMs: 0, windowEndMs: 1, fetchedAtMs: clock, httpStatus: 200, body: '<html>',
        })
        const { ref } = ctx.db.select({ ref: rawPayloads.ref }).from(rawPayloads).where(eq(rawPayloads.id, id)).get()!
        ctx.db.update(samples).set({ rawPayloadRef: ref }).where(eq(samples.utcMs, Date.parse(GONE_AT))).run()
      }],
    ])('stays when %s', async (_, uploads) => {
      googleLists('weight')
      await sync()
      uploads()
      google.remove(gone('weight'))
      deleteOnPhone('weight')
      await sync()
      expectReadingKept('weight')
    })

    it('stays while another upload of the phone holds a record at the same moment', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [OTHER])
      upload('weight', [RECORD])
      google.remove(gone('weight'))
      deleteOnPhone('weight')
      await sync()
      expect(readings('weight')).toHaveLength(1)
      rebuiltEqualsLive()
      deleteOnPhone('weight', OTHER)
      await sync()
      expect(readings('weight')).toEqual([])
      rebuiltEqualsLive()
    })

    it('stays when only another person deleted a record of that id', async () => {
      connect('p2')
      accounts['p2'] = new FakeGoogle()
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      upload('weight', [RECORD], GONE_AT, 'p2')
      google.remove(gone('weight'))
      deleteOnPhone('weight', RECORD, 'p2')
      await sync()
      expect(tombstones()).toEqual([['p2', 'weight', RECORD]])
      expectReadingKept('weight')
    })

    it('stays when the phone wrote the deleted record again', async () => {
      googleLists('weight')
      await sync()
      upload('weight', [RECORD])
      deleteOnPhone('weight')
      upload('weight', [RECORD])
      google.remove(gone('weight'))
      await sync()
      expectReadingKept('weight')
    })

    it.each([HOUR_MS, 0])('stays when Google last listed it before the person connected again (%i ms after)', async (after) => {
      googleLists('weight')
      await sync()
      clock += after
      reconnect()
      upload('weight', [RECORD])
      google.remove(gone('weight'))
      deleteOnPhone('weight')
      await sync()
      expectReadingKept('weight')
    })

    it('goes when Google listed it again after the person connected again', async () => {
      googleLists('weight')
      await sync()
      clock += HOUR_MS
      reconnect()
      await sync()
      upload('weight', [RECORD])
      google.remove(gone('weight'))
      deleteOnPhone('weight')
      await sync()
      expect(readings('weight')).toEqual([])
    })

    it('stays when only an upload of the phone carries the name after the person connected again', async () => {
      googleLists('weight')
      await sync()
      clock += HOUR_MS
      reconnect()
      upload('weight', [gone('weight')])
      upload('weight', [RECORD])
      google.remove(gone('weight'))
      deleteOnPhone('weight')
      await sync()
      expect(google.asked).not.toContain(gone('weight'))
    })
  })

  describe('two drinks at the same moment', () => {
    const second = nameOf(DRINK, 'second')
    const readings = () => readSamples(ctx.db).filter((r) => r.utcMs === Date.parse(GONE_AT)).map((r) => r.value)

    it('keeps the reading with the amount of the one that is left, and drops it with the last', async () => {
      google.add(DRINK, entry(DRINK, second, GONE_AT, { value: 100 }))
      await deletedAtGoogle(DRINK)
      expect(readings()).toEqual([250])
      await sync()
      expect(tombstones()).toEqual([['p1', DRINK, gone(DRINK)]])
      expect(readings()).toEqual([100])
      google.remove(second)
      await sync()
      expect(readings()).toEqual([])
    })

    it('keeps the reading when the one that is left has no name', async () => {
      google.add(DRINK, entry(DRINK, null, GONE_AT, { value: 100 }))
      await deletedAtGoogle(DRINK)
      await sync()
      expect(readings()).toEqual([100])
      expect(tombstones()).toEqual([])
    })
  })

  it.each([
    ['no filter', ''],
    ['the member of another type', 'nutrition_log.interval.start_time >= "2026-08-17T00:00:00"'],
    ['the root of another type', 'exercise.interval.civil_start_time >= "2026-08-17T00:00:00"'],
    ['no lower bound', 'nutrition_log.interval.civil_start_time < "2026-08-18T00:00:00"'],
    ['a bound that is no time', 'nutrition_log.interval.civil_start_time >= "yesterday"'],
  ])('the stand-in for Google refuses a list with %s', async (_, filter) => {
    const url = new URL(`https://google.test/v4/users/me/dataTypes/${FOOD}/dataPoints`)
    url.searchParams.set('filter', filter)
    expect((await google.fetch(url)).status).toBe(400)
  })

  it('asks nothing by name while nothing is missing', async () => {
    for (const type of DELETION_CHECKED_TYPES) google.add(type, entry(type, kept(type), KEPT_AT))
    await sync()
    await sync()
    expect(google.requests.every((r) => r.kind === 'list')).toBe(true)
  })
})
