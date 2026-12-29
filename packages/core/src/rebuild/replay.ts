import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/open.ts'
import { daily, observations, samples, sessions, sessionSegments, sessionRoutes, sessionSets } from '../db/schema/index.ts'
import { SampleKeys } from '../db/keys.ts'
import { dataTypeById } from '../api/catalogue.ts'
import type { DataType } from '../api/catalogue.ts'
import { mapWindowSamples, recordIdsOf } from '../api/mapSamples.ts'
import { mapSessions } from '../api/mapSessions.ts'
import { mapRollups } from '../api/mapRollups.ts'
import { mapObservations } from '../api/mapObservations.ts'
import { localDateOf } from '../derive/localDay.ts'
import { PROVIDER_SOURCE } from '../derive/rollup.ts'
import { answerRowOf, liftedBy, pickPoints, repeatedPoints } from '../store/rawArchive.ts'
import type { ArchivedPayload, RawArchive } from '../store/rawArchive.ts'
import { CompanionRecords, SERIES_METRICS } from '../store/companionRecords.ts'
import type { Deletion } from '../store/companionRecords.ts'
import { replaceSessionSets } from '../store/connectorWorkouts.ts'
import type { SourceRegistry } from '../store/sources.ts'
import { readEnvelope } from '../api/envelope.ts'
import { namesIn } from '../sync/runJob.ts'
import { archiveOrder, inReplayOrder, requestedPageToken } from './answerOrder.ts'
import type { ArchiveOrder } from './answerOrder.ts'
import { DeletionReplay } from './deletionReplay.ts'
import type { LiveReadings } from './liveReadings.ts'
import type { ReplayedAnswer } from './deletionReplay.ts'
import { isFatalRebuildError } from './fatalError.ts'
import { makeDropCollector, withPage } from './withPage.ts'
import type { Drop, PageConnection } from './withPage.ts'

/**
 * Consecutive dropped units after which the replay stops trying and abandons the person.
 *
 * Backs up isFatalRebuildError for whatever its code list does not know about. Consecutive
 * rather than total, so an archive carrying scattered bad pages never trips it however large it
 * grows, while a wholesale failure trips early and cheaply. An unbroken run this long is a
 * reason to stop, not a diagnosis: what is behind it could as easily be the machine as the data,
 * and the replay has no way to tell those apart - see the message below.
 */
const DROP_BREAKER = 100

/**
 * Whether one archived body carried data the mappers should have turned into rows.
 *
 * Only ever asked of a body whose own unit wrote NOTHING, and that restriction is what makes it
 * affordable. It is a second JSON.parse of a body the mapper has already parsed, and on a day of
 * minute-level heart rate - 264 KiB, 1440 points, the shape that dominates a real archive - that
 * parse was measured at 5.0ms against the 10.0ms the replay already spends gunzipping and mapping
 * the same body. Paid on every page it would be half as much work again on the one path that
 * holds the write lock for the length of a rebuild, which is not a price worth paying for a
 * diagnostic. Paid only where a unit produced nothing, a healthy archive never pays it at all:
 * its big bodies write rows, and the bodies that do not write rows are the empty ones, where the
 * same call was measured at 0.001ms. The archive that does pay it in full is the wholly drifted
 * one, which is producing nothing anyway and is the case this exists to name.
 *
 * An unreadable body counts as carrying data. A renamed envelope is exactly the drift this is
 * here to catch, and readEnvelope already refuses to confuse it with a quiet window - it returns
 * readable for a body with no points key and no moved-looking sibling, which is the proto3 shape
 * of a window with nothing in it, and unreadable only when a list of objects is sitting under a
 * name we do not know.
 */
function carriedData(body: string, pointsKey: string): boolean {
  const envelope = readEnvelope(body, pointsKey)
  return !envelope.readable || envelope.points.length > 0
}

export interface ReplayInput {
  personId: string
  payloads: readonly ArchivedPayload[]
  archive: RawArchive
  sources: SourceRegistry
  nowMs: number
  /** What the live data had, for a rebuild after an upgrade from before 2.27.0. */
  live?: LiveReadings | undefined
  /**
   * The connection `tx` is running on, which is `db.$client` at every caller.
   *
   * Passed beside the transaction handle rather than derived from it because a drizzle
   * transaction handle has no `$client` - that is the whole reason `DbOrTx` exists (see
   * db/open.ts). withPage needs the connection to open and close its savepoints without
   * preparing a statement per unit, and the WHY comment there has the measurement. Handing it
   * in rather than reaching into drizzle's internals for it keeps the dependency on drizzle to
   * the one thing this file already relies on: that both handles are the same connection, so
   * statements issued through either join the same transaction.
   */
  client: PageConnection
}

export interface ReplayCounts {
  samples: number
  sessions: number
  segments: number
  routes: number
  sets: number
  providerDaily: number
  observations: number
  /**
   * Rows the replay produced and a repeated deletion then took out, which none of the counts above
   * holds. A person whose every entry was deleted has an archive that replays, not an empty one.
   */
  deletedRows: number
  /** Every source a replayed row was written under, also when nothing of it is left. */
  sourceIds: ReadonlySet<string>
  /** Payloads no current mapper claims. Reported rather than thrown, see below. */
  unmappable: number
  /** Every local date a replayed row landed on, which is what needs deriving after. */
  localDates: string[]
  /** Pages that threw and were skipped, so the rest of the archive could replay. */
  droppedPages: number
  /**
   * How many archived payloads carried at least one data point. NOT how many payloads there
   * were, which is the number this started as and which was wrong.
   *
   * api/client.ts archives a response before parsing it and unconditionally, so a 200 carrying
   * an empty `dataPoints` list is archived exactly like a full one. A connected member whose
   * devices reported nothing across the horizon therefore holds hundreds of payloads and derives
   * zero rows, and is entirely healthy - a count of pages flagged every one of them and told
   * them a later version might read what was never there. Counting only bodies that carried
   * points is what separates "the archive was empty" from "the archive had data and none of it
   * became rows".
   *
   * Only ever read beside the row counts above, by producedNothing in store/rebuildState.ts.
   */
  payloadsWithData: number
  /** Those pages grouped by data type and reason - see dropReason for why grouped. */
  drops: Drop[]
}

