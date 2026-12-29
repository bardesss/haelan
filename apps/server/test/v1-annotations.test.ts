import { describe, it, expect, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { dayMetricTarget, sampleTarget, schema, sessionTarget } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// A mutating request is refused by the origin hook (routes/auth.ts) unless the two agree, so
// every write below carries both. A test that forgot one would fail on a 403 that says nothing
// about what it was written to check.
const ORIGIN = { origin: 'http://localhost:4235', host: 'localhost:4235' }

async function putNote(h: Harness, token: string, localDate: string, body: string) {
  return h.app.inject({
    method: 'PUT', url: `/api/v1/p/p1/notes/${localDate}`,
    headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    payload: { body },
  })
}

async function postEvent(
  h: Harness, token: string, input: Record<string, unknown>,
) {
  return h.app.inject({
    method: 'POST', url: '/api/v1/p/p1/events',
    headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    payload: input,
  })
}

/**
 * Writes an override straight through the store rather than the HTTP route: the route also
 * drains derivation, which these read-route tests have no interest in, and a day_metric target
 * needs no sample or session row to exist first, so the store call alone is enough to seed one.
 */
function putOverride(h: Harness, localDate: string, metric: string): string {
  return h.app.haelan.instance.overrides.put({
    personId: 'p1', scope: 'day_metric', targetKey: JSON.stringify({ localDate, metric }),
    action: 'exclude', reason: 'test fixture', nowMs: h.clock.nowMs,
  })
}

/**
 * `get` rather than `h.app.inject` inline: this file's GET tests need to attach `if-none-match`
 * the same way every write above attaches its own headers, and a fourth copy of that object
 * literal is the kind of drift `requireString`'s own shared home elsewhere in this codebase
 * exists to avoid.
 */
async function get(h: Harness, token: string, path: string, extraHeaders: Record<string, string> = {}) {
  return h.app.inject({
    method: 'GET', url: `/api/v1/p/p1${path}`,
    headers: { authorization: `Bearer ${token}`, ...extraHeaders },
  })
}

/**
 * Counts everything queued for derivation, across every person. There is only ever one person in
 * this file's harness and nothing else in these tests marks a day dirty, so a plain count is
 * enough to answer whether a note or an event write touched the queue at all.
 */
function pendingDeriveCount(h: Harness): number {
  return h.app.haelan.instance.deriveQueue.size()
}

describe('the note and event routes', () => {
  it('upserts the day\'s note rather than adding a second', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-15', 'first')
    await putNote(harness, token, '2026-08-15', 'second')

    // No GET /notes yet (that is Task 6's route); read the store the route itself writes through.
    const list = harness.app.haelan.instance.notes.listFor('p1', '2026-08-01', '2026-08-31')
    expect(list).toHaveLength(1)
    expect(list[0]!.body).toBe('second')
  })

  it('answers 400 for a local date the calendar does not have', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const write = await harness.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/notes/2026-02-30',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
      payload: { body: 'x' },
    })
    expect(write.statusCode).toBe(400)
    expect(write.json().error.kind).toBe('config')
  })

  it('accepts an event kind outside the seed set', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const write = await postEvent(harness, token, { kind: 'dentist', startedAtMs: 1_770_000_000_000 })
    expect(write.statusCode).toBe(200)

    // No GET /events yet either; bracket the fixture's own timestamp (2026-02-02T02:40:00Z, offset
    // 0 so its local date is the same string) rather than the '2026-08' range the eventual route
    // will take, since this event was not planted in August. listFor takes local dates, not
    // instants, since Task 11 moved that arithmetic into the store.
    const list = harness.app.haelan.instance.events.listFor('p1', '2026-02-01', '2026-02-03')
    expect(list[0]!.kind).toBe('dentist')
  })

  it('removes an event by id', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const id = (await postEvent(harness, token, { kind: 'travel', startedAtMs: 1_770_000_000_000 })).json().id
    const removed = await harness.app.inject({
      method: 'DELETE', url: `/api/v1/p/p1/events/${id}`,
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    })
    expect(removed.statusCode).toBe(200)
    // Local dates, not instants, for the same reason as the test above.
    expect(harness.app.haelan.instance.events.listFor('p1', '2026-02-01', '2026-02-03')).toHaveLength(0)
  })

  it('removes a note by local date', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-15', 'flew to Tokyo')
    const removed = await harness.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/notes/2026-08-15',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    })
    expect(removed.statusCode).toBe(200)
    expect(removed.json()).toMatchObject({ id: '2026-08-15' })
    expect(harness.app.haelan.instance.notes.listFor('p1', '2026-08-01', '2026-08-31')).toHaveLength(0)
  })

  // Fastify has no parser for a form body and refuses one before the route runs, with its own 415.
  // The v1 error handler used to read that as an unknown throw and answer 500 internal_error, which
  // told a client its request had found a bug in the server rather than that it sent the wrong type.
  it('answers 415 in the error envelope for a content type it cannot parse, not 500', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-15', 'stays')
    const removed = await harness.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/notes/2026-08-15',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    })
    expect(removed.statusCode).toBe(415)
    expect(removed.json()).toEqual({
      error: { kind: 'config', code: 'unsupported_media_type', message: expect.any(String) },
    })
    // Refused before the route ran, so the note is still there.
    expect(harness.app.haelan.instance.notes.listFor('p1', '2026-08-01', '2026-08-31')).toHaveLength(1)
  })

  // Fastify refuses these before the route runs, each with its own FST_ 4xx. They are the caller's
  // mistake, so they keep that status in the error envelope rather than reading as a bug in us.
  const postEvents = (h: Awaited<ReturnType<typeof withServer>>, token: string, payload: string) =>
    h.app.inject({
      method: 'POST', url: '/api/v1/p/p1/events',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN, 'content-type': 'application/json' }, payload,
    })

  it('answers 400 config for a body that is not JSON, not 500', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await postEvents(harness, token, '{bad json')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: { kind: 'config', code: 'bad_request', message: expect.any(String) } })
  })

  it('answers 400 config for an empty JSON body', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await postEvents(harness, token, '')
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: { kind: 'config', code: 'bad_request', message: expect.any(String) } })
  })

  it('answers 413 config for a body over the default limit', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await postEvents(harness, token,
      JSON.stringify({ kind: 'x', startedAtMs: 0, note: 'a'.repeat(1_100_000) }))
    expect(response.statusCode).toBe(413)
    expect(response.json()).toEqual({
      error: { kind: 'config', code: 'payload_too_large', message: expect.any(String) },
    })
  })

  it('answers 200 removing a date that was never noted, and leaves other days alone', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-16', 'stays')
    const removed = await harness.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/notes/2026-08-15',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    })
    expect(removed.statusCode).toBe(200)
    expect(harness.app.haelan.instance.notes.listFor('p1', '2026-08-01', '2026-08-31')).toHaveLength(1)
  })

  // A note write must not enqueue a re-derive: it changes no number, and marking days dirty would
  // make every note cost a derivation.
  it('marks nothing dirty when a note is written', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const before = pendingDeriveCount(harness)
    await putNote(harness, token, '2026-08-15', 'flew to Tokyo')
    expect(pendingDeriveCount(harness)).toBe(before)
  })

  it('marks nothing dirty when a note is removed', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-15', 'flew to Tokyo')
    const before = pendingDeriveCount(harness)
    await harness.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/notes/2026-08-15',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    })
    expect(pendingDeriveCount(harness)).toBe(before)
  })
})

