import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { DeletionReplay } from '../src/rebuild/deletionReplay.ts'
import { dropUnreferencedSources, runRebuild } from '../src/rebuild/runRebuild.ts'
import { MAPPING_VERSION } from '../src/api/version.ts'
import { SampleKeys } from '../src/db/keys.ts'
import { RebuildStateStore, producedNothing } from '../src/store/rebuildState.ts'
import {
  companionDeletions, companionRecordSamples, daily, overrides, people, rawPayloads, sessions, sourceAliases, sourcePanelVisibility, sourcePriority,
  sources,
} from '../src/db/schema/index.ts'
import { sampleTarget } from '../src/derive/targetKey.ts'
import { sourceIdOf } from '../src/store/sources.ts'
import { COMPANION_SOURCE } from '../src/store/rawArchive.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { samplePoint } from '../src/testing/payloads.ts'
import { REBUILDABLE_SLEEP_EXTERNAL_ID, readSamples, seedOverride, seedRebuildable, seedSample } from '../src/testing/fixtures.ts'
import type { Rebuildable } from '../src/testing/fixtures.ts'

const T1 = Date.parse('2026-08-18T07:00:00Z')
const T2 = Date.parse('2026-08-18T08:00:00Z')

const point = (name: string, atMs: number, grams: string): Record<string, unknown> => ({
  ...samplePoint({
    payloadKey: 'weight', valuePath: 'weightGrams', value: grams,
    physicalTime: new Date(atMs).toISOString(),
  }),
  name,
})

function putPage(h: Rebuildable, dataPoints: Record<string, unknown>[], fetchedAtMs = 1): void {
  h.deps.archive.put({
    personId: h.personId, dataType: 'weight',
    requestParams: { source: COMPANION_SOURCE, dataType: 'weight', dataSource: 'phone' },
    windowStartMs: T1, windowEndMs: T2 + 3_600_000, fetchedAtMs, httpStatus: 200,
    body: JSON.stringify({ dataPoints }),
  })
}

// An archive written before the delete arrived: both records are still in the page.
function seedWeightPage(h: Rebuildable): void {
  putPage(h, [point('hc-weight-1', T1, '80000'), point('hc-weight-2', T2, '81000')])
  h.db.insert(companionDeletions).values({
    personId: h.personId, dataType: 'weight', recordId: 'hc-weight-1', deletedAtMs: 5,
  }).run()
}