/**
 * Rebuilds one person's tier 2 from their archived payloads, through the mappers as they are
 * today rather than as they were when the payloads arrived.
 *
 * The caller owns the transaction and has already emptied the person's tier 2 and 3. Sources are
 * resolved fresh here rather than reused, which is the whole point of the milestone, an identity
 * the current describe() would no longer produce must not survive a rebuild.
 *
 * A unit that cannot be written costs that unit and nothing else. Every write below runs inside
 * its own savepoint (see withPage), so one page whose rows will not go in is skipped and counted
 * rather than rolling the person's whole transaction back. That is what #274 cost a real
 * instance: one archived body threw `UNIQUE constraint failed: session_segments.id`, the failure
 * was deterministic, so it repeated on every boot and the only person on the instance was
 * skipped by every sync run until a code change. Nothing is lost by dropping a unit - tier 1
 * still holds every body, so a later MAPPING_VERSION bump replays them with no operator action.
 * Three things still abort the whole person: a fatal SQLite code (isFatalRebuildError),
 * DROP_BREAKER consecutive drops, and a replay in which nothing at all committed.
 */
export function replayPerson(tx: DbOrTx, input: ReplayInput): ReplayCounts {
  const counts: ReplayCounts = {
    samples: 0, sessions: 0, segments: 0, routes: 0, sets: 0, providerDaily: 0, observations: 0,
    deletedRows: 0, sourceIds: new Set(), unmappable: 0, localDates: [], droppedPages: 0, payloadsWithData: 0, drops: [],
  }
  // A dropped unit can leave its date in this set: the set is in memory and a savepoint rollback
  // does not revert it. Harmless rather than a bug - deriving a day whose rows are absent is a
  // no-op, and the day usually carries rows from other types anyway - and written down because
  // the alternative reading is that it is a leak.
  const localDates = new Set<string>()
  const sourceIds = new Set<string>()
  // The sources of the unit being written, which count only once it commits: a dropped unit takes
  // a source it created with it.
  let unitSources = new Set<string>()
  const resolveSource = (dataSource: unknown): string =>
    input.sources.resolve(input.personId, dataSource, input.nowMs, tx)
  // Bound to the caller's transaction handle and not kept anywhere beyond this call: a rebuild is
  // one transaction per person, and an instance shared across two would answer from cache for a
  // person whose rebuild rolled back. This is the hot path the cache exists for - a person's whole
  // archive replays through it, so a metric name costs one query rather than one per row.
  const keys = new SampleKeys(tx)

  // One collector for the whole person. The breaker counts consecutive failures across every
  // data type rather than per type: what it is there to catch is the environment going wrong
  // mid-replay, which is not confined to one type's pages.
  const collector = makeDropCollector()
  let committedUnits = 0
  // Both abandonment messages below state what was observed and nothing about why, and that is
  // deliberate. They reach runRebuild's catch, are stored in rebuild_state.last_error, and are
  // rendered verbatim to the household member on their own sync status and to an admin on the
  // settings route. An earlier wording asserted "an environment fault rather than bad data",
  // which the replay cannot know: a small archive that is genuinely bad data trips the rule at
  // the bottom of this function just as readily as a broken disk does. A count somebody can act
  // on is worth more than a confident misdiagnosis of their own data on their own dashboard.
  const breaker = (): void => {
    if (collector.consecutive < DROP_BREAKER) return
    throw new Error(
      `${DROP_BREAKER} units in a row could not be replayed for ${input.personId}, so the `
      + 'rebuild is abandoned rather than committing a near-empty archive. The last one failed '
      + `with: ${collector.lastReason ?? ''}`,
    )
  }

  /**
   * What has to happen after every unit, whether it committed or not.
   *
   * The two caches above are the reason this is not just `breaker()`. Both resolve an identifier
   * to a row and remember the answer, and both write the row when it is missing: SourceRegistry
   * inserts into `sources` on first sight of a dataSource, SampleKeys inserts into `metrics` on
   * first sight of a metric name. Both were written assuming they never outlive a rollback of
   * what they wrote - SampleKeys' class comment says so outright, and SourceRegistry.forget
   * exists for the one caller that did - and a savepoint rollback is exactly the rollback they
   * now do outlive. Left alone, a unit that dropped after resolving a new source hands the next
   * unit an id whose row is gone, so that one fails its foreign key too, and so does every unit
   * after it until the breaker fires: one bad page would cost the person their archive by a
   * longer route than the one this change removes. A metric ref is worse than a foreign key
   * failure, because `metrics.ref` is AUTOINCREMENT and `sqlite_sequence` rolls back with
   * everything else, so the number is handed out again to whatever metric is inserted next and
   * the stale cache would file one metric's readings under another's name with nothing failing
   * at all. Clearing both costs one select per identifier on the next unit that needs it.
   */
  const afterUnit = (committed: boolean): void => {
    if (committed) {
      committedUnits += 1
      for (const id of unitSources) sourceIds.add(id)
    } else {
      input.sources.forget(input.personId)
      keys.forget()
    }
    unitSources = new Set()
    breaker()
  }

  // Prepared once for the whole replay rather than rebuilt per row, and this is a memory fix
  // rather than a speed one. Drizzle compiles and prepares a fresh better-sqlite3 statement on
  // every `insert().values().run()`, and better-sqlite3 holds on to every statement a connection
  // prepares so it can finalise them when the connection closes. Inside one long transaction
  // nothing releases them, so the old loop leaked a statement per row written: measured at about
  // 2.8 KB a row, which is what took a rebuild of a real archive past 5 GB and had the worker
  // OOM-killed on a memory capped host (#275). The same 400,000 rows through the statement below
  // hold flat. Samples get this treatment first because they are the overwhelming majority of the
  // rows a replay writes; the other loops in this function write few enough rows per unit that
  // the leak never mattered for them. Routes are the one exception living inside a loop that
  // otherwise writes little: one exercise session can carry an hour of GPS at 1Hz, close to
  // 3,600 rows on its own, and a rebuild replays every workout a household owns. The insert
  // below gets the same hoisting for that reason, prepared here beside sessions and segments
  // rather than back where they are written, so every statement this function holds onto for
  // its whole run is declared in the one place a reader would look for the memory fix.
  const insertSample = tx.insert(samples).values({
    personRef: sql.placeholder('personRef'),
    sourceRef: sql.placeholder('sourceRef'),
    metricRef: sql.placeholder('metricRef'),
    utcMs: sql.placeholder('utcMs'),
    tzOffsetMinutes: sql.placeholder('tzOffsetMinutes'),
    aggRef: sql.placeholder('aggRef'),
    value: sql.placeholder('value'),
    n: sql.placeholder('n'),
    rawPayloadRef: sql.placeholder('rawPayloadRef'),
  } as unknown as typeof samples.$inferInsert).onConflictDoUpdate({
    // The same five columns, in the same order, as the loop this replaced and as runJob's
    // writeSamples. The comment on `samples_natural` says why the three have to move together.
    target: [samples.personRef, samples.sourceRef, samples.metricRef, samples.utcMs, samples.aggRef],
    set: {
      value: sql.placeholder('value'),
      n: sql.placeholder('n'),
      tzOffsetMinutes: sql.placeholder('tzOffsetMinutes'),
      rawPayloadRef: sql.placeholder('rawPayloadRef'),
    } as unknown as Partial<typeof samples.$inferInsert>,
  }).prepare()

  // No onConflictDoUpdate, unlike insertSample above: a route is replaced wholesale per session
  // (the delete beside the sessions loop below), so every row this ever runs against is new,
  // the same as sessionSegments' plain insert beside it.
  const insertRoute = tx.insert(sessionRoutes).values({
    id: sql.placeholder('id'),
    sessionId: sql.placeholder('sessionId'),
    ordinal: sql.placeholder('ordinal'),
    atMs: sql.placeholder('atMs'),
    latitude: sql.placeholder('latitude'),
    longitude: sql.placeholder('longitude'),
    altitudeMetres: sql.placeholder('altitudeMetres'),
    horizontalAccuracyMetres: sql.placeholder('horizontalAccuracyMetres'),
    verticalAccuracyMetres: sql.placeholder('verticalAccuracyMetres'),
  } as unknown as typeof sessionRoutes.$inferInsert).prepare()

  // Memoized per answer: withLeadingPages scans a window's pages backwards once per leading page
  // it looks for, and each uncached answer is a body read, a gunzip and a JSON parse.
  const tokens = new Map<string, string | null>()
  const nextPageTokenOf = (page: ArchivedPayload): string | null => {
    const holder = answerRowOf(page)
    const known = tokens.get(holder)
    if (known !== undefined) return known
    let token: string | null = null
    try {
      const envelope = readEnvelope(input.archive.getBody(input.personId, page.id), 'dataPoints')
      if (envelope.readable && typeof envelope.body['nextPageToken'] === 'string') token = envelope.body['nextPageToken']
    } catch (error) {
      // The unit of this page is dropped and counted when its turn comes.
      if (isFatalRebuildError(error)) throw error
    }
    tokens.set(holder, token)
    return token
  }

  // Every unit in the order its call was stored, across window groups as well as
  // within one. Grouping by window is what puts a call's pages back together, but replaying group
  // by group would run a later fetch before an earlier one whenever their bounds differ, and a
  // timezone change gives the same date different bounds. The sync wrote them as they
  // arrived, so the last upsert onto a minute has to come from the last one here too. inReplayOrder
  // says why the fetch time does not tell which that was.
  const order = archiveOrder(input.payloads)
  const payloads = inReplayOrder(input.payloads, order, nextPageTokenOf)
  const position = new Map(payloads.map((payload, index) => [payload.id, index]))
  const plan = planUnits(groupIntoWindows(payloads), position, nextPageTokenOf)
  counts.unmappable += plan.unmappable

  const deletions = new DeletionReplay(tx, {
    personId: input.personId, answers: endedDeletions(input, plan.units, order), deletedAt: order.deletedAt, keys, nowMs: input.nowMs,
  })
  const replaced = replacedUnits(input, plan.units, deletions)
  // One for the whole replay, since it holds the statements it prepares.
  const records = new CompanionRecords(tx)
  /** Writes one fetch episode of readings, and answers the records on it, none when it was dropped. */
  const writeSamples = (
    t: DataType, episode: readonly ArchivedPayload[], leadingPages: readonly ArchivedPayload[] = [], standsFor = 0,
  ): readonly string[] => {
    const unit = { dataType: t.id, pages: episode.length + standsFor }
    let written: readonly string[] = []
    const committed = withPage(input.client, unit, collector, () => {
      const pages = episode.map((p) => ({
        body: ownBodyOf(input, p),
        rawPayloadId: p.id,
      }))
      // The pages this call fetched whose bodies the archive deduplicated onto an earlier row
      // (see withLeadingPages). The sync mapped them together with the rest of the call, so the
      // replay has to as well.
      const leading = leadingPages.map((p) => ({
        body: input.archive.getBody(input.personId, p.id),
        rawPayloadId: p.id,
      }))
      const rows = mapWindowSamples({
        dataType: t, personId: input.personId, resolveSource, pages: [...leading, ...pages],
      })
      // The one path where a unit is more than one page, so the same lazy test needs a word
      // about what it can get wrong. An episode that produced rows counts all of its pages,
      // which is exact for the single-page episode that is the overwhelming majority and can
      // overcount by the empty tail page of a paginated fetch. That overcount is reachable
      // only when rows were written, and a rebuild that wrote rows is one where nothing ever
      // reads this number - producedNothing tests rowsWritten === 0 first. An episode that
      // produced nothing is asked page by page, and that is the case the number is read in.
      // Only the episode's own pages are counted, never its leading ones, for the reason above.
      //
      // "Exact" there is about this branch only, not about the total. A type that names
      // alsoTargets is replayed once per target - planUnits plans a unit for each, and ECG
      // declares target 'sessions' with alsoTargets 'samples' and 'observations'
      // (api/catalogue.ts) - so one ECG page can reach this counter three times and the total is
      // an upper bound rather than a page count. Harmless for what the number is for, since
      // producedNothing only ever asks whether it is above zero, and anything reading it as a
      // magnitude would be reading something this branch never promised.
      if (rows.length > 0) counts.payloadsWithData += pages.length
      else for (const page of pages) {
        if (carriedData(page.body, 'dataPoints')) counts.payloadsWithData += 1
      }
      for (const row of rows) {
        // The same translation and the same upsert target runJob's writeSamples uses, and
        // they have to stay the same: a replay that keyed a row differently from the sync
        // would upsert onto a key the sync never wrote and double the table on the first
        // rebuild.
        const stored = keys.sampleRefs(row)
        insertSample.run(stored)
        localDates.add(localDateOf(row.utcMs, row.tzOffsetMinutes))
        unitSources.add(row.sourceId)
      }
      // Rows without a recordId (a point its sender did not name) are skipped by link, and a named
      // Google point is linked as the sync links it, so no page needs telling apart. Links are
      // tier 2 and only the archive can bring them back. The dates of rows a move or a deletion
      // removes are not needed: tier 2 was emptied first, so this replay wrote each such row earlier
      // and its date is in localDates already.
      records.link(input.personId, rows, keys)
      written = rows.flatMap(recordIdsOf)
    })
    afterUnit(committed)
    return committed ? written : []
  }

  for (const [index, planned] of plan.units.entries()) {
    // Outside the unit's savepoint, so a tombstone's deletion holds whether or not the unit goes in.
    // Those a page ended are only here when the page can be replayed, see endedDeletions.
    deletions.before(index)
    if (replaced.has(index)) continue
    // planUnits only plans a unit for a type the catalogue still describes.
    const t = dataTypeById(planned.dataType)!

    if (planned.kind === 'rollup') {
      for (const page of planned.pages) {
        const unit = { dataType: planned.dataType, pages: 1 }
        const committed = withPage(input.client, unit, collector, () => {
          const mapped = mapRollups({
            dataType: t, personId: input.personId,
            body: input.archive.getBody(input.personId, page.id),
          })
          // Free here, unlike the three paths below: mapRollups is the one mapper that already
          // reports what its envelope held, so this path never pays a second parse at all.
          if (mapped.points > 0 || !mapped.readable) counts.payloadsWithData += 1
          for (const row of mapped.rows) {
            tx.insert(daily).values({ ...row, updatedAtMs: input.nowMs }).onConflictDoUpdate({
              target: [daily.personId, daily.localDate, daily.metric, daily.agg, daily.source],
              set: {
                value: row.value,
                coverage: row.coverage,
                sourceMix: row.sourceMix,
                derivationVersion: row.derivationVersion,
                updatedAtMs: input.nowMs,
              },
            }).run()
            // Deriving a rollup-only day writes no derived rows, so this looks like pointless
            // work, and it is not: workoutZones.dayValue reads the provider row, so a day whose
            // sole content is a provider figure still has to be named here to be derived. A
            // day_metric exclusion on that figure needs no derivation, it is applied at read
            // time. Reachable in practice, because the rollup endpoints reach further back than
            // intraday retention: the oldest days a household carries commonly have a provider
            // row and no samples at all.
            localDates.add(row.localDate)
          }
        })
        afterUnit(committed)
      }
      continue
    }

    if (planned.kind === 'sessions') {
      // No lookup of a session's previous localDate here, unlike writeSessions in the live sync
      // path. That lookup exists to mark the day a session left dirty when Google revises its end
      // time across midnight, but the caller of replayPerson has already emptied this person's
      // tier 2, so every row inserted below is new: there is no previous row for any session to
      // have moved away from.
      for (const page of planned.pages) {
        const unit = { dataType: planned.dataType, pages: 1 }
        let written: string[] = []
        const committed = withPage(input.client, unit, collector, () => {
          const body = input.archive.getBody(input.personId, page.id)
          const { sessions: rows, segments, routes, sets } = mapSessions({
            dataType: t, personId: input.personId, resolveSource,
            body, rawPayloadId: page.id,
          })
          // Rows imply points, since a row is made out of one, so a productive page is counted
          // without re-reading it. Only a page that produced nothing is asked, which is where
          // the two answers actually differ and where the cost is worth paying.
          if (rows.length > 0 || carriedData(body, 'dataPoints')) counts.payloadsWithData += 1
          written = rows.map((row) => row.externalId)
          for (const row of rows) {
            tx.insert(sessions).values(row).onConflictDoUpdate({
              target: [sessions.personId, sessions.sourceId, sessions.kind, sessions.externalId],
              set: {
                startMs: row.startMs,
                startOffsetMinutes: row.startOffsetMinutes,
                endMs: row.endMs,
                endOffsetMinutes: row.endOffsetMinutes,
                localDate: row.localDate,
                attrs: row.attrs,
                rawPayloadId: row.rawPayloadId,
              },
            }).run()
            localDates.add(row.localDate)
            unitSources.add(row.sourceId)
          }
          // Replaced wholesale for the sessions in this page, the same as ingest, a window
          // fetched twice legitimately revises a night's stage timeline or a run's route, and
          // merging both versions of either would interleave them. The route delete rides
          // beside the segment delete for the reason ingest.ts's writeSessions gives for
          // pairing them there too: a session whose route half survived a partial write and
          // whose segments did not (or the other way round) is worse than a session with
          // neither, and this whole unit is one savepoint, so nothing here can land half done.
          for (const row of rows) {
            tx.delete(sessionSegments).where(eq(sessionSegments.sessionId, row.id)).run()
            tx.delete(sessionRoutes).where(eq(sessionRoutes.sessionId, row.id)).run()
          }
          for (const segment of segments) tx.insert(sessionSegments).values(segment).run()
          for (const route of routes) {
            insertRoute.run(route as unknown as typeof sessionRoutes.$inferInsert)
          }
          replaceSessionSets(tx, rows.map((row) => row.id), sets)
        })
        afterUnit(committed)
        if (committed) deletions.after(written)
      }
      continue
    }

    if (planned.kind === 'observations') {
      // One mapObservations call per page, the same granularity writeObservations in runJob.ts
      // uses. Unlike samples there is no coverage or aggregate to get wrong by mapping a page on
      // its own, so there is no reason to reassemble fetch episodes the way the samples path below
      // has to.
      for (const page of planned.pages) {
        const unit = { dataType: planned.dataType, pages: 1 }
        const committed = withPage(input.client, unit, collector, () => {
          const body = input.archive.getBody(input.personId, page.id)
          const rows = mapObservations({
            dataType: t, personId: input.personId, resolveSource,
            body, rawPayloadId: page.id,
          })
          // Same lazy test the sessions path above makes, for the same reason.
          if (rows.length > 0 || carriedData(body, 'dataPoints')) counts.payloadsWithData += 1
          for (const row of rows) {
            tx.insert(observations).values(row).onConflictDoUpdate({
              target: observations.id,
              set: {
                personId: row.personId,
                sourceId: row.sourceId,
                kind: row.kind,
                startedAtMs: row.startedAtMs,
                startedAtOffsetMinutes: row.startedAtOffsetMinutes,
                endedAtMs: row.endedAtMs,
                endedAtOffsetMinutes: row.endedAtOffsetMinutes,
                localDate: row.localDate,
                value: row.value,
                rawPayloadId: row.rawPayloadId,
              },
            }).run()
            localDates.add(row.localDate)
            unitSources.add(row.sourceId)
          }
        })
        afterUnit(committed)
      }
      continue
    }

    // One mapWindowSamples call per fetch episode, not one call over the whole window group.
    // Pagination pages of a single fetch must still be mapped together, which is the reason
    // groupIntoWindows exists at all, so planUnits splits WITHIN a group rather than reverting to
    // one call per page. splitIntoEpisodes reads the episode the client recorded where there is
    // one and infers it from pageToken where there is not. But runJob calls listDataPoints once
    // per sync run, and the trailing window is re-fetched on every run by design, so two archived
    // rows sharing a window's bounds are just as often two separate fetch episodes as two pages
    // of one. Merging them into a single mapWindowSamples call would downsample across readings
    // the original sync never saw together: a minute Google revised from 60 bpm to 100 bpm
    // between two fetches would leave min 60, mean 80, max 100, n 2, where the sync itself left
    // min 100, mean 100, max 100, n 1.
    //
    // The whole episode is one unit, where the three branches above take a page each. Not an
    // inconsistency: mapWindowSamples takes a fetch episode, and isolating a page inside one
    // would mean calling it once per page, which downsamples across readings the original
    // sync deliberately kept apart - the exact failure splitIntoEpisodes exists to prevent,
    // and the comment above spells out what a blended minute costs. A dropped episode
    // therefore costs every page in it, which is why `pages` is its length rather than 1:
    // the number an operator reads has to be how much of the archive went unreplayed, not
    // how many times this loop gave up. The leading pages are left out of it: each is an
    // archived row of an earlier call, and counted with that call.
    deletions.after(writeSamples(t, planned.pages, planned.leading, replaced.pages.get(index)))
  }

  deletions.finish()
  // After everything else, which is where the rows it stores come in every later rebuild.
  for (let notes = input.live?.note() ?? []; notes.length > 0; notes = input.live!.note()) {
    for (const { dataType, pages } of notes) writeSamples(dataType, pages)
  }
  counts.deletedRows = deletions.rowsDeleted
  counts.sourceIds = sourceIds

  // The second breaker, and the one that catches what DROP_BREAKER cannot.
  //
  // A hundred consecutive drops is a threshold, so an archive smaller than a hundred units can
  // never reach it: a household member with forty archived pages, all failing for a reason
  // isFatalRebuildError's code list does not know, would be stamped current carrying an empty
  // tier 2 and have their sync resumed, with nothing separating that from a rebuild that worked.
  // This rule is what stops it passing for one.
  //
  // It fires only when the replay tried the whole archive and not one unit of it went in.
  // Categorical rather than a fraction: "not one unit committed" is a fact about the replay,
  // where any percentage would be a number nobody could defend.
  //
  // The third condition is the one that is easy to get wrong, and it was wrong here first.
  // `committedUnits` only counts units that reached withPage, and an unmappable group never
  // does - planUnits counts it into `unmappable` and plans no unit for it, so no write is ever
  // attempted. So
  // a person holding payloads of a type the catalogue retired, plus one page that will not read,
  // has committed nothing and dropped something, and the rule without this condition abandoned
  // them for it: deterministically, on every boot, which is #274's own failure restored for that
  // shape. The single marginal page is what makes it indefensible. Take it away and the same
  // person is stamped and keeps syncing, because an archive that is wholly unmappable is an
  // ordinary answer rather than a fault - no unit was tried and no error was raised, and
  // abandoning them would quarantine somebody for the crime of holding only old data. Put it
  // back and they lose every future sync as well, while their tier 2 is empty in both worlds and
  // tier 1 keeps every body either way.
  //
  // So unmappable payloads are evidence in their own right: part of this archive was accounted
  // for by an ordinary route rather than a fault, and "nothing could be replayed" is simply not
  // true of that person. It does leave one narrow case committing - an archive under a hundred
  // units, at least one unmappable page, and every unit that was tried failing. That person is
  // stamped, counted in `dropped_pages`, shown their own drop count by #276a, and replayed whole
  // by the next MAPPING_VERSION bump. Visible rather than prevented, which is the trade this
  // milestone makes everywhere else too.
  if (committedUnits === 0 && collector.droppedPages > 0 && counts.unmappable === 0) {
    throw new Error(
      `nothing could be replayed for ${input.personId}: all ${collector.droppedPages} archived `
      + 'pages the replay tried failed and none committed, so the rebuild is abandoned rather '
      + 'than stamping the person with an empty archive. The last one failed with: '
      + `${collector.lastReason ?? ''}`,
    )
  }

  // Measured against the table rather than accumulated from what each mapper call returned. The
  // trailing window is re-fetched on every sync run by design, so the same minute is commonly
  // mapped more than once and upserted onto the one row it always was; summing mapper output
  // would answer "how much work did the replay do" when the number a caller wants is "what is in
  // the database now". Every metric in ReplayCounts that a later task will surface to an operator
  // deciding whether their rebuild worked has to be this, or it is a plausible-looking lie.
  counts.samples = tx.select({ n: sql<number>`count(*)` })
    .from(samples).where(eq(samples.personRef, keys.personRef(input.personId))).get()?.n ?? 0
  counts.sessions = tx.select({ n: sql<number>`count(*)` })
    .from(sessions).where(eq(sessions.personId, input.personId)).get()?.n ?? 0
  counts.segments = tx.select({ n: sql<number>`count(*)` })
    .from(sessionSegments)
    .innerJoin(sessions, eq(sessionSegments.sessionId, sessions.id))
    .where(eq(sessions.personId, input.personId))
    .get()?.n ?? 0
  counts.routes = tx.select({ n: sql<number>`count(*)` })
    .from(sessionRoutes)
    .innerJoin(sessions, eq(sessionRoutes.sessionId, sessions.id))
    .where(eq(sessions.personId, input.personId))
    .get()?.n ?? 0
  counts.sets = tx.select({ n: sql<number>`count(*)` })
    .from(sessionSets)
    .innerJoin(sessions, eq(sessionSets.sessionId, sessions.id))
    .where(eq(sessions.personId, input.personId))
    .get()?.n ?? 0
  counts.providerDaily = tx.select({ n: sql<number>`count(*)` })
    .from(daily)
    .where(and(eq(daily.personId, input.personId), eq(daily.source, PROVIDER_SOURCE)))
    .get()?.n ?? 0
  counts.observations = tx.select({ n: sql<number>`count(*)` })
    .from(observations).where(eq(observations.personId, input.personId)).get()?.n ?? 0

  counts.localDates = [...localDates].sort()
  // Straight off the collector rather than measured against a table, unlike the five counts
  // above: what was skipped left nothing behind to count, so the collector is the only record
  // there is.
  counts.droppedPages = collector.droppedPages
  counts.drops = collector.list()
  return counts
}

