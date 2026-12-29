import { sql } from 'drizzle-orm'
import { CONNECTOR_SOURCE_PREFIX } from '../api/connectorWorkout.ts'
import { FOOD_METRICS } from '../api/nutrients.ts'
import {
  cadenceOf, continuedElsewhere, routineMetrics, routineWindowStart, withoutVerdict,
} from '../api/sourceCadence.ts'
import type { SourceCadence, SourceReport, SourceStatus } from '../api/sourceCadence.ts'
import type { DbOrTx } from '../db/open.ts'

/**
 * Each of a person's sources with its reporting cadence, over their whole history.
 *
 * The rule itself is `api/sourceCadence.ts`, pure and importable by the browser (the range pages
 * once asked it about the range on screen). This file is the database half: which dates each
 * source reported on, and for a stale source, what it reported in its last week.
 *
 * One kind of source is not judged by that rule: one that has only ever sent food and drinks. Those
 * are entered by hand, so its silence means somebody stopped logging and not that anything broke,
 * and it is `unjudged` where the rule says `stale`. Every metric it ever sent counts, so a watch
 * that also sends drinks is still judged, even when its last week held nothing else.
 *
 * Reads `daily`, never `samples`. The same question costs 3,380 ms against 2.18M sample rows and
 * 23 ms against 29,676 daily rows, because `samples` is indexed (person_ref, metric_ref, utc_ms)
 * and a grouped scan by source therefore reads all of it. `daily` is also a strict superset for
 * this question - measured: every source with samples has daily rows, and one source had daily
 * rows and no samples - and its local dates are the right grain, since "did this source report
 * that day" is a question about the household's day rather than a UTC bucket.
 *
 * Nothing is stored. Computed on read, so no DERIVATION_VERSION moves and no upgrade owes a
 * rebuild - which matters because the boot rebuild holds SQLite's write lock for its whole run.
 *
 * Per CONTRIBUTING.md's rule for a reader whose output is printed:
 *
 * - **Session kinds:** every kind, but only for a connected app, whose reporting dates are the days
 *   of its sessions. For every other source this reads `daily` rows, not sessions.
 * - **Override actions:** both, applied upstream, and this reader re-applies neither.
 *   `applyToDay` (derive/overrides.ts) filters an excluded metric's rows out before they are
 *   written, so an excluded day has no `daily` row for this to see, and a correction's value is
 *   already in the row.
 *
 *   **This header used to claim the opposite** - that a day the reader excluded is still a day
 *   the source reported on, and that this was the one place in the codebase where ignoring an
 *   exclusion was correct. The intent was sound: a household that excluded a bad week should not
 *   be told its watch has died. The claim was not, because this reader cannot see those rows.
 *   Honouring the intent would mean reading `samples`, which survive an exclusion, and that was
 *   measured at 3,380ms against 23ms - the entire reason this reads `daily`. So an excluded day
 *   does shorten a source's apparent history here. The effect on a cadence judged over at least
 *   14 reporting dates is marginal, and no household in this project has excluded anything.
 *   A connected app does keep such a day, for its session is still there.
 * - **Thinned:** no. It reads dates, never a point budget.
 */

export type { SourceStatus }

const LOGGED_BY_HAND: ReadonlySet<string> = new Set([...FOOD_METRICS, 'hydration'])

export interface SourceActivity extends SourceCadence {
  sourceId: string
  /**
   * A stale source whose routine metrics have all gone on arriving from other sources since
   * (api/sourceCadence.ts's `continuedElsewhere`): a device the provider renamed, or whose data
   * moved to another path. Always false for a source that is not stale.
   *
   * A separate field rather than a fourth status, because `stale` stays true of the id - it did
   * stop, and the settings card and describe_person say so - while the thing a warning is about,
   * data the reader is no longer getting, is not. So every surface that WARNS skips these (the
   * status panel, through composeStatus, and /glance's per-figure staleSources), and every
   * surface that LISTS still reports the id as stopped.
   */
  continuedElsewhere: boolean
  /**
   * For a stale source, the metrics it reported routinely in its last active week
   * (api/sourceCadence.ts's `routineMetrics`, the rule `continuedElsewhere` is judged over), so
   * the status panel can say what stopped arriving rather than only which device stopped. Empty
   * for every other source: they are never asked, because the rows this is read from are fetched
   * for stale sources alone, and a household with none pays nothing for the field.
   */
  routineMetrics: string[]
}

/**
 * The local dates each source reported on, oldest first. A source with no daily row is not in it.
 *
 * Those of a connected app are the days of its workouts instead. An app sends its whole history at
 * once and the days are derived oldest first, so by `daily` it would have stopped long ago until the
 * last of them is done. Its sessions are few, and found by the index on person and source.
 */