describe('a rebuild keeps companion deletions', () => {
  let h: Rebuildable
  afterEach(() => { h.cleanup() })

  const weights = (): number[] =>
    readSamples(h.db, h.personId).filter((r) => r.metric === 'weight').map((r) => r.utcMs).sort()

  it('does not replay a record that was deleted', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    expect(weights()).toEqual([T2])
  })

  it('rebuilds the link of a record that remains', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    const links = h.db.select().from(companionRecordSamples).all()
    expect(links.map((l) => l.recordId)).toEqual(['hc-weight-2'])
  })

  it('keeps the tombstone through a rebuild', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    expect(h.db.select().from(companionDeletions).all()).toHaveLength(1)
  })

  it('keeps the row a surviving record wrote on the key of a deleted one', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    putPage(h, [point('hc-weight-3', T1, '82000')], 2)
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    expect(weights()).toEqual([T1, T2])
  })

  it('replays a record whose tombstone a re-insert lifted', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    new CompanionRecords(h.db).lift(h.personId, ['hc-weight-1'])
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    expect(weights()).toEqual([T1, T2])
  })

  const tombstones = () => h.db.select().from(companionDeletions).all()
    .map((r) => [r.dataType, r.recordId, r.deletedAtMs]).sort()

  it('leaves the tombstones as they were, also one for a record it never saw', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    h.db.insert(companionDeletions).values([
      { personId: h.personId, dataType: 'exercise', recordId: 'hc-run-1', deletedAtMs: 7 },
      { personId: h.personId, dataType: 'no-such-type', recordId: 'hc-old-1', deletedAtMs: 8 },
    ]).run()
    const before = tombstones()
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(tombstones()).toEqual(before)
  })

  it('leaves the tombstones as they were when it fails', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    const before = tombstones()
    h.corruptArchive()
    const report = runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(report.failures).toHaveLength(1)
    expect(before).toHaveLength(1)
    expect(tombstones()).toEqual(before)
  })

  // The clock can go back between two requests. A deletion the table holds was never lifted, so
  // what it names stays away, whatever the times say.
  it('a record whose answer carries a later time than its deletion stays away', () => {
    h = seedRebuildable()
    seedWeightPage(h)
    putPage(h, [point('hc-weight-1', T1, '80500')], 9)
    const before = tombstones()
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(weights()).toEqual([T2])
    expect(tombstones()).toEqual(before)
  })

  it('a night whose answer carries a later time than its deletion stays away', () => {
    h = seedRebuildable()
    const night = () => h.db.select().from(sessions).where(eq(sessions.externalId, REBUILDABLE_SLEEP_EXTERNAL_ID)).all()
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(night()).toHaveLength(1)
    const page = h.deps.archive.listFor(h.personId).find((r) => r.dataType === 'sleep')!
    h.db.insert(companionDeletions).values({
      personId: h.personId, dataType: 'sleep', recordId: REBUILDABLE_SLEEP_EXTERNAL_ID, deletedAtMs: page.fetchedAtMs - 5,
    }).run()
    runRebuild({ ...h.deps, nowMs: page.fetchedAtMs + 100, force: true })
    expect(night()).toEqual([])
  })

  // The page that ended the deletion holds the only later word on the record. Without it the older
  // reading is all there is, and it stays.
  it.each([
    ['cannot be unpacked', (id: string) => h.db.update(rawPayloads)
      .set({ bodyGzip: Buffer.from('not gzip at all') }).where(eq(rawPayloads.id, id)).run()],
    ['is not JSON', (id: string) => h.db.update(rawPayloads)
      .set({ bodyGzip: gzipSync('<html>') }).where(eq(rawPayloads.id, id)).run()],
  ])('a deletion that a page ended takes nothing when that page %s', (_, damage) => {
    h = seedRebuildable()
    putPage(h, [point('hc-weight-1', T1, '80000')])
    putPage(h, [point('hc-weight-1', T2, '80500')], 9)
    const back = h.db.select().from(rawPayloads).where(eq(rawPayloads.fetchedAtMs, 9)).get()!.id
    h.deps.archive.noteLifted(h.personId, back, [{ recordId: 'hc-weight-1', dataType: 'weight', deletedAtMs: 5 }])
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(weights()).toEqual([T2])
    damage(back)
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(weights()).toEqual([T1])
    expect(tombstones()).toEqual([])
  })

  // The second answer was asked for first, so the time goes back a little without anybody setting the
  // clock. The deletion came after both, and takes the reading both wrote.
  it('a deletion after an answer that was slow to arrive comes after that answer', () => {
    h = seedRebuildable()
    putPage(h, [point('hc-weight-1', T1, '80000')], 5)
    putPage(h, [{ ...point('', T1, '80500'), name: undefined }], 4)
    h.db.insert(companionDeletions).values({
      personId: h.personId, dataType: 'weight', recordId: 'hc-weight-1', deletedAtMs: 7,
    }).run()
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(weights()).toEqual([])
  })

  // The page is written three times, as a session, a reading and an observation. The deletion it
  // ended came after it was asked for, and would otherwise take what the first of them wrote.
  it('a deletion that an ECG page ended is not repeated between the writes of that page', () => {
    h = seedRebuildable()
    const name = 'users/me/dataTypes/electrocardiogram/dataPoints/reading1'
    const { id } = h.deps.archive.put({
      personId: h.personId, dataType: 'electrocardiogram', requestParams: { filter: 'x', pageToken: null },
      windowStartMs: T1, windowEndMs: T2, fetchedAtMs: 5, httpStatus: 200,
      body: JSON.stringify({ dataPoints: [{
        name, dataSource: { platform: 'FITBIT', device: { displayName: 'Made Up Watch' } },
        electrocardiogram: {
          interval: {
            startTime: '2026-08-18T07:00:00Z', startUtcOffset: '7200s',
            endTime: '2026-08-18T07:00:30Z', endUtcOffset: '7200s',
          },
          beatsPerMinuteAvg: '72', resultClassification: 'ATRIAL_FIBRILLATION',
        },
      }] }),
    })
    h.deps.archive.noteLifted(h.personId, id, [{ recordId: name, dataType: 'electrocardiogram', deletedAtMs: 9 }])
    runRebuild({ ...h.deps, nowMs: 100, force: true })
    expect(h.db.select().from(sessions).where(eq(sessions.kind, 'ecg')).all().map((s) => s.externalId)).toEqual([name])
  })

  it('prepares no more statements for many deletions than for a few', () => {
    const preparedFor = (count: number): number => {
      h = seedRebuildable()
      const pages = Array.from({ length: count }, (_, i) => i)
      for (const i of pages) putPage(h, [point(`hc-weight-${i}`, T1 + i * 60_000, '80000')], 2 * i + 1)
      h.db.insert(companionDeletions).values(pages.flatMap((i) => [
        { personId: h.personId, dataType: 'weight', recordId: `hc-weight-${i}`, deletedAtMs: 2 * i + 2 },
        { personId: h.personId, dataType: 'sleep', recordId: `hc-night-${i}`, deletedAtMs: 2 * i + 2 },
      ])).run()
      const payloads = h.deps.archive.listFor(h.personId)
      const prepare = vi.spyOn(h.db.$client, 'prepare')
      h.db.transaction((tx) => {
        const keys = new SampleKeys(tx)
        const answers = payloads.map(({ dataType, fetchedAtMs }) => ({ dataType, fetchedAtMs, writtenAt: 0, ended: [], names: () => new Set<string>(), ofUpgrade: false }))
        const deletions = new DeletionReplay(tx, { personId: h.personId, answers, deletedAt: () => [], keys, nowMs: 1_000 })
        for (const index of answers.keys()) deletions.before(index)
        deletions.finish()
      })
      const calls = prepare.mock.calls.length
      prepare.mockRestore()
      h.cleanup()
      return calls
    }
    expect(preparedFor(40)).toBe(preparedFor(4))
    h = seedRebuildable()
  })

  it('a person whose only entries were all deleted is rebuilt and not reported as empty', () => {
    h = seedRebuildable()
    h.db.delete(rawPayloads).run()
    seedWeightPage(h)
    h.db.insert(companionDeletions).values({
      personId: h.personId, dataType: 'weight', recordId: 'hc-weight-2', deletedAtMs: 5,
    }).run()
    const rebuildState = new RebuildStateStore(h.db)
    const report = runRebuild({ ...h.deps, rebuildState, nowMs: 100, force: true })
    expect(report.failures).toEqual([])
    expect(weights()).toEqual([])
    expect(report.people[0]).toMatchObject({ samples: 0, sourcesRemoved: 0 })
    expect(h.db.select().from(people).get()!.builtMappingVersion).toBe(MAPPING_VERSION)
    expect(producedNothing(rebuildState.get(h.personId))).toBe(false)
  })
})

