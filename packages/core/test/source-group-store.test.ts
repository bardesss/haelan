import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { daily, deriveQueue, sourcePriority, sources } from '../src/db/schema/index.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { SourceAliasStore } from '../src/store/sourceAliases.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { SourcePriorityStore, loadPriority } from '../src/store/sourcePriority.ts'
import { SourceRegistry, sourceIdOf } from '../src/store/sources.ts'
import { SourceVisibilityStore } from '../src/store/sourceVisibility.ts'

// Made-up codes.
const phoneCode = (code: string) =>
  ({ platform: 'HEALTH_CONNECT', application: { packageName: `com.android.healthconnect.phone.${code}` } })
const device = (displayName: string) => ({ platform: 'HEALTH_CONNECT', device: { displayName } })

let test: TestDatabase
let registry: SourceRegistry
let groups: SourceGroupStore
let priority: SourcePriorityStore
let panel: SourceVisibilityStore
const id = (dataSource: unknown) => sourceIdOf('p1', dataSource)
const HC1 = phoneCode('0a1b2c'), HC2 = phoneCode('1b2c3d'), HC3 = phoneCode('2c3d4e')
const WATCH = device('Pixel Watch 4'), SCALE = device('Scale')
const arrive = (dataSource: unknown, nowMs = 100) => registry.resolve('p1', dataSource, nowMs)
const rank = (metric: string, ...list: unknown[]) =>
  priority.put({ personId: 'p1', metric, sourceIds: list.map(id), nowMs: 1 })
const show = (dataSource: unknown, visible: boolean) =>
  panel.put({ personId: 'p1', sourceId: id(dataSource), visible, nowMs: 1 })
const listOf = (metric: string) => priority.lists('p1').find((l) => l.metric === metric)?.sourceIds

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  seedPerson(test.db, 'p2')
  test.db.insert(sources).values({
    id: 'theirs', personId: 'p2', externalId: 'HEALTH_CONNECT:Pixel Watch 4', displayName: 'Pixel Watch 4', kind: 'device', createdAtMs: 1,
  }).run()
  registry = new SourceRegistry(test.db)
  groups = new SourceGroupStore(test.db)
  priority = new SourcePriorityStore(test.db, new DeriveQueue(test.db))
  panel = new SourceVisibilityStore(test.db)
  for (const known of [HC1, WATCH, HC2, SCALE]) arrive(known, 1)
})
afterEach(() => test.cleanup())

describe('the place of a source that is new', () => {
  it('is right after the last source of its group, in every stored list', () => {
    rank('*', HC1, WATCH, HC2, SCALE)
    rank('steps', WATCH, HC1)
    arrive(HC3)
    expect(listOf('*')).toEqual([HC1, WATCH, HC2, HC3, SCALE].map(id))
    expect(listOf('steps')).toEqual([WATCH, HC1, HC3].map(id))
    const ranks = test.db.select().from(sourcePriority).where(eq(sourcePriority.metric, '*')).all().map((r) => r.rank)
    expect(ranks.sort()).toEqual([0, 1, 2, 3, 4])
  })

  it('is none when no list holds its group, or none is stored', () => {
    arrive(HC3)
    expect(priority.lists('p1')).toEqual([])
    rank('*', WATCH, SCALE)
    arrive(phoneCode('3d4e5f'))
    expect(listOf('*')).toEqual([WATCH, SCALE].map(id))
  })

  it('marks no day dirty', () => {
    rank('*', HC1, WATCH, HC2, SCALE)
    const before = test.db.select().from(deriveQueue).all()
    arrive(HC3)
    expect(test.db.select().from(deriveQueue).all()).toEqual(before)
  })

  it('does not follow a source that was taken out', () => {
    rank('*', HC1, WATCH, HC2, SCALE)
    groups.takeOut({ personId: 'p1', sourceId: id(HC2), nowMs: 1 })
    arrive(HC3)
    expect(listOf('*')).toEqual([HC1, HC3, WATCH, HC2, SCALE].map(id))
  })

  it('leaves the lists of another person alone', () => {
    rank('*', WATCH)
    registry.resolve('p2', device('Google Pixel Watch 4'), 100)
    expect(priority.lists('p2')).toEqual([])
    expect(listOf('*')).toEqual([id(WATCH)])
  })

  it('is not given a second time to a source that already exists', () => {
    rank('*', HC1, WATCH)
    const before = priority.lists('p1')
    new SourceRegistry(test.db).resolve('p1', HC2, 100)
    expect(priority.lists('p1')).toEqual(before)
  })

  it('rolls back with the row it belongs to', () => {
    rank('*', HC1, WATCH)
    show(HC1, false)
    show(HC2, false)
    expect(() => test.db.transaction((tx) => {
      registry.resolve('p1', HC3, 100, tx)
      throw new Error('the window failed')
    })).toThrow('the window failed')
    expect(listOf('*')).toEqual([HC1, WATCH].map(id))
    expect(panel.list('p1').size).toBe(2)
  })
})