describe('GET /notes', () => {
  it('answers a 304 for an unchanged list', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-15', 'flew to Tokyo')
    const first = await get(harness, token, '/notes?from=2026-08-01&to=2026-08-31')
    const again = await get(harness, token, '/notes?from=2026-08-01&to=2026-08-31',
      { 'if-none-match': first.headers.etag as string })
    expect(again.statusCode).toBe(304)
  })

  it('moves the etag when the list changes', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-08-15', 'first')
    const before = (await get(harness, token, '/notes?from=2026-08-01&to=2026-08-31')).headers.etag
    await putNote(harness, token, '2026-08-16', 'second')
    const after = (await get(harness, token, '/notes?from=2026-08-01&to=2026-08-31')).headers.etag
    expect(after).not.toBe(before)
  })

  it('returns every row in range without a cursor', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 31; day += 1) {
      await putNote(harness, token, `2026-08-${String(day).padStart(2, '0')}`, `day ${day}`)
    }
    const list = await get(harness, token, '/notes?from=2026-08-01&to=2026-08-31')
    expect(list.json().items).toHaveLength(31)
    expect(list.json().cursor).toBeUndefined()
  })

  it('excludes a note outside the requested range', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await putNote(harness, token, '2026-07-31', 'the day before')
    await putNote(harness, token, '2026-08-01', 'in range')
    const list = await get(harness, token, '/notes?from=2026-08-01&to=2026-08-31')
    expect(list.json().items).toHaveLength(1)
    expect(list.json().items[0].body).toBe('in range')
  })

  it('refuses a malformed from date', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/notes?from=2026-02-30&to=2026-08-31')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('refuses a range where from is after to', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/notes?from=2026-08-31&to=2026-08-01')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })
})

