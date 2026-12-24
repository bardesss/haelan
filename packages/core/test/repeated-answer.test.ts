import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { companionRecordSamples, samples, sources } from '../src/db/schema/index.ts'
import { dataTypeById } from '../src/api/catalogue.ts'
import type { SampleRow } from '../src/api/mapSamples.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { RawArchive, liftedBy } from '../src/store/rawArchive.ts'
import { archiveForReplay } from '../src/sync/repeatedAnswer.ts'

const T0 = Date.parse('2026-08-18T07:00:00Z')
const MINUTE_MS = 60_000

let ctx: TestDatabase
let archive: RawArchive
beforeEach(() => {
  ctx = createTestDatabase()
  seedPerson(ctx.db, 'p1')
  ctx.db.insert(sources).values({
    id: 's1', personId: 'p1', externalId: 's1', displayName: 's1', kind: 'device', createdAtMs: 0,
  }).run()
  archive = new RawArchive(ctx.db)
})
afterEach(() => { ctx.cleanup() })

const row = (metric: string, minute: number, over: Partial<SampleRow> = {}): SampleRow => ({
  personId: 'p1', sourceId: 's1', metric, utcMs: T0 + minute * MINUTE_MS, tzOffsetMinutes: 120,
  agg: 'raw', value: 80, n: 2, rawPayloadId: 'x', recordId: 'a', ...over,
})
const put = (body: string, fetchedAtMs: number) => archive.put({
  personId: 'p1', dataType: 'weight', requestParams: { page: body }, windowStartMs: 0, windowEndMs: 1,
  fetchedAtMs, httpStatus: 200, body,
}).id
function store(rows: SampleRow[]): void {
  const keys = new SampleKeys(ctx.db)
  for (const r of rows) ctx.db.insert(samples).values(keys.sampleRefs({ ...r, rawPayloadId: null })).run()
  new CompanionRecords(ctx.db).link('p1', rows, keys)
}

describe('an answer the archive already had', () => {
  const isArchivedAgain = (type: string, rows: SampleRow[]): boolean => {
    const id = put('one', 1)
    const [now] = archiveForReplay(ctx.db, {
      personId: 'p1', dataType: dataTypeById(type)!, fromPhone: true, payloadIds: [id],
      repeated: [{ payloadId: id, atMs: 9 }], fetchEpisodeId: 'again', lifted: [], rows: () => rows,
      keys: new SampleKeys(ctx.db),
    })
    return now !== id
  }

  it('is not archived again when it says what is stored', () => {
    store([row('weight', 0)])
    expect(isArchivedAgain('weight', [row('weight', 0)])).toBe(false)
  })

  it.each<[string, Partial<SampleRow>]>([
    ['value', { value: 81 }], ['count', { n: 3 }], ['offset', { tzOffsetMinutes: 60 }],
  ])('is archived again when a reading has another %s', (_, over) => {
    store([row('weight', 0)])
    expect(isArchivedAgain('weight', [row('weight', 0, over)])).toBe(true)
  })

  it.each([['first', -1, 0], ['last', 0, 1]])('is archived again when the %s moment of a link differs', (_, first, last) => {
    store([row('weight', 0)])
    ctx.db.update(companionRecordSamples)
      .set({ firstUtcMs: T0 + first * MINUTE_MS, lastUtcMs: T0 + last * MINUTE_MS }).run()
    expect(isArchivedAgain('weight', [row('weight', 0)])).toBe(true)
  })

  it('is archived again when a reading has no link yet', () => {
    store([row('weight', 0, { recordId: undefined })])
    expect(isArchivedAgain('weight', [row('weight', 0)])).toBe(true)
  })

  // Heart rate counts only what is missing, and its link holds every part of the record.
  it.each([
    ['the link reaches past it on both sides', -1, 3, false],
    ['the link starts after it', 1, 3, true],
    ['the link ends before it', -1, 1, true],
  ])('a part of a heart rate record when %s', (_, first, last, again) => {
    const part = [row('heart_rate', 0), row('heart_rate', 2)]
    store(part)
    ctx.db.update(companionRecordSamples)
      .set({ firstUtcMs: T0 + first * MINUTE_MS, lastUtcMs: T0 + last * MINUTE_MS }).run()
    expect(isArchivedAgain('heart-rate', part)).toBe(again)
  })
})

// The replay orders a call on its first page and applies the ended deletions before that page.
it.each([['the archive had both pages', 2], ['the archive had only the second page', 1]])(
  'the ended deletions are noted on the first page of the call when %s', (_, had) => {
    const ids = [put('one', 1), put('two', 2)]
    const lifted = [{ recordId: 'a', dataType: 'weight', deletedAtMs: 5 }]
    const now = archiveForReplay(ctx.db, {
      personId: 'p1', dataType: dataTypeById('weight')!, fromPhone: false, payloadIds: ids,
      repeated: ids.slice(2 - had).map((payloadId) => ({ payloadId, atMs: 9 })),
      fetchEpisodeId: 'again', lifted, rows: () => [], keys: new SampleKeys(ctx.db),
    })
    expect(now.map((id, i) => id !== ids[i])).toEqual(had === 2 ? [true, true] : [false, true])
    const noted = archive.listFor('p1').filter((r) => liftedBy(r.requestParams).length > 0)
    expect(noted.map((r) => r.id)).toEqual([now[0]])
    expect(liftedBy(noted[0]!.requestParams)).toEqual(lifted)
  },
)