// The person ranked the app's copies through Health Connect, never the workouts it sends itself.
describe('the place of a connected app with the name of a known app', () => {
  const HEVY = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.hevy' } }
  const CONNECTED = { platform: 'CONNECTOR', application: { packageName: 'Hevy' } }
  const LATER_WATCH = device('Pixel Watch 5')
  /** The order of the Sources page, which has to be how the merge ranks the same sources. */
  const order = () => {
    const page = groups.order('p1')
    const { rank: rankOf } = loadPriority(test.db, 'p1')
    expect([...page].reverse().sort((a, b) => rankOf('workout_count', a) - rankOf('workout_count', b))).toEqual(page)
    return page
  }
  const rowOf = (dataSource: unknown) => groups.list('p1').find((row) => row.sourceIds.includes(id(dataSource)))!
  beforeEach(() => { arrive(HEVY, 1) })

  it('is in no stored list, so the watch in it leads', () => {
    rank('*', HEVY, WATCH)
    rank('exercise', WATCH, HEVY)
    arrive(CONNECTED)
    expect(listOf('*')).toEqual([HEVY, WATCH].map(id))
    expect(listOf('exercise')).toEqual([WATCH, HEVY].map(id))
    expect(order().slice(0, 2)).toEqual([HEVY, WATCH].map(id))
    expect(order().at(-1)).toBe(id(CONNECTED))
  })

  it.each([['before', [LATER_WATCH, CONNECTED]], ['after', [CONNECTED, LATER_WATCH]]])(
    'is below a watch that is not in the list either, which came %s it', (_when, arrivals) => {
      rank('*', HEVY, WATCH)
      for (const one of arrivals) arrive(one)
      expect(listOf('*')).toEqual([HEVY, WATCH].map(id))
      expect(order()).toContain(id(LATER_WATCH))
      expect(order().at(-1)).toBe(id(CONNECTED))
    })

  it('is in the row of that app all the same, which stands where the listed one does', () => {
    rank('*', HEVY, WATCH)
    arrive(CONNECTED)
    expect(rowOf(CONNECTED).sourceIds).toEqual([HEVY, CONNECTED].map(id))
    expect(groups.list('p1')[0]!.sourceIds).toContain(id(CONNECTED))
    expect(order().indexOf(id(CONNECTED))).toBeGreaterThan(order().indexOf(id(WATCH)))
  })

  it('is what the person makes it by saving an order', () => {
    rank('*', HEVY, WATCH)
    arrive(CONNECTED)
    rank('*', CONNECTED, HEVY, WATCH, HC1, HC2, SCALE)
    new SourceRegistry(test.db).resolve('p1', CONNECTED, 200)
    expect(order()).toEqual([CONNECTED, HEVY, WATCH, HC1, HC2, SCALE].map(id))
  })

  it('is hidden from the status panel when that app is', () => {
    show(HEVY, false)
    arrive(CONNECTED)
    expect(panel.list('p1').get(id(CONNECTED))).toBe(false)
  })
})

describe('the status panel choice of a source that is new', () => {
  const choiceFor = (dataSource: unknown = HC3) => {
    const sourceId = arrive(dataSource)
    return panel.list('p1').get(sourceId)
  }

  it('is that of its group when every source there has the same one', () => {
    show(HC1, false)
    show(HC2, false)
    expect(choiceFor()).toBe(false)
  })

  // The phone in use must not leave the panel because one of its old codes was hidden once.
  it('is none when only an older source of the group was hidden', () => {
    show(HC1, false)
    expect(choiceFor()).toBeUndefined()
  })

  it('is none when the group does not agree, or has no choice', () => {
    expect(choiceFor()).toBeUndefined()
    show(HC1, false)
    show(HC2, true)
    show(HC3, true)
    expect(choiceFor(phoneCode('3d4e5f'))).toBeUndefined()
  })

  it('is none for the first source of a device', () => {
    show(WATCH, false)
    expect(choiceFor(device('Pixel 11 Pro'))).toBeUndefined()
  })
})