describe('GET /events', () => {
  it('answers a 304 for an unchanged list', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await postEvent(harness, token, { kind: 'travel', startedAtMs: Date.parse('2026-08-15T09:00:00Z') })
    const first = await get(harness, token, '/events?from=2026-08-01&to=2026-08-31')
    const again = await get(harness, token, '/events?from=2026-08-01&to=2026-08-31',
      { 'if-none-match': first.headers.etag as string })
    expect(again.statusCode).toBe(304)
  })

  it('moves the etag when the list changes', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await postEvent(harness, token, { kind: 'travel', startedAtMs: Date.parse('2026-08-15T09:00:00Z') })
    const before = (await get(harness, token, '/events?from=2026-08-01&to=2026-08-31')).headers.etag
    await postEvent(harness, token, { kind: 'illness', startedAtMs: Date.parse('2026-08-16T09:00:00Z') })
    const after = (await get(harness, token, '/events?from=2026-08-01&to=2026-08-31')).headers.etag
    expect(after).not.toBe(before)
  })

  it('returns every event in range without a cursor', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 10; day += 1) {
      await postEvent(harness, token, { kind: 'travel', startedAtMs: Date.parse(`2026-08-${String(day).padStart(2, '0')}T09:00:00Z`) })
    }
    const list = await get(harness, token, '/events?from=2026-08-01&to=2026-08-10')
    expect(list.json().items).toHaveLength(10)
    expect(list.json().cursor).toBeUndefined()
  })

  // The point of this task: localDate is computed once, to decide whether a row belongs in the
  // range at all (the filter just above this route's own handler), and handed back on the item
  // rather than thrown away, so a browser placing this event on a chart never has to recompute the
  // same DST sensitive arithmetic itself. Offset 120 (UTC+2) is what makes this a real assertion
  // rather than a coincidence: at offset zero the local day and the UTC day are the same string
  // regardless of whether the route actually resolved one.
  it("answers each event's own localDate, resolved from its offset rather than its UTC instant", async () => {
    harness = await withServer(); const token = await harness.signIn()
    await postEvent(harness, token, {
      kind: 'travel',
      startedAtMs: Date.parse('2026-08-10T22:30:00Z'), // 2026-08-11T00:30 local at UTC+2
      startedAtOffsetMinutes: 120,
    })
    const list = await get(harness, token, '/events?from=2026-08-11&to=2026-08-11')
    const items = list.json().items as { kind: string, localDate: string }[]
    expect(items).toHaveLength(1)
    expect(items[0]!.localDate).toBe('2026-08-11')
  })

  // At offset zero the local day and the UTC day are the same day, so this only proves the
  // boundary is millisecond exact, not that it is the local day the route claims to answer by.
  // The nonzero offset case below is what actually exercises that.
  it('includes the whole UTC day at each end of the range, and nothing past it, at offset zero', async () => {
    harness = await withServer(); const token = await harness.signIn()
    await postEvent(harness, token, { kind: 'before', startedAtMs: Date.parse('2026-07-31T23:59:59.999Z') })
    await postEvent(harness, token, { kind: 'at-start', startedAtMs: Date.parse('2026-08-01T00:00:00.000Z') })
    await postEvent(harness, token, { kind: 'at-end', startedAtMs: Date.parse('2026-08-01T23:59:59.999Z') })
    await postEvent(harness, token, { kind: 'after', startedAtMs: Date.parse('2026-08-02T00:00:00.000Z') })

    const list = await get(harness, token, '/events?from=2026-08-01&to=2026-08-01')
    const kinds = (list.json().items as { kind: string }[]).map((e) => e.kind).sort()
    expect(kinds).toEqual(['at-end', 'at-start'])
  })

  // The case a UTC calendar day gets wrong. At UTC+2, 00:30 local on `from` is 22:30Z the day
  // before: a UTC window starting at `from`T00:00:00Z misses it even though its own local day is
  // in range. And at UTC+2, 00:30 local the day after `to` is 22:30Z on `to` itself: a UTC window
  // ending at `to`T23:59:59.999Z catches it even though its own local day is out of range. Both
  // have to be judged by localDateOf(startedAtMs, startedAtOffsetMinutes), the row's own answer
  // to which day it is on, not by where the row's UTC instant happens to fall.
  it("honors each event's own offset at the range boundaries, not the UTC calendar day", async () => {
    harness = await withServer(); const token = await harness.signIn()
    const offset = 120 // UTC+2, Europe/Amsterdam in August, the harness default person's own zone.
    await postEvent(harness, token, {
      kind: 'just-after-midnight-on-from',
      startedAtMs: Date.parse('2026-07-31T22:30:00Z'), // 2026-08-01T00:30 local
      startedAtOffsetMinutes: offset,
    })
    await postEvent(harness, token, {
      kind: 'late-evening-on-to',
      startedAtMs: Date.parse('2026-08-10T21:30:00Z'), // 2026-08-10T23:30 local
      startedAtOffsetMinutes: offset,
    })
    await postEvent(harness, token, {
      kind: 'just-after-midnight-past-to',
      startedAtMs: Date.parse('2026-08-10T22:30:00Z'), // 2026-08-11T00:30 local, one day past `to`
      startedAtOffsetMinutes: offset,
    })

    const list = await get(harness, token, '/events?from=2026-08-01&to=2026-08-10')
    const kinds = (list.json().items as { kind: string }[]).map((e) => e.kind).sort()
    expect(kinds).toEqual(['just-after-midnight-on-from', 'late-evening-on-to'])
  })

  it('refuses a range where from is after to', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await get(harness, token, '/events?from=2026-08-31&to=2026-08-01')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })
})

