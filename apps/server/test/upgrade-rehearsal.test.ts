// The upgrade path, walked end to end: an old database migrated to head, rebuilt from its own
// archive, offered to the reclaim, backed up, and restored over itself.
//
// Every one of those five things has a unit test of its own. None of them has ever been run in
// sequence by anything but a person, by hand, against a copy of a real instance - which is how
// this milestone found three defects that exist only on the upgrade path, one of them capable of
// bricking an instance. This file is that person.
//
// The asymmetry below is the design rather than an accident. The **old** database is built here,
// by replaying the repository's own migrations 0000 to 0015 and recording them the way drizzle's
// migrator records them. The **upgrade** is `openHaelan`, the function a user's boot calls, and
// `migrateToLatest` underneath it, which hardcodes its migrations folder on purpose: a boot that
// can be pointed at a different migration set is a boot that can be pointed at the wrong one. So
// only the fixture building is bespoke, and the thing under test is the real thing.
//
// No timing assertion appears anywhere in this file. What survives each step is the question;
// how long a step took is not, and three flaky-test incidents on this project came from
// answering the second one on a shared runner.

import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ASLEEP_STAGES, DATABASE_FILENAME, DeriveQueue, EventStore, NoteStore, OverrideStore,
  PeopleStore, RawArchive, SourceRegistry, closeDatabase, declaredColumnDefaults, listBackups,
  createTestDatabase, openDatabase, openHaelan, readSamples, runBackup, runRebuild, schema, seedArchive, seedPerson, vacuumIfBloated,
} from '@haelan/core'
import type { Database, SampleText } from '@haelan/core'
import { sampleTarget } from '@haelan/core/target-key'

const PERSON = 'p1'
const SEED_DAYS = 14
const SEED_END = Date.parse('2026-03-01T00:00:00Z')
const NOW = Date.parse('2026-03-01T09:00:00Z')

// The last migration the old database gets. 0016 is the one an upgrading user has not run yet:
// it drops `samples` outright and recreates it keyed on integers, which is the whole reason the
// rebuild in step 3 has anything to do.
const LAST_OLD_TAG = '0015_common_black_widow'
const MIGRATIONS_DIR = fileURLToPath(new URL('../../../packages/core/drizzle/', import.meta.url))

// What the seed's heart-rate payloads claim recorded them: `samplePoint`'s own default. The
// override written below names the source id derived from this, so if the seed ever starts
// passing a descriptor of its own the override stops resolving and step 3 says so.
const SEED_HEART_RATE_SOURCE = { platform: 'FITBIT', recordingMethod: 'PASSIVELY_MEASURED' }

// The reading the person threw out: seven days before the end of the seeded span, at noon. The
// seed writes one heart-rate point an hour carrying a '0s' offset, so this instant is a real
// reading and the local day it belongs to is the UTC one.
const OVERRIDDEN_AT_MS = SEED_END - 7 * 86_400_000 + 12 * 3_600_000
const OVERRIDDEN_LOCAL_DATE = '2026-02-22'

// Everything a rebuild cannot regenerate. `people` and `sources` are the rows the rest hang off,
// `raw_payloads` is the archive the rebuild reads back, and `overrides`, `notes` and `events` are
// the household's own writing - the only rows in this database whose loss is permanent.
const TIER_1 = ['people', 'sources', 'raw_payloads', 'companion_deletions', 'overrides', 'notes', 'events'] as const

// Tier 1 tables a migration created after LAST_OLD_TAG: absent from the old database, so there is
// nothing to compare across the migration, only a table that must exist, empty, afterwards.
const CREATED_SINCE = ['companion_deletions'] as const

// What a rebuild is allowed to touch of tier 1, and therefore what step 3 leaves out of its
// comparison: the version stamp on `people` is the rebuild's own record that it ran, and the
// replay legitimately adds the `sources` row the moods payloads describe. Everything else on the
// list above has to come through both the migration and the rebuild untouched.
const UNTOUCHED_BY_A_REBUILD = ['raw_payloads', 'companion_deletions', 'overrides', 'notes', 'events'] as const

// A name the household member typed on the heart-rate source before the upgrade. Tier-1 by any
// definition - nobody can regenerate a name somebody typed - even though no table in TIER_1
// holds it: aliases and rankings live beside sources, not inside the list above, and
// runRebuild's own dropUnreferencedSources deletes both for a source it decides went stale.
// Named on SEED_HEART_RATE_SOURCE's source specifically because that source stays referenced by
// real samples after step 3, so a rebuild that dropped it anyway - the false positive this
// guards against - is the thing this constant exists to catch.
const SOURCE_ALIAS = 'The good watch'

// A row in each of `daily`, `sessions` and `observations` from before the upgrade, so "the
// rebuild replaced what was there" in step 3 is tested against something rather than an empty
// table. The local date is outside any year the seed or the fixture ever writes, so its
// continued presence after step 3 could not be mistaken for a row the rebuild produced.
const STALE_LOCAL_DATE = '1999-12-31'
const STALE_SESSION_ID = 'stale-pre-upgrade-session'
const STALE_OBSERVATION_ID = 'stale-pre-upgrade-observation'

type Rows = Record<string, unknown[]>

const rowsOf = (db: Database, tables: readonly string[]): Rows => Object.fromEntries(
  tables.map((t) => {
    const cols = columnsOf(db, t)
    if (cols.length === 0) return [t, []]
    return [t, db.$client.prepare(`select * from ${t} order by ${cols.includes('id') ? 'id' : 'rowid'}`).all()]
  }),
)

// sqlite's own column list for a table, in declaration order. Read from the database itself
// rather than from either schema module, so that "which columns are new" below is answered by
// what the two databases actually contain and not by a list this file would otherwise have to
// keep in sync by hand.
const columnsOf = (db: Database, table: string): string[] =>
  (db.$client.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name)

const countOf = (db: Database, table: string): number =>
  (db.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n

// How many migrations the repository's history holds, read the same way buildOldDatabase reads
// it below: `_journal.json`'s entry count, not a literal. A literal here goes stale on the next
// migration and fails a test about the upgrade path for a reason that has nothing to do with
// upgrading.
const journalEntryCount = (): number => {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { tag: string, when: number }[] }
  return journal.entries.length
}

const countWhere = (db: Database, table: string, where: string, ...params: unknown[]): number =>
  (db.$client.prepare(`select count(*) as n from ${table} where ${where}`).get(...params) as { n: number }).n

// Sorted, so an assertion is about which values are present and never about however sqlite
// happened to return them.
const namesOf = (db: Database, query: string): string[] =>
  (db.$client.prepare(query).all() as { name: string }[]).map((r) => r.name).sort()

// A grouped count, for the samples-per-metric and daily-rows-per-metric breakdowns below: a
// total moving is a question, and a total that moved because one metric grew while another
// shrank by the same amount would leave the question unanswerable from the total alone.
const countsByKey = (db: Database, query: string): Record<string, number> => Object.fromEntries(
  (db.$client.prepare(query).all() as { key: string, n: number }[]).map((r) => [r.key, r.n]),
)