describe('a rebuild that drops a source', () => {
  let h: Rebuildable
  afterEach(() => { h.cleanup() })

  const scale = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.scale' }, recordingMethod: 'ACTIVELY_MEASURED' }
  const scalePoint = (name: string, atMs: number, grams: string): Record<string, unknown> => ({
    ...samplePoint({
      payloadKey: 'weight', valuePath: 'weightGrams', value: grams,
      physicalTime: new Date(atMs).toISOString(), dataSource: scale,
    }),
    name,
  })

  // This used to expect the scale's source to be dropped with its links. An entry removed by a
  // tombstone is still in the archive and can be written again, so the source the replay produced
  // stays, and the link stays with it, still naming the source it was written for.
  it('keeps the source and its links when a delete leaves it with nothing', () => {
    h = seedRebuildable()
    // Two weights on the scale's only key. hc-scale-2 is deleted as a weight. hc-scale-1 shares
    // its id with a deleted workout, so it does not count as live and does not keep the row, and
    // the weight delete leaves its link behind on a source with nothing left.
    putPage(h, [scalePoint('hc-scale-1', T1, '80000'), scalePoint('hc-scale-2', T1, '80500')])
    h.db.insert(companionDeletions).values([
      { personId: h.personId, dataType: 'weight', recordId: 'hc-scale-2', deletedAtMs: 5 },
      { personId: h.personId, dataType: 'exercise', recordId: 'hc-scale-1', deletedAtMs: 5 },
    ]).run()
    const report = runRebuild({ ...h.deps, nowMs: 1, force: true })
    expect(report.people[0]?.sourcesRemoved).toBe(0)
    expect(h.db.select().from(sources).where(eq(sources.id, sourceIdOf(h.personId, scale))).all()).toHaveLength(1)
    expect(h.db.select().from(companionRecordSamples).all().map((l) => l.recordId)).toEqual(['hc-scale-1'])
  })

  it.each([['before', 1], ['after', 3]])('drops a source whose only page failed halfway, %s a page that went in', (_, at) => {
    h = seedRebuildable()
    putPage(h, [point('hc-watch-1', T2, '81000')], 2)
    putPage(h, [scalePoint('hc-scale-1', T1, '80000'), scalePoint('hc-scale-2', T2, '99000')], at)
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    const scaleId = sourceIdOf(h.personId, scale)
    const hasScale = () => h.db.select().from(sources).all().some((s) => s.id === scaleId)
    expect(hasScale()).toBe(true)
    h.db.$client.exec(`create trigger refuse before insert on samples when new.value = 99000
      begin select raise(abort, 'refused'); end`)

    const report = runRebuild({ ...h.deps, nowMs: 2, force: true })

    expect(report.people[0]).toMatchObject({ sourcesRemoved: 1 })
    expect(hasScale()).toBe(false)
  })

  it('takes a link along that names the source, and leaves the link of another', () => {
    h = seedRebuildable()
    putPage(h, [scalePoint('hc-scale-1', T1, '80000'), point('hc-watch-1', T2, '81000')])
    runRebuild({ ...h.deps, nowMs: 1, force: true })
    h.db.$client.exec('delete from samples')
    const scaleId = sourceIdOf(h.personId, scale)
    const others = new Set(h.db.select().from(sources).all().map((s) => s.id).filter((id) => id !== scaleId))
    expect(others.size).toBeGreaterThan(0)

    const dropped = dropUnreferencedSources(h.db, h.personId, new SampleKeys(h.db), others)

    expect(dropped).toEqual({ sources: 1, rankings: 0, aliases: 0 })
    expect(new Set(h.db.select().from(sources).all().map((s) => s.id))).toEqual(others)
    expect(h.db.select().from(companionRecordSamples).all().map((l) => l.recordId)).toEqual(['hc-watch-1'])
  })
})

