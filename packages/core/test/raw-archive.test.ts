import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gunzipSync } from 'node:zlib'
import { eq, sql } from 'drizzle-orm'
import { openDatabase, closeDatabase } from '../src/db/open.ts'
import { migrateToLatest } from '../src/db/migrate.ts'
import { credentials, people, rawPayloads } from '../src/db/schema/index.ts'
import { COMPANION_SOURCE, RawArchive, answerRowOf, liftedBy, deletedAfter } from '../src/store/rawArchive.ts'
import type { PutInput } from '../src/store/rawArchive.ts'
import type { Database } from '../src/db/open.ts'

const body = JSON.stringify({ dataPoints: [{ steps: { count: 1 } }] })
const base = {
  personId: 'p1', dataType: 'steps', requestParams: { filter: 'x' },
  windowStartMs: 1000, windowEndMs: 2000, httpStatus: 200,
}

describe('RawArchive', () => {
  let dir: string
  let db: Database
  let archive: RawArchive

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'haelan-'))
    db = openDatabase(dir)
    migrateToLatest(db)
    db.insert(people).values({
      id: 'p1', displayName: 'Test', timezone: 'Europe/Amsterdam', createdAtMs: 0,
    }).run()
    archive = new RawArchive(db)
  })
  afterEach(() => { closeDatabase(db); rmSync(dir, { recursive: true, force: true }) })

  it('stores a payload and reads the body back unchanged', () => {
    const { id } = archive.put({ ...base, body, fetchedAtMs: 10 })
    expect(archive.getBody('p1', id)).toBe(body)
  })

  it('refuses to return a body to a person who does not own it', () => {
    db.insert(people).values({
      id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0,
    }).run()
    const { id } = archive.put({ ...base, body, fetchedAtMs: 10 })
    expect(archive.getBody('p1', id)).toBe(body)
    expect(() => archive.getBody('p2', id)).toThrow(/not found/)
  })

  it('gives a row its ref without a look at every reading', () => {
    const put = (n: number, body = String(n)) => archive.put({
      personId: 'p1', dataType: 'steps', requestParams: {}, windowStartMs: 1, windowEndMs: 2, fetchedAtMs: n,
      httpStatus: 200, body,
    }).id
    // Setting the ref in an update, as the trigger does, makes SQLite read all of `samples`.
    db.$client.exec("create trigger no_update before update of ref on raw_payloads begin select raise(abort, 'updated'); end")
    const first = put(1)
    archive.repeat({ personId: 'p1', payloadId: first, fetchedAtMs: 2, fetchEpisodeId: 'two' })
    put(3)
    db.update(rawPayloads).set({ bodyGzip: Buffer.from('damaged') }).where(eq(rawPayloads.id, first)).run()
    expect(put(4, '1')).not.toBe(first)
    expect(db.$client.prepare('select ref - rowid as off, count(*) as n from raw_payloads group by 1').all())
      .toEqual([{ off: 0, n: 4 }])
  })

  it('repeats an archived answer as a row of its own that names the first and holds no points', () => {
    const { id } = archive.put({ ...base, body, fetchedAtMs: 10, fetchEpisodeId: 'one', deduplicate: 'window' })
    const again = archive.repeat({ personId: 'p1', payloadId: id, fetchedAtMs: 20, fetchEpisodeId: 'two' })
    expect(archive.getBody('p1', again)).toBe(body)
    expect(archive.listFor('p1')).toMatchObject([
      { id, fetchedAtMs: 10, fetchEpisodeId: 'one' },
      { id: again, fetchedAtMs: 20, fetchEpisodeId: 'two', windowStartMs: 1000, windowEndMs: 2000 },
    ])
    const stored = db.select().from(rawPayloads).where(eq(rawPayloads.id, again)).get()!
    expect(JSON.parse(stored.requestParams)).toEqual({ filter: 'x', repeats: id })
    // What a version from before this reads: a quiet window.
    expect(gunzipSync(stored.bodyGzip).toString()).toBe('{"dataPoints":[]}')
    const refs = db.select({ ref: rawPayloads.ref }).from(rawPayloads).all().map((r) => r.ref)
    expect(new Set(refs).size).toBe(2)
    expect(refs).not.toContain(0)
    // The next identical answer is compared with the newest row, which is the repeated one.
    expect(archive.put({ ...base, body, fetchedAtMs: 30, deduplicate: 'window' })).toEqual({ id: again, deduplicated: true })
    expect(() => archive.repeat({ personId: 'p2', payloadId: id, fetchedAtMs: 20, fetchEpisodeId: 'two' })).toThrow(/not found/)
    // A repeat of a repeat names the row that has the body.
    const third = archive.repeat({ personId: 'p1', payloadId: again, fetchedAtMs: 40, fetchEpisodeId: 'three' })
    expect(archive.getBody('p1', third)).toBe(body)
    expect(archive.listFor('p1').map(answerRowOf)).toEqual([id, id, id])
  })

  it('notes deletions on the last answer, and a repeat does not take them along', () => {
    const put = (n: number, httpStatus = 200, personId = 'p1') => archive.put({
      personId, dataType: 'steps', requestParams: {}, windowStartMs: n, windowEndMs: n + 1, fetchedAtMs: n,
      httpStatus, body: String(n),
    }).id
    const noted = () => archive.listFor('p1').map((row) => deletedAfter(row.requestParams).map((note) => note.atMs))
    db.insert(people).values({ id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0 }).run()
    const first = put(1)
    put(4, 200, 'p2')
    put(2, 403)
    archive.noteDeletion('p1', 50, ['a'])
    archive.noteDeletion('p1', 40, ['a'])
    expect(archive.listFor('p2').flatMap((row) => deletedAfter(row.requestParams))).toEqual([])
    archive.repeat({ personId: 'p1', payloadId: first, fetchedAtMs: 3, fetchEpisodeId: 'two' })
    expect(noted()).toEqual([[50, 40], []])
  })

  it.each(['"abc"', '5', '{}', 'null'])('notes a deletion in place of a damaged note: %s', (damaged) => {
    const { id } = archive.put({ ...base, body, fetchedAtMs: 10 })
    db.update(rawPayloads).set({ requestParams: `{"deletedAfter":${damaged}}` }).where(eq(rawPayloads.id, id)).run()
    archive.noteDeletion('p1', 50, ['a'])
    expect(deletedAfter(archive.listFor('p1')[0]!.requestParams).map((note) => [note.atMs, note.has('a')])).toEqual([[50, true]])
  })

  it('notes which records a deletion took, and little for each', () => {
    archive.put({
      personId: 'p1', dataType: 'steps', requestParams: {}, windowStartMs: 1, windowEndMs: 2, fetchedAtMs: 1, httpStatus: 200, body: '1',
    })
    const ids = Array.from({ length: 1000 }, (_, i) => `users/111/dataTypes/steps/dataPoints/${i}`)
    archive.noteDeletion('p1', 50, ids)
    const { requestParams } = archive.listFor('p1')[0]!
    const [note] = deletedAfter(requestParams)
    expect(ids.every((id) => note!.has(id))).toBe(true)
    expect(note!.has('users/111/dataTypes/steps/dataPoints/1000')).toBe(false)
    expect(requestParams.length).toBeLessThan(6_100)
  })

  it('starts at the last row of the person, and not at that of the archive', () => {
    const plans: string[] = []
    const prepare = db.$client.prepare.bind(db.$client)
    vi.spyOn(db.$client, 'prepare').mockImplementation((text: string) => {
      if (text.includes('order by') && text.includes('rowid')) {
        const plan = prepare(`explain query plan ${text}`).all(...Array(text.split('?').length - 1).fill('p1')) as { detail: string }[]
        plans.push(...plan.map((step) => step.detail))
      }
      return prepare(text)
    })
    archive.noteDeletion('p1', 50, ['a'])
    expect(plans.some((step) => step.includes('COVERING INDEX') && step.includes('person_id=?'))).toBe(true)
    expect(plans.some((step) => step.includes('INTEGER PRIMARY KEY (rowid<?)'))).toBe(true)
    expect(plans.filter((step) => step.startsWith('SCAN') || step.includes('TEMP B-TREE'))).toEqual([])
  })

  it('stores an answer whole again when the row its repeat names is gone', () => {
    const { id } = archive.put({ ...base, body, fetchedAtMs: 10, deduplicate: 'window' })
    const again = archive.repeat({ personId: 'p1', payloadId: id, fetchedAtMs: 20, fetchEpisodeId: 'two' })
    db.delete(rawPayloads).where(eq(rawPayloads.id, id)).run()
    expect(() => archive.getBody('p1', again)).toThrow(/not found/)
    const next = archive.put({ ...base, body, fetchedAtMs: 30, deduplicate: 'window' })
    expect(next.deduplicated).toBe(false)
    expect(archive.getBody('p1', next.id)).toBe(body)
  })

  it.each(['any', 'window', 'latest'] as const)('stores a good answer again when the row that has it is damaged, once, under %s', (deduplicate) => {
    const damage = (id: string) => db.update(rawPayloads).set({ bodyGzip: Buffer.from('not gzip') }).where(eq(rawPayloads.id, id)).run()
    const put = (fetchedAtMs: number) => archive.put({ ...base, body, fetchedAtMs, deduplicate })
    const first = put(10)
    archive.repeat({ personId: 'p1', payloadId: first.id, fetchedAtMs: 20, fetchEpisodeId: 'two' })
    damage(first.id)
    const second = put(30)
    expect(second.deduplicated).toBe(false)
    expect(archive.getBody('p1', second.id)).toBe(body)
    expect(put(40)).toEqual({ id: second.id, deduplicated: true })
    damage(second.id)
    const third = put(50)
    expect(third.deduplicated).toBe(false)
    expect(put(60)).toEqual({ id: third.id, deduplicated: true })
  })

  it.each(['window', 'latest'] as const)('takes the last stored answer as the newest, also when the clock went back, under %s', (deduplicate) => {
    const put = (b: string, fetchedAtMs: number) => archive.put({ ...base, body: b, fetchedAtMs, deduplicate })
    put(body, 100)
    const { id } = put('{"b":1}', 10)
    expect(put('{"b":1}', 11)).toEqual({ id, deduplicated: true })
  })

  // The other row is stored after the first and has an earlier time, as after a clock correction.
  it.each([['person', { personId: 'p2' }], ['type', { dataType: 'weight' }]])(
    'does not take the later upload of another %s for the newest', (_, other) => {
      db.insert(people).values({ id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0 }).run()
      const put = (b: string, fetchedAtMs: number, over = {}) => archive.put({
        ...base, requestParams: { source: COMPANION_SOURCE, dataSource: 's1' }, body: b, fetchedAtMs, deduplicate: 'latest', ...over,
      })
      const { id } = put(body, 100)
      put('{"b":1}', 10, other)
      expect(put(body, 11)).toEqual({ id, deduplicated: true })
    },
  )

  it('finds the row stored last over random uploads, syncs, reconnects and clock changes', () => {
    db.insert(people).values({ id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0 }).run()
    let state = 7
    const random = (n: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
      return (state >>> 8) % n
    }
    const stored: Array<{ id: string, key: string, body: string, at: number, phone: boolean }> = []
    const connectedAt = new Map<string, number>()
    let now = 1_000
    let again = 0
    for (let i = 0; i < 3_000; i++) {
      now += random(4)
      if (random(60) === 0) now += [-300, 300, -40, 40][random(4)]!
      const personId = `p${1 + random(2)}`
      if (random(80) === 0) {
        connectedAt.set(personId, now)
        const row = { personId, refreshTokenEncrypted: 'x', grantedScopes: '[]', obtainedAtMs: now }
        db.insert(credentials).values(row).onConflictDoUpdate({ target: credentials.personId, set: row }).run()
        continue
      }
      const phone = random(3) > 0
      // One type comes far more often than the other, so both ways of looking are used.
      const dataType = random(12) === 0 ? 'weight' : 'steps'
      const part = `${random(phone ? 3 : 2)}`
      const text = `{"b":${random(2)}}`
      const key = [personId, dataType, phone, part].join()
      const last = stored.filter((r) => r.key === key && (r.phone || r.at > (connectedAt.get(personId) ?? -Infinity))).at(-1)
      const result = archive.put({
        personId, dataType, body: text, fetchedAtMs: now, httpStatus: 200, windowStartMs: 1, windowEndMs: 2,
        requestParams: phone ? { source: COMPANION_SOURCE, dataSource: part } : { filter: 'x', pageToken: part },
        deduplicate: phone ? 'latest' : 'window',
      })
      if (last?.body === text) {
        expect(result, `step ${i}`).toEqual({ id: last.id, deduplicated: true })
        again++
      } else {
        expect(result.deduplicated, `step ${i}`).toBe(false)
        stored.push({ id: result.id, key, body: text, at: now, phone })
      }
    }
    expect(again).toBeGreaterThan(500)
    expect(stored.length).toBeGreaterThan(500)
  })

  it('does not read the body of another person through a repeat', () => {
    db.insert(people).values({ id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0 }).run()
    const theirs = archive.put({ ...base, personId: 'p2', body, fetchedAtMs: 10 }).id
    const mine = archive.put({ ...base, body: '{"b":1}', fetchedAtMs: 10 }).id
    const again = archive.repeat({ personId: 'p1', payloadId: mine, fetchedAtMs: 20, fetchEpisodeId: 'two' })
    db.update(rawPayloads).set({ requestParams: JSON.stringify({ repeats: theirs }) }).where(eq(rawPayloads.id, again)).run()
    expect(() => archive.getBody('p1', again)).toThrow(/not found for person p1/)
  })

  it('knows whether an answer is still the newest to its request', () => {
    const { id } = archive.put({ ...base, body, fetchedAtMs: 10 })
    const page = archive.put({ ...base, requestParams: { filter: 'x', pageToken: 't' }, body: '{"b":1}', fetchedAtMs: 15 })
    expect(archive.isNewestAnswer('p1', id, null)).toBe(true)
    expect(archive.isNewestAnswer('p1', id, 't')).toBe(false)
    const other = archive.put({ ...base, body: '{"dataPoints":[],"c":1}', fetchedAtMs: 20 })
    expect(archive.isNewestAnswer('p1', id, null)).toBe(false)
    archive.repeat({ personId: 'p1', payloadId: id, fetchedAtMs: 30, fetchEpisodeId: 'two' })
    expect([id, other.id].map((row) => archive.isNewestAnswer('p1', row, null))).toEqual([true, false])
    expect(archive.isNewestAnswer('p1', page.id, 't')).toBe(true)
  })

  it('notes which deletions a write ended, and does not copy the note along', () => {
    const lifted = [{ recordId: 'users/1/x"y', dataType: 'weight', deletedAtMs: 5 }]
    const requestParams = { source: COMPANION_SOURCE, dataSource: 's1' }
    const { id } = archive.put({ ...base, requestParams, body, fetchedAtMs: 10, deduplicate: 'latest' })
    archive.noteLifted('p1', id, lifted)
    const [row] = archive.listForSource('p1', COMPANION_SOURCE)
    expect(liftedBy(row!.requestParams)).toEqual(lifted)
    expect(JSON.parse(row!.requestParams)).toEqual({ ...requestParams, lifted })
    expect(archive.put({ ...base, requestParams, body, fetchedAtMs: 11, deduplicate: 'latest' })).toEqual({ id, deduplicated: true })
    expect(archive.lastFetchedByDataSource('p1', COMPANION_SOURCE)).toEqual([{ dataSource: 's1', lastFetchedAtMs: 10 }])
    archive.repeat({ personId: 'p1', payloadId: id, fetchedAtMs: 20, fetchEpisodeId: 'two' })
    expect(archive.listFor('p1').map((r) => liftedBy(r.requestParams))).toEqual([lifted, []])
    expect(liftedBy('not json "lifted"')).toEqual([])
  })

  it('compresses the body, because heart rate alone is 23 MB per person-day', () => {
    const repetitive = JSON.stringify({ dataPoints: Array.from({ length: 500 }, () => ({ heartRate: { beatsPerMinute: '60' } })) })
    const { id } = archive.put({ ...base, body: repetitive, fetchedAtMs: 10 })
    const rows = db.all<{ stored: number, original: number }>(
      sql`select length(body_gzip) as stored, body_bytes as original from raw_payloads where id = ${id}`,
    )
    expect(rows[0]!.stored).toBeLessThan(rows[0]!.original / 4)
  })

  it('deduplicates an identical body, because every run re-fetches a trailing window', () => {
    const first = archive.put({ ...base, body, fetchedAtMs: 10 })
    const second = archive.put({ ...base, body, fetchedAtMs: 99 })
    expect(second.deduplicated).toBe(true)
    expect(second.id).toBe(first.id)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(1)
  })

  it('keeps identical bodies from two different windows as separate rows, so an empty day stays distinguishable from an unfetched one', () => {
    const first = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 2000, body, fetchedAtMs: 10 })
    const second = archive.put({ ...base, windowStartMs: 87400000, windowEndMs: 87500000, body, fetchedAtMs: 10 })
    expect(second.deduplicated).toBe(false)
    expect(second.id).not.toBe(first.id)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(2)
  })

  it('still dedups an identical body archived twice for the same window', () => {
    const first = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 2000, body, fetchedAtMs: 10 })
    const second = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 2000, body, fetchedAtMs: 99 })
    expect(second.deduplicated).toBe(true)
    expect(second.id).toBe(first.id)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(1)
  })

  it('keeps two windows that share a start but differ in end as separate rows, so the wider fetch is not discarded', () => {
    const first = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 2000, body, fetchedAtMs: 10 })
    const second = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 3000, body, fetchedAtMs: 10 })
    expect(second.deduplicated).toBe(false)
    expect(second.id).not.toBe(first.id)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(2)
  })

  it('still dedups an identical body archived twice for the same window, end included', () => {
    const first = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 3000, body, fetchedAtMs: 10 })
    const second = archive.put({ ...base, windowStartMs: 1000, windowEndMs: 3000, body, fetchedAtMs: 99 })
    expect(second.deduplicated).toBe(true)
    expect(second.id).toBe(first.id)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(1)
  })

  it('resolves a conflicting insert to dedup instead of throwing', () => {
    const first = archive.put({ ...base, body, fetchedAtMs: 10 })
    const second = archive.put({ ...base, body, fetchedAtMs: 10 })
    expect(second.id).toBe(first.id)
    expect(second.deduplicated).toBe(true)
  })

  it('keeps a changed body as a new row, because the archive is append only', () => {
    archive.put({ ...base, body, fetchedAtMs: 10 })
    const changed = archive.put({ ...base, body: JSON.stringify({ dataPoints: [] }), fetchedAtMs: 11 })
    expect(changed.deduplicated).toBe(false)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(2)
  })

  it('separates identical bodies belonging to different people', () => {
    db.insert(people).values({
      id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0,
    }).run()
    archive.put({ ...base, body, fetchedAtMs: 10 })
    const other = archive.put({ ...base, personId: 'p2', body, fetchedAtMs: 10 })
    expect(other.deduplicated).toBe(false)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(2)
  })

  it('archives a failed response too, because schema drift must not lose the payload', () => {
    const { id } = archive.put({ ...base, body: '{"error":{"code":400}}', httpStatus: 400, fetchedAtMs: 10 })
    expect(archive.getBody('p1', id)).toContain('400')
  })

  it('stores the fetch episode the caller names', () => {
    archive.put({ ...base, body, fetchedAtMs: 10, fetchEpisodeId: 'ep-1' })
    const rows = db.all<{ fetch_episode_id: string | null }>(
      sql`select fetch_episode_id from raw_payloads`,
    )
    expect(rows[0]!.fetch_episode_id).toBe('ep-1')
  })

  it('leaves the fetch episode null when no caller names one, which is what every row archived before the column existed looks like', () => {
    archive.put({ ...base, body, fetchedAtMs: 10 })
    const rows = db.all<{ fetch_episode_id: string | null }>(
      sql`select fetch_episode_id from raw_payloads`,
    )
    expect(rows[0]!.fetch_episode_id).toBe(null)
  })

  it('does not let a new episode id defeat body dedup', () => {
    // Every fetch episode has an id of its own, so folding it into the dedup key would end
    // deduplication outright: the trailing window is re-fetched on every run and its unchanged
    // pages would be archived again on each one, which is exactly the storage growth the body
    // hash key exists to prevent. The first episode to archive a body keeps the row, and the
    // replay reads that body as part of the episode that first saw it.
    const first = archive.put({ ...base, body, fetchedAtMs: 10, fetchEpisodeId: 'ep-1' })
    const second = archive.put({ ...base, body, fetchedAtMs: 99, fetchEpisodeId: 'ep-2' })
    expect(second.deduplicated).toBe(true)
    expect(second.id).toBe(first.id)
    expect(db.all(sql`select 1 from raw_payloads`)).toHaveLength(1)
    const rows = db.all<{ fetch_episode_id: string | null }>(
      sql`select fetch_episode_id from raw_payloads`,
    )
    expect(rows[0]!.fetch_episode_id).toBe('ep-1')
  })

  describe('deduplicating against the latest row only', () => {
    const named = (dataSource: string) => ({
      ...base, requestParams: { source: COMPANION_SOURCE, dataSource }, deduplicate: 'latest' as const,
    })
    const other = JSON.stringify({ dataPoints: [{ steps: { count: 2 } }] })

    it('archives a body again when another body came between, and lists all three in order', () => {
      const first = archive.put({ ...named('phone'), body, fetchedAtMs: 10 })
      const between = archive.put({ ...named('phone'), body: other, fetchedAtMs: 20 })
      const again = archive.put({ ...named('phone'), body, fetchedAtMs: 30 })
      expect(again).toEqual({ id: expect.any(String), deduplicated: false })
      expect(again.id).not.toBe(first.id)
      expect(archive.getBody('p1', again.id)).toBe(body)
      expect(archive.listFor('p1').map((p) => p.id)).toEqual([first.id, between.id, again.id])
    })

    it('deduplicates an immediate identical re-send onto the latest row', () => {
      const first = archive.put({ ...named('phone'), body: other, fetchedAtMs: 5 })
      const latest = archive.put({ ...named('phone'), body, fetchedAtMs: 10 })
      expect(archive.put({ ...named('phone'), body, fetchedAtMs: 20 })).toEqual({ id: latest.id, deduplicated: true })
      expect(archive.listFor('p1').map((p) => p.id)).toEqual([first.id, latest.id])
    })

    it('only weighs rows of the same source and data source', () => {
      const first = archive.put({ ...named('phone'), body, fetchedAtMs: 10 })
      archive.put({ ...named('watch'), body: other, fetchedAtMs: 20 })
      archive.put({ ...base, body: other, fetchedAtMs: 25 })
      expect(archive.put({ ...named('phone'), body, fetchedAtMs: 30 })).toEqual({ id: first.id, deduplicated: true })
    })

    it('deduplicates onto a latest row archived before the option existed', () => {
      const first = archive.put({ ...base, requestParams: { source: COMPANION_SOURCE, dataSource: 'phone' }, body, fetchedAtMs: 10 })
      expect(archive.put({ ...named('phone'), body, fetchedAtMs: 20 })).toEqual({ id: first.id, deduplicated: true })
    })

    it('an ordinary put still lands on the first row of a body', () => {
      const first = archive.put({ ...base, body, fetchedAtMs: 10 })
      archive.put({ ...base, body: other, fetchedAtMs: 15 })
      archive.put({ ...base, body, fetchedAtMs: 20, deduplicate: 'latest' })
      expect(archive.put({ ...base, body, fetchedAtMs: 30 })).toEqual({ id: first.id, deduplicated: true })
    })
  })

  describe("deduplicate: 'window'", () => {
    const at = (fetchedAtMs: number, over: Partial<PutInput> = {}): PutInput => ({
      ...base, requestParams: { filter: 'x', pageToken: null }, body, fetchedAtMs,
      deduplicate: 'window', ...over,
    })
    const other = JSON.stringify({ dataPoints: [] })
    const rowCount = () => db.all(sql`select 1 from raw_payloads`).length

    it('archives a body again when another body of the same window came between', () => {
      const first = archive.put(at(1))
      const between = archive.put(at(2, { body: other }))
      const again = archive.put(at(3))
      expect(again.deduplicated).toBe(false)
      expect(archive.listFor('p1').map((p) => p.id)).toEqual([first.id, between.id, again.id])
      expect(archive.listFor('p1').map((p) => archive.getBody('p1', p.id))).toEqual([body, other, body])
    })

    it('deduplicates an unchanged window, also when another window was archived in between', () => {
      const first = archive.put(at(1))
      archive.put(at(2, { windowStartMs: 3000, windowEndMs: 4000, body: other }))
      expect(archive.put(at(3))).toEqual({ id: first.id, deduplicated: true })
      expect(rowCount()).toBe(2)
    })

    it('deduplicates an unchanged window when a failed answer came between', () => {
      const first = archive.put(at(1))
      archive.put(at(2, { httpStatus: 500, body: '{"error":{"code":500}}' }))
      expect(archive.put(at(3))).toEqual({ id: first.id, deduplicated: true })
      expect(rowCount()).toBe(2)
    })

    it('keeps windows with the same start and another end apart', () => {
      const short = archive.put(at(1))
      const long = archive.put(at(2, { windowEndMs: 3000 }))
      expect(long.deduplicated).toBe(false)
      expect(archive.put(at(3))).toEqual({ id: short.id, deduplicated: true })
      expect(archive.put(at(4, { windowEndMs: 3000 }))).toEqual({ id: long.id, deduplicated: true })
      expect(rowCount()).toBe(2)
    })

    it('deduplicates onto a row archived before the option existed', () => {
      const first = archive.put(at(1, { deduplicate: 'any' }))
      expect(archive.put(at(2))).toEqual({ id: first.id, deduplicated: true })
      expect(rowCount()).toBe(1)
    })

    it('keeps pages with different page tokens apart', () => {
      const page = (fetchedAtMs: number, pageToken: string | null, pageBody = body) =>
        at(fetchedAtMs, { requestParams: { filter: 'x', pageToken }, body: pageBody })
      const start = archive.put(page(1, null))
      const continued = archive.put(page(2, 't1'))
      expect(continued.deduplicated).toBe(false)
      archive.put(page(3, 't2', other))
      expect(archive.put(page(4, null))).toEqual({ id: start.id, deduplicated: true })
      expect(archive.put(page(5, 't1'))).toEqual({ id: continued.id, deduplicated: true })
      expect(rowCount()).toBe(3)
    })

    const connectAt = (personId: string, obtainedAtMs: number) => {
      const row = { personId, refreshTokenEncrypted: 'x', grantedScopes: '', obtainedAtMs }
      db.insert(credentials).values(row).onConflictDoUpdate({ target: credentials.personId, set: row }).run()
    }

    it('archives an unchanged body once more after the person connects again', () => {
      connectAt('p1', 0)
      const before = archive.put(at(1))
      expect(archive.put(at(2))).toEqual({ id: before.id, deduplicated: true })
      connectAt('p1', 3)
      const after = archive.put(at(4))
      expect(after.deduplicated).toBe(false)
      expect(archive.put(at(5))).toEqual({ id: after.id, deduplicated: true })
      expect(rowCount()).toBe(2)
    })

    it('does not deduplicate onto a row fetched at the moment of the connection', () => {
      archive.put(at(3))
      connectAt('p1', 3)
      expect(archive.put(at(4)).deduplicated).toBe(false)
    })

    it("takes no notice of another person's connection", () => {
      db.insert(people).values({
        id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0,
      }).run()
      const first = archive.put(at(1))
      connectAt('p2', 3)
      expect(archive.put(at(4))).toEqual({ id: first.id, deduplicated: true })
    })

    it("never deduplicates onto another person's row", () => {
      db.insert(people).values({
        id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0,
      }).run()
      const theirs = archive.put(at(1, { personId: 'p2' }))
      const mine = archive.put(at(2))
      expect(mine.deduplicated).toBe(false)
      expect(mine.id).not.toBe(theirs.id)
      expect(rowCount()).toBe(2)
    })

    it('leaves a non-200 as it was', () => {
      const failed = { httpStatus: 500, body: '{"error":{"code":500}}' }
      const first = archive.put(at(1, failed))
      expect(archive.put(at(2, failed))).toEqual({ id: first.id, deduplicated: true })
      expect(rowCount()).toBe(1)
    })
  })
})