// One sample's value, read back through the same text-keyed shape the mapper produced it in
// (readSamples, via SampleKeys) rather than a raw join against the ref columns this file would
// otherwise have to reimplement by hand.
const sampleValue = (rows: readonly SampleText[], input: {
  sourceId: string, metric: string, utcMs: number, agg: SampleText['agg'],
}): number | null => {
  const row = rows.find((r) => r.sourceId === input.sourceId && r.metric === input.metric
    && r.utcMs === input.utcMs && r.agg === input.agg)
  if (!row) throw new Error(`no ${input.metric}/${input.agg} sample at ${input.utcMs}`)
  return row.value
}

/**
 * A database at migration `throughTag`, built by replaying the repository's own migration files.
 *
 * Drizzle's own `migrate()`, pointed at a temp folder holding a trimmed journal, would be the
 * obvious way to do this - but `drizzle-orm` is `@haelan/core`'s dependency and this package does
 * not declare it, the same constraint `v1-etag.test.ts` already works around. Declaring it here
 * for one fixture would put a package into `@haelan/server` that nothing it ships uses, and drag
 * an unrelated dependency-resolution change through the lockfile with it.
 *
 * What is reproduced instead is small, and it is checked immediately. Drizzle decides what to
 * apply purely by comparing each journal entry's `when` against the newest `created_at` in
 * `__drizzle_migrations` - the hash it records is written and never read back - so one row per
 * applied migration carrying its journal timestamp is the whole of the bookkeeping. And a fixture
 * that got that wrong cannot pass quietly: `migrateToLatest` runs against this same file moments
 * later and would either replay 0000 and throw on a table that already exists, or skip 0016 and
 * leave the rebuild reading a `samples` table with no `person_ref` column. Step 2 pins the
 * migration count for the same reason.
 */
function buildOldDatabase(dir: string, throughTag: string): Database {
  const db = openDatabase(dir)
  try {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: { tag: string, when: number }[] }
    const cut = journal.entries.findIndex((e) => e.tag === throughTag)
    if (cut < 0) throw new Error(`the migration history has no ${throughTag}`)

    const client = db.$client
    client.exec(
      'CREATE TABLE IF NOT EXISTS __drizzle_migrations '
      + '(id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)',
    )
    const record = client.prepare(
      'INSERT INTO __drizzle_migrations ("hash", "created_at") VALUES (?, ?)',
    )
    // One transaction around the whole history, which is what drizzle's migrator does, and which
    // matters for more than tidiness: 0003 asks for `PRAGMA foreign_keys=OFF`, sqlite ignores that
    // inside a transaction, and applying these statements loose would therefore exercise a foreign
    // key regime no boot has ever run them under.
    client.transaction(() => {
      for (const entry of journal.entries.slice(0, cut + 1)) {
        const sql = readFileSync(join(MIGRATIONS_DIR, `${entry.tag}.sql`), 'utf8')
        // The same separator drizzle's own `readMigrationFiles` splits on. Blank pieces are
        // dropped only because sqlite refuses a statement with nothing in it; no file in the
        // history has one today, and skipping them changes no SQL that runs.
        for (const statement of sql.split('--> statement-breakpoint')) {
          if (statement.trim().length > 0) client.exec(statement)
        }
        record.run(createHash('sha256').update(sql).digest('hex'), entry.when)
      }
    })()
    return db
  } catch (err) {
    // openDatabase already holds the file handle and the WAL lock, which is the hazard openHaelan
    // guards against for the same reason: a fixture that threw halfway must not leave a handle
    // behind that blocks the next open.
    closeDatabase(db)
    throw err
  }
}

/**
 * Puts a backup file back over the live database, which is what the restore procedure is: there
 * is no `runRestore`, because a restore is an operator copying one file while nothing is running.
 *
 * The write-ahead log and its shared-memory file describe the database being replaced, not the
 * one being copied in. Left in place, sqlite replays them onto the restored file at the next open
 * and the restore quietly undoes itself - which is exactly the "a restore that appears to work
 * and does not" this test exists to catch, so it must not be able to happen here by accident
 * either.
 */
function restoreOver(dir: string, backupPath: string): void {
  const live = join(dir, DATABASE_FILENAME)
  rmSync(`${live}-wal`, { force: true })
  rmSync(`${live}-shm`, { force: true })
  copyFileSync(backupPath, live)
}

/**
 * Every column the migrations after `LAST_OLD_TAG` add WITH a declared default, keyed by
 * `table.column` to the literal that default was written as. Scanned out of the migration SQL
 * rather than read off the schema module, because this file's own subject is what the migrations
 * did to an old database: a default the schema declares and the migration does not write is
 * exactly the drift the backfill check below has to see.
 *
 * Only an ADD COLUMN's own tail counts, keyed by its own table. A default anywhere else in a
 * statement would belong to a column being created in a table this walk does not carry rows
 * across, and reading one out of a multi-line CREATE TABLE would attribute it to whichever ADD
 * COLUMN happened to come next. Keying table-blind would do the same across tables: two tables
 * gaining the same column name would compare the wrong pair.
 *
 * The journal is read here as well as at the top of the test, which is deliberate: the two reads
 * answer different questions (this one, which columns arrived with a default; that one, where the
 * fixture stopped), and sharing a variable between them would make the second answer depend on the
 * first having been taken.
 */
function addedColumnDefaults(): Map<string, string> {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8'),
  ) as { entries: { tag: string }[] }
  const cut = journal.entries.findIndex((e) => e.tag === LAST_OLD_TAG)
  const defaults = new Map<string, string>()
  for (const entry of journal.entries.slice(cut + 1)) {
    const sql = readFileSync(join(MIGRATIONS_DIR, `${entry.tag}.sql`), 'utf8')
    for (const match of sql.matchAll(/ALTER\s+TABLE\s+`(\w+)`\s+ADD\s+`(\w+)`[^;]*?\bDEFAULT\s+('?[\w.]+'?)/gi)) {
      defaults.set(`${match[1]}.${match[2]}`, match[3]!.replace(/^'|'$/g, ''))
    }
  }
  return defaults
}

