import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { runRebuild } from '../src/rebuild/runRebuild.ts'
import {
  companionDeletions, companionRecordSamples, daily, overrides, sourceAliases, sourcePanelVisibility, sourcePriority, sources,
} from '../src/db/schema/index.ts'
import { sampleTarget } from '../src/derive/targetKey.ts'
import { sourceIdOf } from '../src/store/sources.ts'
import { COMPANION_SOURCE } from '../src/store/rawArchive.ts'
import { CompanionRecords } from '../src/store/companionRecords.ts'
import { samplePoint } from '../src/testing/payloads.ts'
import { readSamples, seedOverride, seedRebuildable, seedSample } from '../src/testing/fixtures.ts'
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
      .toEqual(['its source no longer has a reading at that instant'])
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
