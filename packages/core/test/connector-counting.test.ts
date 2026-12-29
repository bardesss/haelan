import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq, like } from 'drizzle-orm'
import type { ConnectorWorkout } from '../src/api/connectorWorkout.ts'
import { daily, overrides, people, sessions } from '../src/db/schema/index.ts'
import { deriveDayInto } from '../src/derive/deriveDay.ts'
import { MERGED_SOURCE } from '../src/derive/rollup.ts'
import { DEFAULT_OVERLAP_RATIO } from '../src/derive/sessionOverlap.ts'
import { DEFAULT_NIGHT_GAP_MINUTES } from '../src/derive/sleep.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { keptWorkouts } from '../src/query/recordMarks.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import { ConnectorWorkouts } from '../src/store/connectorWorkouts.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { OverrideStore } from '../src/store/overrides.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { loadPriority, SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { createTestDatabase, insertSample, seedOverride, seedPerson } from '../src/testing/fixtures.ts'
import type { TestDatabase } from '../src/testing/fixtures.ts'

const PERSON = 'p1'
const DATE = '2026-12-28'
const MINUTE = 60_000
const START = Date.parse(`${DATE}T17:30:00Z`)

const WATCH = { platform: 'FITBIT', device: { displayName: 'Pixel Watch' } }
const HEALTH_CONNECT = { platform: 'HEALTH_CONNECT', application: { packageName: 'org.opengym' } }

describe('a workout that a connected app sends too', () => {
  let t: TestDatabase
  let registry: SourceRegistry
  beforeEach(() => {
    t = createTestDatabase()
    seedPerson(t.db, PERSON)
    registry = new SourceRegistry(t.db)
  })
  afterEach(() => { t.cleanup() })

  /** A copy from another source, `from` minutes after the start and `minutes` long. */
  const record = (id: string, dataSource: unknown, from: number, minutes: number, exerciseType: string | null = 'STRENGTH_TRAINING', localDate = DATE) => {
    const startMs = START + from * MINUTE
    t.db.insert(sessions).values({
      id, personId: PERSON, sourceId: registry.resolve(PERSON, dataSource, 1), kind: 'exercise', externalId: id,
      startMs, startOffsetMinutes: 60, endMs: startMs + minutes * MINUTE, endOffsetMinutes: 60,
      localDate, attrs: JSON.stringify({ exerciseType }), rawPayloadId: null,
    }).run()
  }
  /** Sends the workout as the connected app, and answers the id it is stored under. */
  const send = (from: number, minutes: number, over: Partial<ConnectorWorkout> = {}): string => {
    const at = (minute: number) => new Date(START + minute * MINUTE).toISOString()
    const workout: ConnectorWorkout = { id: 'w1', startedAt: at(from), endedAt: at(from + minutes), type: 'STRENGTH_TRAINING', ...over }
    t.db.transaction((tx) => new ConnectorWorkouts(tx, registry)
      .write({ personId: PERSON, sourceName: 'openGym', workouts: [workout], nowMs: 2 }))
    return t.db.select().from(sessions).where(like(sessions.externalId, `connector:%:${workout.id}`)).get()!.id
  }
  const exclude = (sessionId: string, reason: string) =>
    seedOverride(t.db, { personId: PERSON, scope: 'session', targetKey: sessionTarget(sessionId), reason })

  const listed = () => new PersonQuery(t.db, PERSON).sessions({ kind: 'exercise', from: DATE, to: DATE })
  /** The day as it is derived now, one number per metric. A figure that has no row is absent. */
  const day = (source = MERGED_SOURCE): Record<string, number | null> => {
    t.db.transaction((tx) => deriveDayInto(tx, {
      personId: PERSON, localDate: DATE, birthDate: t.db.select().from(people).get()!.birthDate,
      priority: loadPriority(tx, PERSON),
      overrides: new OverrideStore(tx, new DeriveQueue(tx)).listFor(PERSON),
      gapMinutes: DEFAULT_NIGHT_GAP_MINUTES, overlapRatio: DEFAULT_OVERLAP_RATIO, nowMs: 3,
    }))
    return Object.fromEntries(t.db.select().from(daily)
      .where(and(eq(daily.personId, PERSON), eq(daily.source, source))).all()
      .map((row) => [row.metric, row.value]))
  }
  const sourceOf = (id: string) => t.db.select().from(sessions).where(eq(sessions.id, id)).get()!.sourceId
  /** What a read narrowed to one source, or to one device, answers and totals. */
  const narrowed = (sourceId: string, over: { last?: number, type?: string } = {}) =>
    new PersonQuery(t.db, PERSON).sessions({ kind: 'exercise', from: DATE, to: DATE, sourceId, ...over })
  const totalled = (source: string) => new PersonQuery(t.db, PERSON)
    .workoutTotals({ from: DATE, to: DATE, by: 'week', source })
    .flatMap((bucket) => bucket.types).reduce((sum, type) => sum + type.count, 0)
  const count = () => day()['workout_count'] ?? 0

  it('counts a watch, a Health Connect and an API copy as one workout', () => {
    record('watch', WATCH, 0, 45)
    record('phone', HEALTH_CONNECT, 1, 45)
    const app = send(-2, 50)
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: ['phone', app], excluded: false }])
    expect(count()).toBe(1)
  })

  it('keeps start, end and minutes of the watch', () => {
    record('watch', WATCH, 0, 45)
    send(-5, 60)
    expect(listed()).toMatchObject([{ startMs: START, endMs: START + 45 * MINUTE }])
    expect(day()['workout_minutes']).toBe(45)
  })

  it('shows and counts a workout without a watch', () => {
    const app = send(0, 50)
    expect(listed()).toMatchObject([{ id: app, excluded: false, alternateIds: [] }])
    expect(day()).toMatchObject({ workout_count: 1, workout_minutes: 50 })
  })

  it('stays excluded when the connector copy arrives later', () => {
    record('watch', WATCH, 0, 45)
    exclude('watch', 'not mine')
    expect(count()).toBe(0)
    const app = send(-2, 50)
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: [app], excluded: true, excludeReason: 'not mine' }])
    expect(new PersonQuery(t.db, PERSON).sessionById({ sessionId: app })).toMatchObject({ id: 'watch', excluded: true })
    expect(keptWorkouts(t.db, PERSON)).toEqual([])
    expect(count()).toBe(0)
    // Nor in the app's own figures.
    expect(day(sourceOf(app))).toEqual({})
  })

  it('stays excluded when the person ranks the app first', () => {
    record('watch', WATCH, 0, 45)
    const app = send(-2, 50)
    new SourcePriorityStore(t.db, new DeriveQueue(t.db))
      .put({ personId: PERSON, metric: 'exercise', sourceIds: [sourceOf(app), sourceOf('watch')], nowMs: 2 })
    expect(listed()).toMatchObject([{ id: app, excluded: false }])
    exclude('watch', 'not mine')
    expect(listed()).toMatchObject([{ id: app, excluded: true, excludeReason: 'not mine' }])
    expect(count()).toBe(0)
  })

  it('counts again when the exclusion is removed', () => {
    record('watch', WATCH, 0, 45)
    const override = exclude('watch', 'not mine')
    send(-2, 50)
    expect(count()).toBe(0)
    t.db.delete(overrides).where(eq(overrides.id, override)).run()
    expect(listed()).toMatchObject([{ id: 'watch', excluded: false, excludeReason: null }])
    expect(count()).toBe(1)
  })

  it('still counts when only one of two other copies is excluded', () => {
    record('watch', WATCH, 0, 45)
    record('phone', HEALTH_CONNECT, 1, 40)
    exclude('watch', 'not mine')
    const app = send(-2, 50)
    expect(listed()).toMatchObject([{ id: 'watch', alternateIds: [app], excluded: true }, { id: 'phone', alternateIds: [], excluded: false }])
    expect(day()).toMatchObject({ workout_count: 1, workout_minutes: 40 })
  })

  it('leaves another workout of the app on that day counted', () => {
    record('watch', WATCH, 0, 45)
    exclude('watch', 'not mine')
    send(-2, 50)
    const later = send(120, 30, { id: 'w2' })
    expect(listed().filter((w) => !w.excluded).map((w) => w.id)).toEqual([later])
    expect(day()).toMatchObject({ workout_count: 1, workout_minutes: 30 })
  })

  it('counts the app\'s workout during an excluded sauna, which is not a copy of it', () => {
    record('sauna', WATCH, 0, 45, 'SAUNA')
    exclude('sauna', 'not mine')
    const app = send(5, 30)
    expect(listed().filter((w) => !w.excluded).map((w) => w.id)).toEqual([app])
    expect(count()).toBe(1)
  })

  it('gives an excluded workout no heart rate zones through the app\'s copy', () => {
    t.db.update(people).set({ birthDate: '1986-01-01' }).run()
    record('watch', WATCH, 0, 45)
    const watch = registry.resolve(PERSON, WATCH, 1)
    insertSample(t.db, { personId: PERSON, sourceId: watch, metric: 'resting_heart_rate', utcMs: START - 60 * MINUTE, value: 60 })
    insertSample(t.db, { personId: PERSON, sourceId: watch, metric: 'heart_rate', utcMs: START + MINUTE, value: 140 })
    send(-2, 50)
    expect(day()['time_in_heart_rate_zone_vigorous_minutes']).toBe(1)
    exclude('watch', 'not mine')
    expect(day()).not.toHaveProperty('time_in_heart_rate_zone_vigorous_minutes')
  })

  describe('read by its own source', () => {
    it('is excluded with the watch\'s reason and left out of the totals, until the exclusion is removed', () => {
      record('watch', WATCH, 0, 45)
      const override = exclude('watch', 'not mine')
      const app = send(-2, 50)
      const source = sourceOf(app)
      expect(narrowed(source)).toMatchObject([{ id: app, alternateIds: [], excluded: true, excludeReason: 'not mine' }])
      expect(totalled(source)).toBe(0)
      expect(day(source)).toEqual({})

      t.db.delete(overrides).where(eq(overrides.id, override)).run()
      expect(narrowed(source)).toMatchObject([{ id: app, excluded: false, excludeReason: null }])
      expect(totalled(source)).toBe(1)
      expect(day(source)).toMatchObject({ workout_count: 1, workout_minutes: 50 })
    })

    it('is excluded whichever rows the read is cut down to', () => {
      record('watch', WATCH, 0, 45, null)
      exclude('watch', 'not mine')
      const app = send(-2, 50)
      const later = send(120, 30, { id: 'w2' })
      const marks = (over: { last?: number, type?: string }) => narrowed(sourceOf(app), over).map((w) => [w.id, w.excluded])
      expect(marks({})).toEqual([[app, true], [later, false]])
      expect(marks({ type: 'STRENGTH_TRAINING' })).toEqual([[app, true], [later, false]])
      expect(marks({ last: 1 })).toEqual([[later, false]])
    })

    it('stays excluded beside a kept Health Connect copy, which is the one that counts', () => {
      record('watch', WATCH, 0, 45)
      record('phone', HEALTH_CONNECT, 1, 40)
      exclude('watch', 'not mine')
      const app = send(-2, 50)
      expect(narrowed(sourceOf(app))).toMatchObject([{ id: app, excluded: true }])
      expect(totalled(sourceOf(app))).toBe(0)
      expect(day(sourceOf(app))).toEqual({})
      // The workout is not excluded, and neither is the copy of a source that is no connected app.
      expect(listed()).toMatchObject([{ id: 'watch', excluded: true }, { id: 'phone', excluded: false }])
      expect(narrowed(sourceOf('phone'))).toMatchObject([{ id: 'phone', excluded: false }])
      expect(totalled(sourceOf('phone'))).toBe(1)
    })

    it('is not excluded with an excluded session of another kind', () => {
      record('sauna', WATCH, 0, 45, 'SAUNA')
      exclude('sauna', 'not mine')
      const source = sourceOf(send(5, 30))
      expect(narrowed(source)).toMatchObject([{ excluded: false }])
      expect(totalled(source)).toBe(1)
      expect(day(source)).toMatchObject({ workout_count: 1 })
    })

    it('is excluded in a row it was joined into, when the watch is not in that row', () => {
      record('watch', WATCH, 0, 45)
      exclude('watch', 'not mine')
      const source = sourceOf(send(-2, 50))
      const phone = registry.resolve(PERSON, HEALTH_CONNECT, 1)
      new SourceGroupStore(t.db).join({ personId: PERSON, sourceId: phone, joinedId: source, nowMs: 3 })
      expect(narrowed(`device:${phone}`)).toMatchObject([{ sourceId: source, excluded: true, excludeReason: 'not mine' }])
      expect(totalled(`device:${phone}`)).toBe(0)
    })
  })

  it('is listed as excluded and not counted when the excluded copy is on the day before', () => {
    record('watch', WATCH, 0, 45, 'STRENGTH_TRAINING', '2026-12-27')
    exclude('watch', 'not mine')
    const app = send(-2, 50)
    expect(new PersonQuery(t.db, PERSON).sessionById({ sessionId: app })).toMatchObject({ id: 'watch', excluded: true })
    expect(narrowed(sourceOf(app))).toMatchObject([{ id: app, excluded: true }])
    expect(count()).toBe(0)
  })

  it('has one default order on the Sources page and in the merge', () => {
    const app = registry.resolve(PERSON, { platform: 'CONNECTOR', application: { packageName: 'openGym' } }, 1)
    const typed = registry.resolve(PERSON, { platform: 'FITBIT', recordingMethod: 'MANUAL' }, 1)
    const phone = registry.resolve(PERSON, HEALTH_CONNECT, 1)
    const watch = registry.resolve(PERSON, WATCH, 1)
    const priority = loadPriority(t.db, PERSON)
    const expected = [watch, phone, typed, app]
    expect(new SourceGroupStore(t.db).order(PERSON)).toEqual(expected)
    expect([app, typed, phone, watch].sort((a, b) => priority.rank('exercise', a) - priority.rank('exercise', b))).toEqual(expected)
  })
})
