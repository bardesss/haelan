import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { countsAsWorkout } from '../src/api/exerciseCategory.ts'
import { workoutSummary } from '../src/api/workoutSummary.ts'
import { daily, deriveQueue, sessions } from '../src/db/schema/index.ts'
import { shiftLocalDate } from '../src/derive/localDay.ts'
import { MERGED_SOURCE } from '../src/derive/rollup.ts'
import { overlaps } from '../src/derive/sessionOverlap.ts'
import { runDerive } from '../src/derive/runDerive.ts'
import { sessionTarget } from '../src/derive/targetKey.ts'
import { HEART_RATE_ZONE_METRICS } from '../src/query/activityPeriod.ts'
import { PersonQuery } from '../src/query/personQuery.ts'
import type { WorkoutSession } from '../src/query/sessions.ts'
import { DeriveQueue } from '../src/store/deriveQueue.ts'
import { datesMergedBefore, datesMergedNear } from '../src/store/handPairs.ts'
import { SourceGroupStore } from '../src/store/sourceGroups.ts'
import { SourcePriorityStore } from '../src/store/sourcePriority.ts'
import { SourceRegistry } from '../src/store/sources.ts'
import { WorkoutMergeStore } from '../src/store/workoutMerges.ts'
import { insertSample, seedRebuildable } from '../src/testing/fixtures.ts'
import type { Rebuildable } from '../src/testing/fixtures.ts'

const DATE = '2026-12-28'
const NEXT = '2026-12-29'
const MINUTE = 60_000

const WATCH = { platform: 'FITBIT', device: { displayName: 'Pixel Watch' } }
const PHONE = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.phone' } }
const GYM = { platform: 'HEALTH_CONNECT', application: { packageName: 'com.example.gym' } }
const APP = { platform: 'CONNECTOR', application: { packageName: 'openGym' } }

const typeOf = (w: WorkoutSession) => workoutSummary(w.attrs).exerciseType

