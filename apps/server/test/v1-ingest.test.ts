import { gunzipSync } from 'node:zlib'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { COMPANION_SOURCE, CompanionRecords, RawArchive, SampleKeys, dataTypeById, samplePoint, schema, sleepPoint } from '@haelan/core'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'
import { rebuildIfNeeded } from '../src/rebuild.ts'

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// A mutating request is refused by the origin hook unless these two agree. Every POST below
// carries both, so a failure names the route's own reason rather than bad_origin.
const ORIGIN = { origin: 'http://localhost:4235', host: 'localhost:4235' }

const weightPoint = () => samplePoint({
  payloadKey: 'weight',
  valuePath: 'weightGrams',
  value: '80000',
  physicalTime: '2026-08-18T10:00:00Z',
})

async function ingest(token: string, path: string, payload: Record<string, unknown>) {
  if (!harness) throw new Error('no harness')
  return harness.app.inject({
    method: 'POST', url: path,
    headers: { authorization: `Bearer ${token}`, ...ORIGIN },
    payload,
  })
}

interface NamedSource { id: string, externalId: string, displayName: string, kind: string }

/**
 * The person's sources, the way the dashboard's own names screen reads them, ordered by identity
 * so a test can assert the whole list rather than depend on the order the route happened to
 * return its rows in.
 */
async function sources(token: string): Promise<NamedSource[]> {
  if (!harness) throw new Error('no harness')
  const response = await harness.app.inject({
    method: 'GET', url: '/api/v1/p/p1/sources',
    headers: { authorization: `Bearer ${token}` },
  })
  expect(response.statusCode).toBe(200)
  const items = (response.json() as { items: NamedSource[] }).items
  return [...items].sort((a, b) => (a.externalId < b.externalId ? -1 : 1))
}

const namedSources = async (token: string) =>
  (await sources(token)).map(({ externalId, displayName, kind }) => ({ externalId, displayName, kind }))

