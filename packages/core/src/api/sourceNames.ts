/**
 * Readable default names for the apps whose data carries no device name.
 *
 * What the data really carries: sources.ts's `describe()` names a source after the payload's
 * `device.displayName` when there is one, and otherwise after `application.packageName`, verbatim.
 * So a source of kind 'app' or 'manual' whose display name is a package name is a source nobody
 * ever gave a name to - the provider only told us which app wrote the record - and that raw id is
 * what the status panel, the pickers and Settings used to print: `com.haelan.android`,
 * `health.openscale.sync.oss`, and on a phone that has been reset or re-paired a handful of
 * `com.android.healthconnect.phone.<hash>` rows that differ only in the hash.
 *
 * The rule is keyed on the package name and gated on the kind, never on the display name alone: a
 * source of kind 'device' carries a name its device chose, and a watch that happened to call itself
 * "com.haelan.android" would be naming itself, which is its right. A 'manual' source is included
 * because `describe()` gives a typed-in reading from an app the same package-name display name, and
 * the person reads "Haelan (phone)" for it just as well as for the app's measured rows.
 *
 * Resolved at read time and never written to `sources.display_name`: a rebuild regenerates
 * `sources` from the archive, and keeping that regeneration a pure function of the archive is worth
 * more than saving a lookup. An alias always wins over a default, because an alias is the person's
 * own decision and a default is only this table's guess.
 *
 * The same table of names settles a second question: two sources of one person that would print the
 * same name (issue 591). Google sends readings and typed-in entries of one platform with no device
 * and no app between them, and both are then called "FITBIT". See defaultNamesOf for the rule.
 *
 * The web localises from `key` (useSourceNames.ts mirrors DefaultName, the way it mirrors
 * NamedSource, rather than this module growing a browser subpath for one type); the English here is
 * what every surface without a reader's language gets - MCP tools, exports, the API's `name` field.
 */

/** The catalogue key the web app localises under `sourceDefaults.<key>`. */
export type KnownAppKey =
  | 'haelanPhone' | 'openScale' | 'healthConnectPhone' | 'hevy' | 'lyfta' | 'googleFit' | 'unknown'

/**
 * What a surface needs to say a default name in the reader's language. Null for a source that is
 * not a known app and shares its name with no other source. Beside an alias it is still set, as the
 * name the source would have with the alias cleared (see defaultNamesOf), because Settings shows it
 * as the rename field's placeholder - but the alias wins everywhere a name is printed; a surface
 * that carries no alias (the status panel's rows, a record's source) is sent null instead, so it
 * cannot get the order wrong.
 */
export interface DefaultName {
  /** Null for a source that is not a known app and is here only because its name is shared. */
  key: KnownAppKey | null
  /** The provider's own name, to build on when `key` is null. Absent beside a key. */
  plain?: string
  /** Set when saying the source holds entries made by hand is what tells it apart. */
  byHand?: boolean
  /**
   * The person's local date (YYYY-MM-DD) the source was first seen, set only when two or more of
   * this person's un-renamed sources would otherwise print the same name (for a renamed source:
   * would, once its alias were cleared). Null otherwise, because a date beside a name nothing else
   * shares is noise.
   */
  since: string | null
  /**
   * The first characters of the source id - as many as keep it unique among the sources sharing its
   * date - set only when `since` did not separate them either:
   * sources first created by the same upload, or re-keyed by the same rebuild, share a first-seen
   * date, and two identical labels merge into one legend entry and one picker option nobody can
   * tell apart. Ugly on purpose - it is the last resort, and renaming the source removes it.
   */
  tag: string | null
}

interface KnownApp {
  key: KnownAppKey
  english: string
  matches: (packageName: string) => boolean
}

/**
 * The known packages, and why each is here.
 *
 * `com.haelan.android` is this project's own companion app, which records through Health Connect
 * under its own package. openScale's Health Connect sync add-on writes a scale's weighings under two
 * packages, `health.openscale.sync.oss` and `com.health.openscale.sync.oss`. `com.android.healthconnect.phone` is the
 * phone's own Health Connect recording - the platform suffixes it with a hash per install, so it
 * matches as a prefix; the bare name matches too, since nothing promises the suffix is always there.
 *
 * "Haelan", not the wordmark's "Hælan": a source name is copy a reader may type back (into the
 * rename field, a search, an agent's prompt), and brand-mark.test.tsx pins the rule that copy never
 * carries a character most keyboards cannot produce. The web catalogue says it the same way.
 *
 * Hevy, Lyfta and Google Fit are here because real data carried them. `unknown` is no package: it is
 * what describe() calls a payload that names no device, no app and no platform.
 *
 * Deliberately not here: the companion app's debug build, which only a developer ever runs. Add a
 * package when the data shows it, not before.
 */