interface Window {
  dataType: string
  isRollup: boolean
  pages: ArchivedPayload[]
}

/**
 * Puts the pages of a window back together.
 *
 * The archive stores one row per response, and a paginated list window is several. Grouping on
 * the data type and both window bounds reconstructs which window each page came from. It does
 * not by itself reconstruct which fetch a page came from: the trailing window is re-fetched on
 * every sync run by design, so several archived rows sharing one window's bounds are commonly
 * more than one fetch episode, not more than one page of a single fetch. splitIntoEpisodes,
 * below, is what tells those apart; this function only narrows to the right window and the right
 * call kind (list versus rollup).
 */
function groupIntoWindows(payloads: readonly ArchivedPayload[]): Window[] {
  const byKey = new Map<string, Window>()
  for (const payload of payloads) {
    const isRollup = isRollupRequest(payload.requestParams)
    const key = `${payload.dataType} ${payload.windowStartMs} ${payload.windowEndMs} ${isRollup}`
    const existing = byKey.get(key)
    if (existing) { existing.pages.push(payload); continue }
    byKey.set(key, { dataType: payload.dataType, isRollup, pages: [payload] })
  }
  return [...byKey.values()]
}

/** One withPage unit of the replay: a page, or for samples a whole fetch episode. */
interface ReplayUnit {
  /** The index of the unit's own first page in the replay order. */
  order: number
  kind: 'rollup' | 'sessions' | 'observations' | 'samples'
  dataType: string
  pages: ArchivedPayload[]
  /** Pages mapped ahead of `pages` but not counted as the unit's own. Only ever set for samples. */
  leading: ArchivedPayload[]
}

