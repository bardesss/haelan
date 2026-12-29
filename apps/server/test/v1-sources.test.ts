import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { schema, DERIVATION_VERSION, DEFAULT_LIST } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

let h: Harness
let token: string

beforeEach(async () => {
  h = await withServer()
  await h.completeSetup()
  token = await h.signIn()
  h.app.haelan.instance.db.insert(schema.sources).values([
    { id: 'watch', personId: 'p1', externalId: 'HEALTH_CONNECT:Pixel Watch 4', displayName: 'Pixel Watch 4', kind: 'device', createdAtMs: 10 },
    { id: 'app', personId: 'p1', externalId: 'HEALTH_CONNECT:com.example.steps', displayName: 'com.example.steps', kind: 'app', createdAtMs: 20 },
  ]).run()
})
afterEach(() => h.cleanup())

// A function, not a const: `token` is assigned in beforeEach, so a module-level object would
// capture undefined and every request would 401.
const auth = () => ({ authorization: `Bearer ${token}` })

const list = () => h.app.inject({ method: 'GET', url: '/api/v1/p/p1/sources', headers: auth() })

/** The same listing with the activity fields, which the settings card asks for and nothing else does. */
const listWithActivity = () => h.app.inject({
  method: 'GET', url: '/api/v1/p/p1/sources?activity=1', headers: auth(),
})

const rename = (sourceId: string, alias: string) => h.app.inject({
  method: 'PUT',
  url: `/api/v1/p/p1/sources/${sourceId}/alias`,
  headers: { ...auth(), 'content-type': 'application/json' },
  payload: { alias },
})