describe('the companion ingest route', () => {
  it('archives, maps, writes and derives a companion upload', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const response = await ingest(token, '/api/v1/p/p1/ingest/weight', { dataPoints: [weightPoint()] })
    expect(response.statusCode).toBe(200)
    const created = response.json() as {
      payloadId: string, deduplicated: boolean, rowsWritten: number,
      affected: { from: string, to: string } | null, applied: boolean,
    }
    expect(created.deduplicated).toBe(false)
    expect(created.rowsWritten).toBe(1)
    expect(created.affected).toEqual({ from: '2026-08-18', to: '2026-08-18' })
    expect(created.applied).toBe(true)
    expect(typeof created.payloadId).toBe('string')

    // Derived, not merely queued: nothing else drains a companion-only person, so the queue
    // being empty is the proof the request did it rather than leaving it for a sync.
    expect(harness.app.haelan.instance.deriveQueue.size()).toBe(0)

    const series = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/p/p1/series?metric=weight&agg=last&from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(series.statusCode).toBe(200)
    const points = (series.json() as { weight: { points: { localDate: string, value: number }[] } }).weight.points
    expect(points).toHaveLength(1)
    expect(points[0]).toMatchObject({ localDate: '2026-08-18', value: 80000 })

    // The upload resolved to the companion source identity, not to the FITBIT dataSource
    // the test point itself carries: the uploading phone is the source, per-point identities
    // inside the payload are not resolved. Exactly one source exists afterwards.
    const sources = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/sources',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(sources.statusCode).toBe(200)
    const items = (sources.json() as { items: { externalId: string, displayName: string, kind: string }[] }).items
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      externalId: 'HEALTH_CONNECT:com.haelan.android',
      displayName: 'com.haelan.android',
      kind: 'app',
    })
  })

  it.each([
    ['lean-body-mass', 'leanBodyMass', 'lean_mass'],
    ['bone-mass', 'boneMass', 'bone_mass'],
    ['body-water-mass', 'bodyWaterMass', 'body_water'],
  ])('derives a %s reading on arrival and again from the archive', async (id, payloadKey, metric) => {
    harness = await withServer()
    const token = await harness.signIn()
    const reading = (value: string, physicalTime: string) =>
      samplePoint({ payloadKey, valuePath: 'massGrams', value, physicalTime })

    const response = await ingest(token, `/api/v1/p/p1/ingest/${id}`, {
      dataPoints: [reading('41000', '2026-08-18T06:00:00Z'), reading('42000', '2026-08-18T10:00:00Z')],
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ rowsWritten: 2, applied: true })

    const { instance } = harness.app.haelan
    const merged = () => instance.db.select().from(schema.daily).all()
      .filter((row) => row.source === 'merged')
      .map((row) => [row.localDate, row.metric, row.agg, row.value])
      .sort((a, b) => (String(a[2]) < String(b[2]) ? -1 : 1))
    const expected = [['2026-08-18', metric, 'last', 42000], ['2026-08-18', metric, 'mean', 41500]]
    expect(merged()).toEqual(expected)

    instance.db.delete(schema.daily).run()
    instance.db.update(schema.people).set({ builtMappingVersion: null, builtDerivationVersion: null }).run()
    await rebuildIfNeeded({ instance, nowMs: () => Date.now(), log: () => {} })
    expect(merged()).toEqual(expected)
  })

  it('deletes a lean mass reading by its record id', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const reading = (value: string, physicalTime: string, name: string) =>
      ({ ...samplePoint({ payloadKey: 'leanBodyMass', valuePath: 'massGrams', value, physicalTime }), name })
    await ingest(token, '/api/v1/p/p1/ingest/lean-body-mass', {
      dataPoints: [reading('41000', '2026-08-18T06:00:00Z', 'hc-lean-1'), reading('42000', '2026-08-18T10:00:00Z', 'hc-lean-2')],
    })
    const response = await ingest(token, '/api/v1/p/p1/ingest/lean-body-mass/deletions', { recordIds: ['hc-lean-2'] })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ rowsDeleted: 1, affected: { from: '2026-08-18', to: '2026-08-18' }, applied: true })
    const { db } = harness.app.haelan.instance
    expect(db.select().from(schema.samples).all().map((row) => row.value)).toEqual([41000])
    const last = db.select().from(schema.daily).all().filter((row) => row.source === 'merged' && row.agg === 'last')
    expect(last.map((row) => [row.metric, row.value])).toEqual([['lean_mass', 41000]])
  })

  it('links a named sample to its record, so it can be deleted by id', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const response = await ingest(token, '/api/v1/p/p1/ingest/weight', {
      dataPoints: [{ ...weightPoint(), name: 'hc-weight-1' }],
    })
    expect(response.statusCode).toBe(200)
    const links = harness.app.haelan.instance.db.select().from(schema.companionRecordSamples).all()
    expect(links).toHaveLength(1)
    expect(links[0]?.recordId).toBe('hc-weight-1')
  })

  // Health Connect gives a record written with a clientRecordId the same id every time, so an
  // app restoring a deleted entry re-sends the deleted id. The tombstone is lifted, not obeyed.
  it('brings back a record written again under a deleted id, and forgets its tombstone', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    const weight = dataTypeById('weight')
    if (!weight) throw new Error('no weight type')
    new CompanionRecords(db).deleteRecords(
      { personId: 'p1', dataType: weight, recordIds: ['hc-weight-1'], nowMs: 5 }, new SampleKeys(db),
    )
    const response = await ingest(token, '/api/v1/p/p1/ingest/weight', {
      dataPoints: [{ ...weightPoint(), name: 'hc-weight-1' }],
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ rowsWritten: 1 })
    expect(db.select().from(schema.samples).all()).toHaveLength(1)
    expect(db.select().from(schema.rawPayloads).all()).toHaveLength(1)
    expect(db.select().from(schema.companionDeletions).all()).toEqual([])
    expect(db.select().from(schema.companionRecordSamples).all().map((l) => l.recordId)).toEqual(['hc-weight-1'])
  })

  it('keeps every reading of a minute shared by a re-sent record and a live one', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    const heartRate = dataTypeById('heart-rate')
    if (!heartRate) throw new Error('no heart-rate type')
    new CompanionRecords(db).deleteRecords(
      { personId: 'p1', dataType: heartRate, recordIds: ['hc-hr-back'], nowMs: 5 }, new SampleKeys(db),
    )
    const beat = (value: number, second: string, name: string) => ({
      ...samplePoint({
        payloadKey: 'heartRate', valuePath: 'beatsPerMinute', value, physicalTime: `2026-08-18T10:00:${second}Z`,
      }),
      name,
    })
    const response = await ingest(token, '/api/v1/p/p1/ingest/heart-rate', {
      dataPoints: [beat(200, '05', 'hc-hr-back'), beat(60, '30', 'hc-hr-live')],
    })
    expect(response.statusCode).toBe(200)
    expect((response.json() as { rowsWritten: number }).rowsWritten).toBeGreaterThan(0)
    const values = db.select().from(schema.samples).all()
      .filter((r) => r.aggRef === 2 || r.aggRef === 4).map((r) => r.value ?? 0).sort((a, b) => a - b)
    expect(values).toEqual([60, 200])
    expect(db.select().from(schema.companionDeletions).all()).toEqual([])
    const archived = db.select().from(schema.rawPayloads).all()
    expect(archived.map((r) => gunzipSync(r.bodyGzip).toString('utf8')).join('')).toContain('hc-hr-back')
  })

  it('lifts a tombstone only for the person whose upload re-sent the id', async () => {
    harness = await withServer()
    await harness.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    const weight = dataTypeById('weight')
    if (!weight) throw new Error('no weight type')
    new CompanionRecords(db).deleteRecords(
      { personId: 'p2', dataType: weight, recordIds: ['hc-weight-1'], nowMs: 5 }, new SampleKeys(db),
    )
    await ingest(token, '/api/v1/p/p1/ingest/weight', { dataPoints: [{ ...weightPoint(), name: 'hc-weight-1' }] })
    expect(db.select().from(schema.companionDeletions).all().map((d) => d.personId)).toEqual(['p2'])
  })

  it('files two devices as two sources rather than one', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const fromDevice = (displayName: string) => ({
      dataPoints: [weightPoint()],
      dataSource: {
        platform: 'HEALTH_CONNECT',
        application: { packageName: 'com.haelan.android' },
        device: { displayName },
        recordingMethod: 'PASSIVELY_MEASURED',
      },
    })

    expect((await ingest(token, '/api/v1/p/p1/ingest/weight', fromDevice('Google Pixel Watch 3'))).statusCode).toBe(200)
    expect((await ingest(token, '/api/v1/p/p1/ingest/weight', fromDevice('Google Pixel 9 Pro'))).statusCode).toBe(200)

    // The whole list rather than two membership checks: what this test is about is that one
    // device did not fold into the other, and a "contains" would pass on a list where both
    // readings landed on a single row.
    expect(await namedSources(token)).toEqual([
      { externalId: 'HEALTH_CONNECT:Google Pixel 9 Pro', displayName: 'Google Pixel 9 Pro', kind: 'device' },
      { externalId: 'HEALTH_CONNECT:Google Pixel Watch 3', displayName: 'Google Pixel Watch 3', kind: 'device' },
    ])
  })

  // Pairing names a person, so two phones on two members never fold into one source,
  // even holding the same watch. The source side was already person scoped; this pins it
  // instead of taking it for granted, the way the two-devices test above pins device scoping.
  it('files one device under two persons as two sources rather than one', async () => {
    harness = await withServer()
    const admin = await harness.signIn()
    const added = await harness.addPerson({ id: 'p2', displayName: 'Bob', username: 'bob' })
    const bob = await harness.signIn('bob', 'a good long password')

    const fromSameWatch = {
      dataPoints: [weightPoint()],
      dataSource: {
        platform: 'HEALTH_CONNECT',
        application: { packageName: 'com.haelan.android' },
        device: { displayName: 'Google Pixel Watch 3' },
        recordingMethod: 'PASSIVELY_MEASURED',
      },
    }
    expect((await ingest(admin, '/api/v1/p/p1/ingest/weight', fromSameWatch)).statusCode).toBe(200)
    expect((await ingest(bob, `/api/v1/p/${added.personId}/ingest/weight`, fromSameWatch)).statusCode).toBe(200)

    const listFor = async (token: string, personId: string) => {
      if (!harness) throw new Error('no harness')
      const response = await harness.app.inject({
        method: 'GET', url: `/api/v1/p/${personId}/sources`,
        headers: { authorization: `Bearer ${token}` },
      })
      expect(response.statusCode).toBe(200)
      return (response.json() as { items: NamedSource[] }).items
    }
    const p1sources = await listFor(admin, 'p1')
    const p2sources = await listFor(bob, added.personId)
    expect(p1sources).toHaveLength(1)
    expect(p2sources).toHaveLength(1)
    expect(p1sources[0]).toMatchObject({ displayName: 'Google Pixel Watch 3', kind: 'device' })
    expect(p2sources[0]).toMatchObject({ displayName: 'Google Pixel Watch 3', kind: 'device' })
    expect(p2sources[0]!.id).not.toBe(p1sources[0]!.id)

    // The control that proves this test discriminates: the same person uploading again
    // resolves the same source instead of minting a second row.
    expect((await ingest(admin, '/api/v1/p/p1/ingest/weight', fromSameWatch)).statusCode).toBe(200)
    expect(await listFor(admin, 'p1')).toHaveLength(1)
  })

  it('gives a reading somebody typed in a manual source of its own', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const typed = await ingest(token, '/api/v1/p/p1/ingest/weight', {
      dataPoints: [weightPoint()],
      dataSource: {
        platform: 'HEALTH_CONNECT',
        application: { packageName: 'com.haelan.android' },
        recordingMethod: 'MANUAL',
      },
    })
    expect(typed.statusCode).toBe(200)

    // No device, so the package names the source, and MANUAL is the whole of what makes it a
    // source somebody can exclude from a trend instead of the scale's own reading.
    expect(await namedSources(token)).toEqual([
      { externalId: 'HEALTH_CONNECT:com.haelan.android:MANUAL', displayName: 'com.haelan.android', kind: 'manual' },
    ])
  })

  // The pair that has to survive a rebuild. The archive is the only thing a replay reads, and the
  // companion app names its source once per request and never inside a point, so a body archived
  // without that identity replays every row under `unknown`, silently, the first time somebody
  // moves MAPPING_VERSION.
  it('replays a companion page to the source the live write filed it under', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const written = await ingest(token, '/api/v1/p/p1/ingest/weight', {
      dataPoints: [{
        weight: {
          sampleTime: { physicalTime: '2026-08-18T10:00:00Z', utcOffset: '7200s' },
          weightGrams: '80000',
        },
      }],
      dataSource: {
        platform: 'HEALTH_CONNECT',
        application: { packageName: 'com.haelan.android.debug' },
        device: { displayName: 'Google Pixel Watch 3' },
        recordingMethod: 'PASSIVELY_MEASURED',
      },
    })
    expect(written.statusCode).toBe(200)

    const before = await sources(token)
    expect(before.map((s) => s.externalId)).toEqual(['HEALTH_CONNECT:Google Pixel Watch 3'])
    expect(before.map((s) => s.kind)).toEqual(['device'])

    // What every person's stamp looks like the moment MAPPING_VERSION moves: cleared, which is
    // what the boot rebuild reads before it decides to replay somebody.
    harness.app.haelan.instance.db.update(schema.people).set({
      builtMappingVersion: null, builtDerivationVersion: null,
    }).run()
    await rebuildIfNeeded({ instance: harness.app.haelan.instance, nowMs: () => Date.now(), log: () => {} })

    expect(await sources(token)).toEqual(before)
  })

  // /companion/cursors reads this stamp: only an unstamped row may move a type's identity cutover.
  it('archives which identity the phone sent: origin, upgraded, or none for an unmarked or odd marker', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const base = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.haelan.android' } }
    const markers: Array<[string, unknown]> = [['10', true], ['11', false], ['12', undefined], ['13', 'false']]
    for (const [day, marker] of markers) {
      const dataSource = marker === undefined ? base : { ...base, originScoped: marker }
      const response = await ingest(token, '/api/v1/p/p1/ingest/weight', {
        dataPoints: [samplePoint({ payloadKey: 'weight', valuePath: 'weightGrams', value: '80000', physicalTime: `2026-08-${day}T10:00:00Z` })],
        dataSource,
      })
      expect(response.statusCode).toBe(200)
    }
    const archived = new RawArchive(harness.app.haelan.instance.db).listForSource('p1', COMPANION_SOURCE)
      .sort((a, b) => a.windowStartMs - b.windowStartMs)
      .map((row) => (JSON.parse(row.requestParams) as { identity?: string }).identity ?? null)
    expect(archived).toEqual(['origin', 'upgraded', null, null])
  })

  it('a repeated upload deduplicates instead of doubling', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const payload = { dataPoints: [weightPoint()] }

    const first = await ingest(token, '/api/v1/p/p1/ingest/weight', payload)
    expect(first.statusCode).toBe(200)
    const second = await ingest(token, '/api/v1/p/p1/ingest/weight', payload)
    expect(second.statusCode).toBe(200)
    const repeated = second.json() as { payloadId: string, deduplicated: boolean, rowsWritten: number }
    expect(repeated.deduplicated).toBe(true)
    expect(repeated.payloadId).toBe((first.json() as { payloadId: string }).payloadId)
    expect(repeated.rowsWritten).toBe(1)

    const series = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/p/p1/series?metric=weight&agg=last&from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    const points = (series.json() as { weight: { points: unknown[] } }).weight.points
    expect(points).toHaveLength(1)
  })

  it('answers 401 with no session at all, before touching anything', async () => {
    harness = await withServer()
    await harness.signIn()
    const response = await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/ingest/weight',
      payload: { dataPoints: [weightPoint()] },
    })
    expect(response.statusCode).toBe(401)
    expect(response.json()).toMatchObject({ error: { kind: 'unauthorized', code: 'no_session' } })
  })

  /**
   * This decision, held here so it cannot be quietly reversed into the refusal it was once
   * assumed to be. The two controls that look alike are not the same decision: the exclusion
   * list answers "what does this instance go and fetch", which is what the screen that writes
   * it says ("Turning one off stops fetching it"), and what the phone pushes is the phone's
   * own switches. Excluding a type therefore says nothing about a reading the phone chose to
   * send, and an ingest route that refused or silently dropped it would be enforcing a
   * person's Google preference over their own upload.
   */
  it('writes a type the person excluded, because the exclusion governs fetching and not the phone', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    harness.app.haelan.stores.excludedDataTypes.setFor({
      personId: 'p1', dataTypeIds: ['weight'], nowMs: harness.clock.nowMs,
    })

    const response = await ingest(token, '/api/v1/p/p1/ingest/weight', { dataPoints: [weightPoint()] })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ deduplicated: false, rowsWritten: 1, applied: true })

    const series = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/p/p1/series?metric=weight&agg=last&from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(series.statusCode).toBe(200)
    const points = (series.json() as { weight: { points: { localDate: string, value: number }[] } }).weight.points
    expect(points).toHaveLength(1)
    expect(points[0]).toMatchObject({ localDate: '2026-08-18', value: 80000 })
  })

  it('refuses a write against another person, and leaves their data alone', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    await harness.addPerson({ id: 'p2', displayName: 'Someone else', username: 'other' })

    const written = await ingest(token, '/api/v1/p/p2/ingest/weight', { dataPoints: [weightPoint()] })
    expect(written.statusCode).toBe(403)
    expect(written.json()).toMatchObject({ error: { kind: 'forbidden', code: 'not_your_person' } })

    // Read back through the other person's own session: a route that acted before refusing
    // would have left a row this status-only assertion could never see.
    const otherToken = await harness.signIn('other', 'a good long password')
    const series = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/p/p2/series?metric=weight&agg=last&from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${otherToken}` },
    })
    expect(series.statusCode).toBe(200)
    expect((series.json() as { weight: { points: unknown[] } }).weight.points).toEqual([])
  })

  it('refuses what it cannot honestly ingest', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    // No such data type.
    const unknown = await ingest(token, '/api/v1/p/p1/ingest/nope', { dataPoints: [weightPoint()] })
    expect(unknown.statusCode).toBe(400)

    // A real type, but sessions backed: covered by the session cases below, which is why
    // asking for it here moved there rather than staying as a refusal.
    const sleepAsSample = await ingest(token, '/api/v1/p/p1/ingest/sleep', { dataPoints: [weightPoint()] })
    expect(sleepAsSample.statusCode).toBe(200)
    expect((sleepAsSample.json() as { rowsWritten: number }).rowsWritten).toBe(0)

    // No array, an empty one, and one no request should ever carry.
    const missing = await ingest(token, '/api/v1/p/p1/ingest/weight', {})
    expect(missing.statusCode).toBe(400)
    const empty = await ingest(token, '/api/v1/p/p1/ingest/weight', { dataPoints: [] })
    expect(empty.statusCode).toBe(400)
    const huge = await ingest(token, '/api/v1/p/p1/ingest/weight', {
      dataPoints: Array.from({ length: 10_001 }, () => ({})),
    })
    expect(huge.statusCode).toBe(400)
  })

  it('refuses types no single writer can carry', async () => {    harness = await withServer()
    const token = await harness.signIn()
    const payload = { dataPoints: [weightPoint()] }

    // Electrocardiogram fans out to three tables; the sessions writer alone would drop two
    // of them while answering 200.
    const ecg = await ingest(token, '/api/v1/p/p1/ingest/electrocardiogram', payload)
    expect(ecg.statusCode).toBe(400)

    // Observations backed, with no writer at all yet.
    const moods = await ingest(token, '/api/v1/p/p1/ingest/moods', payload)
    expect(moods.statusCode).toBe(400)

    // Catalogued but never fetched: food has no clock to build a window from.
    const food = await ingest(token, '/api/v1/p/p1/ingest/food', payload)
    expect(food.statusCode).toBe(400)
  })
})

const sleepPointFor = () => sleepPoint({
  startTime: '2026-08-17T21:30:00Z',
  endTime: '2026-08-18T05:15:00Z',
  stages: [
    { type: 'LIGHT', startTime: '2026-08-17T21:30:00Z', endTime: '2026-08-17T22:30:00Z' },
    { type: 'DEEP', startTime: '2026-08-17T22:30:00Z', endTime: '2026-08-18T00:30:00Z' },
    { type: 'REM', startTime: '2026-08-18T00:30:00Z', endTime: '2026-08-18T02:00:00Z' },
    { type: 'AWAKE', startTime: '2026-08-18T02:00:00Z', endTime: '2026-08-18T02:10:00Z' },
    { type: 'LIGHT', startTime: '2026-08-18T02:10:00Z', endTime: '2026-08-18T05:15:00Z' },
  ],
})

// route, when passed, rides on the exercise payload object itself: a sibling of interval and
// exerciseType, never on the point. mapSessions.ts's own wire-shape comment is what a level
// mismatch here already cost this branch once, on `name` rather than `route`.
interface RouteEntry {
  time: string
  latitude: number
  longitude: number
  altitudeMetres?: number
  horizontalAccuracyMetres?: number
  verticalAccuracyMetres?: number
}

const exercisePoint = (route?: RouteEntry[]) => ({
  name: 'users/me/dataTypes/exercise/dataPoints/run1',
  dataSource: { platform: 'HEALTH_CONNECT', recordingMethod: 'ACTIVELY_MEASURED' },
  exercise: {
    interval: {
      startTime: '2026-08-18T06:00:00Z', startUtcOffset: '7200s',
      endTime: '2026-08-18T06:30:00Z', endUtcOffset: '7200s',
    },
    exerciseType: 'RUNNING',
    ...(route === undefined ? {} : { route }),
  },
})

describe('the companion ingest route for sessions', () => {
  it('archives, maps, writes and derives an uploaded night', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const response = await ingest(token, '/api/v1/p/p1/ingest/sleep', { dataPoints: [sleepPointFor()] })
    expect(response.statusCode).toBe(200)
    const created = response.json() as {
      payloadId: string, deduplicated: boolean, rowsWritten: number,
      affected: { from: string, to: string } | null, applied: boolean,
    }
    expect(created.deduplicated).toBe(false)
    expect(created.rowsWritten).toBe(1)
    // Filed under the wake date, the way every sleep session is.
    expect(created.affected).toEqual({ from: '2026-08-18', to: '2026-08-18' })
    expect(created.applied).toBe(true)
    expect(harness.app.haelan.instance.deriveQueue.size()).toBe(0)

    const nights = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/sleep/nights?from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(nights.statusCode).toBe(200)
    const items = (nights.json() as { items: { localDate: string, segments: unknown[] }[] }).items
    expect(items).toHaveLength(1)
    expect(items[0]?.localDate).toBe('2026-08-18')
    expect(items[0]?.segments).toHaveLength(5)
  })

  it('queues the neighbour nights behind the upload own night', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const queue = harness.app.haelan.instance.deriveQueue
    const marks: { localDate: string, nowMs: number }[] = []
    const markDirty = queue.markDirty.bind(queue)
    vi.spyOn(queue, 'markDirty').mockImplementation((input, tx) => {
      marks.push({ localDate: input.localDate, nowMs: input.nowMs })
      markDirty(input, tx)
    })

    const response = await ingest(token, '/api/v1/p/p1/ingest/sleep', { dataPoints: [sleepPointFor()] })
    const created = response.json() as { affected: { from: string, to: string } | null }
    expect(created.affected).toEqual({ from: '2026-08-18', to: '2026-08-18' })

    // Claim sorts by queuedAtMs, so a neighbour must carry a later one than the night the
    // upload wrote, or a one day drain budget can stop on a neighbour and leave the night queued.
    const own = marks.filter((m) => m.localDate === '2026-08-18')
    const neighbours = marks.filter((m) => m.localDate !== '2026-08-18')
    expect(neighbours.map((m) => m.localDate).sort()).toEqual(['2026-08-17', '2026-08-19'])
    expect(own).toHaveLength(1)
    for (const m of neighbours) expect(m.nowMs).toBeGreaterThan(own[0]!.nowMs)
  })

  it("reports the workout's day as affected when its heart rate lands before midnight", async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const db = harness.app.haelan.instance.db
    db.insert(schema.sources).values({
      id: 'other', personId: 'p1', externalId: 'other', displayName: 'other', kind: 'app', createdAtMs: 0,
    }).run()
    db.insert(schema.sessions).values({
      id: 'run', personId: 'p1', sourceId: 'other', kind: 'exercise', externalId: 'run',
      startMs: Date.parse('2026-08-18T21:30:00Z'), startOffsetMinutes: 120,
      endMs: Date.parse('2026-08-18T22:30:00Z'), endOffsetMinutes: 120,
      localDate: '2026-08-19', attrs: '{}',
    }).run()

    const point = samplePoint({
      payloadKey: 'heartRate', valuePath: 'beatsPerMinute', value: 120, physicalTime: '2026-08-18T21:45:00Z',
    })
    const response = await ingest(token, '/api/v1/p/p1/ingest/heart-rate', { dataPoints: [point] })
    expect(response.statusCode).toBe(200)
    expect((response.json() as { affected: unknown }).affected).toEqual({ from: '2026-08-18', to: '2026-08-19' })
  })

  // A night carries a record id (its name): an identical re-send of the newest body still
  // deduplicates (see the archive.put call in ingest.ts).
  it('a repeated night deduplicates instead of doubling', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const payload = { dataPoints: [sleepPointFor()] }

    const first = await ingest(token, '/api/v1/p/p1/ingest/sleep', payload)
    expect(first.statusCode).toBe(200)
    const second = await ingest(token, '/api/v1/p/p1/ingest/sleep', payload)
    expect(second.statusCode).toBe(200)
    const repeated = second.json() as { payloadId: string, deduplicated: boolean }
    expect(repeated.deduplicated).toBe(true)
    expect(repeated.payloadId).toBe((first.json() as { payloadId: string }).payloadId)

    const nights = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/sleep/nights?from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    const items = (nights.json() as { items: unknown[] }).items
    expect(items).toHaveLength(1)
  })

  it('takes a food from the phone and answers 200', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const name = 'health-connect-food-1'
    const response = await ingest(token, '/api/v1/p/p1/ingest/nutrition-log', {
      dataPoints: [{
        name,
        nutritionLog: {
          // A late snack: it starts on the 18th here and ends on the 19th.
          interval: {
            startTime: '2026-08-18T21:50:00Z', startUtcOffset: '7200s',
            endTime: '2026-08-18T22:10:00Z', endUtcOffset: '7200s',
          },
          foodDisplayName: 'Lentil soup', mealType: 'SNACK', energy: { kcal: 420 },
        },
      }],
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      rowsWritten: 1, affected: { from: '2026-08-18', to: '2026-08-18' }, applied: true,
    })
    const rows = harness.app.haelan.instance.db.select().from(schema.sessions).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'food', externalId: name, localDate: '2026-08-18' })
    expect(JSON.parse(rows[0]!.attrs)).toEqual({ name: 'Lentil soup', mealType: 'SNACK', kcal: 420, nutrients: {} })
  })

  it('keeps the daily calories with a food the phone edits, moves and deletes', async () => {
    harness = await withServer()
    const token = await harness.signIn()
    const { db } = harness.app.haelan.instance
    const upload = (day: string, kcal: number) => ingest(token, '/api/v1/p/p1/ingest/nutrition-log', {
      dataPoints: [{
        name: 'hc-food-1',
        nutritionLog: {
          interval: {
            startTime: `${day}T10:00:00Z`, startUtcOffset: '7200s', endTime: `${day}T10:01:00Z`, endUtcOffset: '7200s',
          },
          energy: { kcal },
        },
      }],
    })
    const calories = () => db.select().from(schema.daily).all()
      .filter((row) => row.source === 'merged').map((row) => [row.localDate, row.metric, row.value])

    await upload('2026-08-18', 420)
    expect(calories()).toEqual([['2026-08-18', 'nutrition', 420]])
    await upload('2026-08-18', 400)
    expect(calories()).toEqual([['2026-08-18', 'nutrition', 400]])
    const moved = await upload('2026-08-19', 400)
    expect(moved.json()).toMatchObject({ affected: { from: '2026-08-18', to: '2026-08-19' }, applied: true })
    expect(calories()).toEqual([['2026-08-19', 'nutrition', 400]])
    const removed = await ingest(token, '/api/v1/p/p1/ingest/nutrition-log/deletions', { recordIds: ['hc-food-1'] })
    expect(removed.json()).toMatchObject({ rowsDeleted: 1, affected: { from: '2026-08-19', to: '2026-08-19' }, applied: true })
    expect(calories()).toEqual([])
  })

  it('archives, maps and lists an uploaded workout', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const response = await ingest(token, '/api/v1/p/p1/ingest/exercise', { dataPoints: [exercisePoint()] })
    expect(response.statusCode).toBe(200)
    const created = response.json() as { rowsWritten: number, applied: boolean }
    expect(created.rowsWritten).toBe(1)
    expect(created.applied).toBe(true)

    const sessions = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/sessions?kind=exercise&from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(sessions.statusCode).toBe(200)
    const items = (sessions.json() as { items: { localDate: string, attrs: { exerciseType: string } }[] }).items
    expect(items).toHaveLength(1)
    expect(items[0]?.localDate).toBe('2026-08-18')
    expect(items[0]?.attrs.exerciseType).toBe('RUNNING')
  })

  // The round trip Task 4 exists for: through the real ingest route, then the real detail route,
  // never a hand built transaction and never a reimplementation of mapSessions. This branch has
  // already shipped one test that reimplemented what it was meant to exercise and so could never
  // fail; this one only calls the two handlers a phone and a browser actually call.
  it('writes an uploaded route in the session transaction and serves it back in order', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const response = await ingest(token, '/api/v1/p/p1/ingest/exercise', {
      dataPoints: [exercisePoint([
        { time: '2026-08-18T06:00:00Z', latitude: 52.10, longitude: 4.30, altitudeMetres: 3.2 },
        { time: '2026-08-18T06:05:00Z', latitude: 52.11, longitude: 4.31 },
        { time: '2026-08-18T06:10:00Z', latitude: 52.12, longitude: 4.32, horizontalAccuracyMetres: 5 },
      ])],
    })
    expect(response.statusCode).toBe(200)
    expect((response.json() as { rowsWritten: number }).rowsWritten).toBe(1)

    const list = await harness.app.inject({
      method: 'GET', url: '/api/v1/p/p1/sessions?kind=exercise&from=2026-08-18&to=2026-08-18',
      headers: { authorization: `Bearer ${token}` },
    })
    const items = (list.json() as { items: { id: string }[] }).items
    expect(items).toHaveLength(1)
    // The list route never carries a route: tier2.ts keeps it on the detail response only, the
    // same rule cardioLoad and workoutSplits already follow.
    expect(list.body).not.toContain('latitude')
    const sessionId = items[0]!.id

    const detail = await harness.app.inject({
      method: 'GET', url: `/api/v1/p/p1/sessions/${sessionId}`,
      headers: { authorization: `Bearer ${token}` },
    })
    expect(detail.statusCode).toBe(200)
    const route = (detail.json() as {
      route: { atMs: number, latitude: number, longitude: number, altitudeMetres: number | null, horizontalAccuracyMetres: number | null }[]
    }).route
    expect(route.map((p) => [p.latitude, p.longitude])).toEqual([
      [52.10, 4.30], [52.11, 4.31], [52.12, 4.32],
    ])
    // Oldest point first, the order readWorkoutRoute promises.
    expect(route.map((p) => p.atMs)).toEqual([...route.map((p) => p.atMs)].sort((a, b) => a - b))
    expect(route[0]?.altitudeMetres).toBe(3.2)
    expect(route[1]?.altitudeMetres).toBeNull()
    expect(route[2]?.horizontalAccuracyMetres).toBe(5)
  })

  // The route's contract says ten thousand points, and ten thousand points do not fit the one
  // mebibyte Fastify allows by default: the app found this as a 413 on a real sync, on a body
  // the route itself calls valid. The assertion on the body size is what keeps this test
  // meaning something if that default ever grows.
  it('accepts a body larger than the default limit, because its own contract promises one', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const base = Date.UTC(2026, 0, 1)
    const dataPoints = Array.from({ length: 10_000 }, (_, index) => samplePoint({
      payloadKey: 'weight',
      valuePath: 'weightGrams',
      value: '80000',
      physicalTime: new Date(base + index * 60_000).toISOString(),
    }))
    const payload = { dataPoints }
    expect(JSON.stringify(payload).length).toBeGreaterThan(1024 * 1024)

    const response = await ingest(token, '/api/v1/p/p1/ingest/weight', payload)
    expect(response.statusCode).toBe(200)
    expect((response.json() as { rowsWritten: number }).rowsWritten).toBe(10_000)
  })

  it('refuses one point more than the maximum rather than letting it through', async () => {
    harness = await withServer()
    const token = await harness.signIn()

    const base = Date.UTC(2026, 0, 1)
    const dataPoints = Array.from({ length: 10_001 }, (_, index) => samplePoint({
      payloadKey: 'weight',
      valuePath: 'weightGrams',
      value: '80000',
      physicalTime: new Date(base + index * 60_000).toISOString(),
    }))

    const response = await ingest(token, '/api/v1/p/p1/ingest/weight', { dataPoints })
    expect(response.statusCode).toBe(400)
  })

  it('refuses an unauthenticated upload before reading its body', async () => {
    harness = await withServer()
    await harness.connectPerson()
    const response = await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/ingest/weight',
      headers: { ...ORIGIN, 'content-type': 'application/json' },
      payload: '{"dataPoints": [',
    })
    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: { kind: 'unauthorized', code: 'no_session', message: 'sign in required' } })
  })

  it('refuses an upload to another person before reading its body', async () => {
    harness = await withServer()
    await harness.addPerson({ id: 'p2', displayName: 'Wilma', username: 'wilma' })
    const token = await harness.signIn('wilma', 'a good long password')
    const response = await harness.app.inject({
      method: 'POST', url: '/api/v1/p/p1/ingest/weight',
      headers: { ...ORIGIN, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: '{"dataPoints": [',
    })
    expect(response.statusCode).toBe(403)
    expect(response.json()).toEqual({ error: { kind: 'forbidden', code: 'not_your_person', message: 'this person is not yours' } })
  })
})