/**
 * Turns the window groups into the units the replay runs, in the order they were stored.
 *
 * Grouping by window is still what puts a call's pages back together, but it cannot be the replay
 * order: a person's timezone changing gives the same date different window bounds, so one date's
 * fetches land in two groups, and walking group by group replays a later fetch before an earlier
 * one. The sync wrote every fetch as it arrived, so the last write onto a minute was the last to
 * arrive, and a rebuild has to end on the same one. Sorting the units on their first page's
 * position in inReplayOrder gives that. The sort is stable, so units that share a
 * first page keep group and then target order.
 */
function planUnits(
  groups: Window[],
  position: ReadonlyMap<string, number>,
  nextPageTokenOf: (page: ArchivedPayload) => string | null,
): { units: ReplayUnit[], unmappable: number } {
  const units: ReplayUnit[] = []
  let unmappable = 0
  const orderOf = (page: ArchivedPayload): number => position.get(page.id)!
  for (const group of groups) {
    const t = dataTypeById(group.dataType)
    // A data type the catalogue no longer describes leaves payloads nobody can map. Counted and
    // reported rather than thrown, because one retired type must not cost a person the rebuild
    // of every other type they have. The bodies stay in tier 1 either way.
    if (t === undefined) { unmappable += group.pages.length; continue }

    if (group.isRollup) {
      for (const page of group.pages) {
        units.push({
          order: orderOf(page), kind: 'rollup', dataType: group.dataType, pages: [page], leading: [],
        })
      }
      continue
    }

    // ECG (and any future type like it) names one primary target plus alsoTargets, and one
    // archived page has to replay into each: the replay used to run only for t.target,
    // which is what let a rebuild delete the alsoTargets rows a live sync had written and never
    // put them back. runJob.ts's writeFor has the identical shape and the identical reason
    // (runJob.ts:154): every mapper already accepts a foreign-looking dataType through its own
    // "target is mine, or alsoTargets includes mine" guard, so planning one unit per named
    // target is the other half of that contract.
    for (const target of [t.target, ...(t.alsoTargets ?? [])]) {
      if (target === 'sessions' || target === 'observations') {
        for (const page of group.pages) {
          // An upgrade notes readings only (LiveReadings). The rest of that answer is as old as it was.
          if (repeatedPoints(page.requestParams)) continue
          units.push({
            order: orderOf(page), kind: target, dataType: group.dataType, pages: [page], leading: [],
          })
        }
        continue
      }
      for (const episode of splitIntoEpisodes(group.pages)) {
        units.push({
          order: orderOf(episode[0]!), kind: 'samples', dataType: group.dataType, pages: episode,
          leading: withLeadingPages(episode, group.pages, position, nextPageTokenOf),
        })
      }
    }
  }
  units.sort((a, b) => a.order - b.order)
  return { units, unmappable }
}