describe('the upgrade path', () => {
  it('carries tier 1 from an old schema through rebuild, reclaim, backup and restore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'haelan-rehearsal-'))
    // Every sqlite handle this walk opens, so the cleanup at the end can close whichever one was
    // still live when an assertion failed. Without it a failure halfway leaves the file open, the
    // temp directory refuses to go on Windows, and the EPERM from removing it replaces the
    // assertion error that actually mattered - which is how the first draft of this test reported
    // a permissions problem instead of the row it had got wrong.
    const openHandles = new Set<() => void>()
    const track = (close: () => void): (() => void) => {
      const once = (): void => { openHandles.delete(once); close() }
      openHandles.add(once)
      return once
    }
    try {
      // ---- 1. An instance as it stood before the upgrade -----------------------------------
      const old = buildOldDatabase(dir, LAST_OLD_TAG)
      const closeOld = track(() => closeDatabase(old))
      // Not `seedPerson`: that shared fixture inserts through head's `people` schema, and
      // drizzle's sqlite insert always lists every column the schema module declares, filling in
      // NULL or a default for whatever `.values()` left out (see `buildInsertQuery` in
      // `drizzle-orm/sqlite-core/dialect.js`). `old` only has the columns `LAST_OLD_TAG` created.
      // The two lists happened to match for as long as every column `people` ever gained landed
      // at or before `LAST_OLD_TAG` - `built_mapping_version`/`built_derivation_version` in 0006,
      // `ref` in 0015 itself - so this is the first migration to add a column after the cutoff,
      // and the first row here that has to be a raw insert for the same reason `oldSamples`,
      // `daily`, `sessions` and `observations` below already are: naming only the columns that
      // existed at `LAST_OLD_TAG`.
      old.$client.prepare(
        'insert into people (id, display_name, timezone, created_at_ms) values (?, ?, ?, ?)',
      ).run(PERSON, PERSON, 'Europe/Amsterdam', 0)

      // Resolved through the real registry rather than spelled out here, because a source id is
      // derived from the person and the payload's descriptor precisely so that a rebuild
      // reconstructs it. That property is what lets an override written today still name a row
      // regenerated tomorrow, and it is what step 3 checks. In a database of today, whose tables the
      // registry reads, and the row it wrote there is copied over.
      const today = createTestDatabase()
      let sourceId: string
      try {
        seedPerson(today.db, PERSON)
        sourceId = new SourceRegistry(today.db).resolve(PERSON, SEED_HEART_RATE_SOURCE, NOW)
        const row = today.db.$client.prepare('select * from sources where id = ?').get(sourceId) as Record<string, unknown>
        const columns = columnsOf(old, 'sources')
        old.$client.prepare(`insert into sources (${columns.join(', ')}) values (${columns.map(() => '?').join(', ')})`)
          .run(...columns.map((column) => row[column]))
      } finally {
        today.cleanup()
      }

      seedArchive({
        archive: new RawArchive(old), personId: PERSON, days: SEED_DAYS, endMs: SEED_END,
      })

      // Rows in the old, text-keyed `samples`, so that "samples is empty afterwards" in step 2 is
      // a statement about the migration rather than about a table that was empty either way.
      const oldSamples = old.$client.prepare(
        'insert into samples (person_id, source_id, metric, utc_ms, tz_offset_minutes, agg, value,'
        + ' n, raw_payload_id) values (?, ?, ?, ?, 0, ?, ?, 1, null)',
      )
      for (const minute of [9, 10, 11]) {
        oldSamples.run(PERSON, sourceId, 'heart_rate', OVERRIDDEN_AT_MS + minute * 60_000, 'avg', 61)
      }
      expect(countOf(old, 'samples')).toBe(3)

      // One row in each of daily, sessions and observations from before the upgrade - written
      // straight into the old, text-keyed schema the same way oldSamples above is, since these
      // three tables are untouched between LAST_OLD_TAG and head. "The rebuild replaced what was
      // there" in step 3 means nothing against a table that started empty; this gives it
      // something to replace. STALE_LOCAL_DATE is outside any year this file writes, so the row
      // surviving the rebuild could not be mistaken for one the seed produced.
      old.$client.prepare(
        'insert into daily (person_id, local_date, metric, agg, source, value, coverage,'
        + ' source_mix, derivation_version, updated_at_ms) values (?, ?, ?, ?, ?, ?, ?, null, 0, ?)',
      ).run(PERSON, STALE_LOCAL_DATE, 'weight', 'raw', sourceId, 999_999, 1, NOW)
      old.$client.prepare(
        'insert into sessions (id, person_id, source_id, kind, external_id, start_ms,'
        + ' start_offset_minutes, end_ms, end_offset_minutes, local_date, attrs, raw_payload_id)'
        + ' values (?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?, null)',
      ).run(STALE_SESSION_ID, PERSON, sourceId, 'sleep', STALE_SESSION_ID, 3_600_000, STALE_LOCAL_DATE, '{}')
      old.$client.prepare(
        'insert into observations (id, person_id, source_id, kind, started_at_ms,'
        + ' started_at_offset_minutes, ended_at_ms, ended_at_offset_minutes, local_date, value,'
        + ' raw_payload_id) values (?, ?, ?, ?, 0, 0, null, null, ?, ?, null)',
      ).run(STALE_OBSERVATION_ID, PERSON, sourceId, 'mood', STALE_LOCAL_DATE, 'STALE')

      // The three rows a rebuild cannot put back. Written through their own stores, because a
      // real instance has no other door onto them, and an override in particular is validated and
      // queued on the way in.
      const targetKey = sampleTarget({
        source: sourceId, metric: 'heart_rate', utcMs: OVERRIDDEN_AT_MS,
      })
      const deriveQueue = new DeriveQueue(old)
      const overrideId = new OverrideStore(old, deriveQueue).put({
        personId: PERSON, scope: 'sample', targetKey, action: 'exclude',
        reason: 'the strap was loose', nowMs: NOW,
      })
      new NoteStore(old).put({
        personId: PERSON, localDate: OVERRIDDEN_LOCAL_DATE, body: 'slept badly', nowMs: NOW,
      })
      new EventStore(old).add({
        personId: PERSON, kind: 'illness', startedAtMs: OVERRIDDEN_AT_MS,
        startedAtOffsetMinutes: 0, note: 'a cold',
      })

      // A name and a ranking the household typed onto the heart-rate source before the upgrade.
      // Neither lives in a TIER_1 table, and both are exactly as unrecoverable as the rows that
      // do: nobody can regenerate a name somebody typed, and runRebuild's own
      // dropUnreferencedSources deletes both for a source it decides went stale. This source
      // stays referenced by real samples after step 3, so it must not be one of them.
      //
      // Written straight into the old schema's tables rather than through SourcePriorityStore or
      // SourceAliasStore: both stores are built against the current, integer-keyed `samples`
      // table (SourcePriorityStore.put reads it to mark days dirty), which does not exist yet on
      // this side of the migration. `source_priority` and `source_aliases` themselves are
      // untouched between LAST_OLD_TAG and head, the same as daily, sessions and observations
      // above, so a raw insert is what oldSamples already does for exactly this reason.
      old.$client.prepare(
        'insert into source_priority (person_id, metric, source_id, rank) values (?, ?, ?, 0)',
      ).run(PERSON, 'heart_rate', sourceId)
      old.$client.prepare(
        'insert into source_aliases (person_id, source_id, alias, updated_at_ms) values (?, ?, ?, ?)',
      ).run(PERSON, sourceId, SOURCE_ALIAS, NOW)

      const tier1Before = rowsOf(old, TIER_1)
      // Read while `old` is still the pre-migration file, so step 2's comparison below can tell
      // "a column the migration added" from "a column that was already there" from the databases
      // themselves rather than from a list this file would have to update by hand every time
      // `people` or another TIER_1 table gains one.
      const tier1OldColumns = Object.fromEntries(TIER_1.map((t) => [t, columnsOf(old, t)]))
      closeOld()

      // ---- 2. The boot a user actually gets ------------------------------------------------
      const instance = openHaelan(dir, {})
      const closeInstance = track(() => { instance.close() })
      const db = instance.db

      // Row for row, not table by table: a migration that rewrote a note's body or dropped an
      // event's offset would leave every count intact.
      //
      // Asymmetric on purpose, because migration 0018 is the first one since this file was
      // written to add a column to a TIER_1 table, and `select *` on both sides would otherwise
      // go blind the moment one exists: the after-rows would carry it and the before-rows would
      // not, so a plain toEqual would fail for a reason that has nothing to do with data loss.
      // Stopping at the intersection of old and new columns would dodge that, but it would also
      // let a migration that added a column and silently backfilled it with the wrong value pass
      // this test forever - and "did tier 1 survive untouched" is the one question this line
      // exists to answer. So it checks both halves instead. `tier1OldColumns` came from `old`
      // itself before it closed, which is what makes a column the migration *dropped* fail here
      // too: it simply is not in that list, so the projection below still expects it and sqlite
      // throws no such column.
      for (const t of TIER_1) {
        if ((CREATED_SINCE as readonly string[]).includes(t)) {
          expect(columnsOf(db, t).length, `${t}: the migration did not create it`).toBeGreaterThan(0)
          expect(countOf(db, t), `${t}: created with rows in it`).toBe(0)
          continue
        }
        const oldCols = tier1OldColumns[t]!
        const newCols = columnsOf(db, t)
        const addedCols = newCols.filter((c) => !oldCols.includes(c))
        const quoted = (cols: string[]): string => cols.map((c) => `\`${c}\``).join(', ')

        // Half one: every column the old database had, identical after the upgrade.
        const projected = db.$client.prepare(
          `select ${quoted(oldCols)} from ${t} order by id`,
        ).all()
        expect(projected, `${t}: a column present before the upgrade changed`).toEqual(tier1Before[t])

      // Half two: every column the migration added carries its own declared default on a row that
      // predates it, and null if it declared none.
      //
      // This check began as "an added column must be null on a pre-existing row", which was right
      // while every added column was nullable. It is not right for a NOT NULL column with a
      // default, and that is now a real shape rather than a hypothetical one: `people` gained
      // sleep_target_minutes as `notNull().default(480)`, because a reader that had to supply its
      // own fallback for a person who never chose would be the "two answers to one question" this
      // codebase rejects. SQLite itself refuses to add a NOT NULL column to a populated table
      // without a constant default, so the alternative to the default is a nullable column and a
      // `?? 480` at every reader.
      //
      // So the question moved rather than went away, and it is now the stricter one: not "did the
      // migration write anything into this row" but "did it write exactly what the column says it
      // defaults to". A migration that backfilled 450 into a column declaring 480 still fails, and
      // so does one that materialised a computed or per-row value. A column with no declared
      // default is held to the old rule, null, which is what every added column before this one
      // declared.
      if (addedCols.length > 0) {
        const addedRows = db.$client.prepare(
          `select ${quoted(addedCols)} from ${t} order by id`,
        ).all() as Record<string, unknown>[]
        // `some()` over an empty array is `false`, the same value a genuinely clean table
        // produces - so a tier-1 table this fixture leaves empty would pass the check below
        // having measured nothing at all. `people` happens to carry the one row this file seeds,
        // which is the only reason this has never gone quiet before now. Asserted with the table
        // name, so an empty table fails loudly here rather than the backfill check silently
        // proving nothing three lines down.
        expect(addedRows.length, `${t}: no pre-existing rows to check for a backfill on ${addedCols.join(', ')}`)
          .toBeGreaterThan(0)
        // Every (row, column) pair carrying something other than what the column declares, not a
        // collapsed boolean: a failure here names exactly which row and which added column carried
        // the wrong value, rather than only that the table failed the check somewhere.
        //
        // Spelled out for the boolean case rather than folded into String(): SQLite has no boolean
        // type, so a DEFAULT true the migration writes materialises as 1 on the row while the
        // literal above still reads `true`. Rewriting the migration to DEFAULT 1 would only move
        // the mismatch to the schema half below, which compares the same literal against the
        // column's own default, so the normalisation lives here, where the reading happens.
        const declared = addedColumnDefaults()
        const backfilled = addedRows.flatMap((row, rowIndex) => addedCols
          .filter((c) => {
            if (row[c] === null) return false
            const want = declared.get(`${t}.${c}`)
            const read = String(row[c])
            if (read === want) return false
            return !((want === 'true' && read === '1') || (want === 'false' && read === '0'))
          })
          .map((c) => ({ row: rowIndex, column: c, value: row[c], declared: declared.get(`${t}.${c}`) ?? null })))
        expect(
          backfilled,
          `${t}: migration since ${LAST_OLD_TAG} added ${addedCols.join(', ')} and wrote a value into `
          + 'a pre-existing row that is not the default the column declares',
        ).toEqual([])
        }
      }

      // The other half of the same claim, and the half the check above cannot make on its own: the
      // default a migration writes and the default the column declares are two literals in two
      // files, and nothing generated keeps them in step. drizzle-kit stamps the default into the
      // snapshot when it writes the SQL, and the column's own `.default(...)` is a separate edit
      // afterwards, so a column whose default moves without a new migration leaves every existing
      // database carrying the old number while every freshly created one carries the new: the
      // backfill check above stays green through exactly that, because it compares a row against
      // the migration rather than the migration against the schema.
      //
      // Read off the schema module rather than restated as literals here, so this cannot become a
      // third copy of the same number. Through core's own export rather than by importing drizzle
      // for the column metadata: apps/server reaches core through the root export and does not
      // depend on drizzle itself, and a test is not a good enough reason to change that.
      //
      // Over every table in TIER_1 and keyed by table.column, not people alone and not column
      // alone: addedColumnDefaults collects from every table, so looking only at people silently
      // skipped the next defaulted column added to sources, notes, events or overrides, which is
      // the drift this block exists to catch, and a table-blind key would compare the wrong pair
      // the moment two tables gained the same column name.
      const tablesByName = {
        people: schema.people,
        sources: schema.sources,
        raw_payloads: schema.rawPayloads,
        companion_deletions: schema.companionDeletions,
        overrides: schema.overrides,
        notes: schema.notes,
        events: schema.events,
      } as const
      const schemaDefaults = new Map<string, string>()
      for (const tableName of TIER_1) {
        for (const [column, literal] of declaredColumnDefaults(tablesByName[tableName])) {
          schemaDefaults.set(`${tableName}.${column}`, literal)
        }
      }
      for (const [key, literal] of addedColumnDefaults()) {
        if (!schemaDefaults.has(key)) continue
        expect(literal, `schema and the migration that added ${key} disagree on its default`)
          .toBe(schemaDefaults.get(key))
      }
      // The deliberate part. 0016 drops `samples` rather than translating 1.6 million rows inside
      // a migration transaction, and the rebuild below is what refills it.
      expect(countOf(db, 'samples')).toBe(0)
      // 0016 ran, and the fixture stopped where it claimed to. See buildOldDatabase. Pinned
      // against the journal's own entry count, not a literal: what this line claims is "every
      // migration in the repository's history has now been applied", and the journal says that
      // exactly, whereas a literal would go stale on the next migration and fail this test for a
      // reason that has nothing to do with upgrading.
      expect(countOf(db, '__drizzle_migrations')).toBe(journalEntryCount())
      // With no samples there is nothing yet for the override to point at, which is what makes
      // the same call in step 3 mean anything.
      expect(instance.overrides.affectedLocalDate({
        personId: PERSON, scope: 'sample', targetKey,
      })).toBeNull()

      // A tombstone written after the upgrade and before the rebuild: nothing in the archive can
      // regenerate it, so the rebuild below must leave it exactly as it is.
      db.$client.prepare(
        'insert into companion_deletions (person_id, data_type, record_id, deleted_at_ms) values (?, ?, ?, ?)',
      ).run(PERSON, 'weight', 'synthetic-record-1', 1_700_000_000_000)
      tier1Before.companion_deletions = rowsOf(db, ['companion_deletions']).companion_deletions!

      // ---- 3. The rebuild the version stamps ask for ---------------------------------------
      // Not forced. The person carries no built-version stamp, which is what an upgrading
      // instance looks like, so the boot's own "who needs this" answer is what selects them.
      const report = runRebuild({
        db,
        archive: instance.archive,
        peopleStore: new PeopleStore(db),
        priority: instance.sourcePriority,
        overrides: instance.overrides,
        settings: instance.settings,
        nowMs: NOW,
      })
      expect(report.failures).toEqual([])
      expect(report.people).toHaveLength(1)
      const rebuilt = report.people[0]!
      expect(rebuilt.reasons.length).toBeGreaterThan(0)
      expect(rebuilt.overridesOrphaned).toEqual([])
      expect(rebuilt.unmappablePayloads).toBe(0)

      // What fourteen seeded days derive into. Fixed figures rather than a comparison against the
      // old database, because the old database could not hold them: `samples` there is the
      // text-keyed table 0016 replaces, and nothing in this repository can derive `daily`,
      // `sessions` or `observations` against that shape. The seed is deterministic, so these are
      // a measurement of the composition - but that composition is the seed's as much as the
      // mapper's, and both moved these figures on this branch already. A number below failing is
      // therefore a question, not an instruction: check what changed in seed.ts before assuming
      // the regression is in the derivation.
      //
      // 2492 samples and 910 daily rows, not the prior round's 1736/648 and then 2492/904: this
      // branch derives three more `daily` metrics on top of the seed change that produced 904 -
      // active_minutes_light_peak/moderate_peak/vigorous_peak, the clock minutes each activity
      // level shares with a peak heart-rate zone minute (activityBands.ts's own overlapMinutes).
      // overlapMinutes requires a *positive* reading on both sides of the same clock instant, not
      // merely a non-null one, so a day only resolves an overlap when it actually had peak
      // minutes: seed.ts's own peakMinutes is nonzero only on a workout day whose exerciseType is
      // RUNNING (activeZoneMinutesPoint's PEAK zone), never on a rest day or a non-running
      // workout. Of this span's five scheduled workout days (i % 3 === 1, over SEED_DAYS=14: days
      // 1, 4, 7, 10, 13), the deterministic mulberry32 stream picked RUNNING for exactly one of (three since WORKOUT_SCHEDULE, see the 1368 note below)
      // them - confirmed by running this fixture and reading the real row counts back, the same
      // way every other magnitude in this file is measured rather than hand-derived. Both a
      // per-source row (deriveDay's bandSources: the seed's active-minutes and
      // active-zone-minutes payloads share the one FITBIT/DERIVED source, distinct from
      // heart_rate and weight's FITBIT/PASSIVELY_MEASURED, so exactly one source in bandSources
      // ever carries family data) and a merged row on top (mergeActivityBandsDay, resolving that
      // same lone source as every hour's winner) land in `daily` for that one day: 3 metrics x 2
      // rows (source + merged) x 1 day = 6, and 904 + 6 = 910. See this file's per-metric
      // breakdown below for the three metrics by name.
      //
      // 9220 samples and 1244 daily rows since the seeded nights gained what the night page shows:
      // five-minute heart rate, HRV and SpO2 through every night, plus the night's temperature,
      // breathing rate and the morning's SpO2. They draw from a PRNG stream of their own, so none
      // of the magnitudes pinned below moved; the breakdowns below name every added row.
      //
      // 10200 samples and 1356 daily rows since the seeded workouts gained what the workout page
      // shows: heart rate every minute of every workout, and the provider's four heart rate zone
      // ceilings every day. A third PRNG stream again, so again nothing pinned below moved.
      //
      // 1368 daily rows since the workout days take their type from seed.ts's WORKOUT_SCHEDULE
      // rather than a pick: this span's five workouts are now run, walk, run, ride, run, three
      // runs where the pick gave one. Each run day adds the three peak-overlap metrics above as a
      // source row and a merged row: 3 x 2 x 2 more days = 12. The day's own draws are unchanged
      // (the old pick is still drawn), so no sample count moved.
      //
      // 10260 samples since each workout gained the minutes after it, for the page's heart rate
      // recovery: seed.ts's recoveryFor writes one reading a minute for three minutes after every
      // workout, from a PRNG stream of its own, so nothing pinned below moved. Five workouts x
      // three minutes x four rows (the minute downsampling below) = 60.
      //
      // 10328 samples since a ride goes once round seed.ts's RIDE_LOOP_METERS at its own speed: this
      // span's one ride now lasts 17 minutes longer than the minutes the old draw gave it, and a
      // workout writes heart rate every minute, so 17 minutes x four rows = 68 more. Its readings
      // come from a ride stream of their own and the old ride is still drawn and set aside, so no
      // run, walk or other count moved.
      //
      // Still 1368 daily rows with the workout zone derive (derive/workoutZones.ts): this seed
      // sends the day's zone ceilings, and a day with Google's ceilings is Google's day, so the
      // derive writes no zone minutes and no load for it.
      expect({
        samples: countOf(db, 'samples'),
        daily: countOf(db, 'daily'),
        sessions: countOf(db, 'sessions'),
        observations: countOf(db, 'observations'),
      }).toEqual({ samples: 10328, daily: 1368, sessions: 19, observations: 14 })
      // The report an operator reads has to say what the tables say.
      expect({
        samples: rebuilt.samples, dailyRows: rebuilt.dailyRows,
        sessions: rebuilt.sessions, observations: rebuilt.observations,
      }).toEqual({ samples: 10328, dailyRows: 1368, sessions: 19, observations: 14 })

      // Broken down per metric, so a regression that lost 300 steps samples while a mapper
      // started emitting 300 spurious weight rows - invisible to the bare total above, which
      // would still read 10328 - names what moved. Six of the ten are one raw sample a day, exact
      // against SEED_DAYS; heart_rate is downsampled to the minute, so its one reading an hour
      // becomes four rows (mean, min, max, count); steps, distance and active_energy have no
      // downsampling and report every one of their twenty-four hourly points; distance tracks the
      // step curve (seed.ts's own stepsByHour) rather than being drawn on its own, which is why it
      // matches steps' count exactly. floors and total_calories are not here at all - dailyRollUp
      // lands only in `daily`, as a `provider` row, never in `samples` (see mapRollups.ts's own
      // comment on why).
      //
      // The night page's readings (seed.ts's nightReadingsFor) add one HRV and one SpO2 reading
      // every five minutes of every night: NIGHT_READINGS across these fourteen nights, measured
      // rather than derived, since each night's length is its own draw. Heart rate gets the same
      // five-minute readings less the ones on an exact hour, which the hourly day curve already
      // holds (NIGHT_HOUR_MARKS of them), four rows each for the same downsampling as above. The
      // night's temperature, its breathing rate and the morning's SpO2 are one reading a day.
      const NIGHT_READINGS = 1179
      const NIGHT_HOUR_MARKS = 97
      // The workout page's readings (seed.ts's workoutReadingFor): heart rate once a minute through
      // each of the five workouts, less its first minute, which is the hourly curve's exact hour.
      // Measured, since each workout's length is its own draw, and four rows each as above. None of
      // this span's workouts starts before its night ends, so no night reading gave way to one. The
      // zone ceilings are one reading per zone a day. 248 since the ride goes round seed.ts's loop,
      // 17 minutes longer than it was.
      const WORKOUT_MINUTES = 248
      // And the minutes after each (seed.ts's recoveryFor): three a workout. Night readings give
      // way to them (duringWorkout), and in this span none lands on the hourly curve's exact hour.
      const RECOVERY_MINUTES = 5 * 3
      expect(countsByKey(db, 'select m.name as key, count(*) as n from samples s'
        + ' join metrics m on m.ref = s.metric_ref group by m.name')).toEqual({
        steps: 24 * SEED_DAYS,
        heart_rate: 4 * 24 * SEED_DAYS + 4 * (NIGHT_READINGS - NIGHT_HOUR_MARKS) + 4 * WORKOUT_MINUTES + 4 * RECOVERY_MINUTES,
        heart_rate_zone_light_max_bpm: SEED_DAYS,
        heart_rate_zone_moderate_max_bpm: SEED_DAYS,
        heart_rate_zone_vigorous_max_bpm: SEED_DAYS,
        heart_rate_zone_peak_max_bpm: SEED_DAYS,
        hrv: NIGHT_READINGS,
        spo2: NIGHT_READINGS,
        daily_spo2: SEED_DAYS,
        sleep_temperature: SEED_DAYS,
        sleep_respiratory_rate: SEED_DAYS,
        weight: SEED_DAYS,
        daily_hrv: SEED_DAYS,
        respiratory_rate: SEED_DAYS,
        resting_heart_rate: SEED_DAYS,
        distance: 24 * SEED_DAYS,
        active_energy: 24 * SEED_DAYS,
        active_minutes_light: SEED_DAYS,
        active_minutes_moderate: SEED_DAYS,
        active_minutes_vigorous: SEED_DAYS,
        active_zone_minutes_fat_burn: SEED_DAYS,
        active_zone_minutes_cardio: SEED_DAYS,
        active_zone_minutes_peak: SEED_DAYS,
      })
      // Sleep is one session a night, exact against SEED_DAYS. Exercise is not: seed.ts schedules
      // a workout every third day (`i % 3 === 1`) rather than every day, which over fourteen days
      // lands on five of them (days 1, 4, 7, 10 and 13) - a fixed count for this span rather than
      // a fraction of SEED_DAYS, because the schedule is a modulus and not a rate.
      expect(countsByKey(db, 'select kind as key, count(*) as n from sessions group by kind'))
        .toEqual({ sleep: SEED_DAYS, exercise: 5 })
      // Moods is the one categorical type this seed writes: one point a day, one kind.
      expect(countsByKey(db, 'select kind as key, count(*) as n from observations group by kind'))
        .toEqual({ mood: SEED_DAYS })
      // `daily` carries more metrics than `samples` does: deriveSleepDay expands one sleep
      // session into a dozen figures (time asleep, time in each stage, efficiency, nap count...),
      // and deriveDay writes a per-source row and, on top of it, a merged row for every metric -
      // one row each for most, and more where a metric also carries more than one aggregate
      // (heart_rate: five aggregates; weight: two). There is no comparably exact formula for the
      // total the way there is for samples above, which is why this is measured rather than
      // derived; writing it out per metric rather than trusting the bare total guards against the
      // same regression the samples breakdown above does.
      expect(countsByKey(db, 'select metric as key, count(*) as n from daily group by metric'))
        .toEqual({
          daily_hrv: 2 * SEED_DAYS,
          // +10 over the flat 10-per-day rate: Amsterdam's real offset ('3600s' across this
          // whole span - see amsterdamOffset in seed.ts, and the span never crosses a DST
          // boundary) shifts each day's last UTC hour one hour later in local time, so the
          // seeded span's final local day picks up a 24th hour that belongs to the calendar
          // date just past SEED_END. That extra local date gets one full day's worth of
          // heart_rate daily rows the same as any other; the UTC-only '0s' payloads this file
          // used to write could never produce it, because under a zero offset a local day and a
          // UTC day are always the same day.
          //
          // And +10 more at the other end: the first night's five-minute readings (seed.ts's
          // nightReadingsFor) begin the evening before the first seeded day, so that evening's
          // local date gets heart_rate rows of its own too.
          heart_rate: 10 * SEED_DAYS + 10 + 10,
          // The night page's HRV and SpO2 readings: four aggregates each, a source row and a merged
          // row, over fifteen local dates - the fourteen mornings and the evening before the first.
          hrv: 4 * 2 * (SEED_DAYS + 1),
          spo2: 4 * 2 * (SEED_DAYS + 1),
          daily_spo2: 2 * SEED_DAYS,
          // The zone ceilings: a source row and a merged row a day each. The workouts' minute
          // readings add no heart_rate row: every one falls on a date that already had some.
          heart_rate_zone_light_max_bpm: 2 * SEED_DAYS,
          heart_rate_zone_moderate_max_bpm: 2 * SEED_DAYS,
          heart_rate_zone_vigorous_max_bpm: 2 * SEED_DAYS,
          heart_rate_zone_peak_max_bpm: 2 * SEED_DAYS,
          sleep_temperature: 2 * SEED_DAYS,
          sleep_respiratory_rate: 2 * SEED_DAYS,
          respiratory_rate: 2 * SEED_DAYS,
          resting_heart_rate: 2 * SEED_DAYS,
          sleep_asleep_minutes: 2 * SEED_DAYS,
          sleep_awake_minutes: 2 * SEED_DAYS,
          sleep_bedtime_minutes: 2 * SEED_DAYS,
          sleep_deep_minutes: 2 * SEED_DAYS,
          sleep_efficiency: 2 * SEED_DAYS,
          sleep_in_bed_minutes: 2 * SEED_DAYS,
          sleep_light_minutes: 2 * SEED_DAYS,
          sleep_nap_count: 2 * SEED_DAYS,
          sleep_nap_minutes: 2 * SEED_DAYS,
          sleep_rem_minutes: 2 * SEED_DAYS,
          sleep_waketime_minutes: 2 * SEED_DAYS,
          // Same spillover as heart_rate above, one metric's worth: +2 for the same extra local
          // date. distance and active_energy carry the identical +2, for the identical reason:
          // both are written on the same hourly, Amsterdam-offset walk steps is.
          steps: 2 * SEED_DAYS + 2,
          distance: 2 * SEED_DAYS + 2,
          active_energy: 2 * SEED_DAYS + 2,
          // active-minutes and active-zone-minutes carry no spillover: seed.ts writes each as one
          // point spanning the whole civil day rather than an hourly walk, so there is no last UTC
          // hour to land past local midnight the way steps' twenty-fourth hourly point does.
          active_minutes_light: 2 * SEED_DAYS,
          active_minutes_moderate: 2 * SEED_DAYS,
          active_minutes_vigorous: 2 * SEED_DAYS,
          active_zone_minutes_fat_burn: 2 * SEED_DAYS,
          active_zone_minutes_cardio: 2 * SEED_DAYS,
          active_zone_minutes_peak: 2 * SEED_DAYS,
          // The overlap family (activityBands.ts): overlapMinutes now requires a *positive*
          // reading on both sides of the same clock instant, so a day resolves an overlap only
          // when it genuinely had peak minutes - the three run days out of SEED_DAYS that
          // WORKOUT_SCHEDULE gives this span (see the 1368 note above the totals). One provider row
          // (the seed's single FITBIT/DERIVED source for this family) plus one merged row on top,
          // for each run day: 6, not 2 * SEED_DAYS. All three levels share the count because light
          // is always positive, and moderate/vigorous are positive on every workout day, so all
          // three agree with peak on the days peak was itself positive.
          active_minutes_light_peak: 6,
          active_minutes_moderate_peak: 6,
          active_minutes_vigorous_peak: 6,
          // floors and total_calories are dailyRollUp types: one `provider` row a day and no
          // `merged` row on top, since there is no per-source data under either for a merge to
          // choose between (mapRollups.ts's own comment, and Activity.tsx's REQUESTS comment).
          floors: SEED_DAYS,
          total_calories: SEED_DAYS,
          weight: 4 * SEED_DAYS,
          workout_count: 10,
          workout_minutes: 10,
        })

      // The single worst thing a rebuild can do: produce exactly the right number of rows with
      // the wrong numbers in them. Every assertion above this line would stay green if
      // mapSamples doubled every value on the way in - a real mutation this file has been run
      // against, see the fix report - so these three pin actual magnitudes, chosen so a change in
      // a mapper, a unit or an aggregate moves at least one of them.
      const sourceSamples = readSamples(db, PERSON)
      // A day's weight: one raw sample, the last day the seed writes. The magnitude moved from a
      // prior round's 63258 to 63321 not because the weight formula changed - it did not - but
      // because the shared PRNG stream did: seed.ts now draws distance and active energy inside
      // every day's loop body ahead of weightGrams's own draw, and draws active minutes,
      // active-zone minutes, total calories and floors after it, so every iteration after the
      // first pulls weightGrams's trend from a different point in the mulberry32 sequence than
      // before. The magnitude is read back from a real rebuild, not computed by hand.
      const lastDayStart = SEED_END - 1 * 86_400_000
      expect(sampleValue(sourceSamples, {
        sourceId, metric: 'weight', utcMs: lastDayStart + 7 * 3_600_000, agg: 'raw',
      })).toBe(63_321)
      // A known heart-rate hour's mean and its sample count: the same instant OVERRIDDEN_AT_MS
      // names, which is a real seeded reading (noon, seven days before the end) rather than a
      // second instant invented for this assertion alone. One reading a minute means mean, min
      // and max all equal the reading and count is 1; asserting mean and count is enough to catch
      // a downsample that started averaging across more than the one point it should have.
      //
      // 82, not the prior round's 164: day i=7 (seven days before SEED_END) is still a scheduled
      // workout day (i % 3 === 1 in seed.ts), but the six new data types draw ahead of `pick(rand,
      // [7, 12, 18])` in every day's loop body, so this run's workout for that day picks a
      // different hour of the three - not noon, the hour OVERRIDDEN_AT_MS names. Noon here reads
      // the ambient midday curve instead of the elevated exercise band: `60 + stepCurve(12) *
      // range(rand, 15, 25)`, whose ceiling is a little under 84, and 82 sits inside it.
      expect(sampleValue(sourceSamples, {
        sourceId, metric: 'heart_rate', utcMs: OVERRIDDEN_AT_MS, agg: 'mean',
      })).toBe(82)
      expect(sampleValue(sourceSamples, {
        sourceId, metric: 'heart_rate', utcMs: OVERRIDDEN_AT_MS, agg: 'count',
      })).toBe(1)
      // One sleep night's asleep minutes, summed from its segments the same way deriveSleepDay
      // does (ASLEEP_STAGES), for the same last night the weight reading above belongs to. This
      // last night (2026-02-27 to -28) is not one of Finding 5's occasional short ones - its own
      // interval runs a normal 420 minutes - so 401, not the prior round's 417, is the same PRNG
      // cascade the weight figure above describes: the stage-share jitter stagesFor draws for
      // every night sits downstream of the extra rand() calls this round added (the restless
      // flag once a night, the workout step-spike once a workout day), so every night's shares
      // land on different mulberry32 output even where the night itself is unremarkable.
      const lastNightId = (db.$client.prepare(
        "select id from sessions where person_id = ? and kind = 'sleep' order by end_ms desc limit 1",
      ).get(PERSON) as { id: string }).id
      const asleepMs = (db.$client.prepare(
        `select coalesce(sum(end_ms - start_ms), 0) as ms from session_segments`
        + ` where session_id = ? and stage in (${ASLEEP_STAGES.map(() => '?').join(',')})`,
      ).get(lastNightId, ...ASLEEP_STAGES) as { ms: number }).ms
      expect(Math.round(asleepMs / 60_000)).toBe(401)

      // The stale rows written into the old database before the upgrade: gone, not merely
      // outnumbered. A rebuild that stopped clearing a person's tier 2 before replaying it would
      // leave these sitting beside the real ones, and every assertion above this block would
      // still pass - counts, names and now magnitudes all come from the *new* rows, and none of
      // them looks at whether an old one is still there.
      expect(countWhere(db, 'daily', 'local_date = ?', STALE_LOCAL_DATE)).toBe(0)
      expect(countWhere(db, 'sessions', 'id = ?', STALE_SESSION_ID)).toBe(0)
      expect(countWhere(db, 'observations', 'id = ?', STALE_OBSERVATION_ID)).toBe(0)

      // The name and the ranking the household typed before the upgrade, on a source the rebuild
      // has every reason to keep: real samples reference it after step 3, so dropUnreferencedSources
      // must not have called it stale. Both counts on the report say so independently of the rows
      // themselves - a rebuild could in principle restore the rows here and still have reported a
      // false removal, which is what an operator's log actually shows them.
      expect(rebuilt.rankingsRemoved).toBe(0)
      expect(rebuilt.aliasesRemoved).toBe(0)
      expect(instance.sourcePriority.lists(PERSON))
        .toContainEqual({ metric: 'heart_rate', sourceIds: [sourceId] })
      expect(instance.sourceAliases.listNamed(PERSON).find((s) => s.id === sourceId)?.alias)
        .toBe(SOURCE_ALIAS)

      // Counts alone would let a rebuild that dropped one data type and over-produced another
      // pass, so name what came back. Every seeded type is here: steps, heart rate, weight, the
      // three daily recovery metrics (resting heart rate, HRV, respiratory rate), distance and
      // active energy burned, and the six active-minutes/active-zone-minutes sub-dimension
      // metrics, and the night page's intraday HRV and SpO2, its temperature, its breathing rate
      // and the morning's SpO2, and the workout page's four heart rate zone ceilings - as samples; sleep and exercise as sessions; moods as observations. floors and
      // total_calories are not here: they are dailyRollUp types and land only in `daily`.
      expect(namesOf(db, 'select distinct m.name as name from samples s'
        + ' join metrics m on m.ref = s.metric_ref')).toEqual([
        'active_energy', 'active_minutes_light', 'active_minutes_moderate', 'active_minutes_vigorous',
        'active_zone_minutes_cardio', 'active_zone_minutes_fat_burn', 'active_zone_minutes_peak',
        'daily_hrv', 'daily_spo2', 'distance', 'heart_rate', 'heart_rate_zone_light_max_bpm',
        'heart_rate_zone_moderate_max_bpm', 'heart_rate_zone_peak_max_bpm', 'heart_rate_zone_vigorous_max_bpm',
        'hrv', 'respiratory_rate', 'resting_heart_rate',
        'sleep_respiratory_rate', 'sleep_temperature', 'spo2', 'steps', 'weight',
      ])
      expect(namesOf(db, 'select distinct kind as name from sessions'))
        .toEqual(['exercise', 'sleep'])
      expect(namesOf(db, 'select distinct kind as name from observations')).toEqual(['mood'])

      // The one piece of tier-1 data that points into tier 2, and it points by text: a source id,
      // a metric name and an instant, translated into this database's integer refs only at the
      // moment it is read. A rebuild that regenerated the samples under different identities
      // would leave the household's correction pointing at nothing at all.
      expect(instance.overrides.affectedLocalDate({
        personId: PERSON, scope: 'sample', targetKey,
      })).toBe(OVERRIDDEN_LOCAL_DATE)
      expect(instance.overrides.get(PERSON, overrideId)?.targetKey).toBe(targetKey)
      // And the household's own writing stands exactly as it did before the upgrade, now on the
      // far side of a rebuild as well as a migration.
      expect(rowsOf(db, UNTOUCHED_BY_A_REBUILD)).toEqual(
        Object.fromEntries(UNTOUCHED_BY_A_REBUILD.map((t) => [t, tier1Before[t]!])),
      )

      // ---- 4. The reclaim the boot offers --------------------------------------------------
      // It declines, and that is the assertion. `vacuumIfBloated` runs only above 20 percent free
      // pages AND above 64 MiB of them, and fourteen days of seeded data is on the order of a
      // megabyte all told - three orders of magnitude short. Bloating this database artificially
      // to force the vacuum would make the step a test of a scenario no instance built from this
      // seed ever reaches; `vacuum.test.ts` already covers the running case that way, on purpose
      // and in one place. What matters to the composition is that the boot asks, gets an answer
      // it understands, and carries on.
      const before = statSync(join(dir, DATABASE_FILENAME)).size
      expect(vacuumIfBloated(db, dir)).toMatchObject({ ran: false, reason: 'below_fraction' })
      // From statSync rather than from a pragma. A pragma reports the freelist the instant a
      // vacuum commits, while the file itself only shrinks at the checkpoint after it, and taking
      // the pragma's word for a reclaim was a blocking finding on this path once already.
      expect(statSync(join(dir, DATABASE_FILENAME)).size).toBe(before)

      // ---- 5. The backup, and the restore over the top of it -------------------------------
      // runBackup writes a `.part`, opens it, integrity-checks it, compares its row counts
      // against the live database and only then gives it the name of a backup - so a file
      // appearing here at all is the verification having passed.
      const backup = runBackup({ db, dir, nowMs: NOW })
      expect(listBackups(dir).map((f) => f.name)).toEqual([backup.name])

      // A marker written after the copy was taken. The restore has to lose it: a restore that
      // quietly did nothing would leave every earlier assertion true, and this is the only row
      // that can tell the difference.
      const MARKER_DATE = '2026-02-25'
      instance.notes.put({
        personId: PERSON, localDate: MARKER_DATE, body: 'written after the backup', nowMs: NOW,
      })
      expect(instance.notes.listFor(PERSON, MARKER_DATE, MARKER_DATE)).toHaveLength(1)
      closeInstance()

      restoreOver(dir, backup.path)

      // Through openHaelan again, so the restored file has to boot: migrations reconciled, key
      // read, every store constructed. "An instance that cannot boot after the migration" is on
      // the same list of failures this file exists to catch.
      const restored = openHaelan(dir, {})
      const closeRestored = track(() => { restored.close() })
      expect(restored.notes.listFor(PERSON, '2026-01-01', '2026-12-31').map((n) => n.localDate))
        .toEqual([OVERRIDDEN_LOCAL_DATE])
      // The rest of the instance came back with it, rather than the restore having produced some
      // empty database that also happens not to hold the marker.
      expect(restored.overrides.get(PERSON, overrideId)?.targetKey).toBe(targetKey)
      expect(restored.events.listFor(PERSON, '2026-01-01', '2026-12-31')).toHaveLength(1)
      expect(countOf(restored.db, 'samples')).toBe(10328)
      // 175, not the prior round's 117: 8 list calls a day plus one exercise call every third day
      // was 117 over SEED_DAYS=14 (14*8+5). Four more list calls a day - distance,
      // active-energy-burned, active-minutes, active-zone-minutes - add 4*14=56, and floors and
      // total-calories each add exactly one dailyRollUp call: putRollups chunks by
      // rollupRangeCapDays, and fourteen days is inside floors' 90-day cap and exactly at
      // total-calories' 14-day cap (both close on one chunk), so +2, not +14 apiece. The night
      // page's readings add six more a day, 6*14=84: four list calls over each night's own span
      // (heart rate, HRV, SpO2, the night's breathing rate) and two over its day (the morning's
      // SpO2 and the night's temperature). The workout page's readings add nineteen, 14+5=19: the
      // zone ceilings' list call every day, and one heart rate call over each workout's own span.
      expect(countOf(restored.db, 'raw_payloads')).toBe(278)
      closeRestored()
    } finally {
      for (const close of [...openHandles]) close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
