import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { DERIVATION_VERSION, schema } from '@haelan/core'
import type { LogbookOverview, LogbookPage } from '@haelan/core/logbook'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// A mutating request is refused by the origin hook unless the two agree, as in v1-quick-log.test.ts.
const ORIGIN = { origin: 'http://localhost:4235', host: 'localhost:4235' }

// 15:00 in Europe/Amsterdam, so p1's today is 2026-09-26 unless a test moves the clock.
const NOW_MS = Date.parse('2026-09-26T13:00:00Z')
const TODAY = '2026-09-26'
const DAY_MS = 86_400_000

let harness: Harness
let token: string
beforeEach(async () => {
  harness = await withServer()
  harness.clock.nowMs = NOW_MS
  token = await harness.signIn()
})
afterEach(async () => { await harness.cleanup() })

async function get(path: string, headers: Record<string, string> = {}) {
  return harness.app.inject({
    method: 'GET', url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}`, ...headers },
  })
}
async function write(method: 'PUT' | 'POST', path: string, payload: object) {
  const reply = await harness.app.inject({
    method, url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}`, ...ORIGIN }, payload,
  })
  expect(reply.statusCode, reply.body).toBe(200)
  return reply
}
async function overview(): Promise<LogbookOverview> {
  const reply = await get('/logbook/overview')
  expect(reply.statusCode, reply.body).toBe(200)
  return reply.json()
}
async function page(query = ''): Promise<LogbookPage> {
  const reply = await get(`/logbook${query}`)
  expect(reply.statusCode, reply.body).toBe(200)
  return reply.json()
}
const note = (localDate: string, body: string) => write('PUT', `/notes/${localDate}`, { body })
const datesOf = (answer: LogbookPage) => answer.days.map((day) => day.localDate)

describe('GET /logbook/overview', () => {
  it('answers today and 28 empty days to a person who never logged', async () => {
    const got = await overview()
    expect(got).toMatchObject({
      today: TODAY, firstDay: null, loggedDays: 0, spans: [], rows: [], mood: null,
      logged: { now: 0, of: 28, before: null, since: null },
    })
    expect(got.days).toHaveLength(28)
    expect(got.days.every((day) => !day.logged)).toBe(true)
  })

  it('counts a tap, a mood and a note made through their own routes', async () => {
    await write('PUT', '/quick-log/presets', { kinds: ['Sauna'] })
    await write('POST', '/quick-log', { kind: 'sauna', day: TODAY })
    await write('PUT', `/moods/${TODAY}`, { score: 4 })
    await note('2026-09-25', 'slept in')
    const got = await overview()
    expect(got.days.at(-1)).toEqual({ localDate: TODAY, logged: true, mood: 4, events: [{ kind: 'Sauna', count: 1 }] })
    expect(got.rows).toEqual([{ kind: 'Sauna', now: 1, before: null, since: null }])
    expect(got).toMatchObject({
      firstDay: '2026-09-25', loggedDays: 2, logged: { now: 2, of: 2, before: null, since: '2026-09-25' },
    })
    expect((await page()).days).toMatchObject([
      { localDate: TODAY, mood: 4, note: null, events: [{ kind: 'sauna' }], counts: [{ kind: 'Sauna', count: 1 }] },
      { localDate: '2026-09-25', mood: null, note: 'slept in', events: [], counts: [] },
    ])
  })

  it('uses the day of the person\'s own zone around midnight', async () => {
    harness.clock.nowMs = Date.parse('2026-09-26T22:30:00Z')
    const got = await overview()
    expect(got.today).toBe('2026-09-27')
    expect(got.days.at(-1)!.localDate).toBe('2026-09-27')
  })
})

