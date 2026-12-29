import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PersonQuery, PROJECTION_TABLES, createTestDatabase, seedPerson, schema, DERIVATION_VERSION,
  NoteStore, EventStore, dayMetricTarget,
} from '../src/index.ts'
import type { TestDatabase } from '../src/index.ts'
import { seedOverride } from '../src/testing/fixtures.ts'
import { dayMetricNotExcluded } from '../src/query/dayExclusion.ts'
import { and, eq } from 'drizzle-orm'

const NINE_AM = Date.UTC(2026, 7, 1, 9, 0)

let test: TestDatabase
let dir: string

beforeEach(() => {
  test = createTestDatabase()
  dir = mkdtempSync(join(tmpdir(), 'proj-'))
  seedPerson(test.db, 'alice')
  seedPerson(test.db, 'bart')
  for (const p of ['alice', 'bart'] as const) {
    test.db.insert(schema.sources).values({
      id: `${p}-watch`, personId: p, externalId: `${p}-watch`,
      displayName: `${p}'s watch`, kind: 'device', createdAtMs: 0,
    }).run()
    test.db.insert(schema.daily).values({
      personId: p, localDate: '2026-08-01', metric: 'steps', agg: 'sum', source: 'merged',
      value: p === 'alice' ? 1200 : 8800, coverage: 0.9, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: 0,
    }).run()
    test.db.insert(schema.sessions).values({
      id: `${p}-run`, personId: p, sourceId: `${p}-watch`, kind: 'exercise', externalId: `${p}-run`,
      startMs: NINE_AM, startOffsetMinutes: 0, endMs: NINE_AM + 3_600_000, endOffsetMinutes: 0,
      localDate: '2026-08-01', attrs: '{"a":1}', rawPayloadId: null,
    }).run()
    new NoteStore(test.db).put({ personId: p, localDate: '2026-08-01', body: `${p}-note-sentinel`, nowMs: 0 })
    new EventStore(test.db).add({
      personId: p, kind: 'illness', startedAtMs: NINE_AM, startedAtOffsetMinutes: 0,
      note: `${p}-event-sentinel`,
    })
    test.db.insert(schema.sessionSegments).values({
      id: `${p}-segment-sentinel`, sessionId: `${p}-run`, stage: 'light',
      startMs: NINE_AM, endMs: NINE_AM + 1_800_000,
    }).run()
    test.db.insert(schema.sessionSets).values({
      sessionId: `${p}-run`, ordinal: 0, exerciseOrdinal: 0, exerciseName: `${p}-exercise-sentinel`, setNumber: 1,
      kg: p === 'alice' ? 24 : 32, reps: 15,
    }).run()
    test.db.insert(schema.observations).values({
      id: `${p}-obs-sentinel`, personId: p, sourceId: `${p}-watch`, kind: 'mood',
      startedAtMs: NINE_AM, startedAtOffsetMinutes: 0, localDate: '2026-08-01',
      value: `${p}-observation-sentinel`,
    }).run()
  }
})

afterEach(() => {
  test.cleanup()
  rmSync(dir, { recursive: true, force: true })
})

/** Opens the written projection and hands back a reader, plus its own closer. */
function openProjection(personId: string) {
  const path = join(dir, `${personId}.db`)
  new PersonQuery(test.db, personId).writeProjection(path)
  const db = new Database(path, { readonly: true })
  return { db, close: () => db.close() }
}

