import { createHash } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { CONNECTOR_PLATFORM, CONNECTOR_SOURCE_PREFIX, connectorSourceKey, connectorSourceName } from '../api/connectorWorkout.ts'
import type { DbOrTx } from '../db/open.ts'
import { sources } from '../db/schema/index.ts'
import { joinSourceGroup } from './joinSourceGroup.ts'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

interface Described { externalId: string, displayName: string, kind: 'device' | 'app' | 'manual' }

/** The phone's marker that the package, not the device, is the writer of this payload. */
export function isOriginScoped(dataSource: Record<string, unknown>): boolean {
  return dataSource['originScoped'] === true
}

/**
 * What identifies a source, in the order the payload answers it.
 *
 * The field map records platform taking both FITBIT and HEALTH_CONNECT inside single payloads,
 * so the platform alone cannot identify a source. The device name joins it when there is one,
 * and `application.packageName` when there is not: several apps report through Health Connect
 * with no device between them, and on the platform alone a scale app and a food diary became one
 * source that spec section 9's merge policy could never let anyone choose between.
 *
 * `MANUAL` is part of the identity for the same reason but a stronger one - a reading somebody
 * typed in is not a measurement, and the person who wants their manual weights out of a trend
 * needs them to be a source they can exclude. The other recordingMethod values are not: DERIVED
 * and PASSIVELY_MEASURED are both the app measuring, and splitting on each would turn one app
 * into three sources for no question anyone asks. This is also what finally produces the
 * 'manual' kind the schema has carried since the first migration.
 *
 * Widening this re-keys only what was genuinely ambiguous. A payload with a device, or with
 * neither a package name nor a manual flag, produces exactly the externalId it produced before,
 * so rows already written against it keep pointing at the same source (pinned in sources.test.ts).
 *
 * The one exception to "a device wins over the package" is a payload that sets `originScoped`.
 * Health Connect reports the phone as the device and the writing app as the package, so two apps
 * on one phone would share a source. Google payloads carry a device and a package together too
 * and must not be re-keyed, so the change is gated on a marker rather than on the shape. The
 * phone sets the marker, and only when it has both names does the source key on both.
 *
 * A connected app is known by the name its token carries, whatever its capitals, so a new token for
 * the same app keeps the same source.
 */
function describe(dataSource: unknown): Described {
  if (!isRecord(dataSource)) return { externalId: 'unknown', displayName: 'unknown', kind: 'app' }
  const platform = typeof dataSource['platform'] === 'string' ? dataSource['platform'] : 'unknown'
  const device = dataSource['device']
  const deviceName = isRecord(device) && typeof device['displayName'] === 'string'
    ? device['displayName']
    : null
  const application = dataSource['application']
  const packageName = isRecord(application) && typeof application['packageName'] === 'string'
    ? application['packageName']
    : null
  if (platform === CONNECTOR_PLATFORM && packageName !== null) {
    return {
      externalId: `${CONNECTOR_SOURCE_PREFIX}${connectorSourceKey(packageName)}`,
      displayName: connectorSourceName(packageName),
      kind: 'app',
    }
  }
  const isManual = dataSource['recordingMethod'] === 'MANUAL'

  if (isOriginScoped(dataSource) && deviceName !== null && packageName !== null) {
    return {
      externalId: [platform, deviceName, packageName, isManual ? 'MANUAL' : null].filter((p) => p !== null).join(':'),
      displayName: `${deviceName} (${packageName})`,
      kind: isManual ? 'manual' : 'device',
    }
  }

  const who = deviceName ?? packageName
  const externalId = [platform, who, isManual ? 'MANUAL' : null].filter((p) => p !== null).join(':')
  const kind = isManual ? 'manual' : deviceName ? 'device' : 'app'
  return { externalId, displayName: who ?? platform, kind }
}

/**
 * The id a person's source gets. Derived rather than random so a rebuild from tier 1 reconstructs
 * the same ids and the derived rows that reference them stay valid.
 */
export function sourceIdOf(personId: string, dataSource: unknown): string {
  const { externalId } = describe(dataSource)
  return createHash('sha256').update(`${personId} ${externalId}`).digest('hex').slice(0, 32)
}

export class SourceRegistry {
  readonly #cache = new Map<string, string>()

  readonly #db: DbOrTx

  constructor(db: DbOrTx) { this.#db = db }

  /**
   * `into` is the handle the row is written and read through. A caller inside a transaction
   * passes its transaction handle so the sources row commits and rolls back with the samples
   * and sessions rows whose foreign keys point at it.
   */
  resolve(personId: string, dataSource: unknown, nowMs: number, into: DbOrTx = this.#db): string {
    const { externalId, displayName, kind } = describe(dataSource)
    const cacheKey = `${personId} ${externalId}`
    const cached = this.#cache.get(cacheKey)
    if (cached) return cached

    const existing = into.select({ id: sources.id }).from(sources)
      .where(and(eq(sources.personId, personId), eq(sources.externalId, externalId))).get()
    if (existing) {
      this.#cache.set(cacheKey, existing.id)
      return existing.id
    }

    const id = sourceIdOf(personId, dataSource)
    into.transaction((tx) => {
      const { changes } = tx.insert(sources)
        .values({ id, personId, externalId, displayName, kind, createdAtMs: nowMs })
        .onConflictDoNothing({ target: [sources.personId, sources.externalId] })
        .run()
      if (changes > 0) joinSourceGroup(tx, { personId, sourceId: id, nowMs })
    })
    this.#cache.set(cacheKey, id)
    return id
  }

  /**
   * Drops one person's cached ids. A transaction that rolled back takes its sources rows with
   * it while the cache entry survives, and every later write pointing at that id then fails the
   * foreign key. Person granularity is the failure's own blast radius: a window only ever
   * resolves sources for one person, so no other person's entry can have been created by it.
   */
  forget(personId: string): void {
    const prefix = `${personId} `
    for (const key of this.#cache.keys()) {
      if (key.startsWith(prefix)) this.#cache.delete(key)
    }
  }
}

export interface SourceRow {
  id: string
  personId: string
  externalId: string
  displayName: string
  kind: 'device' | 'app' | 'manual'
  createdAtMs: number
}

/**
 * One source, scoped by person, or undefined.
 *
 * The person is part of the lookup rather than checked afterwards, so a caller cannot forget to
 * check: a source id belonging to somebody else is indistinguishable from one that does not
 * exist, which is what the route wants to answer anyway. This is the first read of `sources` in
 * the codebase - SourceRegistry above resolves payloads to ids and nothing has ever needed to
 * look one up or list them, which is why the picker has been showing raw ids.
 */
export function getSource(db: DbOrTx, personId: string, sourceId: string): SourceRow | undefined {
  return db.select().from(sources)
    .where(and(eq(sources.id, sourceId), eq(sources.personId, personId)))
    .get()
}