describe('listFor', () => {
  let dir: string
  let db: Database
  let archive: RawArchive

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'haelan-'))
    db = openDatabase(dir)
    migrateToLatest(db)
    db.insert(people).values({
      id: 'p1', displayName: 'Test', timezone: 'Europe/Amsterdam', createdAtMs: 0,
    }).run()
    archive = new RawArchive(db)
  })
  afterEach(() => { closeDatabase(db); rmSync(dir, { recursive: true, force: true }) })

  it('returns one person\'s payloads oldest fetch first, whatever their window bounds sort like', () => {
    // Window bounds run in the reverse of fetch order on purpose, so the two orderings disagree
    // and this can say which one won: window order would return [1000, 2000, 3000] and only
    // fetch order returns [3000, 2000, 1000]. Sharing one fetchedAtMs across all three rows
    // cannot tell them apart, because the fetch time then ties and the window decides regardless
    // of which column the implementation checks first.
    //
    // Fetch time is the one that matters. A replay has to land a later body after the one it
    // corrects, and window bounds agree with fetch order only while the person's timezone holds
    // still. See the note on listFor.
    const base = { personId: 'p1', dataType: 'steps', requestParams: {}, httpStatus: 200 }
    archive.put({ ...base, windowStartMs: 3000, windowEndMs: 4000, fetchedAtMs: 1, body: '{"c":1}' })
    archive.put({ ...base, windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs: 3, body: '{"a":1}' })
    archive.put({ ...base, windowStartMs: 2000, windowEndMs: 3000, fetchedAtMs: 2, body: '{"b":1}' })

    const listed = archive.listFor('p1')

    expect(listed.map((p) => p.fetchedAtMs)).toEqual([1, 2, 3])
    expect(listed.map((p) => p.windowStartMs)).toEqual([3000, 2000, 1000])
  })

  it('two fetches of one window come back in fetch order', () => {
    const base = { personId: 'p1', dataType: 'steps', requestParams: {}, windowStartMs: 1000, windowEndMs: 2000, httpStatus: 200 }
    archive.put({ ...base, fetchedAtMs: 200, body: '{"corrected":true}' })
    archive.put({ ...base, fetchedAtMs: 100, body: '{"corrected":false}' })

    const listed = archive.listFor('p1')

    expect(listed.map((p) => p.fetchedAtMs)).toEqual([100, 200])
  })

  it('a non-200 response is not listed', () => {
    const base = { personId: 'p1', dataType: 'steps', requestParams: {}, windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs: 1 }
    archive.put({ ...base, httpStatus: 429, body: '{"error":"slow down"}' })

    expect(archive.listFor('p1')).toEqual([])
  })

  it('another person\'s payloads are not listed', () => {
    db.insert(people).values({
      id: 'p2', displayName: 'Other', timezone: 'Europe/Amsterdam', createdAtMs: 0,
    }).run()
    const base = { dataType: 'steps', requestParams: {}, windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs: 1, httpStatus: 200 }
    archive.put({ ...base, personId: 'p1', body: '{"mine":1}' })
    archive.put({ ...base, personId: 'p2', body: '{"theirs":1}' })

    expect(archive.listFor('p1')).toHaveLength(1)
  })

  it('returns the fetch episode id, which is what a replay groups the pages of one call by', () => {
    archive.put({
      personId: 'p1', dataType: 'steps', requestParams: {},
      windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs: 1, httpStatus: 200,
      body: '{"a":1}', fetchEpisodeId: 'ep-1',
    })
    // A second row with no episode id at all, the shape of everything archived before the
    // column existed. listFor has to hand both back, so the replay can tell which grouping
    // rule each row needs rather than assuming the archive is all one kind.
    archive.put({
      personId: 'p1', dataType: 'steps', requestParams: {},
      windowStartMs: 2000, windowEndMs: 3000, fetchedAtMs: 2, httpStatus: 200, body: '{"b":1}',
    })

    expect(archive.listFor('p1').map((p) => p.fetchEpisodeId)).toEqual(['ep-1', null])
  })

  it('the request params come back so a replay can tell a rollup from a list', () => {
    archive.put({
      personId: 'p1', dataType: 'steps', requestParams: { range: { start: 'x', end: 'y' } },
      windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs: 1, httpStatus: 200, body: '{}',
    })

    expect(JSON.parse(archive.listFor('p1')[0]!.requestParams)).toEqual({ range: { start: 'x', end: 'y' } })
  })

  it('breaks a tie on data type, both window bounds and fetch time by id, so a rebuild is deterministic', () => {
    // put() always assigns a random id, so proving the id tiebreak needs two rows that tie on
    // every other ordering column with ids chosen by the test, not generated. Asserting the
    // returned ids equal a sorted copy of themselves would be tautological, and letting put()
    // pick random ids would make the test pass or fail depending on whether insertion order
    // happened to already match sorted order, roughly half the time either way. Inserting
    // 'zzz...' before 'aaa...' means the only way this test passes is if listFor sorts by id;
    // returning rows in insertion order, which is what dropping the trailing asc(id) falls back
    // to, would return 'zzz...' first and fail.
    const tied = {
      personId: 'p1', dataType: 'steps', requestParams: '{}',
      windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs: 1, httpStatus: 200,
      bodyBytes: 1,
    }
    db.insert(rawPayloads).values({
      ...tied, id: 'zzzzzzzz-0000-0000-0000-000000000000', bodyHash: 'hash-z', bodyGzip: Buffer.from('z'),
    }).run()
    db.insert(rawPayloads).values({
      ...tied, id: 'aaaaaaaa-0000-0000-0000-000000000000', bodyHash: 'hash-a', bodyGzip: Buffer.from('a'),
    }).run()

    const listed = archive.listFor('p1')

    expect(listed.map((p) => p.id)).toEqual([
      'aaaaaaaa-0000-0000-0000-000000000000', 'zzzzzzzz-0000-0000-0000-000000000000',
    ])
  })
})