/**
 * What the deletions of a replay need to know of each unit, above all the deletions it ended.
 *
 * Such a deletion is repeated at its own time, before the page that brought the record back. If that
 * page then turned out not to replay, the deletion would have taken the older reading and nothing
 * would put the record back. So each noted page is mapped once ahead, writing nothing, and its
 * deletions count only when that works and the page still names the record. Few pages have a note.
 * A page that maps but whose rows the database refuses is not caught here.
 */
function endedDeletions(
  input: ReplayInput, units: readonly ReplayUnit[], { writtenAt }: ArchiveOrder,
): ReplayedAnswer[] {
  // A page can be in more than one unit, and is written first in the first.
  const seen = new Set<string>()
  // By answer and not by unit: one that came again many times is read once.
  const read = new Map<string, ReadonlySet<string>>()
  return units.map((unit) => {
    const noted = unit.pages.flatMap((page) => {
      if (seen.has(page.id)) return []
      seen.add(page.id)
      return liftedBy(page.requestParams)
    })
    const names = noted.length > 0 ? namesOfReplayable(input, unit) : undefined
    return {
      dataType: unit.dataType, fetchedAtMs: unit.pages[0]!.fetchedAtMs, writtenAt: writtenAt(unit.pages[0]!),
      ended: noted.filter((d) => names!.has(d.recordId)),
      ofUpgrade: repeatedPoints(unit.pages[0]!.requestParams) !== undefined,
      names: () => {
        const key = answerKeyOf(unit)
        const known = read.get(key) ?? new Set(namesOn(input, unit))
        read.set(key, known)
        return known
      },
    }
  })
}

