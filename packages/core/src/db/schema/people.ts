import { sqliteTable, text, integer, unique, primaryKey } from 'drizzle-orm/sqlite-core'

export const people = sqliteTable('people', {
  id: text('id').primaryKey(),
  // A narrow stand-in for `id` so `samples` (and anything else keyed on a person) can carry a
  // four-byte reference instead of repeating the text id. `id` stays the real identity; this
  // column has no meaning of its own. Default 0 is a placeholder that exists for the instant
  // between a row landing and the insert trigger (see the migration) overwriting it with the
  // table's rowid, which is what makes the column addition to an already-populated table legal
  // under SQLite's NOT NULL-needs-a-constant-default rule without colliding on the unique index.
  //
  // `ref` is this row's `rowid`, and code may rely on that. It follows that `INSERT OR REPLACE`
  // on this table is forbidden: that statement is a delete plus an insert, so it takes a new
  // rowid and silently re-issues this person's `ref`, which later tasks will have stored in
  // `samples`. No call site does this today; that is the point of writing it down now.
  // `ON CONFLICT DO UPDATE` is fine and leaves an existing ref alone. `INSERT ... RETURNING ref`
  // yields the placeholder 0, not the assigned ref, because RETURNING is computed before AFTER
  // triggers fire - read the ref back with a follow-up select instead. And a logical restore (a
  // `.dump` and replay, as opposed to a file copy) reassigns rowids while carrying `ref` values
  // verbatim, permanently diverging the two; whoever builds backup and restore must carry rowids
  // explicitly or reassign both together.
  ref: integer('ref').notNull().unique().default(0),
  displayName: text('display_name').notNull(),
  // Day boundaries are computed here, not in UTC. Spec invariant 3.
  timezone: text('timezone').notNull(),
  // A birthday, never an age. An age stored is an age that is wrong within the year, and every
  // reader of this column wants the age at the moment its number is computed - which is what
  // api/cardioLoad.ts's `ageAt` takes two local dates for.
  //
  // Null is load-bearing: with either of these absent, Banister answers null rather than a number
  // standing on a guess.
  //
  // The birthday is read by a stored derivation: the heart rate zone formula (derive/workoutZones.ts)
  // takes the age on the day, and the zone minutes it produces are written to the workout's day. It
  // still does not clear the derivation stamp the way `timezone` does, because only the days that
  // carry workouts are affected and a rebuild would redo everything. The route that edits it queues
  // exactly those days instead (DeriveQueue.markExerciseDays). A writer that bypasses the route owes
  // the same call.
  //
  // `sex` is different: the only thing reading it is Banister, which runs at read time on a
  // workout, so it is written like display_name. The only other stored cardio load is Edwards, which
  // reads zone minutes and nothing else.
  birthDate: text('birth_date'),
  sex: text('sex', { enum: ['male', 'female'] }),
  // How this person connects. True when they chose the phone path. Null on
  // rows predating the column, which reads as false: no choice was ever recorded
  // for them. The Google path needs no column: a credentials row for this person
  // is already that choice written down. The instance flag says only that the
  // wizard once closed without a client, never which member walks which path, so
  // two members of one instance can walk different ones and setup is done when at
  // least one of them walks any.
  companionPath: integer('companion_path', { mode: 'boolean' }),
  // How much sleep this person is aiming for, in minutes. The first stored preference in the app
  // beyond the profile fields above, and worth marking as such: everything else this table holds
  // is either identity (a name, a zone) or an input to a stored derivation (a birthday, a sex),
  // while this one is a number the reader chose and only a read time comparison consumes. Nothing
  // derived reads it, so unlike `timezone` a write here clears no stamp - see
  // PeopleStore.setSleepTargetMinutes, and see the sleep balance card, which is its only reader.
  //
  // Not null and defaulted rather than nullable, because 480 is a real answer for a person who
  // has never opened Settings. Null would push a `?? 480` into every reader, which is the "two
  // answers to one question" shape this codebase rejects.
  //
  // The 480 is deliberately a literal rather than an import of DEFAULT_SLEEP_TARGET_MINUTES
  // (derive/metrics.ts, which is where it is documented and which the browser can reach): this
  // module is the data layer, and pointing it at the metric catalogue would invert the direction
  // every other import between the two runs. upgrade-rehearsal.test.ts holds the two together by
  // comparing this default against the one the generated migration writes, so a change to either
  // alone fails rather than shipping two answers.
  sleepTargetMinutes: integer('sleep_target_minutes').notNull().default(480),
  // Whether the sleep balance card may measure against the person's own usual once that is
  // worth standing on. On unless the reader says otherwise: the baseline is the comparison the
  // rest of the app makes, and a reader who never opens Settings gets that rather than a flat
  // eight hours. Off means the stored target above, always, even with a solid baseline behind
  // it, for whoever wants to hold a seven or eight hour line on purpose. The second stored
  // preference in the app, after the column above, and cheap in the same way: nothing derived
  // reads it, so a write here clears no stamp either.
  sleepUseBaseline: integer('sleep_use_baseline', { mode: 'boolean' }).notNull().default(true),
  // Whether this person sees the quick-log button (M9c). Off by default: nobody gets it
  // uninvited. Nothing derived reads it, so a write clears no stamp.
  quickLogEnabled: integer('quick_log_enabled', { mode: 'boolean' }).notNull().default(false),
  // The person's quick-log chips as a JSON array of kinds, in order. Null means never edited and
  // reads as SEED_KINDS (api/eventKinds.ts); an empty array means no chips. A column rather than
  // a table so a read never has to seed anything: a write on a GET would wait on the boot
  // rebuild's write lock.
  quickLogPresets: text('quick_log_presets'),
  // The zone the person's phone was last in, written only by the companion app's ingest (the
  // X-Haelan-Zone header). Null until a phone has sent one. Unlike `timezone` above this is not a
  // day boundary for anything stored: every sample, session and event carries its own offset, and
  // neither derivation nor Google sync reads this column, so a write clears no stamp. It only moves
  // read-time "today" and display, through effectiveTimezone (store/people.ts).
  currentTimezone: text('current_timezone'),
  // Whether read-time "today" follows the phone's zone above. On by default: a traveller who never
  // opens Settings still gets their jet lag recorded on the day they are living. Off pins every
  // read to the home zone. Nothing derived reads it, so a write clears no stamp.
  followPhoneZone: integer('follow_phone_zone', { mode: 'boolean' }).notNull().default(true),
  // What this person's tiers 2 and 3 were built with. Per person rather than instance wide,
  // because that is what makes an interrupted rebuild resumable: a person carrying the current
  // numbers is already done. Null on a database whose data predates M2e, which is the case the
  // milestone exists to fix, so null and a stale number lead to the same place.
  builtMappingVersion: integer('built_mapping_version'),
  builtDerivationVersion: integer('built_derivation_version'),
  createdAtMs: integer('created_at_ms').notNull(),
})