/**
 * The narrowed read `/companion/cursors` asks for. Its whole reason to exist is that the
 * caller should never see the rows it is not asking about, and the rows a person's archive
 * holds are almost all of them: a companion upload is one marker among every fetch ever taken.
 */
describe('listForSource', () => {
  let dir: string
  let db: Database
  let archive: RawArchive

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'haelan-'))
    db = openDatabase(dir)
    migrateToLatest(db)
    db.insert(people).values({
      id: 'p1', displayName: 'Test', timezone: 'Europe/Amsterdam', createdAtMs: 0,
    }).run()
    archive = new RawArchive(db)
  })
  afterEach(() => { closeDatabase(db); rmSync(dir, { recursive: true, force: true }) })

  const googleRow = (fetchedAtMs: number) => ({
    personId: 'p1', dataType: 'steps', requestParams: { filter: 'steps.interval.civil_start_time >= "2026-08-01"', pageSize: 10000 },
    windowStartMs: 1000, windowEndMs: 2000, fetchedAtMs, httpStatus: 200, body: `{"g":${fetchedAtMs}}`,
  })
  const phoneRow = (fetchedAtMs: number) => ({
    personId: 'p1', dataType: 'weight', requestParams: { source: COMPANION_SOURCE, dataType: 'weight' },
    windowStartMs: 3000, windowEndMs: 4000, fetchedAtMs, httpStatus: 200, body: `{"p":${fetchedAtMs}}`,
  })

  it('returns the phone\'s own uploads and nothing else, oldest fetch first', () => {
    archive.put(googleRow(1))
    archive.put(phoneRow(3))
    archive.put(googleRow(2))
    archive.put(phoneRow(2))

    const listed = archive.listForSource('p1', COMPANION_SOURCE)

    expect(listed.map((p) => p.fetchedAtMs)).toEqual([2, 3])
    expect(listed.map((p) => p.dataType)).toEqual(['weight', 'weight'])
    // The full list is still the full list: this is a narrowing, not a replacement.
    expect(archive.listFor('p1')).toHaveLength(4)
  })

  it('leaves a row it cannot classify out of the answer rather than throwing on it', () => {
    // A row whose requestParams is not JSON at all cannot be produced through put(), which is
    // exactly why inserting one directly is the test: `json_extract` raises `malformed JSON` on
    // it, and this read runs on every dashboard page load, so a raise here is a 500 for a person
    // who did nothing. It is skipped instead, the same decision the caller used to make by hand
    // (`catch { continue }`) before the narrowing moved into SQL. Nothing writes such a row
    // today, so this is a guard rather than a case.
    db.insert(rawPayloads).values({
      id: 'broken-0000-0000-0000-000000000000', personId: 'p1', dataType: 'steps',
      requestParams: 'not json at all', windowStartMs: 1, windowEndMs: 2,
      fetchedAtMs: 1, httpStatus: 200, bodyGzip: Buffer.from('{}'), bodyHash: 'h-broken', bodyBytes: 2,
    }).run()
    archive.put(phoneRow(5))

    const listed = archive.listForSource('p1', COMPANION_SOURCE)

    expect(listed.map((p) => p.fetchedAtMs)).toEqual([5])
    // And it is still there for the readers that take everything: listFor hands it back, which
    // is why the two methods cannot be one with an optional filter bolted on.
    expect(archive.listFor('p1').map((p) => p.id)).toContain('broken-0000-0000-0000-000000000000')
  })

  it('tells the truth about a Google row, which carries no source to match', () => {
    archive.put(googleRow(1))

    expect(archive.listForSource('p1', COMPANION_SOURCE)).toEqual([])
  })

  it('narrows as far as a non-200 response, the same way listFor does', () => {
    archive.put({ ...phoneRow(1), httpStatus: 429, body: '{"error":"slow down"}' })

    expect(archive.listForSource('p1', COMPANION_SOURCE)).toEqual([])
  })

  it('asks SQL for the narrowed rows rather than narrowing afterwards', () => {
    // The assertion is on the statement listForSource itself sends to SQLite, not a hand built
    // one beside it: a caller rewritten to select everything and filter in JS would return the
    // same rows for this test's data, from a `prepare` call with no json_extract in it at all,
    // and only inspecting what actually reached the client can tell those two apart. The
    // property that matters -- a full walk of the largest table plus a JSON.parse per row, once
    // an hour per open dashboard, on instances whose answer is null every time -- is not visible
    // in any returned answer.
    const prepareSpy = vi.spyOn(db.$client, 'prepare')
    archive.put(phoneRow(1))
    prepareSpy.mockClear()

    const listed = archive.listForSource('p1', COMPANION_SOURCE)

    expect(listed).toHaveLength(1)
    const statements = prepareSpy.mock.calls.map(([text]) => text as string)
    const narrowing = statements.find((text) => text.includes('json_extract'))
    expect(narrowing).toBeDefined()
    // Bound as a parameter rather than spliced into the text, so the source this is asked for
    // can never become a fragment of the statement itself.
    expect(narrowing).not.toContain(COMPANION_SOURCE)
  })
})

