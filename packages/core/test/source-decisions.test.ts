import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'
import { sources } from '../src/db/schema/index.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { namedSourcesOf, SourceAliasStore } from '../src/store/sourceAliases.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { SourceRegistry, sourceIdOf } from '../src/store/sources.ts'
import { SourceVisibilityStore } from '../src/store/sourceVisibility.ts'

// What a person decides about a device: its name, and which rows are one. Made-up names.
const device = (displayName: string) => ({ platform: 'HEALTH_CONNECT', device: { displayName } })
const WATCH = device('Pixel Watch 4'), COPY = device('Google Pixel Watch 4'), LATER = device('Pixel Watch 4 (45mm)')
const CLOCK = device('Clock'), SCALE = device('Scale')
const id = (dataSource: unknown) => sourceIdOf('p1', dataSource)

let test: TestDatabase
let registry: SourceRegistry
let groups: SourceGroupStore
let aliases: SourceAliasStore
let priority: SourcePriorityStore
const arrive = (...all: unknown[]) => { for (const one of all) registry.resolve('p1', one, 1) }
const name = (dataSource: unknown, to: string) => groups.setName({ personId: 'p1', sourceId: id(dataSource), name: to, nowMs: 1 })
const oldName = (dataSource: unknown, alias: string) => aliases.put({ personId: 'p1', sourceId: id(dataSource), alias, nowMs: 1 })
const takeOut = (dataSource: unknown) => groups.takeOut({ personId: 'p1', sourceId: id(dataSource), nowMs: 1 })
const putBack = (dataSource: unknown) => groups.putBack({ personId: 'p1', sourceId: id(dataSource) })
const join = (from: unknown, into: unknown) =>
  groups.join({ personId: 'p1', sourceId: id(into), joinedId: id(from), nowMs: 1 })
const undo = (dataSource: unknown) => groups.unjoin({ personId: 'p1', sourceId: id(dataSource) })
const rank = (...list: unknown[]) => priority.put({ personId: 'p1', metric: '*', sourceIds: list.map(id), nowMs: 1 })
const order = () => priority.lists('p1').find((l) => l.metric === '*')?.sourceIds
/** Every row as the page shows it: its name, then its sources. */
const rows = () => groups.list('p1').map((g) => [g.name, ...g.sourceIds])
const row = (dataSource: unknown) => groups.list('p1').find((g) => g.sourceIds.includes(id(dataSource)))!

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'p1')
  seedPerson(test.db, 'p2')
  test.db.insert(sources).values({
    id: 'theirs', personId: 'p2', externalId: 'HEALTH_CONNECT:Clock', displayName: 'Clock', kind: 'device', createdAtMs: 1,
  }).run()
  registry = new SourceRegistry(test.db)
  groups = new SourceGroupStore(test.db)
  aliases = new SourceAliasStore(test.db)
  priority = new SourcePriorityStore(test.db, new DeriveQueue(test.db))
  arrive(WATCH, COPY, CLOCK, SCALE)
  rank(WATCH, COPY, CLOCK, SCALE)
})
afterEach(() => test.cleanup())