describe('GET /overrides', () => {
  it('answers a 304 for an unchanged list', async () => {
    harness = await withServer(); const token = await harness.signIn()
    putOverride(harness, '2026-08-15', 'steps')
    const first = await get(harness, token, '/overrides')
    const again = await get(harness, token, '/overrides', { 'if-none-match': first.headers.etag as string })
    expect(again.statusCode).toBe(304)
  })

  it('moves the etag when the list changes', async () => {
    harness = await withServer(); const token = await harness.signIn()
    putOverride(harness, '2026-08-15', 'steps')
    const before = (await get(harness, token, '/overrides')).headers.etag
    putOverride(harness, '2026-08-16', 'floors')
    const after = (await get(harness, token, '/overrides')).headers.etag
    expect(after).not.toBe(before)
  })

  // No from/to: the management list this feeds wants every correction for the person, and
  // OverrideStore.listFor answers exactly that, with nothing to range against in the response.
  it('returns every override for the person, unpaginated', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (let day = 1; day <= 5; day += 1) {
      putOverride(harness, `2026-08-${String(day).padStart(2, '0')}`, 'steps')
    }
    const list = await get(harness, token, '/overrides')
    expect(list.json().items).toHaveLength(5)
    expect(list.json().cursor).toBeUndefined()
  })
})

