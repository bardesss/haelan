import { and, asc, eq, ne } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { people, sourceAliases, sources } from '../db/schema/index.ts'
import { isConnectorSource } from '../api/connectorWorkout.ts'
import { ConfigError } from '../errors.ts'
import { localDateOf } from '../sync/localDate.ts'
import { defaultNamesOf, englishDefaultName, namesApart } from '../api/sourceNames.ts'
import type { DefaultName } from '../api/sourceNames.ts'
import { readDeviceNames } from './groupDecisions.ts'
import { getSource } from './sources.ts'

/**
 * Past this a name stops being a name and starts deciding the source picker's layout. Exported
 * because the route refuses on the same number and the tests pin it.
 */
export const MAX_ALIAS_LENGTH = 64

export interface NamedSource {
  id: string
  externalId: string
  displayName: string
  /** What this person called it, or the device or app it is (SourceGroupStore.setName). Null if they never did. */
  alias: string | null
  /** Set when `alias` is the name of the whole device, and not one this source has by itself. */
  deviceName: string | null
  /**
   * What every surface shows. Resolved here so no client reimplements the chain. With no
   * alias, a known app or a source that shares its name with another has its English default here
   * (sourceNames.ts), which is what an MCP tool, an export and any client without a reader's
   * language print.
   */
  name: string
  kind: 'device' | 'app' | 'manual'
  /** Whether it is a connected app, so that `fallbackOrder` orders these as the merge does. */
  connector: boolean
  createdAtMs: number
  /**
   * The default name this source has as a known app or as one of several sources with one name, so
   * the web can say it in the reader's language. Null for any other source, where `name` is the
   * whole answer. Still set beside an alias, for Settings' placeholder (see DefaultName); every
   * reader checks `alias` first, the order nameFor itself follows.
   */
  defaultName: DefaultName | null
}

/** A name as it is stored, or the refusal of one that is empty or too long. */
export function checkedName(typed: string): string {
  const name = typed.trim()
  if (name === '') throw new ConfigError('alias must not be empty; remove it instead')
  if (name.length > MAX_ALIAS_LENGTH) {
    throw new ConfigError(`alias must be ${MAX_ALIAS_LENGTH} characters or fewer, got ${name.length}`)
  }
  return name
}

/**
 * Alias, then the readable default (a known app, or a name two sources share), then the provider's
 * own name, then the id.
 *
 * The last step is not dead code: `display_name` is not null, but nothing stops a provider from
 * sending an empty one, and an option rendering as blank is worse than one rendering as a hex id.
 * One function rather than a chain repeated per surface, because the web picker, M4's MCP server
 * and M4's CLI would otherwise each carry their own copy and drift apart on what a source is
 * called.
 */
export function nameFor(input: {
  id: string, displayName: string, alias: string | null, defaultName?: DefaultName | null,
}): string {
  if (input.alias !== null) return input.alias
  if (input.defaultName) return englishDefaultName(input.defaultName)
  return input.displayName === '' ? input.id : input.displayName
}

/**
 * Every source one person has, named, oldest first. The one read behind every surface that names a
 * source - listNamed, PersonQuery.describe (and through it the MCP tools), the all-time records -
 * because a default name depends on the person's other sources (two Health Connect rows are told
 * apart by date, one is not) and so cannot be resolved one row at a time without each caller
 * re-reading the list and, sooner or later, disagreeing about it.
 *
 * The first-seen date is read in the person's own zone, the same way every other local date in
 * this codebase is: "since 4 Sep" means the day the person would have called it.
 *
 * `timezone` is for a caller that has already read the person (describe, the routes that compute
 * the person's today): this read sits behind every page's source picker, so it should not repeat a
 * lookup its caller just made. Without it, the zone is read here - and only when some name needs a
 * first-seen date.
 */