/** Reporting dates for a source, so the activity fields have something to be computed from. */
const seedDates = (sourceId: string, from: string, days: number) => {
  const start = Date.parse(`${from}T00:00:00Z`)
  for (let i = 0; i < days; i += 1) {
    h.app.haelan.instance.db.insert(schema.daily).values({
      personId: 'p1', localDate: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      metric: 'steps', agg: 'sum', source: sourceId, value: 1000, coverage: 0.9,
      sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
  }
}

describe('GET /sources, the cost of the activity fields', () => {
  // useSourceNames backs ControlRow and IntradayHeartRate as well as the settings card, so this
  // route is hit by every page. Computing staleness measured 19-60ms against a real archive and
  // grows with the daily row count, so it is opt in: only the one caller that shows it asks.
  it('leaves the activity fields out unless they are asked for', async () => {
    seedDates('watch', '2026-01-01', 14)
    const [watch] = (await list()).json().items
    expect(watch).not.toHaveProperty('status')
    expect(watch).not.toHaveProperty('lastReportedDate')
    expect(watch).toMatchObject({ id: 'watch', name: 'Pixel Watch 4' })
  })
})

describe('GET /sources, the activity each one reports', () => {
  // The harness clock sits at 2026-02-02 and p1 is in Europe/Amsterdam, so "today" is that date
  // in that zone rather than whatever day the machine running this thinks it is.
  it('calls a source stale once it is silent past its own cadence', async () => {
    seedDates('watch', '2026-01-01', 14)
    const [watch] = (await listWithActivity()).json().items
    expect(watch).toMatchObject({
      id: 'watch', lastReportedDate: '2026-01-14', reportingDates: 14,
      medianGapDays: 1, status: 'stale', reportingNow: false,
    })
  })

  // panelChoice rides along on this same listing, so the settings card can show the panel's
  // current state without a second request. null is the default state (no row at all); a stored
  // choice, true or false, comes back exactly as PUT /sources/:sourceId/panel wrote it.
  it("carries each source's panel choice, or null for one that was never set", async () => {
    seedDates('watch', '2026-01-01', 14)
    h.app.haelan.instance.sourceVisibility.put({ personId: 'p1', sourceId: 'watch', visible: false, nowMs: 1 })
    const items = (await listWithActivity()).json().items
    const watch = items.find((i: { id: string }) => i.id === 'watch')
    const app = items.find((i: { id: string }) => i.id === 'app')
    expect(watch).toMatchObject({ panelChoice: false })
    expect(app).toMatchObject({ panelChoice: null })
  })

  it('says whether a stale source carried on under another id, which is what the cards read', async () => {
    // The app takes over the watch's one metric the day after it stops, as a renamed device's
    // new id does. The listing still calls the old id stale; the cards read the second field.
    seedDates('watch', '2026-01-01', 14)
    seedDates('app', '2026-01-15', 19)
    const items = (await listWithActivity()).json().items
    const watch = items.find((i: { id: string }) => i.id === 'watch')
    expect(watch).toMatchObject({ status: 'stale', continuedElsewhere: true })
    const app = items.find((i: { id: string }) => i.id === 'app')
    expect(app).toMatchObject({ status: 'reporting', continuedElsewhere: false })
  })

  it('leaves a source that is still reporting alone', async () => {
    seedDates('watch', '2026-01-20', 14)
    const [watch] = (await listWithActivity()).json().items
    expect(watch).toMatchObject({ id: 'watch', status: 'reporting', reportingNow: true })
  })

  it('answers for a source that has never reported rather than leaving it out', async () => {
    // 'app' is seeded in beforeEach and given no daily rows at all.
    const items = (await listWithActivity()).json().items
    const app = items.find((i: { id: string }) => i.id === 'app')
    expect(app).toMatchObject({
      lastReportedDate: null, reportingDates: 0, medianGapDays: null,
      status: 'unjudged', reportingNow: false,
    })
  })
})

describe('GET /sources', () => {
  it('lists the person\'s sources with the provider name until one is set', async () => {
    const response = await list()
    expect(response.statusCode).toBe(200)
    expect(response.json().items).toEqual([
      { id: 'watch', externalId: 'HEALTH_CONNECT:Pixel Watch 4', displayName: 'Pixel Watch 4', alias: null, name: 'Pixel Watch 4', kind: 'device', createdAtMs: 10, defaultName: null, deviceName: null, connector: false },
      { id: 'app', externalId: 'HEALTH_CONNECT:com.example.steps', displayName: 'com.example.steps', alias: null, name: 'com.example.steps', kind: 'app', createdAtMs: 20, defaultName: null, deviceName: null, connector: false },
    ])
  })

  it('answers 304 for a repeated ETag', async () => {
    const first = await list()
    const etag = first.headers.etag as string
    const second = await h.app.inject({
      method: 'GET', url: '/api/v1/p/p1/sources',
      headers: { ...auth(), 'if-none-match': etag },
    })
    expect(second.statusCode).toBe(304)
  })

  it('needs a session', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/api/v1/p/p1/sources' })
    expect(response.statusCode).toBe(401)
  })
})

describe('PUT /sources/:sourceId/alias', () => {
  it('sets the name and the list shows it', async () => {
    const response = await rename('watch', '  My watch  ')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ name: 'My watch' })
    expect((await list()).json().items[0]).toMatchObject({ alias: 'My watch', name: 'My watch' })
  })

  it('refuses an empty name', async () => {
    const response = await rename('watch', '   ')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('refuses a name longer than 64 characters', async () => {
    expect((await rename('watch', 'x'.repeat(65))).statusCode).toBe(400)
    expect((await rename('watch', 'x'.repeat(64))).statusCode).toBe(200)
  })

  it('refuses a name already used for another of this person\'s sources', async () => {
    await rename('watch', 'Watch')
    const response = await rename('app', 'Watch')
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('answers not_found for a source that does not exist', async () => {
    const response = await rename('nope', 'Anything')
    expect(response.statusCode).toBe(404)
    expect(response.json().error.kind).toBe('not_found')
  })

  // The isolation rule: another person's source is indistinguishable from one that is not there,
  // so nobody can probe for the existence of somebody else's rows.
  it('answers not_found for another person\'s source', async () => {
    const other = await h.addPerson({ id: 'p2', displayName: 'Other', username: 'other' })
    h.app.haelan.instance.db.insert(schema.sources).values({
      id: 'theirs', personId: other.personId, externalId: 'x', displayName: 'Theirs', kind: 'device', createdAtMs: 0,
    }).run()
    const response = await rename('theirs', 'Mine now')
    expect(response.statusCode).toBe(404)
    expect((await list()).json().items.map((s: { id: string }) => s.id)).toEqual(['watch', 'app'])
  })
})

describe('GET /source-priority', () => {
  const priority = () => h.app.inject({ method: 'GET', url: '/api/v1/p/p1/source-priority', headers: auth() })

  it('answers the fallback order when nothing is configured', async () => {
    const response = await priority()
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.configured).toBe(false)
    // 'watch' is a device and 'app' is an app, which is fallbackOrder's own kind ordering; the
    // two are what beforeEach seeds, and neither has a stored ranking yet.
    expect(body.order.map((e: { sourceId: string }) => e.sourceId)).toEqual(['watch', 'app'])
    expect(body.order.every((e: { configured: boolean }) => e.configured === false)).toBe(true)
  })

  it('answers the stored order once configured', async () => {
    h.app.haelan.instance.sourcePriority.put({
      personId: 'p1', metric: DEFAULT_LIST, sourceIds: ['app', 'watch'], nowMs: 1,
    })
    const response = await priority()
    const body = response.json()
    expect(body.configured).toBe(true)
    expect(body.order.map((e: { sourceId: string }) => e.sourceId)).toEqual(['app', 'watch'])
    expect(body.order.every((e: { configured: boolean }) => e.configured === true)).toBe(true)
  })

  it('needs a session', async () => {
    const response = await h.app.inject({ method: 'GET', url: '/api/v1/p/p1/source-priority' })
    expect(response.statusCode).toBe(401)
  })
})

describe('PUT /source-priority', () => {
  const put = (sourceIds: string[]) => h.app.inject({
    method: 'PUT',
    url: '/api/v1/p/p1/source-priority',
    headers: { ...auth(), 'content-type': 'application/json' },
    payload: { sourceIds },
  })

  it('refuses a list that omits one of the person\'s sources', async () => {
    // priorityFrom treats a list as a complete statement, so an omitted source falls to
    // UNRANKED_BASE and loses to every ranked one on historical days. Refusing is what keeps a
    // screen from silently demoting a retired watch.
    const response = await put(['watch'])
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('stores a complete list and answers the new order', async () => {
    const response = await put(['app', 'watch'])
    expect(response.statusCode).toBe(200)
    expect(response.json().order.map((e: { sourceId: string }) => e.sourceId)).toEqual(['app', 'watch'])
    expect(response.json().order.every((e: { configured: boolean }) => e.configured === true)).toBe(true)
    expect(response.json().configured).toBe(true)
  })

  it('clears the list when given an empty array', async () => {
    h.app.haelan.instance.sourcePriority.put({
      personId: 'p1', metric: DEFAULT_LIST, sourceIds: ['app', 'watch'], nowMs: 1,
    })
    const response = await put([])
    expect(response.statusCode).toBe(200)
    expect(response.json().configured).toBe(false)
    // Cleared, not emptied: the fallback order still answers both of this person's sources.
    expect(response.json().order.map((e: { sourceId: string }) => e.sourceId)).toEqual(['watch', 'app'])
  })

  it('refuses another person\'s source', async () => {
    const other = await h.addPerson({ id: 'p2', displayName: 'Other', username: 'other' })
    h.app.haelan.instance.db.insert(schema.sources).values({
      id: 'their-watch', personId: other.personId, externalId: 'x', displayName: 'Theirs', kind: 'device', createdAtMs: 0,
    }).run()
    const response = await put(['watch', 'app', 'their-watch'])
    expect(response.statusCode).toBe(400)
  })

  it('refuses a body whose sourceIds is not an array', async () => {
    const response = await h.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/source-priority',
      headers: { ...auth(), 'content-type': 'application/json' },
      payload: { sourceIds: 'watch' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('refuses a list naming the same source twice', async () => {
    const response = await put(['watch', 'app', 'watch'])
    expect(response.statusCode).toBe(400)
    expect(response.json().error.kind).toBe('config')
  })

  it('needs a session', async () => {
    const response = await h.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/source-priority', payload: { sourceIds: [] },
    })
    expect(response.statusCode).toBe(401)
  })
})

describe('PUT /sources/:sourceId/panel and DELETE /sources/:sourceId/panel', () => {
  it('records a panel choice and clears it back to the default', async () => {
    const put = await h.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/sources/watch/panel',
      headers: { ...auth(), 'content-type': 'application/json' },
      payload: { visible: false },
    })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toEqual({ visible: false })
    expect(h.app.haelan.instance.sourceVisibility.list('p1').get('watch')).toBe(false)

    const del = await h.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/sources/watch/panel', headers: auth(),
    })
    expect(del.statusCode).toBe(200)
    expect(del.json()).toEqual({ visible: null })
    expect(h.app.haelan.instance.sourceVisibility.list('p1').has('watch')).toBe(false)
  })

  it('refuses a non-boolean', async () => {
    const put = await h.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/sources/watch/panel',
      headers: { ...auth(), 'content-type': 'application/json' },
      payload: { visible: 'yes' },
    })
    expect(put.statusCode).toBe(400)
    expect(put.json().error.kind).toBe('config')
  })

  // The isolation rule: another person's source is indistinguishable from one that is not there,
  // the same discipline the alias routes above already follow.
  it('answers not_found for another person\'s source', async () => {
    const other = await h.addPerson({ id: 'p2', displayName: 'Other', username: 'other' })
    h.app.haelan.instance.db.insert(schema.sources).values({
      id: 'theirs', personId: other.personId, externalId: 'x', displayName: 'Theirs', kind: 'device', createdAtMs: 0,
    }).run()
    const put = await h.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/sources/theirs/panel',
      headers: { ...auth(), 'content-type': 'application/json' },
      payload: { visible: false },
    })
    expect(put.statusCode).toBe(404)
    expect(put.json().error.kind).toBe('not_found')

    const del = await h.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/sources/theirs/panel', headers: auth(),
    })
    expect(del.statusCode).toBe(404)
    expect(del.json().error.kind).toBe('not_found')
  })

  it('needs a session', async () => {
    const response = await h.app.inject({
      method: 'PUT', url: '/api/v1/p/p1/sources/watch/panel', payload: { visible: true },
    })
    expect(response.statusCode).toBe(401)
  })
})