describe('event and day override writes refuse junk', () => {
  it.each([
    ['a fractional startedAtMs', { startedAtMs: 1.5 }],
    ['a fractional endedAtMs', { startedAtMs: 0, endedAtMs: 1.5 }],
    ['a startedAtOffsetMinutes past +840', { startedAtMs: 0, startedAtOffsetMinutes: 841 }],
    ['a startedAtOffsetMinutes past -840', { startedAtMs: 0, startedAtOffsetMinutes: -841 }],
    ['a fractional offset', { startedAtMs: 0, startedAtOffsetMinutes: 30.5 }],
    ['an endedAtOffsetMinutes past +840', { startedAtMs: 0, endedAtMs: 60_000, endedAtOffsetMinutes: 900 }],
  ])('answers 400 for an event with %s, and stores nothing', async (_label, fields) => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await postEvent(harness, token, { kind: 'caffeine', ...fields })
    expect(response.statusCode).toBe(400)
    expect(harness.app.haelan.instance.events.listFor('p1', '1969-12-31', '1970-01-02')).toHaveLength(0)
  })

  // 1900-01-01 up to and including 2099-12-31, each end by its own local day.
  const YEAR = Date.parse('2026-08-01T10:00:00Z')
  it.each([
    ['a start in the year 202', { startedAtMs: Date.parse('0202-08-01T10:00:00Z') }, 'startedAtMs'],
    ['a start in the year 20206', { startedAtMs: Date.UTC(20206, 7, 1) }, 'startedAtMs'],
    ['a start no calendar has', { startedAtMs: Number.MAX_SAFE_INTEGER }, 'startedAtMs'],
    ['a start the minute before 1900', { startedAtMs: Date.UTC(1900, 0, 1) - 60_000 }, 'startedAtMs'],
    ['a start that is still 1899 under its own offset', { startedAtMs: Date.UTC(1900, 0, 1), startedAtOffsetMinutes: -60 }, 'startedAtMs'],
    ['an end in the year 202', { startedAtMs: YEAR, endedAtMs: Date.parse('0202-08-02T10:00:00Z') }, 'endedAtMs'],
    ['an end at the first minute of 2100', { startedAtMs: YEAR, endedAtMs: Date.UTC(2100, 0, 1) }, 'endedAtMs'],
    ['an end that is 2100 under its own offset', { startedAtMs: YEAR, endedAtMs: Date.UTC(2099, 11, 31, 23), endedAtOffsetMinutes: 60 }, 'endedAtMs'],
    ['an end that is 2100 under the offset of its start', { startedAtMs: YEAR, startedAtOffsetMinutes: 60, endedAtMs: Date.UTC(2099, 11, 31, 23) }, 'endedAtMs'],
  ])('answers 400 for an event with %s, and stores nothing', async (_label, fields, named) => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await postEvent(harness, token, { kind: 'travel', startedAtOffsetMinutes: 0, ...fields })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toBe(`${named} must fall on a day from 1900-01-01 to 2099-12-31`)
    expect(harness.app.haelan.instance.db.select().from(schema.events).all()).toEqual([])
  })

  it('takes an event from the first minute of 1900 to the last of 2099', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await postEvent(harness, token, {
      kind: 'travel', startedAtMs: Date.UTC(1900, 0, 1) - 60 * 60_000, startedAtOffsetMinutes: 60,
      endedAtMs: Date.UTC(2099, 11, 31, 23, 59) + 60 * 60_000, endedAtOffsetMinutes: -60,
    })
    expect(response.statusCode, response.body).toBe(200)
  })

  it('still lists and removes a stored event outside those years', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const id = harness.app.haelan.instance.events.add({
      personId: 'p1', kind: 'travel', startedAtMs: Date.parse('0202-08-01T10:00:00Z'), startedAtOffsetMinutes: 0,
    })
    const headers = { authorization: `Bearer ${token}`, ...ORIGIN }
    const list = async () => (await harness!.app.inject({
      method: 'GET', url: '/api/v1/p/p1/events?from=0202-08-01&to=0202-08-01', headers,
    })).json().items
    expect(await list()).toMatchObject([{ id, localDate: '0202-08-01' }])
    expect((await harness.app.inject({ method: 'DELETE', url: `/api/v1/p/p1/events/${id}`, headers })).statusCode).toBe(200)
    expect(await list()).toEqual([])
  })

  it('accepts offsets of exactly 840 and -840', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (const offset of [840, -840]) {
      const response = await postEvent(harness, token, { kind: 'caffeine', startedAtMs: 0, startedAtOffsetMinutes: offset })
      expect(response.statusCode).toBe(200)
    }
  })

  it('refuses a note on a day outside 1900 to 2099, and stores nothing', async () => {
    harness = await withServer(); const token = await harness.signIn()
    for (const day of ['0202-08-01', '1899-12-31', '2100-01-01']) {
      const response = await putNote(harness, token, day, 'typo')
      expect(response.statusCode, day).toBe(400)
      expect(response.json().error.message).toBe('localDate must fall on a day from 1900-01-01 to 2099-12-31')
    }
    const stored = () => harness!.app.haelan.instance.notes.listFor('p1', '0000-01-01', '9999-12-31').map((note) => note.localDate)
    expect(stored()).toEqual([])
    for (const day of ['1900-01-01', '2099-12-31']) expect((await putNote(harness, token, day, 'fine')).statusCode).toBe(200)
    expect(stored()).toEqual(['1900-01-01', '2099-12-31'])
  })

  it('still lists and removes a stored note outside those years', async () => {
    harness = await withServer(); const token = await harness.signIn()
    harness.app.haelan.instance.notes.put({ personId: 'p1', localDate: '0202-08-01', body: 'typo', nowMs: 1 })
    const headers = { authorization: `Bearer ${token}`, ...ORIGIN }
    const list = async () => (await harness!.app.inject({
      method: 'GET', url: '/api/v1/p/p1/notes?from=0202-08-01&to=0202-08-01', headers,
    })).json().items
    expect(await list()).toMatchObject([{ localDate: '0202-08-01', body: 'typo' }])
    expect((await harness.app.inject({ method: 'DELETE', url: '/api/v1/p/p1/notes/0202-08-01', headers })).statusCode).toBe(200)
    expect(await list()).toEqual([])
  })

  it.each([
    ['exclude', 'steps', '0202-08-01'], ['exclude', 'steps', '2100-01-01'], ['confirm', 'nutrition', '0202-08-01'],
  ])('answers 400 for an override that would %s %s on %s, and stores nothing', async (action, metric, localDate) => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/overrides',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
      payload: { scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action, reason: 'test' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toBe('targetKey localDate must fall on a day from 1900-01-01 to 2099-12-31')
    expect(harness.app.haelan.instance.overrides.listFor('p1')).toHaveLength(0)
  })

  it('stores a workout marked as strength or as not, affecting no day, and one answer at a time', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const post = (action: string, over = {}) => harness!.app.inject({
      method: 'POST', url: '/api/v1/p/p1/overrides', headers: { authorization: `Bearer ${token}`, ...ORIGIN },
      payload: { scope: 'session_strength', targetKey: JSON.stringify({ session: 'w1' }), action, reason: 'kettlebells', ...over },
    })
    expect((await post('correct', { correctedValue: 1 })).statusCode).toBe(400)
    const response = await post('confirm')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ affected: null, applied: true })
    expect((await post('confirm')).statusCode).toBe(409)
    expect((await post('exclude')).statusCode).toBe(409)
    expect((await post('exclude', { replaces: response.json().id })).json()).toMatchObject({ affected: null, applied: true })
    expect(harness.app.haelan.instance.overrides.listFor('p1').map((o) => o.action)).toEqual(['exclude'])
  })

  it.each(['2026-13-45', 'yesterday'])('answers 400 for a day_metric override on %s, and stores nothing', async (localDate) => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/overrides',
      headers: { authorization: `Bearer ${token}`, ...ORIGIN },
      payload: { scope: 'day_metric', targetKey: JSON.stringify({ localDate, metric: 'steps' }), action: 'exclude', reason: 'test' },
    })
    expect(response.statusCode).toBe(400)
    expect(harness.app.haelan.instance.overrides.listFor('p1')).toHaveLength(0)
  })
})