const KNOWN_APPS: readonly KnownApp[] = [
  { key: 'haelanPhone', english: 'Haelan (phone)', matches: (p) => p === 'com.haelan.android' },
  { key: 'openScale', english: 'openScale', matches: (p) => p === 'health.openscale.sync.oss' || p === 'com.health.openscale.sync.oss' },
  {
    key: 'healthConnectPhone',
    english: 'Health Connect (phone)',
    matches: isHealthConnectPhone,
  },
  { key: 'hevy', english: 'Hevy', matches: (p) => p === 'com.hevy' },
  { key: 'lyfta', english: 'Lyfta', matches: (p) => p === 'com.lyfta' },
  { key: 'googleFit', english: 'Google Fit', matches: (p) => p === 'com.google.android.apps.fitness' },
  { key: 'unknown', english: 'Unknown', matches: (p) => p === 'unknown' },
]

/** The phone's own Health Connect recorder, with or without the code of one install. */
export function isHealthConnectPhone(packageName: string): boolean {
  return packageName === 'com.android.healthconnect.phone' || packageName.startsWith('com.android.healthconnect.phone.')
}

/** Fitbit's app, or one of the two platforms Google sends its readings under without an app. */
export function isFitbitApp(name: string): boolean {
  return name === 'FITBIT' || name === 'FITBIT_WEB_API' || name === 'com.fitbit.FitbitMobile'
}

