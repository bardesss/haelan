import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { groupKeyOf, groupSources, homeKeyOf } from '../api/sourceGroups.ts'
import type { GroupDecisions, SourceGroup } from '../api/sourceGroups.ts'
import { shownByDefault } from '../api/statusPanel.ts'
import type { DbOrTx } from '../db/open.ts'
import {
  daily, people, sourceAliases, sourceGroupJoins, sourceGroupNames, sourcePanelVisibility, sourceUngrouped,
} from '../db/schema/index.ts'
import { DEFAULT_LIST, fallbackOrder } from '../derive/priority.ts'
import { ConfigError } from '../errors.ts'
import { localDateOf } from '../sync/localDate.ts'
import { DeriveQueue } from './deriveQueue.ts'
import { readGroupDecisions } from './groupDecisions.ts'
import { checkedName, namedSourcesOf } from './sourceAliases.ts'
import type { NamedSource } from './sourceAliases.ts'
import { SourcePriorityStore } from './sourcePriority.ts'
import { getSource } from './sources.ts'

/** A source's own name, without the one its device has. */
const ownAlias = (source: NamedSource): string | null => (source.deviceName === null ? source.alias : null)

/**
 * What a person decided about the groups of their sources: a source that is not one of its group, two
 * rows that are one, and what a row is called. Which sources are one group is worked out from their
 * names (api/sourceGroups.ts), so only the decisions are stored.
 *
 * None of them changes a figure of a source or of all of them together, so nothing here enqueues a
 * derive. The one exception is a join that has to move a source in the order (`join`).
 */
export class SourceGroupStore {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  decisions(personId: string): GroupDecisions {
    return readGroupDecisions(this.#db, personId)
  }

  takenOut(personId: string): ReadonlySet<string> {
    return this.decisions(personId).takenOut
  }