describe('marking a day of nutrition complete', () => {
  const DAY = '2026-08-18'
  const TARGET = dayMetricTarget({ localDate: DAY, metric: 'nutrition' })

  const send = (h: Harness, token: string, method: 'POST' | 'DELETE', path: string, payload?: Record<string, unknown>) =>
    h.app.inject({
      method, url: `/api/v1/p/${path}`, headers: { authorization: `Bearer ${token}`, ...ORIGIN },
      ...(payload === undefined ? {} : { payload }),
    })
  const mark = (h: Harness, token: string, action: string, over: Record<string, unknown> = {}) =>
    send(h, token, 'POST', 'p1/overrides', { scope: 'day_metric', targetKey: TARGET, action, reason: 'test', ...over })
  const held = (h: Harness) => h.app.haelan.instance.overrides.listFor('p1').map((row) => row.action)

  /** Every daily row, less the moment it was written. */
  const dailyRows = (h: Harness) => h.app.haelan.instance.db.select().from(schema.daily).all()
    .map(({ updatedAtMs: _writtenAt, ...row }) => row)
    .sort((a, b) => `${a.metric} ${a.source}`.localeCompare(`${b.metric} ${b.source}`))

  async function withLunch(): Promise<{ h: Harness, token: string }> {
    const h = await withServer(); harness = h
    const token = await h.signIn()
    const uploaded = await send(h, token, 'POST', 'p1/ingest/nutrition-log', {
      dataPoints: [{
        name: 'hc-food-1',
        nutritionLog: {
          interval: {
            startTime: `${DAY}T10:00:00Z`, startUtcOffset: '7200s', endTime: `${DAY}T10:01:00Z`, endUtcOffset: '7200s',
          },
          energy: { kcal: 420 }, mealType: 'LUNCH',
        },
      }],
    })
    expect(uploaded.statusCode).toBe(200)
    return { h, token }
  }

  it('stores it, lists it and changes no daily row', async () => {
    const { h, token } = await withLunch()
    const before = dailyRows(h)
    expect(before.map((row) => row.metric)).toContain('nutrition')
    const response = await mark(h, token, 'confirm')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ affected: { from: DAY, to: DAY }, applied: true })
    expect(dailyRows(h)).toEqual(before)
    expect((await get(h, token, '/overrides')).json().items).toEqual([{
      id: response.json().id, scope: 'day_metric', targetKey: TARGET, action: 'confirm', correctedValue: null, reason: 'test',
    }])
  })

  it('gives way to an exclusion, and the figures come back unconfirmed when that is removed', async () => {
    const { h, token } = await withLunch()
    const before = dailyRows(h)
    expect((await mark(h, token, 'confirm')).statusCode).toBe(200)
    const excluded = await mark(h, token, 'exclude')
    expect(excluded.statusCode).toBe(200)
    expect(held(h)).toEqual(['exclude'])
    expect(dailyRows(h)).toEqual([])
    const removed = await send(h, token, 'DELETE', `p1/overrides/${excluded.json().id}`)
    expect(removed.statusCode).toBe(200)
    expect(dailyRows(h)).toEqual(before)
    expect(held(h)).toEqual([])
  })

  it('takes the place of an exclusion, and the figures come back', async () => {
    const { h, token } = await withLunch()
    const before = dailyRows(h)
    await mark(h, token, 'exclude')
    expect(dailyRows(h)).toEqual([])
    expect((await mark(h, token, 'confirm')).statusCode).toBe(200)
    expect(held(h)).toEqual(['confirm'])
    expect(dailyRows(h)).toEqual(before)
  })

  it.each([
    ['on steps', { targetKey: dayMetricTarget({ localDate: DAY, metric: 'steps' }) }],
    ['on a sample', { scope: 'sample', targetKey: sampleTarget({ source: 'watch', metric: 'nutrition', utcMs: 0 }) }],
    ['with a corrected value', { correctedValue: 1850 }],
  ])('answers 400 for a confirmation %s, and stores nothing', async (_label, over) => {
    harness = await withServer(); const token = await harness.signIn()
    const response = await mark(harness, token, 'confirm', over)
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
    expect(response.json().error.message).toContain('a confirming override')
    expect(held(harness)).toEqual([])
  })

  describe('told which override it replaces', () => {
    const rows = (h: Harness) => h.app.haelan.instance.overrides.listFor('p1').map(({ id, action }) => [id, action])

    it('answers 409 with its own kind and code, and keeps the exclusion and its reason', async () => {
      const { h, token } = await withLunch()
      const excluded = (await mark(h, token, 'exclude', { reason: 'a feast' })).json().id as string
      const response = await mark(h, token, 'confirm', { replaces: null })
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toMatchObject({ kind: 'conflict', code: 'override_changed' })
      expect((await get(h, token, '/overrides')).json().items).toMatchObject([{ id: excluded, action: 'exclude', reason: 'a feast' }])
      expect(dailyRows(h)).toEqual([])
    })

    it('lets the first of two requests with one expectation through and keeps its row', async () => {
      harness = await withServer(); const h = harness; const token = await h.signIn()
      const old = (await mark(h, token, 'confirm')).json().id as string
      const [first, second] = await Promise.all([
        mark(h, token, 'exclude', { replaces: old }), mark(h, token, 'confirm', { replaces: old }),
      ])
      expect([first.statusCode, second.statusCode]).toEqual([200, 409])
      expect(rows(h)).toEqual([[first.json().id, 'exclude']])
    })

    it('answers 409 for an id that is gone, and stores nothing', async () => {
      harness = await withServer(); const h = harness; const token = await h.signIn()
      expect((await mark(h, token, 'confirm', { replaces: 'gone' })).statusCode).toBe(409)
      expect(rows(h)).toEqual([])
    })

    it('knows the day under a key with other spacing', async () => {
      harness = await withServer(); const h = harness; const token = await h.signIn()
      const id = (await mark(h, token, 'exclude', { targetKey: `{ "metric": "nutrition", "localDate": "${DAY}" }` })).json().id as string
      expect((await mark(h, token, 'confirm', { replaces: null })).statusCode).toBe(409)
      expect((await mark(h, token, 'confirm', { replaces: id })).statusCode).toBe(200)
      expect(held(h)).toEqual(['confirm'])
    })

    it("neither sees nor touches another person's override on that day", async () => {
      harness = await withServer(); const h = harness; const token = await h.signIn()
      await h.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
      const store = h.app.haelan.instance.overrides
      const theirs = store.put({ personId: 'p2', scope: 'day_metric', targetKey: TARGET, action: 'exclude', reason: 'theirs', nowMs: h.clock.nowMs })
      expect((await mark(h, token, 'confirm', { replaces: theirs })).statusCode).toBe(409)
      expect((await mark(h, token, 'confirm', { replaces: null })).statusCode).toBe(200)
      expect(store.listFor('p2')).toMatchObject([{ id: theirs, reason: 'theirs' }])
    })

    it.each([
      ['on steps', { targetKey: dayMetricTarget({ localDate: DAY, metric: 'steps' }) }],
      ['on a sample', { scope: 'sample', targetKey: sampleTarget({ source: 'watch', metric: 'heart_rate', utcMs: 0 }) }],
    ])('answers 409 for a second override %s when the request does not say what it replaces', async (_label, over) => {
      harness = await withServer(); const h = harness; const token = await h.signIn()
      const id = (await mark(h, token, 'exclude', over)).json().id as string
      const response = await mark(h, token, 'exclude', over)
      expect(response.statusCode).toBe(409)
      expect(response.json().error.code).toBe('override_changed')
      expect(rows(h)).toEqual([[id, 'exclude']])
    })

    it.each([['a number', 7], ['an empty text', ''], ['a list', []], ['false', false]])('answers 400 for %s, and stores nothing', async (_label, replaces) => {
      harness = await withServer(); const h = harness; const token = await h.signIn()
      const response = await mark(h, token, 'confirm', { replaces })
      expect(response.statusCode).toBe(400)
      expect(response.json().error.message).toContain('replaces')
      expect(rows(h)).toEqual([])
    })
  })

  it("cannot be done to another person's day", async () => {
    harness = await withServer(); const token = await harness.signIn()
    await harness.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
    const response = await send(harness, token, 'POST', 'p2/overrides', {
      scope: 'day_metric', targetKey: TARGET, action: 'confirm', reason: 'test',
    })
    expect(response.statusCode).toBe(403)
    expect(response.json()).toMatchObject({ error: { code: 'not_your_person' } })
    expect(harness.app.haelan.instance.overrides.listFor('p2')).toEqual([])
  })
})