describe('hasFetchFrom', () => {
  let dir: string
  let db: Database
  let archive: RawArchive

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'haelan-'))
    db = openDatabase(dir)
    migrateToLatest(db)
    for (const id of ['p1', 'p2']) {
      db.insert(people).values({ id, displayName: id, timezone: 'Europe/Amsterdam', createdAtMs: 0 }).run()
    }
    archive = new RawArchive(db)
  })
  afterEach(() => { closeDatabase(db); rmSync(dir, { recursive: true, force: true }) })

  const upload = (over: { personId?: string, dataType?: string, source?: string, dataSource?: string, httpStatus?: number }) => {
    const { personId = 'p1', dataType = 'weight', source = COMPANION_SOURCE, dataSource = 'src-a', httpStatus = 200 } = over
    archive.put({
      personId, dataType, requestParams: { source, dataType, dataSource },
      windowStartMs: 1, windowEndMs: 2, fetchedAtMs: 1, httpStatus, body: JSON.stringify(over),
    })
  }
  const asked = (dataSources: string[]) => archive.hasFetchFrom({ personId: 'p1', dataType: 'weight', source: COMPANION_SOURCE, dataSources })

  it('finds an upload by person, type, source and data source together', () => {
    upload({ personId: 'p2' })
    upload({ dataType: 'steps' })
    upload({ source: 'another' })
    upload({ dataSource: 'src-b' })
    expect(asked(['src-a'])).toBe(false)
    expect(asked([])).toBe(false)
    expect(asked(['src-c', 'src-b'])).toBe(true)
  })

  it('skips a row it cannot parse and leaves out non-200 responses, as listForSource does', () => {
    db.insert(rawPayloads).values({
      id: 'broken-0000-0000-0000-000000000000', personId: 'p1', dataType: 'weight',
      requestParams: 'not json at all', windowStartMs: 1, windowEndMs: 2,
      fetchedAtMs: 1, httpStatus: 200, bodyGzip: Buffer.from('{}'), bodyHash: 'h-broken', bodyBytes: 2,
    }).run()
    upload({ httpStatus: 429 })
    expect(asked(['src-a'])).toBe(false)
    upload({})
    expect(asked(['src-a'])).toBe(true)
  })
})

