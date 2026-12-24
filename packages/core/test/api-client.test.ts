import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import { RawArchive } from '../src/store/rawArchive.ts'
import { HealthClient } from '../src/api/client.ts'
import { RevokedError } from '../src/api/tokens.ts'
import { ConfigError, RateLimitedError, TransientError } from '../src/errors.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import { rawPayloads } from '../src/db/schema/index.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

const page = (points: unknown[], nextPageToken?: string) =>
  new Response(JSON.stringify({ dataPoints: points, ...(nextPageToken ? { nextPageToken } : {}) }), { status: 200 })

const WINDOW = { windowStartMs: Date.UTC(2026, 7, 18), windowEndMs: Date.UTC(2026, 7, 19), timezone: 'UTC' }

describe('HealthClient', () => {
  let ctx: TestDatabase
  let archive: RawArchive
  const tokens = { accessTokenFor: async () => 'at-1' }

  beforeEach(() => {
    ctx = createTestDatabase()
    seedPerson(ctx.db, 'p1')
    archive = new RawArchive(ctx.db)
  })
  afterEach(() => { ctx.cleanup(); vi.restoreAllMocks() })

  it('builds a snake case filter on the member the catalogue declares', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('heart-rate')!, ...WINDOW })
    const url = new URL(fetchMock.mock.calls[0]?.[0] as string)
    expect(url.pathname).toBe('/v4/users/me/dataTypes/heart-rate/dataPoints')
    expect(url.searchParams.get('filter')).toContain('heart_rate.sample_time.physical_time >=')
  })

  it('archives each page with the time its request began, before the token is read', async () => {
    let clock = 0
    const later = <T>(value: T): T => { clock += 10; return value }
    const fetchMock = vi.fn()
      .mockImplementationOnce(async () => later(page([{ a: 1 }], 'next')))
      .mockImplementationOnce(async () => later(page([{ a: 2 }])))
    const client = new HealthClient(
      { accessTokenFor: async () => later('at-1') }, archive,
      { fetch: fetchMock, now: () => clock, sleep: async () => {}, random: () => 0 },
    )
    const { payloadIds } = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('weight')!, ...WINDOW })
    const listed = archive.listFor('p1')
    expect(listed.map((row) => row.fetchedAtMs)).toEqual([0, 20])
    expect(listed.map((row) => row.id)).toEqual(payloadIds)
  })

  it('uses a plain date for the daily types, which reject a timestamp', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('daily-resting-heart-rate')!, ...WINDOW })
    const filter = new URL(fetchMock.mock.calls[0]?.[0] as string).searchParams.get('filter') ?? ''
    expect(filter).toContain('daily_resting_heart_rate.date >= "2026-08-18"')
    expect(filter).not.toContain('T00:00:00')
  })

  it('names the local date for a date filtered type, not the UTC one', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    // 2026-08-17 22:30 UTC is 2026-08-18 00:30 in Amsterdam (CEST, UTC+2): UTC and local
    // digits genuinely disagree on which day this instant belongs to.
    const start = Date.UTC(2026, 7, 17, 22, 30)
    const end = Date.UTC(2026, 7, 18, 22, 30)
    await client.listDataPoints({
      personId: 'p1', dataType: dataTypeById('daily-resting-heart-rate')!,
      windowStartMs: start, windowEndMs: end, timezone: 'Europe/Amsterdam',
    })
    const filter = new URL(fetchMock.mock.calls[0]?.[0] as string).searchParams.get('filter') ?? ''
    expect(filter).toContain('daily_resting_heart_rate.date >= "2026-08-18"')
  })

  it('carries local wall clock digits for a civil timestamp type, not the UTC ones', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const start = Date.UTC(2026, 7, 17, 22, 30)
    const end = Date.UTC(2026, 7, 18, 22, 30)
    await client.listDataPoints({
      personId: 'p1', dataType: dataTypeById('exercise')!,
      windowStartMs: start, windowEndMs: end, timezone: 'Europe/Amsterdam',
    })
    const filter = new URL(fetchMock.mock.calls[0]?.[0] as string).searchParams.get('filter') ?? ''
    expect(filter).toContain('exercise.interval.civil_start_time >= "2026-08-18T00:30:00"')
  })

  it('emits only a lower bound for ECG, no AND and no upper bound', async () => {
    // The document's own grammar for ECG: "Supported comparison operators: >=" and "Only
    // filtering by start time is supported for ECG" - no < clause and no logical operator at
    // all, unlike every other listable type. The whole filter string, not a substring: a
    // toContain('>=') here would still pass a filter that also carried the AND < clause this
    // is meant to prove is absent.
    const fetchMock = vi.fn().mockResolvedValue(page([]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('electrocardiogram')!, ...WINDOW })
    const filter = new URL(fetchMock.mock.calls[0]?.[0] as string).searchParams.get('filter')
    expect(filter).toBe('electrocardiogram.interval.start_time >= "2026-08-18T00:00:00.000Z"')
  })

  it('still emits a bounded filter for an ordinary type, unaffected by ECG\'s narrower grammar', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('heart-rate')!, ...WINDOW })
    const filter = new URL(fetchMock.mock.calls[0]?.[0] as string).searchParams.get('filter')
    expect(filter).toBe(
      'heart_rate.sample_time.physical_time >= "2026-08-18T00:00:00.000Z" AND '
      + 'heart_rate.sample_time.physical_time < "2026-08-19T00:00:00.000Z"',
    )
  })

  // Google answering A, then B, then A again for one window: what the archive holds afterwards.
  const archivedAfterReturning = async (dataTypeId: string) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page([{ name: 'a' }]))
      .mockResolvedValueOnce(page([{ name: 'b' }]))
      .mockResolvedValueOnce(page([{ name: 'a' }]))
    let clock = 0
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => ++clock, sleep: async () => {}, random: () => 0 })
    for (let i = 0; i < 3; i++) {
      await client.listDataPoints({ personId: 'p1', dataType: dataTypeById(dataTypeId)!, ...WINDOW })
    }
    return archive.listFor('p1').map((p) => archive.getBody('p1', p.id))
  }
  const answer = (name: string) => JSON.stringify({ dataPoints: [{ name }] })

  it('lists a checked type so that a return to an earlier answer is archived', async () => {
    expect(await archivedAfterReturning('weight')).toEqual([answer('a'), answer('b'), answer('a')])
  })

  it('leaves other types as they were', async () => {
    expect(await archivedAfterReturning('heart-rate')).toEqual([answer('a'), answer('b')])
  })

  it('follows pagination until the token runs out', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page([{ a: 1 }], 'tok-2'))
      .mockResolvedValueOnce(page([{ a: 2 }], 'tok-3'))
      .mockResolvedValueOnce(page([{ a: 3 }]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.pagesFetched).toBe(3)
    expect(result.pointCount).toBe(3)
    expect(result.payloadIds).toHaveLength(3)
  })

  it('archives every page, including one that fails, before anything parses it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 400, message: 'bad filter' } }), { status: 400 }),
    )
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW }))
      .rejects.toThrow(/400/)
    const rows = ctx.db.select().from(rawPayloads).where(eq(rawPayloads.httpStatus, 400)).all()
    expect(rows).toHaveLength(1)
  })

  it('retries a 429 with backoff and then succeeds', async () => {
    const slept: number[] = []
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 }))
      .mockResolvedValueOnce(page([{ a: 1 }]))
    const client = new HealthClient(tokens, archive, {
      fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
    })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.pointCount).toBe(1)
    expect(slept).toHaveLength(1)
    expect(slept[0]).toBeGreaterThan(0)
  })

  it('reports the retry it recovered from, since those bodies are deliberately never archived', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 }))
      .mockResolvedValueOnce(page([{ a: 1 }]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.pagesFetched).toBe(1)
    expect(result.attempts).toBe(2)
    expect(result.lastRetriedStatus).toBe(429)
  })

  it('reports no retry when every page answered first time', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page([{ a: 1 }], 'tok-2'))
      .mockResolvedValueOnce(page([{ a: 2 }]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.attempts).toBe(result.pagesFetched)
    expect(result.lastRetriedStatus).toBeNull()
  })

  it('gives up after the retry budget rather than hammering', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('still sad', { status: 503 }))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW }))
      .rejects.toThrow(/503/)
    expect(fetchMock.mock.calls.length).toBe(5)
  })

  it('refuses a type the API does not support listing, without calling it', async () => {
    const fetchMock = vi.fn()
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('floors')!, ...WINDOW }))
      .rejects.toThrow(/does not support list/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('retries a transient token endpoint failure the same way it retries a transient data failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([{ a: 1 }]))
    const tokensMock = {
      accessTokenFor: vi.fn()
        // TransientError is what TokenProvider throws for a 503 from the token endpoint, so
        // this is the class the loop actually meets rather than a stand-in for it.
        .mockRejectedValueOnce(new TransientError('token refresh failed 503: upstream is sad'))
        .mockResolvedValueOnce('at-1'),
    }
    const client = new HealthClient(tokensMock, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.pointCount).toBe(1)
    expect(tokensMock.accessTokenFor).toHaveBeenCalledTimes(2)
  })

  it('still retries a token failure carrying no class, because an unclassified one may be transient', async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([{ a: 1 }]))
    const tokensMock = {
      accessTokenFor: vi.fn()
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce('at-1'),
    }
    const client = new HealthClient(tokensMock, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.pointCount).toBe(1)
    expect(tokensMock.accessTokenFor).toHaveBeenCalledTimes(2)
  })

  it('does not spend the retry budget on a token failure the taxonomy says retrying cannot fix', async () => {
    const fetchMock = vi.fn()
    const slept: number[] = []
    // What accessTokenFor throws for a person who never connected. Eighteen listable types
    // times four backoff sleeps is minutes per run of waiting to reach the same answer.
    const tokensMock = { accessTokenFor: vi.fn().mockRejectedValue(new ConfigError('person p1 is not connected')) }
    const client = new HealthClient(tokensMock, archive, {
      fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
    })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW }))
      .rejects.toThrow(/is not connected/)
    expect(tokensMock.accessTokenFor).toHaveBeenCalledTimes(1)
    expect(slept).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets a RevokedError through immediately, without consuming the retry budget', async () => {
    const fetchMock = vi.fn()
    const tokensMock = { accessTokenFor: vi.fn().mockRejectedValue(new RevokedError('p1')) }
    const client = new HealthClient(tokensMock, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW }))
      .rejects.toBeInstanceOf(RevokedError)
    expect(tokensMock.accessTokenFor).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('produces different sleep sequences for two clients with different random implementations', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('still sad', { status: 503 }))
    const sleptA: number[] = []
    const sleptB: number[] = []
    const clientA = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async (ms) => { sleptA.push(ms) }, random: () => 0.1 })
    const clientB = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async (ms) => { sleptB.push(ms) }, random: () => 0.9 })
    await expect(clientA.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })).rejects.toThrow(/503/)
    await expect(clientB.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })).rejects.toThrow(/503/)
    expect(sleptA).not.toEqual(sleptB)
  })

  it('pins the exponential growth in backoff when random is fixed', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('still sad', { status: 503 }))
    const slept: number[] = []
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0 })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })).rejects.toThrow(/503/)
    expect(slept).toEqual([500, 1000, 2000, 4000])
  })

  it('treats an HTML body arriving with status 200 as an empty terminal page rather than crashing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('<html><body>502 Bad Gateway</body></html>', { status: 200 }))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.pointCount).toBe(0)
    expect(result.pagesFetched).toBe(1)
    expect(result.payloadIds).toHaveLength(1)
  })

  it('stops and throws rather than looping forever when nextPageToken never advances', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => page([{ a: 1 }], 'same-token'))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await expect(client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW }))
      .rejects.toThrow(/exceeded/)
  })

  it('calls the injected api root, which is how the server tests avoid Google', async () => {
    const seen: string[] = []
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      seen.push(url)
      return page([{ a: 1 }], seen.length === 1 ? 'page-2' : undefined)
    })
    const client = new HealthClient(tokens, archive, {
      fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0,
      apiRoot: 'http://127.0.0.1:9/v4',
    })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    // Every page, not just the first: a root read once and then cached from the constant would
    // send the second page to Google with a test's bearer token on it.
    expect(seen).toHaveLength(2)
    expect(seen.every((url) => url.startsWith('http://127.0.0.1:9/v4/'))).toBe(true)
    expect(seen.some((url) => url.includes('health.googleapis.com'))).toBe(false)
  })

  it('throws on a reversed window rather than silently querying nothing', async () => {
    const fetchMock = vi.fn()
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await expect(client.listDataPoints({
      personId: 'p1', dataType: dataTypeById('steps')!, timezone: 'UTC',
      windowStartMs: WINDOW.windowEndMs, windowEndMs: WINDOW.windowStartMs,
    })).rejects.toThrow(/window must be ordered/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('counts an unreadable page, so a renamed dataPoints array is visible', async () => {
    const renamed = JSON.stringify({ dataPointList: [{ a: 1 }] })
    const fetchMock = vi.fn().mockResolvedValue(new Response(renamed, { status: 200 }))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.unreadablePages).toBe(1)
    expect(result.pointCount).toBe(0)
  })

  it('counts an empty page as readable, because a quiet window is an ordinary answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.unreadablePages).toBe(0)
    expect(result.pointCount).toBe(0)
  })

  it('counts an HTML body arriving with status 200 as unreadable rather than empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('<html><body>502 Bad Gateway</body></html>', { status: 200 }))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const result = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    expect(result.unreadablePages).toBe(1)
  })

  it('stamps every page of one call with the same fetch episode id', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page([{ a: 1 }], 'tok-2'))
      .mockResolvedValueOnce(page([{ a: 2 }], 'tok-3'))
      .mockResolvedValueOnce(page([{ a: 3 }]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })

    const ids = ctx.db.select().from(rawPayloads).all().map((r) => r.fetchEpisodeId)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(1)
    expect(ids[0]).not.toBe(null)
  })

  it('gives two calls over the same window two different episode ids', async () => {
    // The trailing window is re-fetched on every run, and this is the pair a replay must never
    // downsample together: the second call is a correction of the first, not more of it.
    const fetchMock = vi.fn().mockImplementation(async () => page([{ a: Math.random() }]))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })

    const ids = ctx.db.select().from(rawPayloads).all().map((r) => r.fetchEpisodeId)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })

  it('gives a rollup call an episode id of its own', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 }))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    await client.dailyRollUpDataPoints({
      personId: 'p1', dataType: dataTypeById('steps')!,
      fromLocalDate: '2026-08-01', toLocalDate: '2026-08-02',
    })

    const rows = ctx.db.select().from(rawPayloads).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.fetchEpisodeId).not.toBe(null)
  })

  describe('a body that breaks off after the headers', () => {
    // A real Response over a stream that fails halfway, which is what a dropped connection gives.
    const broken = (status = 200, headers?: Record<string, string>) => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('{"dataPoints":[')) },
      pull(controller) { controller.error(new TypeError('terminated')) },
    }), { status, headers })
    const setup = (fetchMock: typeof globalThis.fetch) => {
      const slept: number[] = []
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
      })
      return { client, slept }
    }
    const list = (client: HealthClient) =>
      client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    const rollUp = (client: HealthClient) => client.dailyRollUpDataPoints({
      personId: 'p1', dataType: dataTypeById('steps')!, fromLocalDate: '2026-08-01', toLocalDate: '2026-08-15',
    })
    const archived = () => ctx.db.select().from(rawPayloads).all()

    it('is asked for again, and the retry is reported', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(broken()).mockResolvedValueOnce(page([{ a: 1 }]))
      const { client, slept } = setup(fetchMock)
      const result = await list(client)
      expect(result).toMatchObject({ pointCount: 1, pagesFetched: 1, attempts: 2, lastRetriedStatus: 200 })
      expect(slept).toEqual([500])
      expect(archived()).toHaveLength(1)
    })

    it('is a TransientError after the last attempt, with nothing archived', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => broken())
      const { client, slept } = setup(fetchMock)
      const error = await list(client).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TransientError)
      expect((error as Error).message).toBe('[transient] network: TypeError: terminated')
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(slept).toEqual([500, 1000, 2000, 4000])
      expect(archived()).toHaveLength(0)
    })

    it('is asked for again on a rollup, with the same request', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(broken())
        .mockResolvedValueOnce(new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 }))
      const { client } = setup(fetchMock)
      await rollUp(client)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0])
      expect(archived()).toHaveLength(1)
    })

    it('is a TransientError on a rollup after the last attempt', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => broken())
      const { client } = setup(fetchMock)
      await expect(rollUp(client)).rejects.toBeInstanceOf(TransientError)
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(archived()).toHaveLength(0)
    })

    it('is unclear when it answers a question about one entry, after the last attempt', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => broken(404))
      const { client } = setup(fetchMock)
      expect(await client.askDataPoint({
        personId: 'p1', dataType: dataTypeById('weight')!, name: 'users/me/dataTypes/weight/dataPoints/abc',
      })).toBe('unclear')
      expect(fetchMock).toHaveBeenCalledTimes(5)
    })

    it('does not hide a 429: Retry-After is still waited out, and a spent budget is still a rate limit', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => broken(429, { 'retry-after': '7' }))
      const { client, slept } = setup(fetchMock)
      await expect(list(client)).rejects.toBeInstanceOf(RateLimitedError)
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(slept).toEqual([7000, 7000, 7000, 7000])
    })

    it('does not hide a 5xx: the error still names the status', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => broken(503))
      const { client } = setup(fetchMock)
      const error = await list(client).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TransientError)
      expect((error as Error).message).toContain('503')
      expect(fetchMock).toHaveBeenCalledTimes(5)
    })
  })

  it('surfaces a rejected fetch as a TransientError, so an outage is never mistaken for a bad day', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const error = await client.listDataPoints({ personId: 'p1', dataType: dataTypeById('heart-rate')!, ...WINDOW })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TransientError)
    expect((error as Error).message).toBe('[transient] network: TypeError: fetch failed')
    expect((error as Error).cause).toBeInstanceOf(TypeError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // One retry covers a short drop. More would make every request of a sync wait out a long outage.
  describe('a request that gets no answer at all', () => {
    const none = () => { throw new TypeError('fetch failed') }
    const status = (code: number) => () => new Response('{}', { status: code })
    const brokenBody = () => new Response(new ReadableStream({
      pull(controller) { controller.error(new TypeError('terminated')) },
    }), { status: 200 })
    /** Answers in the given order; a request past the end is a test failure of its own. */
    const setup = (...answers: Array<() => Response>) => {
      const slept: number[] = []
      const left = [...answers]
      const fetchMock = vi.fn().mockImplementation(async () => left.shift()!())
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
      })
      return { client, slept, fetchMock }
    }
    const list = (client: HealthClient) =>
      client.listDataPoints({ personId: 'p1', dataType: dataTypeById('steps')!, ...WINDOW })
    const rollUp = (client: HealthClient) => client.dailyRollUpDataPoints({
      personId: 'p1', dataType: dataTypeById('steps')!, fromLocalDate: '2026-08-01', toLocalDate: '2026-08-15',
    })
    const name = 'users/me/dataTypes/weight/dataPoints/abc'
    const ask = (client: HealthClient) =>
      client.askDataPoint({ personId: 'p1', dataType: dataTypeById('weight')!, name })

    it('is tried once more on a list, and the retry is reported', async () => {
      const { client, slept } = setup(none, () => page([{ a: 1 }]))
      expect(await list(client)).toMatchObject({ pointCount: 1, pagesFetched: 1, attempts: 2, lastRetriedStatus: null })
      expect(slept).toEqual([500])
    })

    it('is thrown on a list after the second time', async () => {
      const { client, slept, fetchMock } = setup(none, none)
      await expect(list(client)).rejects.toThrow('[transient] network: TypeError: fetch failed')
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(slept).toEqual([500])
    })

    it('is tried once more on a rollup, with the same request', async () => {
      const { client, slept, fetchMock } = setup(none, status(200))
      await rollUp(client)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0])
      expect(slept).toEqual([500])
    })

    it('is thrown on a rollup after the second time', async () => {
      const { client, fetchMock } = setup(none, none)
      await expect(rollUp(client)).rejects.toBeInstanceOf(TransientError)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('is tried once more on a question about one entry', async () => {
      const { client } = setup(none, () => new Response(JSON.stringify({ name }), { status: 200 }))
      expect(await ask(client)).toBe('present')
    })

    it('is unclear on a question about one entry after the second time', async () => {
      const { client, fetchMock } = setup(none, none)
      expect(await ask(client)).toBe('unclear')
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('is still tried once more after a 503', async () => {
      const { client, slept, fetchMock } = setup(status(503), none, none)
      await expect(list(client)).rejects.toThrow('fetch failed')
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(slept).toEqual([500, 1000])
    })

    it('counts across the request, also when other answers come in between', async () => {
      const { client, fetchMock } = setup(none, status(503), brokenBody, none)
      await expect(list(client)).rejects.toThrow('fetch failed')
      expect(fetchMock).toHaveBeenCalledTimes(4)
    })

    it('leaves the other retries their five attempts in total', async () => {
      const { client, slept, fetchMock } = setup(none, status(503), status(503), status(503), status(503))
      await expect(list(client)).rejects.toThrow(/503/)
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(slept).toEqual([500, 1000, 2000, 4000])
    })

    it('is not tried a sixth time when it is the fifth attempt', async () => {
      const { client, slept, fetchMock } = setup(status(503), status(503), status(503), status(503), none)
      await expect(list(client)).rejects.toThrow('fetch failed')
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(slept).toHaveLength(4)
    })
  })

  describe('askDataPoint', () => {
    const weight = dataTypeById('weight')!
    const name = 'users/me/dataTypes/weight/dataPoints/abc'
    const answering = (status: number, body: unknown) => vi.fn().mockImplementation(async () =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
    const clientFor = (fetchMock: typeof globalThis.fetch) =>
      new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
    const ask = (fetchMock: typeof globalThis.fetch, asked = name) =>
      clientFor(fetchMock).askDataPoint({ personId: 'p1', dataType: weight, name: asked })
    const notFound = { error: { code: 404, status: 'NOT_FOUND' } }
    const html = '<html><body>Not Found</body></html>'

    it('gets the one entry under the api root', async () => {
      const fetchMock = answering(200, { name })
      await ask(fetchMock)
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        'https://health.googleapis.com/v4/users/me/dataTypes/weight/dataPoints/abc')
      expect(fetchMock.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET')
    })

    it('is present only when a 200 names the same point id', async () => {
      expect(await ask(answering(200, { name }))).toBe('present')
      expect(await ask(answering(200, { name: 'users/123/dataTypes/weight/dataPoints/abc' }))).toBe('present')
      const doubtful = [
        { name: 'users/me/dataTypes/weight/dataPoints/other' },
        { name: 'users/me/dataTypes/height/dataPoints/abc' },
        {}, 'null', html,
      ]
      for (const body of doubtful) {
        expect(await ask(answering(200, body)), JSON.stringify(body)).toBe('unclear')
      }
    })

    it('is gone only on a 404 whose JSON body says NOT_FOUND', async () => {
      expect(await ask(answering(404, notFound))).toBe('gone')
      const doubtful = [html, {}, 'null', { error: { code: 404, status: 'UNIMPLEMENTED' } }, { status: 'NOT_FOUND' }]
      for (const body of doubtful) {
        expect(await ask(answering(404, body)), JSON.stringify(body)).toBe('unclear')
      }
    })

    it('is unclear on any other status, even one carrying NOT_FOUND', async () => {
      for (const status of [400, 401, 403, 500]) {
        expect(await ask(answering(status, notFound)), String(status)).toBe('unclear')
      }
    })

    it('retries a 500 before calling it unclear', async () => {
      const fetchMock = answering(500, 'sad')
      expect(await ask(fetchMock)).toBe('unclear')
      expect(fetchMock).toHaveBeenCalledTimes(5)
    })

    it('is unclear when the fetch itself is rejected', async () => {
      expect(await ask(vi.fn().mockRejectedValue(new TypeError('fetch failed')))).toBe('unclear')
    })

    it('throws on a 429 that outlasts the attempts', async () => {
      await expect(ask(answering(429, 'slow down'))).rejects.toBeInstanceOf(RateLimitedError)
    })

    it('throws on a revoked connection rather than calling it unclear', async () => {
      const revoked = { accessTokenFor: async () => { throw new RevokedError('p1') } }
      const client = new HealthClient(revoked, archive, { fetch: vi.fn(), now: () => 1, sleep: async () => {}, random: () => 0 })
      await expect(client.askDataPoint({ personId: 'p1', dataType: weight, name })).rejects.toBeInstanceOf(RevokedError)
    })

    it('asks with the id escaped', async () => {
      const fetchMock = answering(404, notFound)
      await expect(ask(fetchMock, 'users/me/dataTypes/weight/dataPoints/a b')).rejects.toBeInstanceOf(ConfigError)
      expect(fetchMock).not.toHaveBeenCalled()
      await ask(fetchMock, 'users/me/dataTypes/weight/dataPoints/a:b=')
      expect(new URL(fetchMock.mock.calls[0]?.[0] as string).pathname)
        .toBe('/v4/users/me/dataTypes/weight/dataPoints/a%3Ab%3D')
    })

    it('archives nothing', async () => {
      await ask(answering(200, { name }))
      await ask(answering(404, notFound))
      expect(ctx.db.select().from(rawPayloads).all()).toEqual([])
    })
  })

  describe('rate limiting', () => {
    const steps = dataTypeById('steps')!
    const limited = (events: string[]) => ({ take: async () => { events.push('take') } })

    it('takes one limiter token per HTTP attempt, pages and retries included', async () => {
      const events: string[] = []
      const responses = [page([{ a: 1 }], 'tok-2'), new Response('unavailable', { status: 503 }), page([{ a: 2 }])]
      const fetchMock = vi.fn().mockImplementation(async () => {
        events.push('fetch')
        return responses.shift()!
      })
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0, limiter: limited(events),
      })
      await client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW })
      expect(events).toEqual(['take', 'fetch', 'take', 'fetch', 'take', 'fetch'])
    })

    it('takes a limiter token before a rollup request', async () => {
      const events: string[] = []
      const fetchMock = vi.fn().mockImplementation(async () => {
        events.push('fetch')
        return new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 })
      })
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0, limiter: limited(events),
      })
      await client.dailyRollUpDataPoints({
        personId: 'p1', dataType: steps, fromLocalDate: '2026-08-01', toLocalDate: '2026-08-02',
      })
      expect(events).toEqual(['take', 'fetch'])
    })

    it('waits as long as Retry-After asks on a 429', async () => {
      const slept: number[] = []
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response('slow down', { status: 429, headers: { 'retry-after': '7' } }))
        .mockResolvedValueOnce(page([]))
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
      })
      await client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW })
      expect(slept).toEqual([7_000])
    })

    it('reads an HTTP-date Retry-After against the injected clock', async () => {
      const slept: number[] = []
      const nowMs = Date.UTC(2026, 7, 19, 12, 0, 0)
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response('slow down', {
          status: 429, headers: { 'retry-after': new Date(nowMs + 9_000).toUTCString() },
        }))
        .mockResolvedValueOnce(page([]))
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => nowMs, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
      })
      await client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW })
      expect(slept).toEqual([9_000])
    })

    it('falls back to its own backoff when Retry-After is not parseable', async () => {
      const slept: number[] = []
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response('slow down', { status: 429, headers: { 'retry-after': 'soon' } }))
        .mockResolvedValueOnce(page([]))
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
      })
      await client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW })
      expect(slept).toEqual([500])
    })

    it('throws RateLimitedError once the retry budget is spent on 429s', async () => {
      const fetchMock = vi.fn().mockImplementation(async () => new Response('slow down', { status: 429 }))
      const client = new HealthClient(tokens, archive, { fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0 })
      await expect(client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW }))
        .rejects.toBeInstanceOf(RateLimitedError)
      expect(fetchMock).toHaveBeenCalledTimes(5)
    })

    it('stops at once when Retry-After is longer than it is willing to wait', async () => {
      const slept: number[] = []
      const fetchMock = vi.fn().mockImplementation(async () =>
        new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }))
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async (ms) => { slept.push(ms) }, random: () => 0,
      })
      const error = await client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RateLimitedError)
      expect((error as RateLimitedError).retryAfterMs).toBe(120_000)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(slept).toEqual([])
    })

    it('treats a Retry-After too long to represent as past the cap, and says so in finite numbers', async () => {
      const fetchMock = vi.fn().mockImplementation(async () =>
        new Response('slow down', { status: 429, headers: { 'retry-after': '9'.repeat(400) } }))
      const client = new HealthClient(tokens, archive, {
        fetch: fetchMock, now: () => 1, sleep: async () => {}, random: () => 0,
      })
      const error = await client.listDataPoints({ personId: 'p1', dataType: steps, ...WINDOW })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RateLimitedError)
      expect(Number.isFinite((error as RateLimitedError).retryAfterMs)).toBe(true)
      expect((error as Error).message).not.toContain('Infinity')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })
})