/**
 * The units that need no write of their own, because a later one writes exactly the same rows.
 *
 * A phone and Google that disagree on a value both send their answer again and again, and each time
 * is a row of the archive. A whole day of heart rate for every one of them would make a rebuild many
 * times as long, while only the last of a run of equal answers decides what is stored.
 *
 * What lies between the two must not depend on the earlier one:
 * - A record that is one reading can be moved, and the move takes what stood at the old place. So an
 *   answer of such a type counts only when it names no record.
 * - A series record is never moved, and its link only widens. What a deletion takes does depend on the
 *   links of that moment, so for a series no deletion of its type may lie between them.
 *
 * Both read the same archived bodies, so when the later one cannot be replayed neither can this one.
 */
function replacedUnits(
  input: ReplayInput, units: readonly ReplayUnit[], deletions: DeletionReplay,
): { has: (index: number) => boolean, pages: ReadonlyMap<number, number> } {
  const skipped = new Set<number>()
  // How many archived pages the unit that is written also stands for.
  const pages = new Map<number, number>()
  const later = new Map<string, number>()
  const named = new Map<string, boolean>()
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i]!
    if (unit.kind !== 'samples') continue
    const key = answerKeyOf(unit)
    const next = later.get(key)
    if (next !== undefined) {
      let free: boolean
      if (SERIES_METRICS.has(dataTypeById(unit.dataType)!.metric)) free = !deletions.takesBetween(i, next, unit.dataType)
      else {
        if (!named.has(key)) named.set(key, namesOn(input, unit)?.length !== 0)
        free = !named.get(key)!
      }
      if (free) {
        skipped.add(i)
        pages.set(next, (pages.get(next) ?? 0) + unit.pages.length)
        continue
      }
    }
    later.set(key, i)
  }
  return { has: (index) => skipped.has(index), pages }
}