export const sources = sqliteTable('sources', {
  id: text('id').primaryKey(),
  // Same narrow stand-in as people.ref, for the same reason: samples references a source many
  // times over, and four bytes beats the 32 hex characters of `id`. `id` remains the real
  // identity. See people.ref for why the placeholder default is 0, and for the constraints that
  // come with ref being this row's rowid.
  ref: integer('ref').notNull().unique().default(0),
  personId: text('person_id').notNull().references(() => people.id),
  externalId: text('external_id').notNull(),
  displayName: text('display_name').notNull(),
  kind: text('kind', { enum: ['device', 'app', 'manual'] }).notNull(),
  createdAtMs: integer('created_at_ms').notNull(),
}, (t) => [unique('sources_person_external').on(t.personId, t.externalId)])

// Per person, per metric, which source wins. A `metric` of '*' is the person's default list, and
// a real metric name is a complete statement for that metric rather than an amendment to the
// default: mixing indices from two lists would rank sources by numbers that mean different
// things. Spec section 9: merging happens at derivation from a list the user configures.
export const sourcePriority = sqliteTable('source_priority', {
  personId: text('person_id').notNull().references(() => people.id),
  metric: text('metric').notNull(),
  sourceId: text('source_id').notNull().references(() => sources.id),
  // Zero is best. Dense and contiguous by construction, because the store rewrites whole lists.
  rank: integer('rank').notNull(),
}, (t) => [primaryKey({ columns: [t.personId, t.metric, t.sourceId] })])