describe('the name of a device', () => {
  it('stays when a source is taken out, whichever it is', () => {
    name(WATCH, 'My watch')
    takeOut(WATCH)
    expect(rows()).toEqual([['Pixel Watch 4', id(WATCH)], ['My watch', id(COPY)], ['Clock', id(CLOCK)], ['Scale', id(SCALE)]])
  })

  it('also stays when it was given before a name was the device\'s own', () => {
    oldName(WATCH, 'My watch')
    expect(row(COPY).name).toBe('My watch')
    takeOut(WATCH)
    expect(row(COPY).name).toBe('My watch')
    expect(row(WATCH).name).toBe('Pixel Watch 4')
  })

  it('is that of a source that comes later', () => {
    name(WATCH, 'My watch')
    arrive(LATER)
    expect(row(LATER).name).toBe('My watch')
    expect(namedSourcesOf(test.db, 'p1').find((s) => s.id === id(LATER))).toMatchObject({ name: 'My watch', alias: 'My watch', deviceName: 'My watch' })
  })

  it('takes the place of an older name, which does not come back', () => {
    oldName(COPY, 'Old name')
    name(WATCH, 'New name')
    expect(row(WATCH)).toMatchObject({ name: 'New name', alias: 'New name' })
    groups.clearName({ personId: 'p1', sourceId: id(WATCH) })
    expect(row(WATCH)).toMatchObject({ name: 'Pixel Watch 4', alias: null })
  })

  it('leaves the name another source of the device has of its own', () => {
    oldName(WATCH, 'First')
    oldName(COPY, 'Second')
    name(WATCH, 'Third')
    expect(namedSourcesOf(test.db, 'p1').find((s) => s.id === id(COPY))).toMatchObject({ name: 'Second', deviceName: null })
    expect(row(WATCH).name).toBe('Third')
  })

  it('is not refused for a source of the same device', () => {
    oldName(WATCH, 'My watch')
    oldName(COPY, 'My watch 2')
    name(WATCH, 'My watch 2')
    expect(row(WATCH).name).toBe('My watch 2')
  })

  it('is refused when another device has it, by itself or through one of its sources', () => {
    name(CLOCK, 'Mine')
    expect(() => name(WATCH, 'Mine')).toThrow(/already the name of another/)
    expect(() => name(WATCH, 'Mine')).toThrow(expect.objectContaining({ code: 'source_name_taken' }))
    oldName(SCALE, 'Weighing')
    expect(() => name(WATCH, 'Weighing')).toThrow(/already the name of another/)
    expect(row(WATCH).alias).toBeNull()
  })

  it('is trimmed, and refused when empty or too long', () => {
    name(WATCH, '  My watch ')
    expect(row(WATCH).name).toBe('My watch')
    expect(() => name(WATCH, '  ')).toThrow(/empty/)
    expect(() => name(WATCH, 'x'.repeat(65))).toThrow(/64/)
  })
})

describe('a name that a hidden row has too', () => {
  it('can be given, and is not that of the row that comes loose', () => {
    name(CLOCK, 'Mine')
    join(CLOCK, SCALE)
    name(SCALE, 'Mine')
    undo(CLOCK)
    expect([row(SCALE).name, row(CLOCK).name]).toEqual(['Mine', 'Clock'])
    // For good: it does not come back when the other row is called something else.
    name(SCALE, 'Yours')
    expect(row(CLOCK).name).toBe('Clock')
  })

  it('can be given when the hidden one is from before a name was the device\'s', () => {
    oldName(CLOCK, 'Mine')
    join(CLOCK, SCALE)
    name(WATCH, 'Mine')
    expect(row(WATCH).name).toBe('Mine')
    undo(CLOCK)
    expect([row(WATCH).name, row(CLOCK).name, row(SCALE).name]).toEqual(['Mine', 'Clock', 'Scale'])
  })

  it('comes back with the row as long as no other row shows it', () => {
    name(CLOCK, 'Mine')
    join(CLOCK, SCALE)
    name(SCALE, 'Mine')
    name(SCALE, 'Yours')
    undo(CLOCK)
    expect([row(SCALE).name, row(CLOCK).name]).toEqual(['Yours', 'Mine'])
  })

  it('is not that of a source either that is taken out a second time', () => {
    takeOut(COPY)
    name(COPY, 'Mine')
    putBack(COPY)
    name(CLOCK, 'Mine')
    takeOut(COPY)
    expect(row(CLOCK).name).toBe('Mine')
    expect(row(COPY)).toMatchObject({ alias: null, sourceIds: [id(COPY)] })
  })

  it('nor that of a device that a source is put back into after all were taken out', () => {
    name(WATCH, 'Mine')
    takeOut(WATCH)
    takeOut(COPY)
    name(CLOCK, 'Mine')
    putBack(WATCH)
    expect([row(CLOCK).name, row(WATCH).name]).toEqual(['Mine', 'Pixel Watch 4'])
  })
})