/** What a unit writes of a page of its own: the answer, or only the points an upgrade noted. */
function ownBodyOf(input: ReplayInput, page: ArchivedPayload): string {
  const body = input.archive.getBody(input.personId, page.id)
  const points = repeatedPoints(page.requestParams)
  return points === undefined ? body : pickPoints(body, points)
}

/** The same for two units that write the same answer. */
function answerKeyOf(unit: ReplayUnit): string {
  const parts = unit.pages.map((page) => JSON.stringify(repeatedPoints(page.requestParams)) ?? '')
  return `${unit.dataType} ${[...unit.leading, ...unit.pages].map(answerRowOf).join(' ')} ${parts.join('')}`
}

/** The names on a unit's pages and the ones ahead of them, or undefined when one cannot be read. */
function namesOn(input: ReplayInput, unit: ReplayUnit): string[] | undefined {
  try {
    return namesIn([
      ...unit.leading.map((page) => ({ body: input.archive.getBody(input.personId, page.id) })),
      ...unit.pages.map((page) => ({ body: ownBodyOf(input, page) })),
    ])
  } catch (error) {
    if (isFatalRebuildError(error)) throw error
    return undefined
  }
}

/** The names on a unit's pages, or none when the unit cannot be read or mapped. */
function namesOfReplayable(input: ReplayInput, unit: ReplayUnit): Set<string> {
  // planUnits only plans a unit for a type the catalogue still describes.
  const dataType = dataTypeById(unit.dataType)!
  // The registry would create a source, and nothing here is kept.
  const { personId } = input
  const resolveSource = (): string => ''
  try {
    const read = (page: ArchivedPayload) => ({ body: input.archive.getBody(personId, page.id), rawPayloadId: page.id })
    const pages = unit.pages.map(read)
    if (unit.kind === 'samples') {
      mapWindowSamples({ dataType, personId, resolveSource, pages: [...unit.leading.map(read), ...pages] })
    } else if (unit.kind === 'sessions') {
      for (const page of pages) mapSessions({ dataType, personId, resolveSource, ...page })
    } else if (unit.kind === 'observations') {
      for (const page of pages) mapObservations({ dataType, personId, resolveSource, ...page })
    }
    return new Set(namesIn(pages))
  } catch (error) {
    if (isFatalRebuildError(error)) throw error
    return new Set()
  }
}

/**
 * The leading pages of a recorded fetch that the archive deduplicated away, found again.
 *
 * RawArchive.put stores a body once per person, so a re-fetch whose first page came back byte
 * identical archives no row for it: the call's own rows begin at a continuation page. The sync
 * still mapped that first page together with the rest of the call, and per minute downsampling
 * runs across a call, so a minute split between the first page and a changed later one came out
 * as the blend of both. Replaying only the rows the call archived leaves the later page alone in
 * that minute, and the rebuild quietly differs from what the sync wrote.
 *
 * A continuation page records the token it was asked with, and the page before it in the same
 * call answered with that token as its nextPageToken. The deduplicated page is the row it was
 * stored as, which an earlier call archived, so the latest page of the window fetched before
 * this one that answered with the right token is the page this call saw. Repeated while the
 * earliest page so far is itself a continuation, since more than one leading page can have been
 * deduplicated, and stopped when nothing matches.
 *
 * The latest matching page is taken, and that can be the wrong body when a value flips back. A
 * window whose first page read A, then B, then A again holds one row for A, stored at the first
 * fetch, and one for B. If A and B answered the same token, the third call's continuation matches
 * B as the latest page before it, though the call began with A, whose row sits further back.
 * Nothing in the archive tells the two apart. That holds for sessions and observations outside
 * DELETION_CHECKED_TYPES, and for rows from before repeats were stored: for readings
 * `archiveForReplay` gives a returning page a row again unless this function finds the right one.
 *
 * Only for a recorded episode, whose pages are known to be one call, and only when none of its
 * own pages is a first page: an episode that holds its own start deduplicated nothing at the
 * front, whatever order its pages were archived in. An inferred episode is left alone, since
 * the pageToken inference already decides where it starts.
 */
