import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { DEFAULT_LIST, DERIVATION_VERSION, schema } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

function seedSource(h: Harness, sourceId: string): void {
  h.app.haelan.instance.db.insert(schema.sources).values({
    id: sourceId, personId: 'p1', externalId: sourceId, displayName: sourceId,
    kind: 'device', createdAtMs: 0,
  }).onConflictDoNothing().run()
}

async function get(h: Harness, token: string, path: string) {
  return h.app.inject({
    method: 'GET', url: `/api/v1/p/p1${path}`, headers: { authorization: `Bearer ${token}` },
  })
}

interface SourceCase {
  name: string
  path: (source: string) => string
}

// Every route on this surface that takes `source`, driven from a table rather than written out
// per route: the defect was one all of them shared, and a route added later that takes a source
// belongs in this list rather than in a hand written case somebody has to remember to add.
const WITH_SOURCE: readonly SourceCase[] = [
  { name: 'series', path: (s) => `/series?metric=steps&agg=sum&from=2026-08-01&to=2026-08-07&source=${s}` },
  { name: 'baselines', path: (s) => `/baselines?metric=steps&agg=sum&on=2026-08-07&source=${s}` },
  { name: 'insights', path: (s) => `/insights?metric=steps&agg=sum&from=2026-08-01&to=2026-08-07&source=${s}` },
  { name: 'trend', path: (s) => `/trend?metric=steps&agg=sum&from=2026-08-01&to=2026-08-07&source=${s}` },
  { name: 'intraday', path: (s) => `/intraday?metric=heart_rate&date=2026-08-22&source=${s}` },
  { name: 'sleep/nights', path: (s) => `/sleep/nights?from=2026-08-01&to=2026-08-07&source=${s}` },
  { name: 'sessions', path: (s) => `/sessions?kind=exercise&from=2026-08-01&to=2026-08-07&source=${s}` },
  { name: 'export', path: (s) => `/export?format=json&metric=steps&agg=sum&from=2026-08-01&to=2026-08-07&source=${s}` },
]

// `source` was the one parameter on this surface that answered a value it could not honour with
// 200 and an empty body. Every other one refuses: a metric, an aggregate, a date, a session kind,
// a format, a points budget. An empty result is indistinguishable from "this person has no data"
// for the range asked for, and in M4 an agent reads that emptiness back as a statement about
// somebody's health record.
describe.each(WITH_SOURCE)('an unknown source is refused rather than answered empty: $name', (route) => {
  // One harness for both cases: neither writes, and the seeding below has to happen once ahead
  // of both requests rather than once per request.
  let harness: Harness
  let token: string

  beforeAll(async () => {
    harness = await withServer()
    token = await harness.signIn()
    seedSource(harness, 'watch')
  })

  afterAll(async () => { await harness.cleanup() })

  it('answers 400 naming the value it could not honour', async () => {
    const response = await get(harness, token, route.path('wtach'))
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { kind: 'config' } })
    expect(response.json().error.message).toContain('wtach')
  })

  // The positive control. A refusal that also refused a real device would be worse than the
  // emptiness it replaced, and no assertion about a 400 can tell the two apart.
  it('still answers 200 for a source this person really has', async () => {
    const response = await get(harness, token, route.path('watch'))
    expect(response.statusCode).toBe(200)
  })
})

// Which of a device's sources a day comes from follows the order, and moving one touches no row of
// either: an answer stamped from its rows would come back as "not modified" with the other's figures.
describe('a whole device as the source', () => {
  let harness: Harness
  let token: string

  beforeAll(async () => {
    harness = await withServer()
    token = await harness.signIn()
    await harness.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
    const { db } = harness.app.haelan.instance
    db.insert(schema.sources).values({
      id: 'theirs', personId: 'p2', externalId: 'theirs', displayName: 'Pixel Watch 4', kind: 'device', createdAtMs: 0,
    }).run()
    db.insert(schema.sources).values(['Pixel Watch 4', 'Google Pixel Watch 4'].map((displayName, at) => ({
      id: `watch${at}`, personId: 'p1', externalId: `watch${at}`, displayName, kind: 'device' as const, createdAtMs: 0,
    }))).run()
    db.insert(schema.daily).values(Array.from({ length: 14 }, (_, day) => [0, 1].map((at) => ({
      personId: 'p1', localDate: `2026-08-${String(day + 1).padStart(2, '0')}`, metric: 'steps', agg: 'sum', source: `watch${at}`,
      value: 1000 + at * 500, coverage: 1, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: 5,
    }))).flat()).run()
  })
  afterAll(async () => { await harness.cleanup() })

  it.each(['series', 'baselines', 'insights', 'trend'])('answers %s anew once the order has changed', async (name) => {
    const path = `/${name}?metric=steps&agg=sum&${name === 'baselines' ? 'on=2026-08-14' : 'from=2026-08-08&to=2026-08-14'}&source=device:watch0`
    const rank = (...sourceIds: string[]) =>
      harness.app.haelan.instance.sourcePriority.put({ personId: 'p1', metric: DEFAULT_LIST, sourceIds, nowMs: 1 })
    rank('watch0', 'watch1')
    const before = await get(harness, token, path)
    expect(before.statusCode).toBe(200)
    rank('watch1', 'watch0')
    const after = await get(harness, token, path)
    expect(after.json()).not.toEqual(before.json())
    expect(after.headers['etag']).not.toBe(before.headers['etag'])
  })

  it.each(WITH_SOURCE)('of somebody else is an unknown one to $name', async (route) => {
    const [theirs, nobodys] = await Promise.all(['device:theirs', 'device:nobody'].map((source) => get(harness, token, route.path(source))))
    expect(theirs!.statusCode).toBe(400)
    expect(theirs!.body.replaceAll('theirs', 'nobody')).toBe(nobodys!.body)
  })

  it.each(WITH_SOURCE)('is taken by $name', async (route) => {
    expect((await get(harness, token, route.path('device:watch0'))).statusCode).toBe(200)
    expect((await get(harness, token, route.path('device:nobody'))).statusCode).toBe(400)
  })
})
