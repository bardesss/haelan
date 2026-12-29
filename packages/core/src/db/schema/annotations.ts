import { sqliteTable, text, integer, real, unique } from 'drizzle-orm/sqlite-core'
import { people } from './people.ts'

export const notes = sqliteTable('notes', {
  id: text('id').primaryKey(),
  personId: text('person_id').notNull().references(() => people.id),
  localDate: text('local_date').notNull(),
  body: text('body').notNull(),
  updatedAtMs: integer('updated_at_ms').notNull(),
}, (t) => [unique('notes_person_date').on(t.personId, t.localDate)])

export const events = sqliteTable('events', {
  id: text('id').primaryKey(),
  personId: text('person_id').notNull().references(() => people.id),
  // User definable, so this is not an enum. Spec section 6 names illness, travel, alcohol,
  // medication, injury and caffeine as the seed set.
  kind: text('kind').notNull(),
  startedAtMs: integer('started_at_ms').notNull(),
  startedAtOffsetMinutes: integer('started_at_offset_minutes').notNull(),
  endedAtMs: integer('ended_at_ms'),
  endedAtOffsetMinutes: integer('ended_at_offset_minutes'),
  value: real('value'),
  note: text('note'),
})

export const overrides = sqliteTable('overrides', {
  id: text('id').primaryKey(),
  personId: text('person_id').notNull().references(() => people.id),
  scope: text('scope', { enum: ['sample', 'session', 'session_strength', 'day_metric'] }).notNull(),
  targetKey: text('target_key').notNull(),
  action: text('action', { enum: ['exclude', 'correct', 'confirm'] }).notNull(),
  correctedValue: real('corrected_value'),
  reason: text('reason').notNull(),
  createdAtMs: integer('created_at_ms').notNull(),
}, (t) => [unique('overrides_person_target').on(t.personId, t.scope, t.targetKey)])

/**
 * Two workouts the person made one, by the source and external id of the best ranked copy of each,
 * which a rebuild and a correction leave as they are. Tier 1, like an override.
 *
 * No foreign key to `sources`: a rebuild can drop a source and make it again under another id
 * (retargetMerges). A row whose workout is gone does nothing, and does its work again when that
 * workout comes back. The first end sorts before the second, so one pair is one row.
 */
export const workoutMerges = sqliteTable('workout_merges', {
  id: text('id').primaryKey(),
  personId: text('person_id').notNull().references(() => people.id),
  firstSourceId: text('first_source_id').notNull(),
  firstExternalId: text('first_external_id').notNull(),
  secondSourceId: text('second_source_id').notNull(),
  secondExternalId: text('second_external_id').notNull(),
  createdAtMs: integer('created_at_ms').notNull(),
}, (t) => [
  unique('workout_merges_pair').on(t.personId, t.firstSourceId, t.firstExternalId, t.secondSourceId, t.secondExternalId),
])
