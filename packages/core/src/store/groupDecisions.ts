import { eq } from 'drizzle-orm'
import { homeKeyOf, rowKeyOf } from '../api/sourceGroups.ts'
import type { GroupDecisions } from '../api/sourceGroups.ts'
import type { DbOrTx } from '../db/open.ts'
import { sourceGroupJoins, sourceGroupNames, sources, sourceUngrouped } from '../db/schema/index.ts'

const readGroupNames = (db: DbOrTx, personId: string): Map<string, string> =>
  new Map(db.select().from(sourceGroupNames)
    .where(eq(sourceGroupNames.personId, personId)).all().map((row) => [row.key, row.name]))

/**
 * What the device or app of each source is called, by source id. One read when nobody named one:
 * this is behind every page's source picker.
 */
export function readDeviceNames(
  db: DbOrTx, personId: string, rows: readonly { id: string, displayName: string, kind: 'device' | 'app' | 'manual' }[],
): Map<string, string> {
  const names = readGroupNames(db, personId)
  if (names.size === 0) return new Map()
  const decisions = readGroupDecisions(db, personId, names)
  const homes = new Set(rows.map((row) => homeKeyOf(row, decisions.takenOut)))
  return new Map(rows.flatMap((row) => {
    const key = rowKeyOf(row, decisions)
    // As in groupSources: with no source of its own left, a row is called what is still in it is.
    const name = names.get(key) ?? (homes.has(key) ? undefined : names.get(homeKeyOf(row, decisions.takenOut)))
    return name === undefined ? [] : [[row.id, name]]
  }))
}

/** What this person decided about their groups of sources. SourceGroupStore writes it. */
export function readGroupDecisions(db: DbOrTx, personId: string, names = readGroupNames(db, personId)): GroupDecisions {
  return {
    takenOut: new Set(db.select({ id: sourceUngrouped.sourceId }).from(sourceUngrouped)
      .where(eq(sourceUngrouped.personId, personId)).all().map((row) => row.id)),
    joins: new Map(db.select().from(sourceGroupJoins)
      .where(eq(sourceGroupJoins.personId, personId)).all().map((row) => [row.key, row.intoKey])),
    names,
  }
}

const sourcesOf = (db: DbOrTx, personId: string) =>
  db.select({ id: sources.id, displayName: sources.displayName, kind: sources.kind }).from(sources)
    .where(eq(sources.personId, personId)).all()

/** The key of the Sources page's row each source of this person is in, by source id. */
export function readSourceRowKeys(db: DbOrTx, personId: string): Map<string, string> {
  const decisions = readGroupDecisions(db, personId)
  return new Map(sourcesOf(db, personId).map((source) => [source.id, rowKeyOf(source, decisions)]))
}

/**
 * The sources that are in one row with this one, itself included: all of them, and those that are
 * there without a join. The membership alone, for a caller that needs no names (SourceGroupStore.list).
 */
export function rowMembersOf(db: DbOrTx, personId: string, sourceId: string): { all: string[], own: string[] } {
  const decisions = readGroupDecisions(db, personId)
  const rows = sourcesOf(db, personId)
  const self = rows.find((row) => row.id === sourceId)
  if (self === undefined) return { all: [], own: [] }
  const row = rowKeyOf(self, decisions), home = homeKeyOf(self, decisions.takenOut)
  return {
    all: rows.filter((one) => rowKeyOf(one, decisions) === row).map((one) => one.id),
    own: rows.filter((one) => homeKeyOf(one, decisions.takenOut) === home).map((one) => one.id),
  }
}