describe('GET /logbook', () => {
  it('pages with before, and refuses 2026-02-30 with 400', async () => {
    for (let i = 0; i < 15; i += 1) {
      harness.app.haelan.instance.moods.put({
        personId: 'p1', localDate: new Date(NOW_MS - i * DAY_MS).toISOString().slice(0, 10), score: 3, nowMs: NOW_MS,
      })
    }
    const first = await page()
    expect(first).toMatchObject({ next: '2026-09-13', found: null })
    expect(first.days).toHaveLength(14)
    expect(datesOf(await page('?before=2026-09-13'))).toEqual(['2026-09-12'])
    for (const before of ['2026-02-30', 'soon', '']) {
      expect((await get(`/logbook?before=${before}`)).statusCode, before).toBe(400)
    }
  })

  it('searches with q and kinds, refuses 101 characters and an unknown kind', async () => {
    await note('2026-09-20', '100% knee')
    await write('POST', '/quick-log', { kind: 'illness', day: TODAY })
    await note('2026-09-22', 'nothing much')
    expect(await page(`?q=${encodeURIComponent('100%')}`)).toMatchObject({ days: [{ localDate: '2026-09-20' }], found: 1 })
    expect(datesOf(await page('?q=ziekte&kinds=illness,,travel,'))).toEqual([TODAY])
    expect(await page('?q=illness')).toMatchObject({ days: [], found: 0 })
    expect((await get(`/logbook?q=${'a'.repeat(100)}`)).statusCode).toBe(200)
    expect((await get(`/logbook?q=${'a'.repeat(101)}`)).statusCode).toBe(400)
    const unknown = await get('/logbook?q=a&kinds=illness,constructor')
    expect(unknown.statusCode).toBe(400)
    expect(unknown.json().error.message).toContain('constructor')
  })

  it('refuses a parameter given twice', async () => {
    for (const query of ['q=a&q=b', 'kinds=illness&kinds=travel', 'before=2026-09-01&before=2026-09-02']) {
      expect((await get(`/logbook?${query}`)).statusCode, query).toBe(400)
    }
  })

  it('takes a blank q as no search', async () => {
    await note(TODAY, 'here')
    expect(await page('?q=%20%20&kinds=illness')).toMatchObject({ days: [{ localDate: TODAY }], found: null })
  })

  it('says whether the dashboard can open the day', async () => {
    for (const day of ['2026-09-27', TODAY, '2026-09-25', '2026-09-24']) await note(day, 'here')
    // Tomorrow has steps too, so it is the date and not the missing data that keeps it closed.
    for (const localDate of ['2026-09-27', '2026-09-25']) {
      harness.app.haelan.instance.db.insert(schema.daily).values({
        personId: 'p1', localDate, metric: 'steps', agg: 'sum', source: 'merged', value: 4000,
        coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
      }).run()
    }
    expect((await page()).days.map((day) => [day.localDate, day.dashboard])).toEqual([
      ['2026-09-27', false], [TODAY, true], ['2026-09-25', true], ['2026-09-24', false],
    ])
  })

  it('still answers with an event of the year 202, stored before the route refused one', async () => {
    harness.app.haelan.instance.events.add({
      personId: 'p1', kind: 'travel', startedAtMs: Date.parse('0202-09-26T10:00:00Z'), startedAtOffsetMinutes: 0,
    })
    expect((await page()).days).toMatchObject([{ localDate: '0202-09-26', dashboard: false }])
    expect(await overview()).toMatchObject({ firstDay: '0202-09-26' })
  })
})

it('answers 304 to the same ETag, and a new one after a tap', async () => {
  for (const [i, path] of ['/logbook/overview', '/logbook'].entries()) {
    const first = await get(path)
    const etag = first.headers.etag as string
    expect(etag).toBeTruthy()
    const same = await get(path, { 'if-none-match': etag })
    expect([same.statusCode, same.body]).toEqual([304, ''])
    await write('POST', '/quick-log', { kind: `tap ${i}`, day: TODAY })
    const after = await get(path, { 'if-none-match': etag })
    expect(after.statusCode).toBe(200)
    expect(after.headers.etag).not.toBe(etag)
  }
})