export function namedSourcesOf(db: DbOrTx, personId: string, timezone?: string): NamedSource[] {
  const rows = db.select({
    id: sources.id,
    externalId: sources.externalId,
    displayName: sources.displayName,
    kind: sources.kind,
    createdAtMs: sources.createdAtMs,
    alias: sourceAliases.alias,
  }).from(sources)
    .leftJoin(sourceAliases, and(
      eq(sourceAliases.personId, sources.personId),
      eq(sourceAliases.sourceId, sources.id),
    ))
    .where(eq(sources.personId, personId))
    // Stable and meaningful: oldest source first, and the id breaks a tie so two sources first
    // seen in the same payload do not swap places between two reads of the same list.
    .orderBy(asc(sources.createdAtMs), asc(sources.id))
    .all()
  if (rows.length === 0) return []
  const deviceNames = readDeviceNames(db, personId, rows)

  // Most names carry no date, so the zone is read the first time one does. UTC for a person row
  // that is somehow missing: the sources exist, so their names must still resolve, and a date one
  // day off in the rare disambiguation suffix is the whole cost.
  let zone = timezone
  const zoneOf = (): string => (zone ??= db.select({ timezone: people.timezone }).from(people)
    .where(eq(people.id, personId)).get()?.timezone ?? 'UTC')
  const defaults = defaultNamesOf(rows.map((row) => ({
    id: row.id, displayName: row.displayName, kind: row.kind, alias: row.alias,
    get firstSeenDate() { return localDateOf(row.createdAtMs, zoneOf()) },
  })))

  return rows.map((row) => {
    const defaultName = defaults.get(row.id) ?? null
    const deviceName = row.alias === null ? deviceNames.get(row.id) ?? null : null
    const alias = row.alias ?? deviceName
    return {
      id: row.id,
      externalId: row.externalId,
      displayName: row.displayName,
      alias,
      deviceName,
      name: nameFor({ id: row.id, displayName: row.displayName, alias, defaultName }),
      kind: row.kind,
      connector: isConnectorSource(row.externalId),
      createdAtMs: row.createdAtMs,
      defaultName,
    }
  })
}

/** What to call sources that are listed one by one, by id: two of one device do not read the same. */
export function listedNamesOf(named: readonly NamedSource[]): Map<string, string> {
  return namesApart(named.map((source) => ({
    id: source.id,
    name: source.name,
    own: source.alias === null ? null
      : { name: nameFor({ ...source, alias: null }), isKnownApp: (source.defaultName?.key ?? null) !== null },
  })))
}

/**
 * The names a person gave their sources, one by one. The Sources page names a whole device now
 * (SourceGroupStore.setName), so these are the names from before that, and what they are read by.
 *
 * No DeriveQueue, unlike SourcePriorityStore: a ranking changes which source wins a merge and so
 * marks every day dirty, where a name changes nothing anyone derived. This store never enqueues.
 */
export class SourceAliasStore {
  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  /**
   * Every source this person has, each with the name to show for it. Creation order. `timezone`
   * saves the people read for a caller that already has the person (see namedSourcesOf).
   */
  listNamed(personId: string, timezone?: string): NamedSource[] {
    return namedSourcesOf(this.#db, personId, timezone)
  }

  put(input: { personId: string, sourceId: string, alias: string, nowMs: number }): void {
    const alias = checkedName(input.alias)

    // The same rule SourcePriorityStore's #assertOwned enforces and for the same reason: the
    // foreign key is on sources.id alone, so the database would happily file another household
    // member's source under this person. The route checks this first to answer not_found; this is
    // the backstop, and it is what makes the store safe to call from anywhere.
    if (!getSource(this.#db, input.personId, input.sourceId)) {
      throw new ConfigError(`source ${input.sourceId} does not belong to this person`)
    }

    // Checked rather than left to the unique index: a raw constraint failure reaches the route as
    // an unrecognised error and is answered 500, where this is a 400 whose message says what is
    // wrong. The index stays as the backstop.
    const taken = this.#db.select({ sourceId: sourceAliases.sourceId }).from(sourceAliases)
      .where(and(
        eq(sourceAliases.personId, input.personId),
        eq(sourceAliases.alias, alias),
        ne(sourceAliases.sourceId, input.sourceId),
      )).get()
    if (taken) throw new ConfigError(`'${alias}' is already the name of another source`, { code: 'source_name_taken' })

    this.#db.insert(sourceAliases)
      .values({ personId: input.personId, sourceId: input.sourceId, alias, updatedAtMs: input.nowMs })
      .onConflictDoUpdate({
        target: [sourceAliases.personId, sourceAliases.sourceId],
        set: { alias, updatedAtMs: input.nowMs },
      })
      .run()
  }

  /** Removing a name nobody set is not an error: the caller's intent is already true. */
  clear(input: { personId: string, sourceId: string }): void {
    this.#db.delete(sourceAliases).where(and(
      eq(sourceAliases.personId, input.personId),
      eq(sourceAliases.sourceId, input.sourceId),
    )).run()
  }
}