describe('DELETE /sources/:sourceId/alias', () => {
  it('removes the name and falls back to the provider\'s', async () => {
    await rename('watch', 'My watch')
    const response = await h.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/sources/watch/alias', headers: auth(),
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ name: 'Pixel Watch 4' })
  })

  it('is not an error when no name was set', async () => {
    const response = await h.app.inject({
      method: 'DELETE', url: '/api/v1/p/p1/sources/watch/alias', headers: auth(),
    })
    expect(response.statusCode).toBe(200)
  })
})

describe('GET /sources, the groups', () => {
  // The fixture's watch and app, and one more name for the watch, one phone under two codes.
  const HC = 'com.android.healthconnect.phone'
  const addSources = (...rows: [id: string, displayName: string, kind: 'device' | 'app' | 'manual'][]) =>
    h.app.haelan.instance.db.insert(schema.sources).values(rows.map(([id, displayName, kind], at) => ({
      id, personId: 'p1', externalId: `HEALTH_CONNECT:${id}`, displayName, kind, createdAtMs: 100 + at,
    }))).run()
  const groups = async (activity = true) =>
    (await (activity ? listWithActivity() : list())).json().groups as Record<string, unknown>[]
  const groupWith = async (id: string, activity = true) =>
    (await groups(activity)).find((group) => (group['sourceIds'] as string[]).includes(id))!
  const send = (method: 'PUT' | 'DELETE', path: string, payload?: unknown) => h.app.inject({
    method, url: `/api/v1/p/p1/sources/${path}`,
    headers: { ...auth(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(payload === undefined ? {} : { payload: payload as object }),
  })
  const rankAs = (sourceIds: string[]) => h.app.haelan.instance.sourcePriority.put({
    personId: 'p1', metric: DEFAULT_LIST, sourceIds, nowMs: h.clock.nowMs,
  })
  const TODAY = () => new Date(h.clock.nowMs).toISOString().slice(0, 10)
  const daysAgo = (days: number) => new Date(Date.parse(TODAY()) - days * 86_400_000).toISOString().slice(0, 10)

  beforeEach(() => addSources(['watch2', 'Google Pixel Watch 4 (45mm)', 'device'], ['hc1', `${HC}.0a1b2c`, 'app'], ['hc2', `${HC}.1b2c3d`, 'app']))

  it('sends them beside the items, and the items as before', async () => {
    const body = (await list()).json()
    expect(body.items.map((item: { id: string }) => item.id)).toEqual(['watch', 'app', 'watch2', 'hc1', 'hc2'])
    expect(body.items[0]).toEqual({
      id: 'watch', externalId: 'HEALTH_CONNECT:Pixel Watch 4', displayName: 'Pixel Watch 4', alias: null,
      name: 'Pixel Watch 4', kind: 'device', createdAtMs: 10, defaultName: null, deviceName: null, connector: false,
    })
    expect(await groupWith('watch', false)).toEqual({
      key: expect.any(String), name: 'Pixel Watch 4', alias: null, defaultName: null,
      sourceIds: expect.arrayContaining(['watch', 'watch2']), ownIds: expect.arrayContaining(['watch', 'watch2']), joined: [], returnsTo: null,
    })
    expect(body.groups).toHaveLength(3)
  })

  it('orders them by the stored order, or by the default order without one', async () => {
    const byDefault = (await h.app.inject({ method: 'GET', url: '/api/v1/p/p1/source-priority', headers: auth() })).json()
      .order.map((entry: { sourceId: string }) => entry.sourceId) as string[]
    const flat = (await groups()).map((group) => (group['sourceIds'] as string[])[0]!)
    expect(flat).toEqual([...flat].sort((a, b) => byDefault.indexOf(a) - byDefault.indexOf(b)))

    rankAs(['hc2', 'app', 'watch2', 'hc1', 'watch'])
    expect((await groups()).map((group) => group['sourceIds'])).toEqual([['hc2', 'hc1'], ['app'], ['watch2', 'watch']])
  })

  it('counts a day once when two sources of a group reported on it', async () => {
    seedDates('watch', '2026-01-01', 3)
    seedDates('watch2', '2026-01-02', 3)
    expect(await groupWith('watch')).toMatchObject({ reportingDates: 4, lastReportedDate: '2026-01-04' })
  })

  it('is live when one source is, and never reported when none did', async () => {
    seedDates('hc1', daysAgo(200), 30)
    seedDates('hc2', daysAgo(29), 30)
    expect(await groupWith('hc1')).toMatchObject({ reportingNow: true, status: 'reporting', lastReportedDate: TODAY(), reportingDates: 60 })
    expect(await groupWith('app')).toMatchObject({ reportingNow: false, status: 'unjudged', lastReportedDate: null, reportingDates: 0 })
  })

  it('has the status of the source that reported last once none is live', async () => {
    seedDates('hc1', daysAgo(400), 30)
    seedDates('hc2', daysAgo(200), 30)
    expect(await groupWith('hc1')).toMatchObject({ reportingNow: false, status: 'stale', lastReportedDate: daysAgo(171) })
  })

  it('says the panel choice of the group: whether any source shows, or null without a choice', async () => {
    const choose = (sourceId: string, visible: boolean) =>
      h.app.haelan.instance.sourceVisibility.put({ personId: 'p1', sourceId, visible, nowMs: 1 })
    seedDates('hc2', daysAgo(5), 6)
    seedDates('watch2', daysAgo(90), 6)
    expect((await groupWith('hc1'))['panelChoice']).toBeNull()
    // The other one has no choice and reported lately, so the panel shows it.
    choose('hc1', false)
    expect((await groupWith('hc1'))['panelChoice']).toBe(true)
    choose('hc2', false)
    expect((await groupWith('hc1'))['panelChoice']).toBe(false)
    // The other one has no choice and is silent for months.
    choose('watch', false)
    expect((await groupWith('watch'))['panelChoice']).toBe(false)
  })

  it('names the whole group, whichever source is named, and takes the name away again', async () => {
    expect((await rename('hc1', 'My phone')).statusCode).toBe(200)
    expect(await groupWith('hc2')).toMatchObject({ alias: 'My phone', name: 'My phone' })
    expect((await list()).json().items.filter((item: { alias: string }) => item.alias === 'My phone')).toHaveLength(2)
    await send('DELETE', 'hc2/alias')
    expect((await groupWith('hc1'))['alias']).toBeNull()
  })

  it('joins two rows into the one asked for, and undoes it', async () => {
    rankAs(['app', 'watch', 'watch2', 'hc1', 'hc2'])
    seedDates('watch', '2026-01-01', 3)
    seedDates('hc1', '2026-01-03', 3)
    const put = await send('PUT', 'watch/joined', { with: 'hc2' })
    expect([put.statusCode, put.json()]).toEqual([200, { joined: true }])
    expect(await groupWith('hc1')).toMatchObject({
      name: 'Pixel Watch 4', sourceIds: ['watch', 'watch2', 'hc1', 'hc2'], ownIds: ['watch', 'watch2'],
      reportingDates: 5, joined: [{ sourceIds: ['hc1', 'hc2'], reportingDates: 3, lastReportedDate: '2026-01-05' }],
    })
    const undone = await send('DELETE', 'hc1/joined')
    expect([undone.statusCode, undone.json()]).toEqual([200, { joined: false }])
    expect((await groupWith('hc1'))['sourceIds']).toEqual(['hc1', 'hc2'])
  })

  it('refuses a join with nothing, with itself and with a source that is not there', async () => {
    const statuses = [await send('PUT', 'watch/joined', {}), await send('PUT', 'watch/joined', { with: 'watch2' }),
      await send('PUT', 'watch/joined', { with: 'nobody' }), await send('PUT', 'nobody/joined', { with: 'watch' }),
      await send('DELETE', 'nobody/joined')].map((reply) => reply.statusCode)
    expect(statuses).toEqual([400, 400, 404, 404, 404])
  })

  it('takes a source out and puts it back, and the order stays as it was', async () => {
    rankAs(['watch', 'watch2', 'hc1', 'hc2', 'app'])
    const before = h.app.haelan.instance.sourcePriority.lists('p1')
    const etag = (await list()).headers['etag']

    const out = await send('PUT', 'watch2/ungrouped')
    expect([out.statusCode, out.json()]).toEqual([200, { ungrouped: true }])
    expect((await list()).headers['etag']).not.toBe(etag)
    expect((await groupWith('watch2'))).toMatchObject({ sourceIds: ['watch2'], returnsTo: { name: 'Pixel Watch 4' } })
    expect((await groupWith('watch'))['sourceIds']).toEqual(['watch'])

    const back = await send('DELETE', 'watch2/ungrouped')
    expect([back.statusCode, back.json()]).toEqual([200, { ungrouped: false }])
    expect((await groupWith('watch'))['sourceIds']).toEqual(['watch', 'watch2'])
    expect(h.app.haelan.instance.sourcePriority.lists('p1')).toEqual(before)
  })

  it('hides and shows a whole group, and forgets the choice', async () => {
    const choices = () => h.app.haelan.instance.sourceVisibility.list('p1')
    const hidden = await send('PUT', 'hc2/group-panel', { visible: false })
    expect([hidden.statusCode, hidden.json()]).toEqual([200, { visible: false }])
    expect(choices()).toEqual(new Map([['hc1', false], ['hc2', false]]))
    const shown = await send('PUT', 'hc1/group-panel', { visible: true })
    expect([shown.statusCode, shown.json()]).toEqual([200, { visible: true }])
    expect([...choices().values()]).toEqual([true])
    const forgotten = await send('DELETE', 'hc1/group-panel')
    expect([forgotten.statusCode, forgotten.json()]).toEqual([200, { visible: null }])
    expect(choices().size).toBe(0)
  })

  it('refuses a visible that is not a boolean', async () => {
    const put = await send('PUT', 'hc1/group-panel', { visible: 'yes' })
    expect(put.statusCode).toBe(400)
    expect(put.json().error.kind).toBe('config')
  })

  it('leaves the activity fields out unless they are asked for', async () => {
    for (const field of ['reportingDates', 'lastReportedDate', 'status', 'reportingNow', 'panelChoice']) {
      expect(await groupWith('hc1', false)).not.toHaveProperty(field)
    }
  })
})
