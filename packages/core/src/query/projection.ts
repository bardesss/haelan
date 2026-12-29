import BetterSqlite3 from 'better-sqlite3'
import { existsSync, rmSync } from 'node:fs'
import type { DbOrTx } from '../db/open.ts'
import { ConfigError } from '../errors.ts'
import { listedNamesOf, namedSourcesOf } from '../store/sourceAliases.ts'

/**
 * The tables an agent's SQL can see, and the only ones.
 *
 * Eight, and `samples` is deliberately not among them: 2.1 million rows, 85% of the database with
 * its indexes, and the one table whose integer-ref shape is actively hostile to hand-written SQL.
 * Intraday is what `get_intraday` and `get_workout` serve, at the resolution the data holds.
 *
 * `session_routes` is deliberately not among them either, for a different reason: a route is the
 * most identifying data this database holds, usually somebody's own address at both ends, and an
 * agent's SQL has no business reaching it - `sql_query`'s own description says so. Nothing here
 * joins `sessions.id` to it, so there is no column, even a foreign key, for a query to follow.
 */
export const PROJECTION_TABLES = [
  'daily', 'sessions', 'session_segments', 'session_sets', 'notes', 'events', 'observations', 'sources',
] as const

/**
 * The projection's own schema, written for an agent rather than for the deriver.
 *
 * Four deliberate differences from the real schema, and each is load-bearing:
 *
 * **No `person_id` column, anywhere.** Not filtered per query - absent from the definitions. Its
 * absence is the documentation: there is no person column because there is only one person in the
 * file. A query that writes `WHERE person_id = ...` gets a clear error naming a missing column,
 * which is a better failure than a silent empty result.
 *
 * **Refs resolved to names.** `sessions.source_id` becomes `source_name`. Nothing here requires
 * knowing that `SampleKeys` exists. The name is the stored one, except where two sources of this
 * person store the same one: rows here join on the name, so those take the name every other surface
 * tells them apart by (issue 591).
 *
 * **`raw_payload_id` dropped.** It points into the tier-1 archive, which is not in this file. A
 * column that can only ever join to nothing is a trap.
 *
 * **A food's name left out of `attrs`.** What somebody ate is more personal than how much, and the
 * amounts and the meal answer what a query asks. `sql_query`'s description says it is missing. Attrs that
 * cannot be read become null: json_remove would throw and fail every query, and the raw text could
 * hold the name.
 */
const DDL = `
CREATE TABLE daily (
  local_date text, metric text, agg text, source text,
  value real, coverage real, source_mix text, updated_at_ms integer
);
CREATE TABLE sessions (
  id text, source_name text, kind text, external_id text,
  start_ms integer, start_offset_minutes integer,
  end_ms integer, end_offset_minutes integer,
  local_date text, attrs text
);
CREATE TABLE session_segments (
  id text, session_id text, stage text, start_ms integer, end_ms integer
);
CREATE TABLE session_sets (
  session_id text, ordinal integer, exercise_ordinal integer,
  exercise_name text, exercise_external_id text, muscles text, exercise_note text,
  set_number integer, side text, kind text, kg real, reps integer, seconds real, rpe real, rir real
);
CREATE TABLE notes (id text, local_date text, body text, updated_at_ms integer);
CREATE TABLE events (
  id text, kind text, started_at_ms integer, started_at_offset_minutes integer,
  ended_at_ms integer, ended_at_offset_minutes integer, value real, note text
);
CREATE TABLE observations (
  id text, source_name text, kind text, started_at_ms integer, started_at_offset_minutes integer,
  ended_at_ms integer, ended_at_offset_minutes integer, local_date text, value text
);
CREATE TABLE sources (id text, name text, kind text, created_at_ms integer);
CREATE INDEX daily_metric_date ON daily (metric, local_date);
CREATE INDEX sessions_kind_date ON sessions (kind, local_date);
`

/**
 * Writes one person's rows to a fresh SQLite file at `destPath`.
 *
 * Measured at the real instance's scale - 24,463 daily rows across three people, 434 sessions -
 * one person's projection builds in a median 23.7ms at 412KB. That number is why nothing here is
 * cached: at 23.7ms there is nothing to buy and a great deal to lose, namely a cache key, an
 * invalidation on sync, and an agent quietly reading yesterday's data.
 *
 * `journal_mode = OFF` and `synchronous = OFF` because this file is a throwaway: nothing recovers
 * it and nothing reads it after the query that asked for it.
 *
 * The live database is ATTACHed here, by our own text, and that is not in tension with the rule
 * that the caller's SQL can never attach anything. The boundary is which API the caller's string
 * reaches, not whether ATTACH exists - see `apps/server/src/mcp/runSql.ts`.
 *
 * One thing worth recording rather than fixing: `out` is opened read-write (it has to be - this
 * function writes to it), and measured, an ATTACH issued from a read-write connection yields a
 * writable handle on the attached file too. So for the ~24ms this function runs, the process
 * holds a read-write handle on the *live* database - including from the stdio entry point, which
 * `TOOLS.md` describes as opening the database read-only. No write is ever issued here, and the
 * caller's SQL never reaches this connection at all, so this is an observation rather than a
 * defect. But it means a future statement added to this function that named `live.*` as a target
 * - rather than only a source - would succeed.
 */
