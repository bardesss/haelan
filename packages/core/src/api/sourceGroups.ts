import { defaultNamesOf, englishDefaultName, isFitbitApp, isHealthConnectPhone, knownAppOf } from './sourceNames.ts'
import type { DefaultName } from './sourceNames.ts'

/**
 * Which stored sources are one device or app.
 *
 * One watch arrives under several names and Health Connect's code for a phone changes over time, so
 * one household had 43 sources for about a dozen things. Nothing is merged: sources, ids and figures
 * stay as they are, and this only says which of them the Sources page shows, names and ranks as one.
 *
 * Pure and free of the database, so the server and the public demo share the one rule. That seven
 * names are one watch is a guess from the names alone; the remedy for a wrong one is taking the
 * source out, and for two rows that are one device joining them (store/sourceGroups.ts).
 */

type Kind = 'device' | 'app' | 'manual'

/** `name (package)`, the display name describe() gives an origin-scoped payload. The first two parts
 * of a package start with a letter, which "(45.5mm)" does not; a later one may be a code like 0a1b2c. */
const WITH_PACKAGE = /^(.+) \(([a-z]\w*\.[a-z]\w*(?:\.\w+)*)\)$/i
const PACKAGE = /^[a-z]\w*\.[a-z]\w*(?:\.\w+)*$/i

interface Identity {
  key: string
  kind: Kind
  /** The device's own name, or the app's package. What a group of one or more is called after. */
  subject: string
}

const plainDevice = (name: string): string =>
  name.replace(/^google\s+/i, '').replace(/\s*\(\d+(?:\.\d+)?\s?mm\)$/i, '').trim()

/** One subject for every package an app has written under. */
function appSubject(packageName: string): string {
  return isFitbitApp(packageName) ? 'Fitbit' : packageName
}

function identityOf(source: { displayName: string, kind: Kind }): Identity {
  const { displayName, kind } = source
  const byHand = kind === 'manual' ? 'manual:' : ''
  const app = (packageName: string): Identity => {
    const known = knownAppOf({ kind: 'app', displayName: packageName })
    const subject = appSubject(packageName)
    return { key: `${byHand}app:${known?.key ?? subject.toLowerCase()}`, kind: kind === 'manual' ? 'manual' : 'app', subject }
  }
  const device = (name: string): Identity => ({
    key: `${byHand}device:${(plainDevice(name) || name).toLowerCase()}`, kind: kind === 'manual' ? 'manual' : 'device', subject: name,
  })
  if (kind === 'app') return app(displayName)

  const [, name, packageName] = WITH_PACKAGE.exec(displayName) ?? []
  if (name !== undefined && packageName !== undefined) {
    // Written by the phone or watch itself it is that device. Two other apps on one phone were kept
    // apart on purpose, so they can be ranked apart (describe() in store/sources.ts).
    return isHealthConnectPhone(packageName) || isFitbitApp(packageName) ? device(name) : app(packageName)
  }
  // A typed-in reading carries its device or its app under the same kind; only the name tells which.
  if (kind === 'manual' && (PACKAGE.test(displayName) || isFitbitApp(displayName))) return app(displayName)
  return device(displayName)
}

/**
 * Opaque: equal for two sources that are one device or app, and nothing to read out of.
 *
 * Stored with the names and the joins a person made, so a rule that gives a device another key also
 * has to move those.
 */
export function groupKeyOf(source: { displayName: string, kind: Kind }): string {
  return identityOf(source).key
}

/** The key of a source on a row of its own. */
export const aloneKey = (id: string): string => `source:${id}`

// What to call sources that are listed one by one, for the web, which reads this file and not that one.
export { namesApart } from './sourceNames.ts'

const DEVICE = 'device:'

/**
 * The `source` of a request for a whole device or app, named by any of its sources. A figure then
 * comes per day from the highest one that has it. A bare source id still asks for that source alone.
 */
export const deviceSource = (sourceId: string): string => `${DEVICE}${sourceId}`

/** The source that names the device in `source`, or null when it asks for no device. */
export const deviceSourceId = (source: string): string | null => (source.startsWith(DEVICE) ? source.slice(DEVICE.length) : null)

/** What a person decided about their groups, as stored. Joins go from one group key to another that is not itself joined. */
export interface GroupDecisions {
  takenOut: ReadonlySet<string>
  joins: ReadonlyMap<string, string>
  names: ReadonlyMap<string, string>
}

export const NO_DECISIONS: GroupDecisions = { takenOut: new Set(), joins: new Map(), names: new Map() }

/** The group a source is in before any join. */
export function homeKeyOf(source: { id: string, displayName: string, kind: Kind }, takenOut: ReadonlySet<string>): string {
  // A source without a name says nothing about what it is, so it is like no other.
  return takenOut.has(source.id) || source.displayName === '' ? aloneKey(source.id) : groupKeyOf(source)
}

