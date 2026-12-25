import { expect } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createTestDatabase, readSamples, seedPerson } from '../src/testing/fixtures.ts'
import { FakeGoogle, jsonAnswer } from '../src/testing/fakeGoogle.ts'
import { samplePoint } from '../src/testing/payloads.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { COMPANION_SOURCE, RawArchive } from '../src/store/rawArchive.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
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
import { mapWindowSamples } from '../src/api/mapSamples.ts'
import { DATA_TYPES, DEFAULT_USER_HORIZON_DAYS, dataTypeById } from '../src/api/catalogue.ts'
import { MAPPING_VERSION } from '../src/api/version.ts'
import { DERIVATION_VERSION } from '../src/derive/version.ts'
import { archiveForReplay } from '../src/sync/repeatedAnswer.ts'
import { runSync } from '../src/sync/runSync.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import { companionDeletions, companionRecordSamples, rawPayloads, samples } from '../src/db/schema/index.ts'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

export const SOURCES = ['com.example.a', 'com.example.b']
  .map((packageName) => ({ platform: 'HEALTH_CONNECT', application: { packageName } }))
export const MONDAY = '2026-08-17T06:00:00Z'
export const TUESDAY = '2026-08-18T06:00:00Z'
/** Where the entries that stay are, which answer for the others when one looks deleted. */
export const KEPT_AT = '2026-08-14T06:00:00Z'

/** One reading: where it is, what it says and which of SOURCES it comes from. */
export interface Reading { at: string, value: number, source?: number }

/**
 * One person with a phone and a Google account that write under the same sources, for one type of
 * reading at a time. Every step moves the clock on, since two requests never overlap here. `within`
 * puts the person in a database that is already there, which the caller closes.
 */