/** The known app a source's display name is the package of, or null. See the module comment. */
export function knownAppOf(source: { kind: 'device' | 'app' | 'manual', displayName: string }): KnownApp | null {
  if (source.kind === 'device') return null
  return KNOWN_APPS.find((app) => app.matches(source.displayName)) ?? null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "4 Sep 2026" from "2026-09-04". Hand-built rather than Intl, because the English default is a
 * fixed string an agent reads and a test pins, and ICU data differing between Node builds is not
 * something a name should depend on. The year is always said: the server has no "this year" to
 * leave it out against without reading a clock, and a name that changes on New Year's Day would
 * move every ETag that carries it.
 */
function englishDate(localDate: string): string {
  const [year, month, day] = localDate.split('-')
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? month} ${year}`
}

/** The English form of a default name, with its disambiguation when it has one. */
export function englishDefaultName(defaultName: DefaultName): string {
  const app = KNOWN_APPS.find((a) => a.key === defaultName.key)
  const plain = app?.english ?? defaultName.plain ?? ''
  const marked = defaultName.byHand ? `${plain}, entered by hand` : plain
  const dated = defaultName.since === null ? marked : `${marked}, since ${englishDate(defaultName.since)}`
  return defaultName.tag === null ? dated : `${dated} (${defaultName.tag})`
}

/**
 * The fewest leading characters of the id `tag` carries. Four tell a household's handful apart
 * almost always, but a hex id's first four characters are not unique by construction, so a tag
 * grows past this until it is (see tagsFor).
 */
const MIN_TAG_LENGTH = 4

export interface NameableSource {
  id: string
  displayName: string
  kind: 'device' | 'app' | 'manual'
  alias: string | null
  /** The person's local date the source was first seen, from sources.createdAtMs. */
  firstSeenDate: string
}

/**
 * The shortest id prefix, at least MIN_TAG_LENGTH long, that no two of `ids` share. Ids are unique,
 * so the full id always ends the search; in practice it stops at four.
 */
function tagsFor(ids: readonly string[]): Map<string, string> {
  const longest = Math.max(...ids.map((id) => id.length))
  let length = MIN_TAG_LENGTH
  while (length < longest && new Set(ids.map((id) => id.slice(0, length))).size < ids.length) length += 1
  return new Map(ids.map((id) => [id, id.slice(0, length)]))
}

/** What a source prints with no alias and nothing to tell it apart from. */
function plainNameOf(row: NameableSource): string {
  return knownAppOf(row)?.english ?? (row.displayName === '' ? row.id : row.displayName)
}

/**
 * One source's default name, given the other sources that print the same plain name: `sharers` are
 * the un-renamed ones, and `taken` says somebody gave that very name to another source.
 */
function nameAmong(row: NameableSource, sharers: readonly NameableSource[], taken: boolean): DefaultName | null {
  const key = knownAppOf(row)?.key ?? null
  const isManual = row.kind === 'manual'
  const peers = sharers.filter((other) => (other.kind === 'manual') === isManual)
  const byHand = isManual && (taken || peers.length < sharers.length)
  const isDated = peers.length > 0 || (taken && !isManual)
  if (key === null && !byHand && !isDated) return null

  const sameDay = isDated ? peers.filter((other) => other.firstSeenDate === row.firstSeenDate) : []
  return {
    key,
    ...(key === null ? { plain: plainNameOf(row) } : {}),
    ...(byHand ? { byHand } : {}),
    since: isDated ? row.firstSeenDate : null,
    tag: sameDay.length > 0 ? tagsFor([row, ...sameDay].map((s) => s.id)).get(row.id)! : null,
  }
}

/**
 * Every default name for one person's sources, disambiguated against each other.
 *
 * Takes the whole list rather than one source, because what a default has to say depends on the
 * others. Among sources that would print the same name:
 *
 * 1. A name somebody chose stays as it is. If it equals another source's own name, the other one
 *    is told apart as below.
 * 2. A hand-logged source beside a device or an app says it is entered by hand. The device or app
 *    keeps its plain name.
 * 3. Sources that this does not separate - two hand-logged ones, or two devices or apps - each say
 *    when they were first seen, and carry a piece of their id where the dates are the same too.
 *
 * Only un-renamed sources count as sharing a name: once the person has named one of two, the other
 * is alone under it again and loses its mark or date.
 *
 * A renamed source is in the map too where it has something to say, for Settings' rename
 * placeholder, and its entry is what it would be called with its alias cleared: it rejoins the
 * un-renamed sources of its own name for its own name only, so with two Health Connect rows already
 * dated a third renamed one reads dated as well - the name clearing the field really produces (the
 * review of PR 383 found the placeholder promising an undated name here). The un-renamed sources'
 * own names never change because of the name a renamed sibling used to have, since nobody sees it
 * while the alias stands.
 *
 * Returns a map holding only the known apps and the sources that share a name; everything absent
 * resolves through the plain alias-then-display-name-then-id chain.
 */
export function defaultNamesOf(rows: readonly NameableSource[]): Map<string, DefaultName> {
  const out = new Map<string, DefaultName>()
  for (const row of rows) {
    const plain = plainNameOf(row)
    const others = rows.filter((other) => other.id !== row.id)
    const sharers = others.filter((other) => other.alias === null && plainNameOf(other) === plain)
    const name = nameAmong(row, sharers, others.some((other) => other.alias === plain))
    if (name !== null) out.set(row.id, name)
  }
  return out
}

/** One of several sources that are listed side by side: what it is called, and what it is called by itself. */
export interface ListedSource {
  id: string
  name: string
  /** Null when `name` is that already. */
  own: { name: string, isKnownApp: boolean } | null
}

/**
 * What to call sources that are listed together. The sources of one device share its name, so one
 * that would read the same as another says which it is: "My phone (Health Connect, since 7 Aug)".
 * Every other keeps its name as it is, so only the sources of that one list are to be given.
 */
export function namesApart(listed: readonly ListedSource[]): Map<string, string> {
  const count = new Map<string, number>()
  for (const { name } of listed) count.set(name, (count.get(name) ?? 0) + 1)
  return new Map(listed.map(({ id, name, own }) =>
    [id, own === null || count.get(name)! < 2 ? name : `${name} (${withoutBrackets(own)})`]))
}

/** An own name can have brackets, and goes into a pair. "(phone)" after a known app says nothing beside its device. */
function withoutBrackets({ name, isKnownApp }: { name: string, isKnownApp: boolean }): string {
  return (isKnownApp ? name.replace(/^([^,(]+) \([^()]*\)/, '$1') : name).replace(/ \(([^()]*)\)/g, ', $1')
}
