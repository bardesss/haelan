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
 * source out (store/sourceGroups.ts), which is what `takenOut` is.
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

/** Opaque: equal for two sources that are one device or app, and nothing to read out of. */
export function groupKeyOf(source: { displayName: string, kind: Kind }): string {
  return identityOf(source).key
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
  /** Set for a source that was taken out while its group still has another one. */
  returnsTo: GroupName | null
}

interface Gathered { key: string, members: GroupableSource[], standIn: GroupableSource, home: string | null }

/**
 * One person's sources in groups, each at the place of its highest source.
 *
 * A group is called by the name given to its highest source that has one. Without one it is named by
 * the rules a source is (defaultNamesOf), over one stand-in per group: that is what tells the typed-in
 * readings of a phone from its measured ones, and two devices of one name by when they were first seen.
 */
export function groupSources(
  sources: readonly GroupableSource[], order: readonly string[], takenOut: ReadonlySet<string>,
): SourceGroup[] {
  const place = new Map(order.map((id, at) => [id, at]))
  const placeOf = (source: GroupableSource): number => place.get(source.id) ?? order.length
  // Stable, so sources the order does not name keep the order they came in.
  const sorted = [...sources].sort((a, b) => placeOf(a) - placeOf(b))

  const byKey = new Map<string, GroupableSource[]>()
  for (const source of sorted) {
    // A source without a name says nothing about what it is, so it is like no other.
    const home = source.displayName === '' ? `source:${source.id}` : groupKeyOf(source)
    const key = takenOut.has(source.id) ? `source:${source.id}` : home
    byKey.set(key, [...byKey.get(key) ?? [], source])
  }

  const gathered = [...byKey].map(([key, members]): Gathered => {
    const first = members[0]!
    const out = takenOut.has(first.id)
    return { key, members, standIn: standInFor(members, out), home: out ? groupKeyOf(first) : null }
  })
  const defaults = defaultNamesOf(gathered.map((group) => group.standIn))
  const named = new Map(gathered.map(({ key, standIn }): [string, GroupName] => {
    const defaultName = defaults.get(standIn.id) ?? null
    return [key, {
      name: standIn.alias ?? (defaultName !== null ? englishDefaultName(defaultName) : standIn.displayName || standIn.id),
      alias: standIn.alias,
      defaultName,
    }]
  }))
  return gathered.map(({ key, members, home }) => ({
    key,
    ...named.get(key)!,
    sourceIds: members.map((source) => source.id),
    returnsTo: home === null ? null : named.get(home) ?? null,
  }))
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