describe('the workout list and the day\'s figures', () => {
  let h: Rebuildable
  let registry: SourceRegistry
  let queue: DeriveQueue
  let merges: WorkoutMergeStore
  let clock: number
  beforeEach(() => {
    h = seedRebuildable()
    registry = new SourceRegistry(h.db)
    queue = new DeriveQueue(h.db)
    merges = new WorkoutMergeStore(h.db, queue)
    clock = Date.parse('2026-12-30T12:00:00Z')
  })
  afterEach(() => { h.cleanup() })

  const drain = () => { while (queue.size() > 0) expect(runDerive({ ...h.deps, queue, nowMs: clock }).daysFailed).toBe(0) }
  const mark = (dates: Iterable<string>) => {
    for (const localDate of dates) queue.markDirty({ personId: h.personId, localDate, nowMs: clock })
    drain()
  }
  /** Writes a session `from` minutes after 22:00 and `minutes` long, or moves the one with that id, as an upload does. */
  const record = (id: string, dataSource: unknown, from: number, minutes: number, exerciseType: string | null = 'STRENGTH_TRAINING', { date = DATE, kcal = undefined as number | undefined } = {}) => {
    const startMs = Date.parse(`${date}T22:00:00Z`) + from * MINUTE
    const endMs = startMs + minutes * MINUTE
    const row = {
      id, personId: h.personId, sourceId: registry.resolve(h.personId, dataSource, 1), kind: 'exercise' as const, externalId: id,
      startMs, startOffsetMinutes: 0, endMs, endOffsetMinutes: 0, localDate: new Date(endMs).toISOString().slice(0, 10),
      attrs: JSON.stringify({ exerciseType, ...(kcal !== undefined && { metricsSummary: { caloriesKcal: kcal } }) }), rawPayloadId: null,
    }
    const dates = new Set([...datesMergedBefore(h.db, row), row.localDate])
    const previous = h.db.select().from(sessions).where(eq(sessions.id, id)).get()
    if (previous !== undefined) dates.add(previous.localDate)
    h.db.insert(sessions).values(row).onConflictDoUpdate({ target: sessions.id, set: row }).run()
    mark(dates)
  }
  /** Deletes a session as CompanionRecords does. */
  const drop = (id: string) => {
    const { localDate } = h.db.select().from(sessions).where(eq(sessions.id, id)).get()!
    const dates = new Set([localDate, ...datesMergedNear(h.db, h.personId, localDate)])
    h.db.delete(sessions).where(eq(sessions.id, id)).run()
    mark(dates)
  }
  const exclude = (id: string) => {
    const override = h.deps.overrides.put({
      personId: h.personId, scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: `no ${id}`, nowMs: clock++,
    })
    drain()
    return override
  }
  const include = (override: string) => {
    h.deps.overrides.remove({ personId: h.personId, id: override, nowMs: clock++ })
    drain()
  }
  const merge = (a: string, b: string) => {
    merges.put({ personId: h.personId, sessionId: a, withSessionId: b, nowMs: clock++ })
    drain()
  }
  const query = () => new PersonQuery(h.db, h.personId)
  const listed = (date = DATE, to = date) => query().sessions({ kind: 'exercise', from: date, to })
  const kept = (date = DATE) => listed(date).filter((w) => !w.excluded && countsAsWorkout(typeOf(w)))
  const day = (date = DATE, source = MERGED_SOURCE): [number, number] => {
    const value = (metric: string) => h.db.select().from(daily).where(and(
      eq(daily.personId, h.personId), eq(daily.localDate, date), eq(daily.source, source), eq(daily.metric, metric),
    )).get()?.value ?? 0
    return [value('workout_count'), value('workout_minutes')]
  }
  const figures = (workouts: readonly WorkoutSession[]): [number, number] =>
    [workouts.length, workouts.reduce((sum, w) => sum + (w.endMs - w.startMs) / MINUTE, 0)]
  const shown = (from = DATE, to = NEXT) => listed(from, to).map((w) => [w.id, w.alternateIds, w.excluded])

  const sourceOf = (dataSource: unknown) => registry.resolve(h.personId, dataSource, 1)
  /** Makes the watch and the phone one device, and answers what to ask for it by. */
  const device = () => {
    new SourceGroupStore(h.db).join({ personId: h.personId, sourceId: sourceOf(WATCH), joinedId: sourceOf(PHONE), nowMs: clock })
    return `device:${sourceOf(WATCH)}`
  }
  const listedOn = (sourceId: string, from = DATE, to = from) => query().sessions({ kind: 'exercise', from, to, sourceId })
  const rowsOn = (sourceId: string, from = DATE, to = NEXT) => listedOn(sourceId, from, to).map((w) => [w.id, w.alternateIds, w.excluded])
  const figuresOn = (source: string, date = DATE): [number, number] => {
    const value = (metric: string, agg: string) => query().series({ metric, agg, from: date, to: date, source }).points[0]?.value ?? 0
    return [value('workout_count', 'count'), value('workout_minutes', 'sum')]
  }
  const countedOn = (sourceId: string, date = DATE) =>
    figures(listedOn(sourceId, date).filter((w) => !w.excluded && countsAsWorkout(typeOf(w))))

  describe('of one device of two sources', () => {
    it('have the copy of each on its own day around midnight, which is what its figures count', () => {
      record('watch', WATCH, 60, 58)
      record('phone', PHONE, 65, 60)
      const both = device()
      expect(rowsOn(both)).toEqual([['watch', [], false], ['phone', [], false]])
      expect([figuresOn(both), figuresOn(both, NEXT)]).toEqual([[1, 58], [1, 60]])
      // Over all sources it is one.
      expect(shown()).toEqual([['watch', ['phone'], false]])
    })

    it('have the ones of the source that is counted, not one that another copy links', () => {
      record('first', WATCH, 0, 30)
      record('second', WATCH, 35, 30)
      record('whole', PHONE, 0, 65)
      const both = device()
      expect(rowsOn(both)).toEqual([['first', [], false], ['second', [], false]])
      expect(countedOn(both)).toEqual(figuresOn(both))
    })

    it('still fill in the workout that is counted from the other copy', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, 1, 45, 'RUNNING', { kcal: 300 })
      const [workout] = listedOn(device())
      expect([workout!.id, workout!.alternateIds, workoutSummary(workout!.attrs).caloriesKcal]).toEqual(['watch', ['phone'], 300])
    })

    it('show what is excluded beside what is kept, where it can be taken back', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, 1, 45)
      record('other', PHONE, 60, 30)
      const both = device()
      const override = exclude('phone')
      expect(rowsOn(both)).toEqual([['watch', [], false], ['phone', [], true]])
      expect(countedOn(both)).toEqual(figuresOn(both))
      include(override)
      expect(rowsOn(both)).toEqual([['watch', ['phone'], false]])
      exclude('watch')
      expect(rowsOn(both)).toEqual([['watch', [], true], ['phone', [], false], ['other', [], false]])
      expect(figuresOn(both)).toEqual([2, 75])
      expect(query().sessions({ kind: 'exercise', from: DATE, to: DATE, sourceId: both, last: 2 }).map((w) => w.id)).toEqual(['phone', 'other'])
    })

    it('leave out an unnamed one that only an excluded sauna of the device tells from a workout', () => {
      record('gym sauna', GYM, 150, 150, 'SAUNA', { date: '2026-12-10' })
      record('watch', WATCH, 120, 90, 'WORKOUT', { date: '2026-12-10' })
      record('sauna', PHONE, 165, 60, 'SAUNA', { date: '2026-12-10' })
      record('unnamed', PHONE, 165, 90, null, { date: '2026-12-10' })
      const both = device()
      exclude('sauna')
      for (const date of ['2026-12-10', '2026-12-11']) expect(countedOn(both, date)).toEqual(figuresOn(both, date))
      expect(rowsOn(both, '2026-12-10', '2026-12-11')).toEqual([['watch', [], false], ['sauna', [], true]])
    })

    it('have zone minutes and a load of the workout that is counted, when workouts have an order of their own', () => {
      h.db.run(sql`UPDATE people SET birth_date = '1986-01-01'`)
      const from = Date.parse(`${DATE}T22:00:00Z`)
      insertSample(h.db, { personId: h.personId, sourceId: sourceOf(WATCH), metric: 'resting_heart_rate', utcMs: from - 3_600_000, value: 60 })
      for (const [source, start] of [[WATCH, 0], [PHONE, 60]] as const) {
        for (let m = 0; m < (source === WATCH ? 30 : 20); m += 1) insertSample(h.db, { personId: h.personId, sourceId: sourceOf(source), metric: 'heart_rate', utcMs: from + (start + m) * MINUTE, value: 170 })
      }
      record('watch', WATCH, 0, 30)
      record('phone', PHONE, 60, 20)
      const both = device()
      const zoneMinutes = () => HEART_RATE_ZONE_METRICS.reduce((sum, metric) =>
        sum + (query().series({ metric, agg: 'sum', from: DATE, to: DATE, source: both }).points[0]?.value ?? 0), 0)
      const load = (source: string) => query().series({ metric: 'cardio_load_edwards', agg: 'sum', from: DATE, to: DATE, source }).points[0]?.value
      expect([rowsOn(both), zoneMinutes(), load(both)]).toEqual([[['watch', [], false]], 30, load(sourceOf(WATCH))])
      new SourcePriorityStore(h.db, queue).put({ personId: h.personId, metric: 'exercise', sourceIds: [sourceOf(PHONE), sourceOf(WATCH)], nowMs: clock })
      drain()
      expect([rowsOn(both), zoneMinutes(), load(both)]).toEqual([[['phone', [], false]], 20, load(sourceOf(PHONE))])
      expect(query().zoneFormulaDays({ from: DATE, to: DATE, source: both })).toEqual([DATE])
    })

    it('are from one source when workouts have an order of their own', () => {
      record('watch', WATCH, 0, 45)
      record('phone', PHONE, 1, 40)
      const both = device()
      new SourcePriorityStore(h.db, queue).put({ personId: h.personId, metric: 'exercise', sourceIds: [sourceOf(PHONE), sourceOf(WATCH)], nowMs: clock })
      drain()
      expect(rowsOn(both)).toEqual([['phone', ['watch'], false]])
      expect(figuresOn(both)).toEqual([1, 40])
    })
  })

  describe('with an excluded recording among kept ones', () => {
    it('are two workouts when it alone linked the two, and it stays listed as excluded', () => {
      record('first', PHONE, 0, 30)
      record('second', GYM, 30, 40)
      record('link', WATCH, 10, 45)
      expect(listed()).toHaveLength(1)
      const override = exclude('link')
      expect(shown()).toEqual([['first', [], false], ['link', [], true], ['second', [], false]])
      expect(day()).toEqual([2, 70])
      expect(query().sessionById({ sessionId: 'link' })).toMatchObject({ id: 'link', excluded: true, excludeReason: 'no link' })
      include(override)
      expect(listed()).toHaveLength(1)
      expect(day()).toEqual(figures(kept()))
    })

    it('gives the kept one no figures', () => {
      record('phone', PHONE, 0, 40)
      record('watch', WATCH, 0, 45, 'STRENGTH_TRAINING', { kcal: 400 })
      const calories = () => kept().map((w) => workoutSummary(w.attrs).caloriesKcal)
      expect(calories()).toEqual([400])
      exclude('watch')
      expect(calories()).toEqual([null])
      expect(day()).toEqual([1, 40])
    })

    it('are still one when the person merged them by hand, which can be undone', () => {
      record('watch', WATCH, 0, 30)
      record('phone', PHONE, 0, 28)
      record('later', WATCH, 60, 30)
      merge('watch', 'later')
      exclude('watch')
      expect(kept()).toHaveLength(1)
      expect(day()).toEqual(figures(kept()))
      const undo = merges.latestOf(h.personId, kept()[0]!)
      merges.remove({ personId: h.personId, id: undo!, nowMs: clock })
      drain()
      expect(day()).toEqual([2, 58])
    })

    it('can be merged by hand and taken apart when it linked the two', () => {
      record('first', WATCH, 0, 30)
      record('second', WATCH, 35, 30)
      record('app', APP, 0, 65)
      const override = exclude('app')
      merge('first', 'second')
      expect(shown()).toEqual([['app', [], true], ['first', ['second'], false]])
      expect(day()).toEqual([1, 30])
      // The excluded copy is no part of what was merged, so there is nothing to undo from it.
      expect(merges.latestOf(h.personId, { id: 'app', localDate: DATE })).toBeNull()
      const undo = merges.latestOf(h.personId, { id: 'first', localDate: DATE })
      expect(undo).not.toBeNull()
      merges.remove({ personId: h.personId, id: undo!, nowMs: clock })
      drain()
      expect(day()).toEqual([2, 60])
      include(override)
      expect(day()).toEqual(figures(kept()))
    })

    it('go out together when one of the two merged ones is excluded, whatever linked them', () => {
      record('first', WATCH, 0, 30)
      record('second', WATCH, 35, 30)
      record('app', APP, 0, 65)
      exclude('app')
      merge('first', 'second')
      const override = exclude('first')
      expect(kept()).toEqual([])
      expect(day()).toEqual([0, 0])
      include(override)
      expect(day()).toEqual([1, 30])
    })

    it('stay two when one of them is merged by hand with a third', () => {
      record('before', WATCH, -60, 30)
      record('first', PHONE, 0, 30)
      record('second', GYM, 30, 40)
      record('link', WATCH, 10, 45)
      exclude('link')
      merge('first', 'before')
      expect(shown()).toEqual([['before', ['first'], false], ['link', [], true], ['second', [], false]])
      expect(day()).toEqual([2, 70])
    })

    it('is not one of the last workouts, nor the one before or after another', () => {
      record('earlier', WATCH, -120, 30, 'RUNNING')
      record('phone', PHONE, 0, 40)
      record('watch', WATCH, 1, 45)
      record('gone', WATCH, 80, 30)
      exclude('watch')
      const ids = (last: number) => query().sessions({ kind: 'exercise', from: DATE, to: DATE, last }).map((w) => w.id)
      expect(ids(2)).toEqual(['phone', 'gone'])
      // One that is excluded and is no copy of a kept one is still a workout of its own in the list.
      exclude('gone')
      expect(ids(3)).toEqual(['earlier', 'phone', 'gone'])
      expect(query().sessions({ kind: 'exercise', from: DATE, to: DATE, distinct: true }).map((w) => w.id)).toEqual(['earlier', 'phone', 'gone'])
      const nav = (sessionId: string) => query().workoutPage({ sessionId, today: DATE, nowMs: clock, nameOf: () => '' })!.nav
      expect(nav('phone')).toEqual({ previous: 'earlier', next: 'gone' })
    })
  })

  describe('with an excluded copy of one that is not its best ranked copy', () => {
    const last = (count: number) => query().sessions({ kind: 'exercise', from: DATE, to: NEXT, last: count }).map((w) => w.id)

    it('does not take a place among the last when it is of the second of two merged ones', () => {
      record('first', WATCH, -120, 30)
      record('later', WATCH, -60, 30)
      record('copy', PHONE, -60, 28)
      record('next', WATCH, 60, 30)
      merge('first', 'later')
      exclude('copy')
      expect(shown().map(([id]) => id)).toEqual(['first', 'copy', 'next'])
      expect(last(2)).toEqual(['first', 'next'])
      expect(query().workoutPage({ sessionId: 'first', today: NEXT, nowMs: clock })!.nav.next).toBe('next')
    })

    it('does not when only a lower ranked copy shares its time', () => {
      record('before', WATCH, -200, 30)
      record('out', GYM, -120, 90)
      record('best', GYM, -40, 70)
      record('copy', PHONE, -70, 65)
      new SourcePriorityStore(h.db, queue).put({ personId: h.personId, metric: 'exercise', sourceIds: [sourceOf(GYM), sourceOf(PHONE)], nowMs: clock })
      drain()
      exclude('out')
      expect(kept().concat(kept(NEXT)).map((w) => w.id)).toEqual(['before', 'best'])
      expect(last(2)).toEqual(['before', 'best'])
    })
  })

  it('take a workout apart with one undo when the merges go in a circle', () => {
    record('a', WATCH, -120, 30)
    record('b', WATCH, -60, 30)
    record('c', WATCH, 0, 30)
    merge('c', 'a')
    merge('a', 'b')
    record('joins', PHONE, -60, 90)
    expect(kept()).toHaveLength(1)
    const undo = merges.latestOf(h.personId, kept()[0]!)
    merges.remove({ personId: h.personId, id: undo!, nowMs: clock })
    drain()
    expect(kept()).toHaveLength(2)
    expect(day()).toEqual(figures(kept()))
    expect(merges.latestOf(h.personId, kept()[0]!)).toBeNull()
  })

  describe('with copies that end on different sides of midnight', () => {
    it('count one workout, on the day of its best ranked copy', () => {
      record('phone', PHONE, 65, 60)
      record('watch', WATCH, 60, 58)
      expect(shown()).toEqual([['watch', ['phone'], false]])
      expect([day(), day(NEXT)]).toEqual([[1, 58], [0, 0]])
      // Read by itself, the phone has a workout on its own day.
      expect(day(NEXT, registry.resolve(h.personId, PHONE, 1))).toEqual([1, 60])
    })

    it('have the app\'s copy of an excluded workout out on its own day too, until the exclusion is removed', () => {
      record('watch', WATCH, 60, 58)
      record('app', APP, 65, 60)
      const override = exclude('watch')
      expect(shown()).toEqual([['watch', ['app'], true]])
      expect([day(), day(NEXT), day(NEXT, registry.resolve(h.personId, APP, 1))]).toEqual([[0, 0], [0, 0], [0, 0]])
      include(override)
      expect([day(), day(NEXT)]).toEqual([[1, 58], [0, 0]])
    })

    it('are worked out again when the copy on the other day is moved or deleted', () => {
      record('watch', WATCH, 60, 58)
      record('phone', PHONE, 65, 60)
      record('watch', WATCH, -120, 58)
      expect([day(), day(NEXT)]).toEqual([[1, 58], [1, 60]])
      record('watch', WATCH, 60, 58)
      expect([day(), day(NEXT)]).toEqual([[1, 58], [0, 0]])
      drop('watch')
      expect([day(), day(NEXT)]).toEqual([[0, 0], [1, 60]])
    })

    it('stay one with what they were merged with by hand', () => {
      record('watch', WATCH, 60, 58)
      record('phone', PHONE, 65, 60)
      record('later', PHONE, 200, 30)
      merge('later', 'phone')
      expect(shown()).toEqual([['watch', ['phone', 'later'], false]])
      expect([day(), day(NEXT)]).toEqual([[1, 58], [0, 0]])
      const override = exclude('watch')
      expect(kept(NEXT)).toHaveLength(1)
      expect([day(), day(NEXT)]).toEqual([[0, 0], figures(kept(NEXT))])
      include(override)
      expect([day(), day(NEXT)]).toEqual([[1, 58], [0, 0]])
    })

    it('have their days worked out again by the upgrade, and no other day', () => {
      record('watch', WATCH, 60, 58)
      record('phone', PHONE, 65, 60)
      record('same day', WATCH, 0, 60, 'RUNNING', { date: '2026-12-20' })
      record('its copy', PHONE, 1, 60, 'RUNNING', { date: '2026-12-20' })
      record('next to it', PHONE, 119, 60, 'RUNNING', { date: '2026-12-21' })
      record('ends before', WATCH, 60, 59, 'RUNNING', { date: '2026-12-21' })
      record('merged', WATCH, 0, 30, 'RUNNING', { date: '2026-12-10' })
      record('with this', WATCH, 40, 30, 'RUNNING', { date: '2026-12-10' })
      merge('merged', 'with this')
      expect(queue.size()).toBe(0)
      const upgrade = readFileSync(new URL('../drizzle/0045_mark_midnight_copies.sql', import.meta.url), 'utf8')
      for (const statement of upgrade.split('--> statement-breakpoint')) h.db.run(sql.raw(statement))
      expect(h.db.select().from(deriveQueue).all().map((row) => row.localDate).sort()).toEqual(['2026-12-10', DATE, NEXT])
    })
  })

  it('agree after any sequence of sessions, corrections, exclusions and merges, around midnight too', () => {
    let seed = 886
    const random = (below: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed / 2 ** 32 * below)
    }
    const pick = <T>(from: readonly T[]) => from[random(from.length)]!
    const both = device()
    const ofDevice = new Set([sourceOf(WATCH), sourceOf(PHONE)])
    const seen = { compared: 0, device: 0, linked: 0, midnight: 0, byHand: 0, undone: 0, undoneLater: 0, distinct: 0, copies: 0 }
    for (let round = 0; round < 100; round += 1) {
      // A week apart, so no round reaches another one.
      const date = shiftLocalDate('2020-01-01', round * 7)
      // Further on the device has the app too, and then workouts an order of their own.
      if (round === 40) {
        new SourceGroupStore(h.db).join({ personId: h.personId, sourceId: sourceOf(WATCH), joinedId: sourceOf(APP), nowMs: clock })
        ofDevice.add(sourceOf(APP))
      } else if (round === 70) {
        new SourcePriorityStore(h.db, queue).put({
          personId: h.personId, metric: 'exercise', sourceIds: [APP, PHONE, WATCH, GYM].map(sourceOf), nowMs: clock,
        })
        drain()
      }
      const dates = [-1, 0, 1, 2].map((by) => shiftLocalDate(date, by))
      const ids: string[] = []
      const steps: string[] = []
      const excluded = new Map<string, string>()
      const write = (id: string) => {
        const session = [
          pick([WATCH, PHONE, GYM, APP]), random(10) * 15, pick([30, 45, 60, 60, 90]),
          pick(['SAUNA', 'DRIVING', 'WORKOUT', 'WORKOUT', null, 'STRENGTH_TRAINING', 'RUNNING']),
        ] as const
        record(id, ...session, { date })
        steps.push(`${id} ${JSON.stringify(session)}`)
      }
      for (let step = 0; step < 11; step += 1) {
        const kind = ids.length < 3 ? 0 : random(10)
        if (kind <= 1) {
          ids.push(`${round}-${step}`)
          write(ids.at(-1)!)
        } else if (kind === 2) {
          write(pick(ids))
        } else if (kind === 3 && excluded.size > 0) {
          const id = pick([...excluded.keys()])
          include(excluded.get(id)!)
          excluded.delete(id)
          steps.push(`include ${id}`)
        } else if (kind <= 4) {
          const id = pick(ids)
          if (excluded.has(id)) continue
          excluded.set(id, exclude(id))
          steps.push(`exclude ${id}`)
        } else if (kind === 5) {
          const id = pick(ids)
          drop(id)
          ids.splice(ids.indexOf(id), 1)
          if (excluded.has(id)) include(excluded.get(id)!)
          excluded.delete(id)
          steps.push(`drop ${id}`)
        } else if (kind >= 8) {
          const held = dates.flatMap((one) => kept(one)).flatMap((w) => merges.latestOf(h.personId, w) ?? [])
          if (held.length === 0) continue
          const count = dates.flatMap((one) => kept(one)).length
          merges.remove({ personId: h.personId, id: held[0]!, nowMs: clock })
          drain()
          steps.push('undo later')
          expect(dates.flatMap((one) => kept(one)).length, steps.join('\n')).toBeGreaterThan(count)
          seen.undoneLater += 1
        } else {
          const workouts = dates.flatMap((one) => kept(one))
          if (workouts.length < 2) continue
          const first = pick(workouts)
          const near = [-1, 0, 1].flatMap((by) => kept(shiftLocalDate(first.localDate, by))).filter(({ id }) => id !== first.id)
          expect(merges.candidates(h.personId, first.id).map(({ id }) => id).sort(), steps.join('\n')).toEqual(near.map(({ id }) => id).sort())
          if (near.length === 0) continue
          const second = pick(near)
          const before = shown(dates[0], dates.at(-1))
          merge(first.id, second.id)
          steps.push(`merge ${first.id} ${second.id}`)
          const after = dates.flatMap((one) => kept(one))
          expect(after.length, steps.join('\n')).toBe(workouts.length - 1)
          const undo = merges.latestOf(h.personId, after.find((w) => [w.id, ...w.alternateIds].includes(first.id))!)
          expect(undo, steps.join('\n')).not.toBeNull()
          seen.byHand += 1
          if (random(2) === 0) {
            merges.remove({ personId: h.personId, id: undo!, nowMs: clock })
            drain()
            steps.push('undo')
            expect(shown(dates[0], dates.at(-1)), steps.join('\n')).toEqual(before)
            seen.undone += 1
          }
        }
        const all = listed(dates[0], dates.at(-1))
        const rows = new Map(h.db.select().from(sessions).where(inArray(sessions.id, ids)).all().map((s) => [s.id, s]))
        if (all.some((w) => new Set([w.id, ...w.alternateIds].map((id) => rows.get(id)!.localDate)).size > 1)) seen.midnight += 1
        const keptOnes = all.filter((w) => !w.excluded)
        if (all.some((x) => x.excluded && keptOnes.filter((w) => w.startMs < x.endMs && x.startMs < w.endMs).length > 1)) seen.linked += 1
        if (all.some((w) => w.excluded && [w.id, ...w.alternateIds].some((id) => !excluded.has(id)))) seen.copies += 1
        seen.compared += 1
        // No session is lost or listed twice.
        expect(all.flatMap((w) => [w.id, ...w.alternateIds]).sort(), steps.join('\n')).toEqual([...ids].sort())
        for (const one of dates) expect([one, ...day(one)], steps.join('\n')).toEqual([one, ...figures(kept(one))])
        const own = listedOn(both, dates[0], dates.at(-1))
        const [counts, minutes] = [['workout_count', 'count'], ['workout_minutes', 'sum']].map(([metric, agg]) => new Map(
          query().series({ metric: metric!, agg: agg!, from: dates[0]!, to: dates.at(-1)!, source: both }).points.map((p) => [p.localDate, p.value])))
        for (const one of dates) {
          const counted = figures(own.filter((w) => w.localDate === one && !w.excluded && countsAsWorkout(typeOf(w))))
          expect([one, ...counted], steps.join('\n')).toEqual([one, counts!.get(one) ?? 0, minutes!.get(one) ?? 0])
        }
        const ownIds = own.flatMap((w) => [w.id, ...w.alternateIds])
        expect(new Set(ownIds).size, steps.join('\n')).toBe(ownIds.length)
        // What is excluded over all sources is so here, and none of it is left out.
        const out = (list: readonly WorkoutSession[]) => list.filter((w) => w.excluded).flatMap((w) => [w.id, ...w.alternateIds])
          .filter((id) => ofDevice.has(rows.get(id)!.sourceId)).sort()
        expect(out(own), steps.join('\n')).toEqual(out(all))
        // What is excluded is left out of the last ones when it shares the time of a kept one.
        const isCopy = (one: WorkoutSession, of: WorkoutSession) => countsAsWorkout(typeOf(one)) === countsAsWorkout(typeOf(of))
          && [one.id, ...one.alternateIds].some((a) => [of.id, ...of.alternateIds].some((b) => overlaps(rows.get(a)!, rows.get(b)!, 0.5)))
        for (const [list, sourceId] of [[all, undefined], [own, both]] as const) {
          const distinct = query().sessions({ kind: 'exercise', from: dates[0]!, to: dates.at(-1)!, sourceId, distinct: true }).map((w) => w.id)
          const expected = list.filter((w) => !w.excluded || !list.some((of) => !of.excluded && isCopy(w, of))).map((w) => w.id)
          expect(distinct, steps.join('\n')).toEqual(expected)
          if (expected.length < list.length) seen.distinct += 1
        }
        if (own.some((w) => !w.excluded) && out(own).length > 0) seen.device += 1
      }
    }
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(5)
  }, 120_000)
})