  /** Every source, highest first: the stored order, and after it the default one. */
  order(personId: string, named: readonly NamedSource[] = namedSourcesOf(this.#db, personId)): string[] {
    const stored = new SourcePriorityStore(this.#db, new DeriveQueue(this.#db)).lists(personId)
      .find((list) => list.metric === DEFAULT_LIST)?.sourceIds ?? []
    return [...stored, ...fallbackOrder(named).filter((id) => !stored.includes(id))]
  }

  /** The rows of the Sources page. `named` saves a read for a caller that has it. */
  list(personId: string, named: readonly NamedSource[] = namedSourcesOf(this.#db, personId)): SourceGroup[] {
    const zone = this.#db.select({ timezone: people.timezone }).from(people)
      .where(eq(people.id, personId)).get()?.timezone ?? 'UTC'
    return groupSources(
      named.map((source) => ({ ...source, alias: ownAlias(source), firstSeenDate: localDateOf(source.createdAtMs, zone) })),
      this.order(personId, named), this.decisions(personId),
    )
  }

  /**
   * Names the device or app this source is. The name is the row's and not a source's, so it stays
   * when a source is taken out or a phone gets a new code.
   *
   * From before that, a source can have a name of its own, and a row without one shows it. That one
   * is replaced; what other sources of the row are called is left alone.
   */
  setName(input: { personId: string, sourceId: string, name: string, nowMs: number }): void {
    const { personId, sourceId, nowMs } = input
    const name = checkedName(input.name)
    this.#assertOwned(personId, sourceId)
    const named = namedSourcesOf(this.#db, personId)
    const rows = this.list(personId, named)
    const row = rows.find((one) => one.sourceIds.includes(sourceId))!
    const carriers = named.filter((source) => ownAlias(source) === name).map((source) => source.id)
    // Not those of the rows joined into another: a name is never refused for a row nobody can see.
    if (rows.some((one) => one !== row && (one.alias === name || one.ownIds.some((id) => carriers.includes(id))))) {
      throw new ConfigError(`'${name}' is already the name of another source`, { code: 'source_name_taken' })
    }
    const replaced = this.decisions(personId).names.has(row.key) ? undefined : carrierOf(row, named)
    this.#db.transaction((tx) => {
      const inRow = carriers.filter((id) => row.sourceIds.includes(id))
      clearAliases(tx, personId, replaced === undefined ? inRow : [...inRow, replaced])
      writeName(tx, personId, row.key, name, nowMs)
    })
  }

  /** Takes away the name a row shows. Doing it to one without a name is not an error. */
  clearName(input: { personId: string, sourceId: string }): void {
    const { personId, sourceId } = input
    this.#assertOwned(personId, sourceId)
    const named = namedSourcesOf(this.#db, personId)
    const row = this.list(personId, named).find((one) => one.sourceIds.includes(sourceId))!
    const { names, takenOut } = this.decisions(personId)
    // The row's own, or of the one that stands in once a rebuild dropped its last source.
    const standsIn = homeKeyOf(named.find((source) => source.id === row.ownIds[0])!, takenOut)
    const key = [row.key, standsIn].find((one) => names.has(one))
    if (key !== undefined) {
      clearName(this.#db, personId, key)
      return
    }
    const carrier = carrierOf(row, named)
    if (carrier !== undefined) clearAliases(this.#db, personId, [carrier])
  }

  /**
   * Gives a source a row of its own. The name stays with the row it leaves. When it is the only
   * source of a row others were joined into, those stay together and it is the one that goes.
   */
  takeOut(input: { personId: string, sourceId: string, nowMs: number }): void {
    const { personId, sourceId, nowMs } = input
    this.#assertOwned(personId, sourceId)
    const named = namedSourcesOf(this.#db, personId)
    const decisions = this.decisions(personId)
    const homeOf = (id: string): string => homeKeyOf(named.find((source) => source.id === id)!, decisions.takenOut)
    const row = this.list(personId, named).find((one) => one.sourceIds.includes(sourceId))!
    const home = homeOf(sourceId)
    const alone = named.filter((source) => homeOf(source.id) === home).length === 1
    if (alone && decisions.joins.has(home)) {
      this.unjoin({ personId, sourceId })
      return
    }
    const carrier = decisions.names.has(row.key) ? undefined : carrierOf(row, named)
    const heir = alone ? row.joined[0]?.sourceIds[0] : undefined
    const stays = heir === undefined ? row.key : homeOf(heir)

    this.#db.transaction((tx) => {
      if (row.alias !== null && (heir !== undefined || carrier === sourceId)) {
        clearName(tx, personId, row.key)
        if (carrier !== undefined) clearAliases(tx, personId, [carrier])
        writeName(tx, personId, stays, row.alias, nowMs)
      }
      if (heir !== undefined) {
        dropJoins(tx, personId, [stays])
        moveJoins(tx, personId, row.key, stays)
        return
      }
      tx.insert(sourceUngrouped).values({ personId, sourceId, updatedAtMs: nowMs }).onConflictDoNothing().run()
    })
    this.giveUpTakenName(personId, sourceId)
  }

  /** Back into the group its name puts it in, with the rows that were joined into it since. */
  putBack(input: { personId: string, sourceId: string }): void {
    const { personId, sourceId } = input
    const source = getSource(this.#db, personId, sourceId)
    const decisions = this.decisions(personId)
    if (!source || !decisions.takenOut.has(sourceId)) return
    const alone = homeKeyOf(source, decisions.takenOut), home = homeKeyOf(source, new Set())
    const root = decisions.joins.get(home) ?? home
    this.#db.transaction((tx) => {
      ungroupedNoMore(tx, personId, [sourceId])
      // Its own group can be one of the rows joined into it. Then that is the row from now on.
      dropJoins(tx, personId, root === alone ? [alone, home] : [alone])
      moveJoins(tx, personId, alone, root === alone ? home : root)
    })
    this.giveUpTakenName(personId, sourceId)
  }

  /**
   * Makes the row `joinedId` is in part of the one `sourceId` is in, which keeps its name, its place
   * and its choice for the status panel. The order is written only when the other row stands higher,
   * for a row stands at its highest source. That can recompute days, as any move does.
   */
  join(input: { personId: string, sourceId: string, joinedId: string, nowMs: number }): void {
    const { personId, sourceId, joinedId, nowMs } = input
    this.#assertOwned(personId, sourceId)
    this.#assertOwned(personId, joinedId)
    const named = namedSourcesOf(this.#db, personId)
    const rows = this.list(personId, named)
    const row = rows.find((one) => one.sourceIds.includes(sourceId))!
    const other = rows.find((one) => one.sourceIds.includes(joinedId))!
    if (row === other) throw new ConfigError('these sources are already one row')
    const { takenOut } = this.decisions(personId)
    const order = this.order(personId, named)
    // A source that was taken out of this very row is put back: there is nothing to join.
    const strays = named.filter((source) => takenOut.has(source.id)
      && homeKeyOf(source, takenOut) === other.key && groupKeyOf(source) === row.key).map((source) => source.id)

    this.#db.transaction((tx) => {
      if (order.indexOf(other.sourceIds[0]!) < order.indexOf(row.sourceIds[0]!)) {
        const next = order.filter((id) => !other.sourceIds.includes(id))
        next.splice(next.indexOf(row.sourceIds.at(-1)!) + 1, 0, ...other.sourceIds)
        new SourcePriorityStore(tx, new DeriveQueue(tx)).put({ personId, metric: DEFAULT_LIST, sourceIds: next, nowMs })
      }
      moveJoins(tx, personId, other.key, row.key)
      if (strays.length > 0) ungroupedNoMore(tx, personId, strays)
      else tx.insert(sourceGroupJoins).values({ personId, key: other.key, intoKey: row.key, updatedAtMs: nowMs }).run()
    })
  }

  /** Undoes the join that brought this source where it is, for every source that came with it. */
  unjoin(input: { personId: string, sourceId: string }): void {
    const source = getSource(this.#db, input.personId, input.sourceId)
    if (!source) return
    dropJoins(this.#db, input.personId, [homeKeyOf(source, this.takenOut(input.personId))])
    this.giveUpTakenName(input.personId, input.sourceId)
  }

  /**
   * The row this source came to can have a name from before, which another row was given while nobody
   * saw it (`setName` compares with the rows on the page). The other row keeps it. A rebuild that
   * drops the row others were joined into calls it too.
   */
  giveUpTakenName(personId: string, sourceId: string): void {
    for (;;) {
      const rows = this.list(personId)
      const row = rows.find((one) => one.sourceIds.includes(sourceId))
      if (!row || row.alias === null || !rows.some((one) => one !== row && one.alias === row.alias)) return
      // More than once: under the name of the row there can be an older one, of one of its sources.
      this.clearName({ personId, sourceId })
    }
  }

  /**
   * One status panel choice for the row this source is in; null forgets every one it had. Written to
   * the sources that are there without a join, whose choice is the row's.
   *
   * Hiding is written to each source. Showing is not: a row the panel shows by itself goes back to
   * that, and of one that has gone quiet only the source that reported last is shown.
   */
  setPanel(input: { personId: string, sourceId: string, visible: boolean | null, nowMs: number, today: string }): void {
    const { personId, sourceId, visible, nowMs, today } = input
    this.#assertOwned(personId, sourceId)
    const members = this.list(personId).find((one) => one.sourceIds.includes(sourceId))!.ownIds
    this.#db.transaction((tx) => {
      tx.delete(sourcePanelVisibility).where(and(
        eq(sourcePanelVisibility.personId, personId),
        inArray(sourcePanelVisibility.sourceId, members),
      )).run()
      if (visible === null) return
      let chosen = members
      if (visible && members.length > 1) {
        const date = sql<string>`max(${daily.localDate})`
        const latest = tx.select({ id: daily.source, date }).from(daily)
          .where(and(eq(daily.personId, personId), inArray(daily.source, members)))
          .groupBy(daily.source).orderBy(desc(date)).limit(1).get()
        if (latest !== undefined && shownByDefault(latest.date, today)) return
        chosen = [latest?.id ?? members[0]!]
      }
      tx.insert(sourcePanelVisibility)
        .values(chosen.map((id) => ({ personId, sourceId: id, visible, updatedAtMs: nowMs }))).run()
    })
  }

  #assertOwned(personId: string, sourceId: string): void {
    if (!getSource(this.#db, personId, sourceId)) {
      throw new ConfigError(`source ${sourceId} does not belong to this person`)
    }
  }
}

/** The source whose own name a row without one shows. */
function carrierOf(row: SourceGroup, named: readonly NamedSource[]): string | undefined {
  return row.ownIds.find((id) => named.some((source) => source.id === id && ownAlias(source) !== null))
}

function writeName(db: DbOrTx, personId: string, key: string, name: string, nowMs: number): void {
  db.insert(sourceGroupNames).values({ personId, key, name, updatedAtMs: nowMs })
    .onConflictDoUpdate({ target: [sourceGroupNames.personId, sourceGroupNames.key], set: { name, updatedAtMs: nowMs } }).run()
}

function clearName(db: DbOrTx, personId: string, key: string): void {
  db.delete(sourceGroupNames).where(and(eq(sourceGroupNames.personId, personId), eq(sourceGroupNames.key, key))).run()
}

function clearAliases(db: DbOrTx, personId: string, sourceIds: string[]): void {
  db.delete(sourceAliases).where(and(eq(sourceAliases.personId, personId), inArray(sourceAliases.sourceId, sourceIds))).run()
}

function ungroupedNoMore(db: DbOrTx, personId: string, sourceIds: string[]): void {
  db.delete(sourceUngrouped).where(and(eq(sourceUngrouped.personId, personId), inArray(sourceUngrouped.sourceId, sourceIds))).run()
}

function dropJoins(db: DbOrTx, personId: string, keys: string[]): void {
  db.delete(sourceGroupJoins).where(and(eq(sourceGroupJoins.personId, personId), inArray(sourceGroupJoins.key, keys))).run()
}

function moveJoins(db: DbOrTx, personId: string, from: string, to: string): void {
  db.update(sourceGroupJoins).set({ intoKey: to })
    .where(and(eq(sourceGroupJoins.personId, personId), eq(sourceGroupJoins.intoKey, from))).run()
}