describe('GET /overrides, what a left out session was', () => {
  // 23:06 on the 17th in the offset it was recorded with, filed under the morning after.
  const startMs = Date.parse('2026-08-17T21:06:00Z')
  function seedSession(h: Harness, id: string, kind: 'sleep' | 'exercise' | 'ecg' | 'food', o: { personId?: string, attrs?: unknown } = {}) {
    const personId = o.personId ?? 'p1'
    const db = h.app.haelan.instance.db
    db.insert(schema.sources).values({
      id: `watch-${personId}`, personId, externalId: 'watch', displayName: 'Watch', kind: 'device', createdAtMs: 0,
    }).onConflictDoNothing().run()
    db.insert(schema.sessions).values({
      id, personId, sourceId: `watch-${personId}`, kind, externalId: id,
      startMs, startOffsetMinutes: 120, endMs: startMs + 3_600_000, endOffsetMinutes: 60,
      localDate: '2026-08-18', attrs: JSON.stringify(o.attrs ?? {}), rawPayloadId: null,
    }).run()
  }
  const leaveOut = (h: Harness, sessionId: string, personId = 'p1') => h.app.haelan.instance.overrides.put({
    personId, scope: 'session', targetKey: sessionTarget(sessionId), action: 'exclude', reason: sessionId, nowMs: 1,
  })
  const itemsOf = async (h: Harness, token: string): Promise<Record<string, unknown>[]> => (await get(h, token, '/overrides')).json().items

  it.each([
    ['sleep', {}, {}],
    ['food', { foodDisplayName: 'Soup' }, {}],
    ['ecg', {}, {}],
    // The type, since the app calls a sauna or a train journey an activity and not a workout.
    ['exercise', { exerciseType: 'SAUNA' }, { exerciseType: 'SAUNA' }],
    ['exercise', {}, { exerciseType: null }],
  ] as const)('says the kind, the start and the date of a session of kind %s with %j', async (kind, attrs, extra) => {
    harness = await withServer(); const token = await harness.signIn()
    seedSession(harness, 's1', kind, { attrs })
    leaveOut(harness, 's1')
    expect((await itemsOf(harness, token))[0]!['session']).toEqual({ kind, startMs, startOffsetMinutes: 120, localDate: '2026-08-18', ...extra })
  })

  it('says nothing of a session that is not there, and nothing on a row of another scope', async () => {
    harness = await withServer(); const token = await harness.signIn()
    leaveOut(harness, 'gone')
    putOverride(harness, '2026-08-18', 'steps')
    const items = await itemsOf(harness, token)
    expect(items).toHaveLength(2)
    for (const item of items) expect(item).not.toHaveProperty('session')
  })

  // The store refuses such a key, so it goes into the table directly, as a row from an older build would sit there.
  it('still answers the whole list with a key or a session in it that cannot be read', async () => {
    harness = await withServer(); const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    seedSession(harness, 'good', 'sleep')
    seedSession(harness, 'bad attrs', 'exercise')
    db.update(schema.sessions).set({ attrs: '{not json' }).where(eq(schema.sessions.id, 'bad attrs')).run()
    leaveOut(harness, 'good')
    leaveOut(harness, 'bad attrs')
    for (const targetKey of ['{not json', '{"other":1}']) {
      db.insert(schema.overrides).values({
        id: targetKey, personId: 'p1', scope: 'session', targetKey, action: 'exclude', correctedValue: null, reason: targetKey, createdAtMs: 1,
      }).run()
    }
    const response = await get(harness, token, '/overrides')
    expect(response.statusCode).toBe(200)
    const items = response.json().items as { reason: string, session?: unknown }[]
    expect(items.map((item) => [item.reason, item.session !== undefined]).sort()).toEqual([
      ['bad attrs', false], ['good', true], ['{"other":1}', false], ['{not json', false],
    ])
  })

  it("says nothing of somebody else's session, though an override can name its id", async () => {
    harness = await withServer(); const token = await harness.signIn()
    await harness.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
    seedSession(harness, 'theirs', 'exercise', { personId: 'p2', attrs: { exerciseType: 'RUNNING' } })
    leaveOut(harness, 'theirs')
    const [item] = await itemsOf(harness, token)
    expect(item).toMatchObject({ scope: 'session', reason: 'theirs' })
    expect(item).not.toHaveProperty('session')
  })
})