/** The group a source is shown in. */
export function rowKeyOf(source: { id: string, displayName: string, kind: Kind }, decisions: GroupDecisions): string {
  const home = homeKeyOf(source, decisions.takenOut)
  return decisions.joins.get(home) ?? home
}

export interface GroupableSource {
  id: string
  displayName: string
  kind: Kind
  alias: string | null
  /** The person's local date the source was first seen. */
  firstSeenDate: string
}

/** The same three fields a source carries, so the web says both with one function (sourceLabel). */
export interface GroupName {
  name: string
  alias: string | null
  defaultName: DefaultName | null
}

export interface SourceGroup extends GroupName {
  key: string
  /** Highest first. */
  sourceIds: string[]
  /** Those of them that are not here because of a join: the row's own. */
  ownIds: string[]
  /** The rows joined into this one by hand, highest first, each as it is by itself. */
  joined: (GroupName & { sourceIds: string[] })[]
  /** Set for a source that was taken out while its group still has another one. */
  returnsTo: GroupName | null
}

interface Part { members: GroupableSource[], standIn: GroupableSource }

/**
 * One person's sources in groups, each at the place of its highest source.
 *
 * A group is called by the name given to it, else by the name given to its highest source that has
 * one. Without either it is named by the rules a source is (defaultNamesOf), over one stand-in per
 * group: that is what tells the typed-in readings of a phone from its measured ones, and two devices
 * of one name by when they were first seen. One that another was joined into keeps its own name.
 */
export function groupSources(
  sources: readonly GroupableSource[], order: readonly string[], decisions: GroupDecisions,
): SourceGroup[] {
  const place = new Map(order.map((id, at) => [id, at]))
  const placeOf = (source: GroupableSource): number => place.get(source.id) ?? order.length
  // Stable, so sources the order does not name keep the order they came in.
  const sorted = [...sources].sort((a, b) => placeOf(a) - placeOf(b))

  const byHome = new Map<string, GroupableSource[]>()
  for (const source of sorted) {
    const home = homeKeyOf(source, decisions.takenOut)
    byHome.set(home, [...byHome.get(home) ?? [], source])
  }
  const parts = new Map([...byHome].map(([home, members]): [string, Part] =>
    [home, { members, standIn: standInFor(members, decisions.takenOut.has(members[0]!.id)) }]))
  const defaults = defaultNamesOf([...parts.values()].map((part) => part.standIn))
  const nameOf = (home: string, given = decisions.names.get(home)): GroupName => {
    const { standIn } = parts.get(home)!
    const alias = given ?? standIn.alias
    const defaultName = defaults.get(standIn.id) ?? null
    return {
      name: alias ?? (defaultName !== null ? englishDefaultName(defaultName) : standIn.displayName || standIn.id),
      alias,
      defaultName,
    }
  }

  // In the order of each row's highest source, since `parts` is.
  const rows = new Map<string, string[]>()
  for (const home of parts.keys()) {
    const key = decisions.joins.get(home) ?? home
    rows.set(key, [...rows.get(key) ?? [], home])
  }
  const own = new Map([...rows].map(([key, homes]) => {
    // A device whose last source is gone can still have others joined into it: the highest stands in.
    const home = homes.includes(key) ? key : homes[0]!
    return [key, { home, name: nameOf(home, decisions.names.get(key) ?? decisions.names.get(home)) }]
  }))
  return [...rows].map(([key, homes]) => {
    const { home, name } = own.get(key)!
    const ids = (of: string): string[] => parts.get(of)!.members.map((source) => source.id)
    const all = new Set(homes.flatMap(ids))
    const [first] = parts.get(home)!.members
    const natural = decisions.takenOut.has(first!.id) && first!.displayName !== '' ? groupKeyOf(first!) : null
    const back = natural === null || homes.length > 1 ? null : decisions.joins.get(natural) ?? natural
    return {
      key,
      ...name,
      sourceIds: sorted.filter((source) => all.has(source.id)).map((source) => source.id),
      ownIds: ids(home),
      joined: homes.filter((one) => one !== home).map((one) => ({ ...nameOf(one), sourceIds: ids(one) })),
      returnsTo: back === null || back === key ? null : own.get(back)?.name ?? null,
    }
  })
}

function standInFor(members: readonly GroupableSource[], takenOut: boolean): GroupableSource {
  const first = members[0]!
  if (takenOut || first.displayName === '') return first
  const { kind, subject } = identityOf(first)
  return {
    // Not the highest one's, which would change a name's tag with every move.
    id: members.map((source) => source.id).sort()[0]!,
    displayName: members.length > 1 && kind !== 'app' ? plainDevice(subject) || subject : subject,
    kind,
    alias: members.find((source) => source.alias !== null)?.alias ?? null,
    firstSeenDate: members.map((source) => source.firstSeenDate).sort()[0]!,
  }
}