// Per person, the name this person gave a source. Its own table rather than an `alias` column on
// `sources` for exactly the reason source_priority is its own table: a rebuild regenerates
// `sources` from the archive and deletes the ones the archive no longer produces, and an alias is
// the one thing about a source that no rebuild can put back, because a person typed it.
//
// The unique index is not housekeeping. Two sources sharing a name make a picker that cannot be
// used and an ECharts legend that merges two series into one entry, so the collision is refused at
// the point it is created rather than handled at each of the places it would show up.
export const sourceAliases = sqliteTable('source_aliases', {
  personId: text('person_id').notNull().references(() => people.id),
  sourceId: text('source_id').notNull().references(() => sources.id),
  alias: text('alias').notNull(),
  updatedAtMs: integer('updated_at_ms').notNull(),
}, (t) => [
  primaryKey({ columns: [t.personId, t.sourceId] }),
  unique('source_aliases_person_alias').on(t.personId, t.alias),
])

// Per person, whether a source appears in the status panel. Only an explicit choice is stored;
// a source with no row follows the 30-day default the panel computes. Its own table for the
// reason source_aliases is: a rebuild regenerates `sources`, and a choice a person made is the one
// thing no rebuild can put back.
export const sourcePanelVisibility = sqliteTable('source_panel_visibility', {
  personId: text('person_id').notNull().references(() => people.id),
  sourceId: text('source_id').notNull().references(() => sources.id),
  visible: integer('visible', { mode: 'boolean' }).notNull(),
  updatedAtMs: integer('updated_at_ms').notNull(),
}, (t) => [primaryKey({ columns: [t.personId, t.sourceId] })])

// Per person, the sources they took out of the group the names put them in (api/sourceGroups.ts).
// The groups themselves are worked out on every read and stored nowhere; this is the one part of
// them a person decided. Its own table for the reason source_aliases is.
export const sourceUngrouped = sqliteTable('source_ungrouped', {
  personId: text('person_id').notNull().references(() => people.id),
  sourceId: text('source_id').notNull().references(() => sources.id),
  updatedAtMs: integer('updated_at_ms').notNull(),
}, (t) => [primaryKey({ columns: [t.personId, t.sourceId] })])

// Per person, the groups they joined into another one, by group key (api/sourceGroups.ts). A key and
// not a source, so that the next code of a phone is in the same row as the last. `into_key` is always
// a group that is itself not joined into another: a chain is never written.
export const sourceGroupJoins = sqliteTable('source_group_joins', {
  personId: text('person_id').notNull().references(() => people.id),
  key: text('key').notNull(),
  intoKey: text('into_key').notNull(),
  updatedAtMs: integer('updated_at_ms').notNull(),
}, (t) => [primaryKey({ columns: [t.personId, t.key] })])

// Per person, the name of a device or app, by group key, so that it does not leave with one source.
// No unique index: the name of a row that is joined into another stays, for when that is undone.
// SourceGroupStore.setName refuses a name that another row shows.
export const sourceGroupNames = sqliteTable('source_group_names', {
  personId: text('person_id').notNull().references(() => people.id),
  key: text('key').notNull(),
  name: text('name').notNull(),
  updatedAtMs: integer('updated_at_ms').notNull(),
}, (t) => [primaryKey({ columns: [t.personId, t.key] })])