describe('the projection', () => {
  // Issue 591: rows join on the name here, so two sources with one name would run together.
  it('names two sources with one stored name apart, in sources, sessions and observations', () => {
    test.db.insert(schema.sources).values([
      { id: 'app', personId: 'alice', externalId: 'FITBIT', displayName: 'FITBIT', kind: 'app', createdAtMs: 1 },
      { id: 'hand', personId: 'alice', externalId: 'FITBIT:MANUAL', displayName: 'FITBIT', kind: 'manual', createdAtMs: 2 },
      { id: 'phone', personId: 'alice', externalId: 'x', displayName: 'com.haelan.android', kind: 'app', createdAtMs: 3 },
    ]).run()
    test.db.insert(schema.sessions).values({
      id: 'snack', personId: 'alice', sourceId: 'hand', kind: 'food', externalId: 'snack',
      startMs: NINE_AM, startOffsetMinutes: 0, endMs: NINE_AM, endOffsetMinutes: 0,
      localDate: '2026-08-01', attrs: '{}', rawPayloadId: null,
    }).run()
    test.db.insert(schema.observations).values({
      id: 'typed', personId: 'alice', sourceId: 'hand', kind: 'mood',
      startedAtMs: NINE_AM, startedAtOffsetMinutes: 0, localDate: '2026-08-01', value: 'x',
    }).run()
    const path = join(dir, 'names.db')
    new PersonQuery(test.db, 'alice').writeProjection(path)
    const db = new Database(path, { readonly: true })
    try {
      expect(db.prepare('SELECT id, name FROM sources ORDER BY created_at_ms').all()).toEqual([
        { id: 'alice-watch', name: "alice's watch" },
        { id: 'app', name: 'FITBIT' },
        { id: 'hand', name: 'FITBIT, entered by hand' },
        // Shares its stored name with nothing, so it stays as stored.
        { id: 'phone', name: 'com.haelan.android' },
      ])
      expect(db.prepare("SELECT source_name FROM sessions WHERE id = 'snack'").get()).toEqual({ source_name: 'FITBIT, entered by hand' })
      expect(db.prepare("SELECT source_name FROM observations WHERE id = 'typed'").get()).toEqual({ source_name: 'FITBIT, entered by hand' })
    } finally {
      db.close()
    }
  })

  it('holds exactly the eight declared tables and nothing else', () => {
    const { db, close } = openProjection('alice')
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all().map((r) => (r as { name: string }).name)
    close()
    expect(names).toEqual([...PROJECTION_TABLES].sort())
  })

  it('contains no table that holds a credential', () => {
    const { db, close } = openProjection('alice')
    const names = db.prepare("SELECT name FROM sqlite_master").all()
      .map((r) => (r as { name: string }).name)
    close()
    // Named one by one rather than as a count: these four are the reason the projection exists
    // at all, and a future table that joins them should fail this line by name.
    for (const forbidden of ['accounts', 'credentials', 'mcp_tokens', 'connector_tokens', 'auth_sessions']) {
      expect(names).not.toContain(forbidden)
    }
  })

  it('has no person_id column on any table, because there is only one person in the file', () => {
    const { db, close } = openProjection('alice')
    const offenders: string[] = []
    for (const table of PROJECTION_TABLES) {
      const cols = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all()
        .map((r) => (r as { name: string }).name)
      if (cols.includes('person_id')) offenders.push(table)
    }
    close()
    expect(offenders).toEqual([])
  })

  it("carries alice's rows and none of bart's", () => {
    const { db, close } = openProjection('alice')
    const daily = db.prepare('SELECT * FROM daily').all() as { value: number }[]
    const dump = JSON.stringify({
      daily,
      sessions: db.prepare('SELECT * FROM sessions').all(),
      sessionSegments: db.prepare('SELECT * FROM session_segments').all(),
      sessionSets: db.prepare('SELECT * FROM session_sets').all(),
      notes: db.prepare('SELECT * FROM notes').all(),
      events: db.prepare('SELECT * FROM events').all(),
      observations: db.prepare('SELECT * FROM observations').all(),
      sources: db.prepare('SELECT * FROM sources').all(),
    })
    close()
    // The step counts are the one fingerprint that is a number, so they are checked as the daily
    // values themselves: a substring search for '8800' also matched the random UUIDs the note and
    // event stores mint (664c8800-...), failing a correct projection now and then, and '1200'
    // could pass on an id alone.
    expect(daily.map((row) => row.value)).toEqual([1200])
    expect(dump).toContain('alice-note-sentinel')
    expect(dump).toContain('alice-segment-sentinel')
    expect(dump).toContain('alice-observation-sentinel')
    expect(dump).toContain('alice-exercise-sentinel')
    // The join that resolves observations.source_name is the one Finding 1 scoped: this is the
    // assertion that would fail if `AND src.person_id = ?` were ever dropped from it, rather than
    // only the SQL saying so.
    expect(dump).toContain("alice's watch")
    for (const fingerprint of [
      'bart', 'bart-note-sentinel', 'bart-event-sentinel',
      'bart-segment-sentinel', 'bart-observation-sentinel', 'bart-exercise-sentinel', "bart's watch",
    ]) {
      expect(dump).not.toContain(fingerprint)
    }
  })

  it('leaves out a provider row its person excluded for that day', () => {
    test.db.insert(schema.daily).values({
      personId: 'alice', localDate: '2026-08-01', metric: 'total_calories', agg: 'sum', source: 'provider',
      value: 2100, coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: 0,
    }).run()
    seedOverride(test.db, {
      personId: 'alice', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-08-01', metric: 'total_calories' }),
    })
    const { db, close } = openProjection('alice')
    const values = (db.prepare('SELECT value FROM daily').all() as { value: number }[]).map((r) => r.value)
    close()
    expect(values).toEqual([1200])
  })

  it('keeps a derived row of an excluded metric and drops the provider row, as the read path does', () => {
    const base = { personId: 'alice', localDate: '2026-08-01', agg: 'sum', coverage: null, sourceMix: null, derivationVersion: DERIVATION_VERSION, updatedAtMs: 0 }
    for (const [metric, source] of [
      ['total_calories', 'provider'], ['total_calories', 'merged'], ['total_calories', 'alice-watch'],
      ['distance', 'provider'], ['distance', 'merged'],
    ] as const) {
      test.db.insert(schema.daily).values({ ...base, metric, source, value: 10 }).run()
    }
    seedOverride(test.db, {
      personId: 'alice', scope: 'day_metric',
      targetKey: dayMetricTarget({ localDate: '2026-08-01', metric: 'total_calories' }),
    })
    const { db, close } = openProjection('alice')
    const projected = (db.prepare('SELECT metric, source FROM daily ORDER BY metric, source').all() as
      { metric: string, source: string }[]).map((r) => `${r.metric}/${r.source}`)
    close()
    expect(projected).toContain('total_calories/merged')
    expect(projected).toContain('total_calories/alice-watch')
    expect(projected).not.toContain('total_calories/provider')
    expect(projected).toContain('distance/provider')

    // Drift guard: the read path's predicate must select the very same rows.
    const read = test.db.select({ metric: schema.daily.metric, source: schema.daily.source })
      .from(schema.daily).where(and(eq(schema.daily.personId, 'alice'), dayMetricNotExcluded()))
      .orderBy(schema.daily.metric, schema.daily.source).all().map((r) => `${r.metric}/${r.source}`)
    expect(projected).toEqual(read)
  })

  it('refuses to resolve a source name across people even if a row is corrupted to point at one', () => {
    // sessions.source_id and observations.source_id are plain foreign keys into sources.id, a
    // global primary key - nothing at the schema level stops a session from pointing at another
    // person's source. The only thing that keeps them aligned today is an application-level
    // invariant in SourceRegistry, which this test deliberately breaks to prove the join itself
    // still refuses to resolve the stranger's name rather than depending on that invariant.
    test.db.insert(schema.sessions).values({
      id: 'alice-corrupt-run', personId: 'alice', sourceId: 'bart-watch', kind: 'exercise',
      externalId: 'alice-corrupt-run', startMs: NINE_AM, startOffsetMinutes: 0,
      endMs: NINE_AM + 3_600_000, endOffsetMinutes: 0, localDate: '2026-08-01', attrs: '{}',
      rawPayloadId: null,
    }).run()
    test.db.insert(schema.observations).values({
      id: 'alice-corrupt-obs', personId: 'alice', sourceId: 'bart-watch', kind: 'mood',
      startedAtMs: NINE_AM, startedAtOffsetMinutes: 0, localDate: '2026-08-01',
      value: 'alice-corrupt-obs-value',
    }).run()

    const { db, close } = openProjection('alice')
    const session = db.prepare("SELECT source_name FROM sessions WHERE id = 'alice-corrupt-run'")
      .get() as { source_name: string | null }
    const observation = db.prepare("SELECT source_name FROM observations WHERE id = 'alice-corrupt-obs'")
      .get() as { source_name: string | null }
    close()
    expect(session.source_name).toBeNull()
    expect(observation.source_name).toBeNull()
  })

  it('resolves a session source to its name and drops raw_payload_id', () => {
    const { db, close } = openProjection('alice')
    const cols = db.prepare("SELECT name FROM pragma_table_info('sessions')").all()
      .map((r) => (r as { name: string }).name)
    const row = db.prepare('SELECT source_name FROM sessions').get() as { source_name: string }
    close()
    expect(cols).toContain('source_name')
    expect(cols).not.toContain('source_id')
    expect(cols).not.toContain('raw_payload_id')
    expect(row.source_name).toBe("alice's watch")
  })

  it('holds the sets of this person, with every column of the table', () => {
    const { db, close } = openProjection('alice')
    const rows = db.prepare('SELECT * FROM session_sets').all()
    const columns = (from: Database.Database) => from.prepare("SELECT name FROM pragma_table_info('session_sets')").pluck().all()
    const copied = columns(db)
    close()
    expect(rows).toEqual([{
      session_id: 'alice-run', ordinal: 0, exercise_ordinal: 0, exercise_name: 'alice-exercise-sentinel', exercise_external_id: null,
      muscles: null, exercise_note: null, set_number: 1, side: null, kind: null, kg: 24, reps: 15, seconds: null, rpe: null, rir: null,
    }])
    expect(copied).toEqual(columns(test.db.$client))
  })

  it('copies a food entry for MCP without its name', () => {
    const food = { mealType: 'LUNCH', kcal: 420, nutrients: { PROTEIN: 21 } }
    test.db.insert(schema.sessions).values({
      id: 'alice-food', personId: 'alice', sourceId: 'alice-watch', kind: 'food', externalId: 'alice-food',
      startMs: NINE_AM, startOffsetMinutes: 0, endMs: NINE_AM + 60_000, endOffsetMinutes: 0,
      localDate: '2026-08-01', attrs: JSON.stringify({ name: 'Lentil soup', ...food }), rawPayloadId: null,
    }).run()
    // A `name` in another kind's attrs is not a food's, so it is copied as it is.
    test.db.update(schema.sessions).set({ attrs: '{"name":"Morning run"}' })
      .where(eq(schema.sessions.id, 'alice-run')).run()

    const { db, close } = openProjection('alice')
    const attrs = db.prepare('SELECT kind, attrs FROM sessions ORDER BY kind').all() as { kind: string, attrs: string }[]
    close()
    expect(attrs.map((row) => [row.kind, JSON.parse(row.attrs)])).toEqual([
      ['exercise', { name: 'Morning run' }], ['food', food],
    ])
    // The file's own bytes, so no other table or column carries it either.
    expect(readFileSync(join(dir, 'alice.db')).includes('Lentil soup')).toBe(false)
  })

  it('leaves out the attrs of a food entry it cannot read, and still copies the rest', () => {
    test.db.insert(schema.sessions).values({
      id: 'alice-food', personId: 'alice', sourceId: 'alice-watch', kind: 'food', externalId: 'alice-food',
      startMs: NINE_AM, startOffsetMinutes: 0, endMs: NINE_AM + 60_000, endOffsetMinutes: 0,
      localDate: '2026-08-01', attrs: '{"name":"Lentil soup",', rawPayloadId: null,
    }).run()
    const { db, close } = openProjection('alice')
    const rows = db.prepare('SELECT id, attrs FROM sessions ORDER BY id').all()
    close()
    expect(rows).toEqual([{ id: 'alice-food', attrs: null }, { id: 'alice-run', attrs: '{"a":1}' }])
  })

  it('overwrites rather than appending when the same path is written twice', () => {
    const path = join(dir, 'twice.db')
    new PersonQuery(test.db, 'alice').writeProjection(path)
    new PersonQuery(test.db, 'alice').writeProjection(path)
    const db = new Database(path, { readonly: true })
    const n = (db.prepare('SELECT count(*) AS n FROM daily').get() as { n: number }).n
    db.close()
    expect(n).toBe(1)
  })
})