describe('a rebuild keeps what a person said about removed entries', () => {
  let h: Rebuildable
  afterEach(() => { h.cleanup() })

  const scale = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.scale' }, recordingMethod: 'ACTIVELY_MEASURED' }
  const scalePoint = (name: string, atMs: number, grams: string): Record<string, unknown> => ({
    ...samplePoint({
      payloadKey: 'weight', valuePath: 'weightGrams', value: grams,
      physicalTime: new Date(atMs).toISOString(), dataSource: scale,
    }),
    name,
  })

  const rebuild = () => runRebuild({ ...h.deps, nowMs: 1, force: true })
  const tombstone = (recordId: string): void => {
    h.db.insert(companionDeletions).values({
      personId: h.personId, dataType: 'weight', recordId, deletedAtMs: 5,
    }).run()
  }
  const weightDays = () => h.db.select().from(daily).where(eq(daily.personId, h.personId)).all()
    .filter((r) => r.metric === 'weight')

  // A scale and a watch at one instant, and the scale's reading excluded.
  function seedExcluded(): { key: string, id: string } {
    h = seedRebuildable()
    putPage(h, [scalePoint('hc-scale-1', T1, '80000'), point('hc-watch-1', T1, '81000')])
    const key = sampleTarget({ source: sourceIdOf(h.personId, scale), metric: 'weight', utcMs: T1 })
    const id = seedOverride(h.db, { personId: h.personId, scope: 'sample', targetKey: key })
    return { key, id }
  }

  const keyOf = (id: string): string =>
    h.db.select().from(overrides).where(eq(overrides.id, id)).get()!.targetKey

  it('an exclusion on a removed reading does not move to another source\'s reading at that moment', () => {
    const { key, id } = seedExcluded()
    rebuild()
    const excluded = weightDays()
    expect(excluded.length).toBeGreaterThan(0)
    tombstone('hc-scale-1')
    const report = rebuild()
    expect(keyOf(id)).toBe(key)
    expect(report.people[0]?.overridesRetargeted).toBe(0)
    expect(report.people[0]?.overridesOrphaned.map((o) => o.reason))
      .toEqual(['its source has no reading at that instant'])
    // The watch's reading counted while the scale's was excluded, and still does.
    expect(weightDays()).toEqual(excluded)
  })

  it('the exclusion applies again when the entry returns', () => {
    const { key, id } = seedExcluded()
    rebuild()
    const excluded = weightDays()
    tombstone('hc-scale-1')
    rebuild()
    new CompanionRecords(h.db).lift(h.personId, ['hc-scale-1'])
    const report = rebuild()
    expect(keyOf(id)).toBe(key)
    expect(report.people[0]?.overridesOrphaned).toEqual([])
    expect(weights()).toHaveLength(2)
    expect(weightDays()).toEqual(excluded)
  })

  const weights = () => readSamples(h.db, h.personId).filter((r) => r.metric === 'weight')

  it('a source whose last entry was removed keeps its ranking, name and panel choice', () => {
    h = seedRebuildable()
    putPage(h, [scalePoint('hc-scale-1', T1, '80000'), point('hc-watch-1', T2, '81000')])
    rebuild()
    const sourceId = sourceIdOf(h.personId, scale)
    h.db.insert(sourcePriority).values({ personId: h.personId, metric: 'weight', sourceId, rank: 0 }).run()
    h.db.insert(sourceAliases).values({ personId: h.personId, sourceId, alias: 'Bathroom scale', updatedAtMs: 1 }).run()
    h.db.insert(sourcePanelVisibility).values({ personId: h.personId, sourceId, visible: false, updatedAtMs: 1 }).run()
    tombstone('hc-scale-1')

    const report = rebuild()

    expect(weights().map((r) => r.utcMs)).toEqual([T2])
    expect(report.people[0]).toMatchObject({ sourcesRemoved: 0, rankingsRemoved: 0, aliasesRemoved: 0 })
    expect(h.db.select().from(sources).where(eq(sources.id, sourceId)).all()).toHaveLength(1)
    expect(h.db.select().from(sourcePriority).all().map((r) => r.sourceId)).toEqual([sourceId])
    expect(h.db.select().from(sourceAliases).all().map((r) => r.alias)).toEqual(['Bathroom scale'])
    expect(h.db.select().from(sourcePanelVisibility).all().map((r) => r.visible)).toEqual([false])
  })

  it.each(['weight', 'exercise'])('two records that swapped times and were deleted later as a %s leave the source with its name, ranking and panel choice', (dataType) => {
    h = seedRebuildable()
    putPage(h, [scalePoint('hc-scale-1', T1, '80000'), scalePoint('hc-scale-2', T2, '80500')])
    putPage(h, [scalePoint('hc-scale-1', T2, '80000'), scalePoint('hc-scale-2', T1, '80500')], 2)
    rebuild()
    const sourceId = sourceIdOf(h.personId, scale)
    h.db.insert(sourcePriority).values({ personId: h.personId, metric: 'weight', sourceId, rank: 0 }).run()
    h.db.insert(sourceAliases).values({ personId: h.personId, sourceId, alias: 'Bathroom scale', updatedAtMs: 1 }).run()
    h.db.insert(sourcePanelVisibility).values({ personId: h.personId, sourceId, visible: false, updatedAtMs: 1 }).run()
    for (const recordId of ['hc-scale-1', 'hc-scale-2']) {
      h.db.insert(companionDeletions).values({ personId: h.personId, dataType, recordId, deletedAtMs: 5 }).run()
    }

    const report = rebuild()

    expect(weights()).toHaveLength(dataType === 'weight' ? 0 : 2)
    expect(report.people[0]).toMatchObject({ sourcesRemoved: 0, rankingsRemoved: 0, aliasesRemoved: 0 })
    expect(h.db.select().from(sources).where(eq(sources.id, sourceId)).all()).toHaveLength(1)
    expect(h.db.select().from(sourceAliases).all().map((r) => r.alias)).toEqual(['Bathroom scale'])
    expect(h.db.select().from(sourcePanelVisibility).all().map((r) => r.visible)).toEqual([false])
  })

  it('a source the replay no longer produces is still dropped and its overrides still move', () => {
    h = seedRebuildable()
    putPage(h, [scalePoint('hc-scale-1', T1, '80000')])
    // What an older identity rule left behind: the same reading under a source no page produces.
    seedSample(h.db, { personId: h.personId, sourceId: 'old-source', metric: 'weight', utcMs: T1 })
    const id = seedOverride(h.db, {
      personId: h.personId, scope: 'sample',
      targetKey: sampleTarget({ source: 'old-source', metric: 'weight', utcMs: T1 }),
    })

    const report = rebuild()

    expect(report.people[0]?.sourcesRemoved).toBe(1)
    expect(report.people[0]?.overridesRetargeted).toBe(1)
    expect(keyOf(id)).toBe(sampleTarget({ source: sourceIdOf(h.personId, scale), metric: 'weight', utcMs: T1 }))
  })
})