describe('joining two rows', () => {
  it('keeps the name and the place of the row it is done in, and undoing it brings the other back', () => {
    name(CLOCK, 'My clock')
    const before = rows()
    join(CLOCK, WATCH)
    expect(rows()).toEqual([['Pixel Watch 4', id(WATCH), id(COPY), id(CLOCK)], ['Scale', id(SCALE)]])
    undo(CLOCK)
    expect(rows()).toEqual(before)
  })

  it('writes an order only when the other row stood higher', () => {
    const before = order()
    join(SCALE, WATCH)
    expect(order()).toEqual(before)
    undo(SCALE)
    join(WATCH, CLOCK)
    expect(order()).toEqual([CLOCK, WATCH, COPY, SCALE].map(id))
    expect(row(WATCH)).toMatchObject({ name: 'Clock', ownIds: [id(CLOCK)] })
  })

  it('takes a third row with it, and lets go of one alone', () => {
    join(SCALE, CLOCK)
    join(CLOCK, WATCH)
    expect(rows()).toHaveLength(1)
    undo(CLOCK)
    expect(rows().map((r) => r[0])).toEqual(['Pixel Watch 4', 'Clock'])
    expect(row(WATCH).sourceIds).toContain(id(SCALE))
  })

  it('puts a source that was taken out back when it is joined to its own device', () => {
    takeOut(COPY)
    join(COPY, WATCH)
    expect(groups.decisions('p1')).toMatchObject({ takenOut: new Set(), joins: new Map() })
    expect(rows()[0]).toEqual(['Pixel Watch 4', id(WATCH), id(COPY)])
  })

  it('goes on without the only source of the row it was joined into, name and all', () => {
    name(CLOCK, 'Mine')
    join(SCALE, CLOCK)
    takeOut(CLOCK)
    expect(row(SCALE)).toMatchObject({ name: 'Mine', sourceIds: [id(SCALE)] })
    expect(row(CLOCK)).toMatchObject({ name: 'Clock', sourceIds: [id(CLOCK)], returnsTo: null })
  })

  it('follows a source that is put back', () => {
    takeOut(COPY)
    join(SCALE, COPY)
    putBack(COPY)
    expect(rows()).toEqual([['Pixel Watch 4', id(WATCH), id(COPY), id(SCALE)], ['Clock', id(CLOCK)]])
  })

  it('gives a new source the place of the row it belongs to', () => {
    join(CLOCK, WATCH)
    arrive(LATER)
    expect(order()).toEqual([WATCH, COPY, CLOCK, LATER, SCALE].map(id))
    expect(row(LATER).sourceIds).toHaveLength(4)
  })

  it('leaves the status panel to the row it is done in', () => {
    const panel = new SourceVisibilityStore(test.db)
    panel.put({ personId: 'p1', sourceId: id(CLOCK), visible: false, nowMs: 1 })
    join(CLOCK, WATCH)
    groups.setPanel({ personId: 'p1', sourceId: id(CLOCK), visible: false, nowMs: 2, today: '2026-06-30' })
    groups.setPanel({ personId: 'p1', sourceId: id(CLOCK), visible: null, nowMs: 3, today: '2026-06-30' })
    expect(panel.list('p1')).toEqual(new Map([[id(CLOCK), false]]))
  })

  it('refuses a row with itself, and a source of somebody else', () => {
    expect(() => join(COPY, WATCH)).toThrow(/already/)
    expect(() => groups.join({ personId: 'p1', sourceId: id(WATCH), joinedId: 'theirs', nowMs: 1 })).toThrow(/does not belong/)
    expect(() => groups.setName({ personId: 'p1', sourceId: 'theirs', name: 'x', nowMs: 1 })).toThrow(/does not belong/)
  })
})