export function openHousehold(
  type: 'weight' | 'hydration-log' | 'heart-rate', personId = 'p1', within?: ReturnType<typeof createTestDatabase>,
) {
  const ctx = within ?? createTestDatabase()
  const { db } = ctx
  // Every commit otherwise waits for the disk, and a series makes hundreds.
  db.$client.pragma('synchronous = OFF')
  const t = dataTypeById(type)!
  let clock = Date.parse('2026-08-19T06:00:00Z')
  // Two requests of one sync are never asked for at the same time, and a replay orders on that time.
  const tick = () => (clock += 1)
  const google = new FakeGoogle()
  const credentials = new CredentialStore(db, Buffer.alloc(32, 5))
  const queue = new DeriveQueue(db)
  const sources = new SourceRegistry(db)
  const archive = new RawArchive(db)
  const stores = {
    priority: new SourcePriorityStore(db, queue), overrides: new OverrideStore(db, queue), settings: new SettingsStore(db),
  }
  seedPerson(db, personId, { timezone: 'Europe/Amsterdam' })
  // Built by this version. Otherwise the first rebuild is that of an upgrade, which looks at the live data.
  new PeopleStore(db).stampBuiltVersions({
    id: personId, mappingVersion: MAPPING_VERSION, derivationVersion: DERIVATION_VERSION,
  })
  new ExcludedDataTypeStore(db).setFor({
    personId, nowMs: 0, dataTypeIds: DATA_TYPES.map((d) => d.id).filter((id) => id !== type),
  })
  const connect = () => credentials.putRefreshToken({ personId, refreshToken: 'rt', scopes: [], nowMs: clock })
  connect()

  const point = (name: string | null, r: Reading): Record<string, unknown> => {
    const named = name === null ? {} : { name }
    const dataSource = SOURCES[r.source ?? 0]
    if (type === 'hydration-log') {
      const endTime = new Date(Date.parse(r.at) + MINUTE_MS).toISOString()
      const interval = { startTime: r.at, startUtcOffset: '7200s', endTime, endUtcOffset: '7200s' }
      return { ...named, dataSource, hydrationLog: { interval, amountConsumed: { milliliters: r.value } } }
    }
    return {
      ...named,
      ...samplePoint({
        payloadKey: t.payloadKey, valuePath: t.valuePath, value: r.value, physicalTime: r.at, utcOffset: '7200s', dataSource,
      }),
    }
  }
  const nameOf = (id: string) => `users/111/dataTypes/${type}/dataPoints/${id}`

  const h = {
    db, google, stores, personId, nameOf,
    /** An entry without a name, as Google lists it. */
    pointOf: (reading: Reading) => point(null, reading),
    now: () => clock,
    /** Somebody or something sets the server's clock. */
    moveClock(byMs: number) { clock += byMs },
    cleanup: ctx.cleanup,
    /** Puts an entry in the Google account, in place of the one of that id. */
    googleHas(id: string, reading: Reading) {
      google.remove(nameOf(id))
      google.add(type, point(nameOf(id), reading))
    },
    googleHasUnnamed(reading: Reading) { google.add(type, point(null, reading)) },
    googleDeletes(id: string) { google.remove(nameOf(id)) },
    /** Deletes every entry without a name from the Google account. */
    googleDeletesUnnamed() { google.remove(undefined as unknown as string) },
    /** The person signs in to the same account again. */
    reconnect() {
      clock += MINUTE_MS
      connect()
    },
    /**
     * One ordinary sync. `failingDay` is a UTC date whose list request fails. `meanwhile` runs for each
     * request that answers with an entry of the week, after it was asked and before it is stored.
     * `mondayPages` are the pages of Monday by the token they are asked with, the first one under `''`.
     */
    async sync(failingDay?: string, meanwhile?: () => void, mondayPages?: Record<string, unknown>) {
      clock += 10 * MINUTE_MS
      google.override = (request) =>
        failingDay !== undefined && request.kind === 'list' && request.filter!.includes(`>= "${failingDay}`)
          ? jsonAnswer(400, {})
          : mondayPages && request.kind === 'list' && request.filter!.includes('>= "2026-08-16T22')
            ? jsonAnswer(200, mondayPages[request.pageToken ?? '']) : undefined
      await runSync({
        personIds: [personId], trailingDays: 7, userHorizonDays: DEFAULT_USER_HORIZON_DAYS,
        deps: {
          db, archive, deriveQueue: queue, sources, syncState: new SyncStateStore(db),
          client: new HealthClient({ accessTokenFor: async () => 'token' }, archive, {
            fetch: async (...request: Parameters<typeof google.fetch>) => {
              const answer = await google.fetch(...request)
              if (meanwhile && (await answer.clone().text()).includes('2026-08-17T')) meanwhile()
              return answer
            },
            now: tick, sleep: async () => {}, random: () => 0,
          }),
          now: tick,
        },
      })
    },
    /** What the ingest route does with an upload. A null id is a reading without one. */
    upload(readings: Array<[string | null, Reading]>) {
      clock += MINUTE_MS
      const dataSource = SOURCES[readings[0]![1].source ?? 0]!
      const ids = readings.flatMap(([id]) => id === null ? [] : [id])
      const times = readings.map(([, r]) => Date.parse(r.at))
      const body = JSON.stringify({
        dataPoints: readings.map(([id, r]) => ({ ...point(id, r), dataSource: undefined })), dataSource,
      })
      db.transaction((tx) => {
        const keys = new SampleKeys(tx)
        const records = new CompanionRecords(tx)
        const sourceId = sources.resolve(personId, dataSource, clock, tx)
        const lifted = records.lift(personId, ids)
        const put = new RawArchive(tx).put({
          personId, dataType: type, requestParams: { source: COMPANION_SOURCE, dataType: type, dataSource: sourceId },
          windowStartMs: Math.min(...times), windowEndMs: Math.max(...times) + 1, fetchedAtMs: clock,
          httpStatus: 200, body, deduplicate: ids.length > 0 ? 'latest' : 'any',
        })
        const rowsFrom = (rawPayloadId: string) => mapWindowSamples({
          dataType: t, personId, resolveSource: () => sourceId, pages: [{ body, rawPayloadId }],
        })
        const [payloadId] = archiveForReplay(tx, {
          personId, dataType: t, fetchEpisodeId: `upload ${clock}`, lifted, keys, payloadIds: [put.id],
          repeated: put.deduplicated ? [{ payloadId: put.id, atMs: clock }] : [], rows: () => rowsFrom(put.id),
        })
        const rows = rowsFrom(payloadId!)
        for (const row of rows) {
          const refs = keys.sampleRefs(row)
          tx.insert(samples).values(refs).onConflictDoUpdate({
            target: [samples.personRef, samples.sourceRef, samples.metricRef, samples.utcMs, samples.aggRef],
            set: { value: refs.value, n: refs.n, tzOffsetMinutes: refs.tzOffsetMinutes, rawPayloadRef: refs.rawPayloadRef },
          }).run()
        }
        records.link(personId, rows, keys)
      })
    },
    /** What the deletions route does. */
    phoneDeletes(...ids: string[]) {
      clock += MINUTE_MS
      db.transaction((tx) => new CompanionRecords(tx).deleteRecords(
        { personId, dataType: t, recordIds: ids, nowMs: clock }, new SampleKeys(tx),
      ))
    },
    sourceId: (source: number) => sources.resolve(personId, SOURCES[source]!, clock),
    /** The stored readings, as `source moment value`. */
    readings: () => readSamples(db, personId)
      .filter((r) => (r.agg === 'raw' || r.agg === 'mean') && r.utcMs !== Date.parse(KEPT_AT))
      .map((r) => `${SOURCES.findIndex((_, i) => h.sourceId(i) === r.sourceId)} ${new Date(r.utcMs).toISOString().slice(0, 16)} ${r.value}`)
      .sort(),
    /** The window of every archived row, in the order they were stored. */
    archivedWindows: () => db.select({ start: rawPayloads.windowStartMs, end: rawPayloads.windowEndMs }).from(rawPayloads)
      .where(eq(rawPayloads.personId, personId)).orderBy(rawPayloads.ref).all().map((r) => `${r.start} ${r.end}`),
    archivedRows: () => db.select({ n: sql<number>`count(*)` }).from(rawPayloads)
      .where(eq(rawPayloads.personId, personId)).get()!.n,
    archivedBytes: () => db.select({ n: sql<number>`sum(length(${rawPayloads.bodyGzip}))` }).from(rawPayloads)
      .where(eq(rawPayloads.personId, personId)).get()!.n,
    bodyOf: (id: string) => archive.getBody(personId, id),
    state: () => {
      const keys = new SampleKeys(db)
      return {
        samples: readSamples(db, personId).map(({ rawPayloadId: _, ...row }) => row),
        links: db.select().from(companionRecordSamples)
          .where(eq(companionRecordSamples.personRef, keys.personRef(personId))).all()
          .map((l) => `${l.recordId} ${keys.sourceId(l.sourceRef)} ${l.firstUtcMs} ${l.lastUtcMs}`).sort(),
        deletions: db.select().from(companionDeletions).where(eq(companionDeletions.personId, personId)).all()
          .map((d) => `${d.recordId} ${d.dataType} ${d.deletedAtMs}`).sort(),
      }
    },
    derive() { runDerive({ db, queue, ...stores, nowMs: clock, batch: 1000 }) },
    rebuild() {
      const report = runRebuild({ db, archive, peopleStore: new PeopleStore(db), ...stores, nowMs: clock, force: true, personIds: [personId] })
      expect(report.failures).toEqual([])
      return report.people[0]!
    },
    /** Takes out of the archive where each deletion belongs, which 2.26.0 did not note. */
    forgetOrder() {
      db.$client.prepare("update raw_payloads set request_params = json_remove(request_params, '$.deletedAfter') where person_id = ?").run(personId)
    },
    /**
     * Leaves the archive as a version before 2.27.0 would have: no answer that came again has a row, no
     * row says which deletions it ended, and a reading of Google has no link. A reading names the row its
     * answer was first stored in.
     *
     * It stored each answer of Google once, however often it came back. `sameUploads` does that to the
     * uploads of the phone too, as when the clock was set back: it took the latest one by its time.
     */
    asBefore227({ sameUploads = false } = {}) {
      const client = db.$client
      h.forgetOrder()
      client.prepare(`update samples set raw_payload_ref = first.ref from raw_payloads again
        join raw_payloads first on first.id = json_extract(again.request_params, '$.repeats')
        where again.ref = samples.raw_payload_ref and again.person_id = ?`).run(personId)
      client.prepare("delete from raw_payloads where person_id = ? and json_extract(request_params, '$.repeats') is not null").run(personId)
      client.exec(`create temp table twins as select ref, first from (
        select ref, person_id, request_params, min(ref) over (
          partition by person_id, data_type, window_start_ms, window_end_ms, substr(body_hash, 1, 64)) first from raw_payloads
        ) where ref > first and (${sameUploads} or json_extract(request_params, '$.source') is null)`)
      client.exec(`update samples set raw_payload_ref = (select first from twins where ref = raw_payload_ref)
        where raw_payload_ref in (select ref from twins);
        delete from raw_payloads where ref in (select ref from twins); drop table twins`)
      client.prepare("update raw_payloads set request_params = json_remove(request_params, '$.lifted') where person_id = ?").run(personId)
      client.prepare("delete from companion_record_samples where person_ref = ? and record_id like 'users/%'")
        .run(new SampleKeys(db).personRef(personId))
      client.prepare('update people set built_mapping_version = 6 where id = ?').run(personId)
    },
    /** What the first start after an upgrade does, with what the rebuild reports. */
    upgrade(peopleStore = new PeopleStore(db)) {
      return runRebuild({ db, archive, peopleStore, ...stores, nowMs: clock, personIds: [personId] })
    },
    /** Rebuilds, and expects the readings, links and deletions to be what they were. */
    expectRebuildEqualsLive() {
      const live = h.state()
      h.rebuild()
      expect(h.state()).toEqual(live)
    },
  }
  return h
}

export type Household = ReturnType<typeof openHousehold>