function withLeadingPages(
  episode: ArchivedPayload[],
  windowPages: readonly ArchivedPayload[],
  position: ReadonlyMap<string, number>,
  nextPageTokenOf: (page: ArchivedPayload) => string | null,
): ArchivedPayload[] {
  const first = episode[0]
  // The points of a page that an upgrade noted are all that is written of that answer.
  if (first === undefined || first.fetchEpisodeId === null || repeatedPoints(first.requestParams)) return []
  if (episode.some((page) => isEpisodeStart(page.requestParams))) return []

  const leading: ArchivedPayload[] = []
  let earliest = first
  while (!isEpisodeStart(earliest.requestParams)) {
    const token = requestedPageToken(earliest.requestParams)
    if (token === null) break
    const before = position.get(earliest.id)!
    let found: ArchivedPayload | undefined
    for (let i = windowPages.length - 1; i >= 0; i--) {
      const candidate = windowPages[i]!
      if (position.get(candidate.id)! >= before) continue
      if (nextPageTokenOf(candidate) === token) { found = candidate; break }
    }
    if (found === undefined) break
    leading.unshift(found)
    earliest = found
  }
  return leading
}

/**
 * Which call fetched this payload. dailyRollUpDataPoints records a range and the list call
 * records a filter, and several data types answer both, so nothing else in the row can say.
 * An unparseable or unrecognised params blob reads as a list, which is what every payload
 * written before the rollup methods existed is.
 */
function isRollupRequest(requestParams: string): boolean {
  try {
    const parsed: unknown = JSON.parse(requestParams)
    return typeof parsed === 'object' && parsed !== null && 'range' in parsed
  } catch {
    return false
  }
}

/**
 * Splits one window's list pages back into the fetch episodes that produced them.
 *
 * A page archived by a client that records its fetch episode carries the id of the call it came
 * from, and pages sharing that id are one call no matter what else the row says. Reading the
 * grouping beats deriving it, and the three ways deriving it goes wrong are all real (issue 54):
 * a re-fetch whose first page was deduplicated leaves no null token to start its episode at, two
 * pages archived in the same millisecond are ordered by a random row id that can put a
 * continuation ahead of its own start, and a person moving west gives the same date earlier
 * window bounds. Each one silently merges a correction with the reading it corrects, and because
 * daily means are weighted by n, one blended minute reweights a whole day.
 *
 * A page whose id is null is not a gap. It is a row archived before the column existed, and a
 * live instance holds months of them: tier 1 is the only copy of what the API ever said, so those
 * rows must keep replaying exactly as they did, through the pageToken inference below. Both kinds
 * appear in the same window group for as long as the oldest windows survive, so the two rules run
 * side by side rather than one replacing the other.
 *
 * The inference: client.ts writes pageToken: pageToken ?? null on every archived list page, so
 * null marks the first page of a fetch and a string marks a continuation of the fetch before it.
 * inReplayOrder keeps the pages in the order they were stored, and a paginated fetch is sequential, so
 * walking the array in order and starting a new episode at every null boundary recovers the
 * original calls: pagination pages of one fetch stay together, which is the reason
 * groupIntoWindows groups by window at all, and two separate fetches of the same window split
 * apart instead of being downsampled as if they were one call.
 *
 * Either way a window re-fetched later really does replay after, and correct, the episode before
 * it, because there is an "after": each episode is its own mapWindowSamples call and its own
 * round of upserts, in the order inReplayOrder gives. Episodes are emitted in the order their
 * first page appears, which for a recorded id is the order the calls themselves ran in.
 *
 * If a re-fetch's first page came back byte-identical to what was already archived, RawArchive.put
 * deduplicated it and no new row exists at all. The stored row stays with the episode that first
 * archived it, and this function returns the re-fetch as only the pages it did add. That is not
 * all the call mapped, since the sync downsampled the deduplicated page together with the rest,
 * so withLeadingPages finds it again for a recorded episode and the replay maps it in front.
 * For readings that is only an unchanged page: when writing the answer again changed something,
 * each of its pages has a row of its own that names the first one (RawArchive.repeat).
 */
function splitIntoEpisodes(pages: readonly ArchivedPayload[]): ArchivedPayload[][] {
  const episodes: ArchivedPayload[][] = []
  const recorded = new Map<string, ArchivedPayload[]>()
  // The inferred episode still open, if any. A page carrying an id closes it: the two rules must
  // not pour pages into each other's episodes, and a continuation token on a recorded page says
  // nothing about a call whose pages were never given ids.
  let inferred: ArchivedPayload[] | null = null

  for (const page of pages) {
    if (page.fetchEpisodeId !== null) {
      inferred = null
      const existing = recorded.get(page.fetchEpisodeId)
      if (existing) { existing.push(page); continue }
      const episode = [page]
      recorded.set(page.fetchEpisodeId, episode)
      episodes.push(episode)
      continue
    }
    if (inferred === null || isEpisodeStart(page.requestParams)) {
      inferred = [page]
      episodes.push(inferred)
      continue
    }
    inferred.push(page)
  }
  return episodes
}

/**
 * True for the first page of a fetch, false for a continuation page. A params blob with no
 * pageToken key at all, or one this cannot parse, defaults to true: treating an unrecognised page
 * as the start of its own episode never merges readings the original sync kept apart, which is
 * the failure mode this whole function exists to avoid.
 */
function isEpisodeStart(requestParams: string): boolean {
  try {
    const parsed: unknown = JSON.parse(requestParams)
    if (typeof parsed !== 'object' || parsed === null) return true
    return !('pageToken' in parsed) || (parsed as { pageToken: unknown }).pageToken === null
  } catch {
    return true
  }
}