/**
 * The status panel's read of the phone: when it last uploaded, and which of the person's sources
 * its uploads resolved to. GET /api/status asks this every three seconds while a run is going, so
 * the answer has to come out of one aggregate query, not a walk over every companion row with a
 * JSON.parse apiece - a phone that has synced for a year is tens of thousands of such rows.
 */
describe('lastFetchedByDataSource', () => {
  let dir: string
  let db: Database
  let archive: RawArchive

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'haelan-'))
    db = openDatabase(dir)
    migrateToLatest(db)
    for (const id of ['p1', 'p2']) {
      db.insert(people).values({ id, displayName: id, timezone: 'Europe/Amsterdam', createdAtMs: 0 }).run()
    }
    archive = new RawArchive(db)
  })
  afterEach(() => { closeDatabase(db); rmSync(dir, { recursive: true, force: true }) })

  const phoneRow = (personId: string, fetchedAtMs: number, dataSource?: string) => ({
    personId, dataType: 'weight',
    requestParams: dataSource === undefined
      ? { source: COMPANION_SOURCE, dataType: 'weight' }
      : { source: COMPANION_SOURCE, dataType: 'weight', dataSource },
    windowStartMs: 3000 + fetchedAtMs, windowEndMs: 4000, fetchedAtMs, httpStatus: 200, body: `{"p":${fetchedAtMs}}`,
  })

  it('answers the newest fetch per data source, for this person and this source only', () => {
    archive.put(phoneRow('p1', 10, 'src-a'))
    archive.put(phoneRow('p1', 30, 'src-a'))
    archive.put(phoneRow('p1', 20, 'src-b'))
    archive.put(phoneRow('p2', 99, 'src-c'))
    archive.put({
      personId: 'p1', dataType: 'steps', requestParams: { filter: 'x', dataSource: 'google' },
      windowStartMs: 1, windowEndMs: 2, fetchedAtMs: 500, httpStatus: 200, body: '{"g":1}',
    })

    const rows = archive.lastFetchedByDataSource('p1', COMPANION_SOURCE)

    expect([...rows].sort((a, b) => a.lastFetchedAtMs - b.lastFetchedAtMs)).toEqual([
      { dataSource: 'src-b', lastFetchedAtMs: 20 },
      { dataSource: 'src-a', lastFetchedAtMs: 30 },
    ])
  })

  it('keeps an upload that names no data source, so its fetch time still counts', () => {
    archive.put(phoneRow('p1', 40))

    expect(archive.lastFetchedByDataSource('p1', COMPANION_SOURCE)).toEqual([
      { dataSource: null, lastFetchedAtMs: 40 },
    ])
  })

  it('skips a row it cannot parse and leaves out non-200 responses, as listForSource does', () => {
    db.insert(rawPayloads).values({
      id: 'broken-0000-0000-0000-000000000000', personId: 'p1', dataType: 'steps',
      requestParams: 'not json at all', windowStartMs: 1, windowEndMs: 2,
      fetchedAtMs: 1, httpStatus: 200, bodyGzip: Buffer.from('{}'), bodyHash: 'h-broken', bodyBytes: 2,
    }).run()
    archive.put({ ...phoneRow('p1', 70, 'src-a'), httpStatus: 429, body: '{"error":"slow"}' })

    expect(archive.lastFetchedByDataSource('p1', COMPANION_SOURCE)).toEqual([])
  })

  it('is one aggregate statement, prepared once and reused across calls', () => {
    // What this pins is the cost, which no returned answer shows: a caller rewritten to walk
    // listForSource and parse each row in JS would answer the same for this data, and so would
    // a drizzle query built afresh per call, which prepares a new statement every time.
    archive.put(phoneRow('p1', 10, 'src-a'))
    const prepareSpy = vi.spyOn(db.$client, 'prepare')

    archive.lastFetchedByDataSource('p1', COMPANION_SOURCE)
    archive.lastFetchedByDataSource('p1', COMPANION_SOURCE)
    archive.lastFetchedByDataSource('p2', COMPANION_SOURCE)

    const statements = prepareSpy.mock.calls.map(([text]) => text as string)
    expect(statements).toHaveLength(1)
    expect(statements[0]).toMatch(/max\(/i)
    expect(statements[0]).toMatch(/group by/i)
    // Bound, not spliced, for the same reason as listForSource's.
    expect(statements[0]).not.toContain(COMPANION_SOURCE)
  })
})