export function writeProjection(db: DbOrTx, personId: string, destPath: string): void {
  // A stale file from a previous call would otherwise be appended to rather than replaced.
  if (existsSync(destPath)) rmSync(destPath, { force: true })

  // `DbOrTx` omits `$client` on purpose (see open.ts: a transaction handle has none), but every
  // caller of this function reaches it through `PersonQuery`, which is always constructed on a
  // real connection, never a transaction - so the property is there at runtime even though the
  // narrowed type does not carry it. Checked rather than trusted: a future caller that does hand
  // this a transaction handle gets a sentence naming the real problem instead of a bare
  // "Cannot read properties of undefined" three frames inside the security boundary.
  const client = (db as unknown as { $client?: BetterSqlite3.Database }).$client
  if (client === undefined) {
    throw new ConfigError('writeProjection needs a live database connection, not a transaction handle - $client is only present on the former')
  }
  const livePath = client.name
  const out = new BetterSqlite3(destPath)
  try {
    out.pragma('journal_mode = OFF')
    out.pragma('synchronous = OFF')
    out.exec(DDL)
    out.exec(`ATTACH DATABASE '${livePath.replace(/'/g, "''")}' AS live`)
    out.transaction(() => {
      // Mirrors dayMetricNotExcluded (query/dayExclusion.ts), written out because this reads the
      // attached file: only a provider row is dropped, a derived row stays until derivation
      // rebuilds it. A test compares the two on a fixture so they cannot drift apart.
      out.prepare(`INSERT INTO daily SELECT d.local_date, d.metric, d.agg, d.source, d.value, d.coverage,
        d.source_mix, d.updated_at_ms FROM live.daily d WHERE d.person_id = ?
        AND (d.source <> 'provider' OR NOT EXISTS (SELECT 1 FROM live.overrides o WHERE o.person_id = d.person_id
          AND o.scope = 'day_metric' AND o.action = 'exclude'
          AND json_extract(o.target_key, '$.localDate') = d.local_date
          AND json_extract(o.target_key, '$.metric') = d.metric))`).run(personId)
      const named = namedSourcesOf(db, personId)
      const names = listedNamesOf(named)
      const insertSource = out.prepare('INSERT INTO sources VALUES (?, ?, ?, ?)')
      for (const source of named) {
        const isShared = named.some((other) => other.id !== source.id && other.displayName === source.displayName)
        insertSource.run(source.id, isShared ? names.get(source.id) : source.displayName, source.kind, source.createdAtMs)
      }
      // Joined to this file's own `sources`, which holds this person's rows only, rather than to
      // the live table: `sessions.source_id` is a foreign key into `sources.id`, which is a global
      // primary key with no composite constraint tying a session's source to a source owned by the
      // same person. Nothing but an application-level invariant in SourceRegistry keeps them aligned
      // today, and this file cannot see that invariant and must not depend on it - if it were ever
      // violated, a join to the live table would resolve a stranger's `display_name` into this
      // person's projection.
      out.prepare(`INSERT INTO sessions SELECT s.id, src.name, s.kind, s.external_id,
        s.start_ms, s.start_offset_minutes, s.end_ms, s.end_offset_minutes, s.local_date,
        CASE WHEN s.kind <> 'food' THEN s.attrs
          WHEN json_valid(s.attrs) THEN json_remove(s.attrs, '$.name') ELSE NULL END
        FROM live.sessions s LEFT JOIN main.sources src ON src.id = s.source_id
        WHERE s.person_id = ?`).run(personId)
      out.prepare(`INSERT INTO session_segments SELECT g.id, g.session_id, g.stage, g.start_ms, g.end_ms
        FROM live.session_segments g JOIN live.sessions s ON s.id = g.session_id
        WHERE s.person_id = ?`).run(personId)
      out.prepare(`INSERT INTO session_sets SELECT t.session_id, t.ordinal, t.exercise_ordinal,
        t.exercise_name, t.exercise_external_id, t.muscles, t.exercise_note,
        t.set_number, t.side, t.kind, t.kg, t.reps, t.seconds, t.rpe, t.rir
        FROM live.session_sets t JOIN live.sessions s ON s.id = t.session_id
        WHERE s.person_id = ?`).run(personId)
      out.prepare(`INSERT INTO notes SELECT id, local_date, body, updated_at_ms
        FROM live.notes WHERE person_id = ?`).run(personId)
      out.prepare(`INSERT INTO events SELECT id, kind, started_at_ms, started_at_offset_minutes,
        ended_at_ms, ended_at_offset_minutes, value, note FROM live.events WHERE person_id = ?`).run(personId)
      // Scoped for the same reason as the sessions join above: `observations.source_id` is a
      // foreign key into the global `sources.id`, and only `WHERE o.person_id = ?` filtering the
      // row is not enough to keep the resolved name from crossing a person boundary if the
      // application-level invariant that aligns them ever breaks.
      out.prepare(`INSERT INTO observations SELECT o.id, src.name, o.kind, o.started_at_ms,
        o.started_at_offset_minutes, o.ended_at_ms, o.ended_at_offset_minutes, o.local_date, o.value
        FROM live.observations o LEFT JOIN main.sources src ON src.id = o.source_id
        WHERE o.person_id = ?`).run(personId)
    })()
    out.exec('DETACH DATABASE live')
  } finally {
    // Closed here rather than by the caller: an open handle on Windows makes the file unlinkable,
    // and this function's whole output is a file somebody else is about to open and then delete.
    out.close()
  }
}