describe('SourceGroupStore', () => {
  it('writes one panel choice to the whole group, and not to one taken out', () => {
    arrive(HC3)
    groups.takeOut({ personId: 'p1', sourceId: id(HC2), nowMs: 1 })
    groups.setPanel({ personId: 'p1', sourceId: id(HC3), visible: false, nowMs: 2, today: '2026-06-30' })
    expect(panel.list('p1')).toEqual(new Map([[id(HC1), false], [id(HC3), false]]))
    groups.setPanel({ personId: 'p1', sourceId: id(HC1), visible: null, nowMs: 3, today: '2026-06-30' })
    expect(panel.list('p1')).toEqual(new Map())
  })

  // The status panel still has a line per source, so a true on every one would bring back every code
  // the phone ever had.
  describe('shown again', () => {
    const TODAY = '2026-06-30'
    const reported = (dataSource: unknown, localDate: string) => test.db.insert(daily).values({
      personId: 'p1', localDate, metric: 'steps', source: id(dataSource), agg: 'sum', value: 1, derivationVersion: 1,
    } as typeof daily.$inferInsert).run()
    const set = (dataSource: unknown, visible: boolean) =>
      groups.setPanel({ personId: 'p1', sourceId: id(dataSource), visible, nowMs: 2, today: TODAY })

    it('goes back to the default when that shows the one in use', () => {
      reported(HC1, '2026-01-10')
      reported(HC2, '2026-06-29')
      set(HC1, false)
      expect(panel.list('p1')).toEqual(new Map([[id(HC1), false], [id(HC2), false]]))
      set(HC1, true)
      expect(panel.list('p1')).toEqual(new Map())
    })

    it('shows only the latest of a group that has gone quiet', () => {
      reported(HC1, '2026-01-10')
      reported(HC2, '2026-02-10')
      set(HC1, true)
      expect(panel.list('p1')).toEqual(new Map([[id(HC2), true]]))
    })

    it('keeps a source alone shown, also when it stops', () => {
      reported(SCALE, '2026-06-29')
      set(SCALE, true)
      expect(panel.list('p1')).toEqual(new Map([[id(SCALE), true]]))
    })

    it('is not taken over by a source that is new', () => {
      show(WATCH, true)
      const other = device('Google Pixel Watch 4')
      arrive(other)
      expect(panel.list('p1')).toEqual(new Map([[id(WATCH), true]]))
    })
  })

  it('writes the choice of one taken out to itself alone', () => {
    groups.takeOut({ personId: 'p1', sourceId: id(HC2), nowMs: 1 })
    groups.setPanel({ personId: 'p1', sourceId: id(HC2), visible: true, nowMs: 2, today: '2026-06-30' })
    expect(panel.list('p1')).toEqual(new Map([[id(HC2), true]]))
  })

  it('takes a source out and puts it back without touching order or choice, and its name stays with the group', () => {
    rank('*', HC1, WATCH, HC2, SCALE)
    show(HC2, false)
    const aliases = new SourceAliasStore(test.db)
    aliases.put({ personId: 'p1', sourceId: id(HC2), alias: 'Old phone', nowMs: 1 })
    const state = () => ({ order: listOf('*'), panel: panel.list('p1') })
    const nameOf = (dataSource: unknown) => aliases.listNamed('p1').find((s) => s.id === id(dataSource))?.alias
    const before = state()

    groups.takeOut({ personId: 'p1', sourceId: id(HC2), nowMs: 2 })
    groups.takeOut({ personId: 'p1', sourceId: id(HC2), nowMs: 3 })
    expect(groups.takenOut('p1')).toEqual(new Set([id(HC2)]))
    expect(groups.takenOut('p2')).toEqual(new Set())
    expect(state()).toEqual(before)
    expect([nameOf(HC1), nameOf(HC2)]).toEqual(['Old phone', null])

    groups.putBack({ personId: 'p1', sourceId: id(HC2) })
    groups.putBack({ personId: 'p1', sourceId: id(HC2) })
    expect(groups.takenOut('p1')).toEqual(new Set())
    expect(state()).toEqual(before)
    expect([nameOf(HC1), nameOf(HC2)]).toEqual(['Old phone', 'Old phone'])
  })

  it('refuses a source of somebody else', () => {
    expect(() => groups.takeOut({ personId: 'p1', sourceId: 'theirs', nowMs: 1 })).toThrow(/does not belong/)
    expect(() => groups.setPanel({ personId: 'p1', sourceId: 'theirs', visible: true, nowMs: 1, today: '2026-06-30' })).toThrow(/does not belong/)
    expect(panel.list('p2').size).toBe(0)
  })

  it('calls a row whose own last source is gone what is left in it, and lets that name go', () => {
    const [watch, scale] = [id(WATCH), id(SCALE)]
    groups.setName({ personId: 'p1', sourceId: scale, name: 'Bathroom', nowMs: 1 })
    groups.join({ personId: 'p1', sourceId: watch, joinedId: scale, nowMs: 2 })
    // As a rebuild leaves it: the join is the device's, and stays.
    test.db.delete(sourcePriority).run()
    test.db.delete(sources).where(eq(sources.id, watch)).run()
    const names = () => [
      groups.list('p1').find((row) => row.sourceIds.includes(scale))!.alias,
      new SourceAliasStore(test.db).listNamed('p1').find((source) => source.id === scale)!.name,
    ]
    expect(names()).toEqual(['Bathroom', 'Bathroom'])
    groups.clearName({ personId: 'p1', sourceId: scale })
    expect(names()).toEqual([null, 'Scale'])
  })
})