export function readReportingDates(db: DbOrTx, personId: string): Map<string, string[]> {
  // 'merged' and 'provider' are written by derivation itself rather than by a device, so they
  // cannot go stale and reporting them as sources would be a category error.
  const rows = db.all<{ source: string, localDate: string }>(sql`
    SELECT DISTINCT source, local_date AS localDate FROM daily
     WHERE person_id = ${personId} AND source NOT IN ('merged', 'provider')
     ORDER BY source, local_date`)

  const bySource = new Map<string, string[]>()
  for (const row of rows) {
    const dates = bySource.get(row.source)
    if (dates) dates.push(row.localDate)
    else bySource.set(row.source, [row.localDate])
  }

  const ofApps = db.all<{ source: string, localDate: string | null }>(sql`
    SELECT DISTINCT s.id AS source, w.local_date AS localDate FROM sources s
      LEFT JOIN sessions w ON w.person_id = s.person_id AND w.source_id = s.id
     WHERE s.person_id = ${personId} AND substr(s.external_id, 1, ${CONNECTOR_SOURCE_PREFIX.length}) = ${CONNECTOR_SOURCE_PREFIX}
     ORDER BY s.id, w.local_date`)
  for (const { source } of ofApps) bySource.delete(source)
  for (const { source, localDate } of ofApps) {
    if (localDate === null) continue
    const dates = bySource.get(source)
    if (dates) dates.push(localDate)
    else bySource.set(source, [localDate])
  }
  return bySource
}

/**
 * When the newest of the sessions these sources have now was received, or null without any. For the
 * connected apps on the status panel. Something sent again unchanged is not stored, so it does not count.
 */
export function readLastDelivery(db: DbOrTx, personId: string, sourceIds: readonly string[]): number | null {
  if (sourceIds.length === 0) return null
  const ids = sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)
  return db.get<{ atMs: number | null }>(sql`
    SELECT MAX(r.fetched_at_ms) AS atMs FROM sessions w JOIN raw_payloads r ON r.id = w.raw_payload_id
     WHERE w.person_id = ${personId} AND w.source_id IN (${ids})`).atMs
}

/** `dates` is for a caller that needs them as well, so the read behind them is done once. */
export function readSourceActivity(
  db: DbOrTx, personId: string, input: { today: string, dates?: ReadonlyMap<string, readonly string[]> },
): SourceActivity[] {
  const bySource = input.dates ?? readReportingDates(db, personId)

  const activities: SourceActivity[] = [...bySource].map(([sourceId, dates]) => ({
    sourceId, ...cadenceOf(dates, input.today), continuedElsewhere: false, routineMetrics: [],
  }))

  // Only stale sources are asked whether they carried on, so a household with none pays nothing
  // beyond the read above.
  const quiet = activities.filter((a) => a.status === 'stale' && a.lastReportedDate !== null)
  const stale: { activity: SourceActivity, ownReports: SourceReport[] }[] = []
  for (const activity of quiet) {
    const { sourceId } = activity
    const lastDate = activity.lastReportedDate!
    // The stale source's own final week does need every date, since "routine" counts them. Seven
    // days of one source on the (person_id, local_date, ...) unique index.
    const ownReports = db.all<{ date: string, metric: string }>(sql`
      SELECT DISTINCT local_date AS date, metric FROM daily
       WHERE person_id = ${personId} AND source = ${sourceId}
         AND local_date BETWEEN ${routineWindowStart(lastDate)} AND ${lastDate}`)
      .map((row) => ({ source: sourceId, ...row }))
    // That week settles it for every device that measures anything. Only a source with nothing but
    // food and drinks in it is worth the read of its whole history.
    if (ownReports.every((row) => LOGGED_BY_HAND.has(row.metric))
      && !hasMeasured(db, personId, sourceId, bySource.get(sourceId)![0]!, lastDate)) {
      Object.assign(activity, withoutVerdict(activity, input.today))
    } else {
      stale.push({ activity, ownReports })
    }
  }
  if (stale.length === 0) return activities

  // Of every other source, only whether it reported a metric after a given date matters, so each
  // (source, metric) pair's latest date stands in for all its rows. Measured against a real
  // archive with a source stale for months: a few dozen times fewer rows, in about a third of the
  // time, than reading the distinct (source, date, metric) rows over the same span. One read
  // serves every stale source, from the earliest routine window any of them needs, on that same
  // index.
  const from = stale.map(({ activity }) => routineWindowStart(activity.lastReportedDate!)).sort()[0]!
  const latest = db.all<SourceReport>(sql`
    SELECT source, metric, MAX(local_date) AS date FROM daily
     WHERE person_id = ${personId} AND local_date >= ${from} AND source NOT IN ('merged', 'provider')
     GROUP BY source, metric`)
  for (const { activity, ownReports } of stale) {
    // Off the same seven days just read, so the panel's list costs no read of its own.
    activity.routineMetrics = routineMetrics(activity.sourceId, activity.lastReportedDate!, ownReports)
    activity.continuedElsewhere = continuedElsewhere(activity.sourceId, activity.lastReportedDate!, [
      ...ownReports,
      ...latest.filter((row) => row.source !== activity.sourceId),
    ])
  }
  return activities
}

/** Whether a source ever sent a metric that is not logged by hand, between its first and last date. */
function hasMeasured(db: DbOrTx, personId: string, sourceId: string, from: string, to: string): boolean {
  const byHand = sql.join([...LOGGED_BY_HAND].map((metric) => sql`${metric}`), sql`, `)
  return db.all(sql`
    SELECT 1 FROM daily
     WHERE person_id = ${personId} AND source = ${sourceId} AND local_date BETWEEN ${from} AND ${to}
       AND metric NOT IN (${byHand})
     LIMIT 1`).length > 0
}
