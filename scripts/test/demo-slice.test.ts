import { describe, it, expect } from 'vitest'
import type { Glance } from '../../packages/core/src/query/glance.ts'
import { islandGlance, markWorkoutsWithoutPage, nutritionWeekLinks, recordDays, sliceToFirstDay, trimGlance, trimWorkoutLinks, unreachableActivityDays, unreachableDays, unreachableListedWorkouts, unreachableNutritionDays, unreachableNutritionWeeks, unreachableRecordDays, unreachableRecordPeriods, unreachableRecordPeriodWorkouts, unreachableRecordWorkouts, unreachableRouteWorkouts, unreachableWorkoutLinks, unreachableWorkouts, unreachableWorthNoting } from '../../demo/capture/slice.ts'

const P = '/api/v1/p/demo'

/** Seven strip days ending on `on`, one value each (null for a silent day). */
function strip(on: string, values: (number | null)[]) {
  const end = Date.parse(`${on}T00:00:00Z`)
  return values.map((value, i) => ({
    localDate: new Date(end - (values.length - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    value,
    band: { center: 5000 + i, low: 4000 + i, high: 6000 + i, thin: false },
    standing: value === null ? null : 'within',
  }))
}

function figure(on: string, values: (number | null)[]) {
  return { metric: 'steps', value: values.at(-1), baseline: { center: 5000, low: 4000, high: 6000, thin: false }, strip: strip(on, values), standing: 'within' }
}

/** The fields trimGlance reads, in the wire's shape; the rest of a glance is carried through untouched. */
function glance(on: string, opts: { previous?: string | null, next?: string | null, steps?: (number | null)[], asleep?: (number | null)[] | null } = {}): Glance {
  const steps = opts.steps ?? [1000, 2000, 3000, 4000, 5000, 6000, 7000]
  const asleep = opts.asleep === undefined ? [400, 410, 420, 430, 440, 450, 460] : opts.asleep
  return {
    today: on,
    finished: true,
    sleep: asleep === null ? null : { localDate: on, asleep: figure(on, asleep) },
    recovery: { index: figure(on, [60, 61, 62, 63, 64, 65, 66]) },
    day: { steps: figure(on, steps), activeMinutes: figure(on, [null, null, null, null, null, null, 30]), workouts: [] },
    week: { steps: { perDay: 1, days: 1, total: 1 }, activeMinutes: { perDay: 1, days: 1, total: 1 }, asleep: { perDay: 1, days: 1, total: 1 } },
    nav: { previous: opts.previous ?? null, next: opts.next ?? null },
  } as unknown as Glance
}

describe('trimGlance', () => {
  it('empties every strip day before the first day and recounts the week over what is left', () => {
    const captured = glance('2026-08-21', { previous: '2026-08-19', next: '2026-08-22' })
    const trimmed = trimGlance(captured, '2026-08-20')

    expect(trimmed.day.steps.strip.map((d) => d.value)).toEqual([null, null, null, null, null, 6000, 7000])
    expect(trimmed.day.steps.strip.map((d) => d.standing)).toEqual([null, null, null, null, null, 'within', 'within'])
    // Each day's own band goes with it, the silent ones' included, so no usual is shaded before the slice begins.
    expect(trimmed.day.steps.strip.map((d) => d.band?.low ?? null)).toEqual([null, null, null, null, null, 4005, 4006])
    expect(trimmed.day.activeMinutes.strip.map((d) => d.band?.low ?? null)).toEqual([null, null, null, null, null, 4005, 4006])
    expect(trimmed.recovery.index.strip.map((d) => d.value)).toEqual([null, null, null, null, null, 65, 66])
    expect(trimmed.sleep!.asleep.strip.map((d) => d.value)).toEqual([null, null, null, null, null, 450, 460])
    // A finished day counts its own day (weekOfFinished), as readGlance does.
    expect(trimmed.week.steps).toEqual({ perDay: 6500, days: 2, total: 13000 })
    expect(trimmed.week.asleep).toEqual({ perDay: 455, days: 2, total: 910 })
    // Nothing before the first day on this strip, so its week figure is the capture's.
    expect(trimmed.week.activeMinutes).toEqual({ perDay: 1, days: 1, total: 1 })
    // The day's own figures stay as captured.
    expect(trimmed.day.steps.value).toBe(7000)
    expect(trimmed.day.steps.baseline).toEqual(captured.day.steps.baseline)

    expect(trimmed.nav).toEqual({ previous: null, next: '2026-08-22' })
    // A copy: the capture's own object is shared by every read of it.
    expect(captured.day.steps.strip[0]!.value).toBe(1000)
    expect(captured.nav.previous).toBe('2026-08-19')
  })

  it('leaves a glance with nothing before the first day as captured', () => {
    const captured = glance('2026-09-10', { previous: '2026-09-09', next: '2026-09-11' })
    expect(trimGlance(captured, '2026-08-20')).toEqual(captured)
  })

  it('leaves the asleep week figure alone on a day with no night', () => {
    const trimmed = trimGlance(glance('2026-08-21', { asleep: null }), '2026-08-20')
    expect(trimmed.week.asleep).toEqual({ perDay: 1, days: 1, total: 1 })
  })

  it('does not count an already silent day as trimmed', () => {
    const trimmed = trimGlance(glance('2026-08-21', { steps: [null, null, null, null, null, 6000, 7000] }), '2026-08-20')
    expect(trimmed.week.steps).toEqual({ perDay: 1, days: 1, total: 1 })
  })
})

describe('sliceToFirstDay', () => {
  it('names the first day in every calendar, lists nothing before it, and drops a month wholly before it', () => {
    const series = { steps: { points: [] } }
    const recorded = new Map<string, unknown>([
      [`${P}/glance/calendar?month=2026-07`, { month: '2026-07', firstDay: '2025-08-03', days: [{ localDate: '2026-07-30' }] }],
      [`${P}/glance/calendar?month=2026-08`, {
        month: '2026-08', firstDay: '2025-08-03', days: [{ localDate: '2026-08-19' }, { localDate: '2026-08-20' }, { localDate: '2026-08-21' }],
      }],
      [`${P}/glance?day=2026-08-20`, glance('2026-08-20', { previous: '2026-08-19', next: '2026-08-21' })],
      [`${P}/series?agg=sum&metric=steps`, series],
    ])

    sliceToFirstDay(recorded, '2026-08-20')

    expect(recorded.has(`${P}/glance/calendar?month=2026-07`)).toBe(false)
    expect(recorded.get(`${P}/glance/calendar?month=2026-08`)).toEqual({
      month: '2026-08', firstDay: '2026-08-20', days: [{ localDate: '2026-08-20' }, { localDate: '2026-08-21' }],
    })
    expect((recorded.get(`${P}/glance?day=2026-08-20`) as Glance).nav.previous).toBeNull()
    expect(recorded.get(`${P}/series?agg=sum&metric=steps`)).toBe(series)
  })
})

describe('unreachableDays', () => {
  it('is empty when every arrow, dot and calendar day has a captured glance', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance`, glance('2026-08-22', { previous: '2026-08-21', steps: [null, null, null, null, null, 6000, 7000], asleep: null })],
      [`${P}/glance?day=2026-08-21`, glance('2026-08-21', { next: '2026-08-22', steps: [null, null, null, null, null, null, 7000], asleep: null })],
      [`${P}/glance/calendar?month=2026-08`, { month: '2026-08', firstDay: '2026-08-21', days: [{ localDate: '2026-08-21' }, { localDate: '2026-08-22' }] }],
    ])
    // The recovery strip in the fixture has a value on every day; empty it so only steps open days.
    for (const body of recorded.values()) {
      const g = body as Glance
      if (g.recovery !== undefined) g.recovery.index.strip.forEach((d) => { if (d.localDate < '2026-08-21') d.value = null })
      if (g.day !== undefined) g.day.activeMinutes.strip.forEach((d) => { d.value = null })
    }
    expect(unreachableDays(recorded, '2026-08-22')).toEqual([])
  })

  it('names a dot, an arrow and a calendar day with nothing captured behind them', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance?day=2026-08-21`, glance('2026-08-21', { previous: '2026-08-12', asleep: null })],
      [`${P}/glance/calendar?month=2026-08`, { month: '2026-08', firstDay: '2026-08-01', days: [{ localDate: '2026-08-02' }] }],
    ])
    const days = unreachableDays(recorded, '2026-08-22').map((line) => line.slice(0, 10))
    // The strips' six earlier days, the back arrow's day and the calendar's day; never the day shown.
    expect(days).toEqual(['2026-08-02', '2026-08-12', '2026-08-15', '2026-08-16', '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20'])
  })
})

describe('unreachableWorkouts', () => {
  function withWorkouts(on: string, ids: string[]): Glance {
    const g = glance(on)
    ;(g.day as { workouts: { id: string }[] }).workouts = ids.map((id) => ({ id }))
    return g
  }

  it('names a workout a glance lists with no recorded session page', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance?day=2026-08-05`, withWorkouts('2026-08-05', ['aaa', 'bbb'])],
      [`${P}/sessions/aaa`, { id: 'aaa' }],
    ])
    expect(unreachableWorkouts(recorded)).toEqual([`bbb (from ${P}/glance?day=2026-08-05)`])
  })

  it("is empty when every listed workout has its page, today's glance included", () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance`, withWorkouts('2026-08-22', ['ccc'])],
      [`${P}/glance?day=2026-08-05`, withWorkouts('2026-08-05', ['aaa'])],
      [`${P}/sessions/aaa`, { id: 'aaa' }],
      [`${P}/sessions/ccc`, { id: 'ccc' }],
    ])
    expect(unreachableWorkouts(recorded)).toEqual([])
  })
})

describe('markWorkoutsWithoutPage and unreachableListedWorkouts', () => {
  // The views #885 counted, which read a workout list each: every range, an earlier period and one source.
  const views = ['anchor=2026-09-06&range=week', 'anchor=2026-07-06&range=month', 'anchor=2026-03-06&range=3months', 'anchor=2025-09-06&range=year', 'anchor=2026-09-06&range=week&source=abc']
    .map((query) => `${P}/activity/period?${query}`)
  const recordedWith = (...pages: string[]) => new Map<string, unknown>([
    ...views.map((url) => [url, { workoutCount: 2, workouts: [{ id: 'aaa' }, { id: 'bbb' }] }] as const),
    ...pages.map((page) => [`${P}/${page}`, {}] as const),
  ])

  it('names every listed workout that links to a page the demo lacks, in each view', () => {
    // A page needs both of its reads.
    const recorded = recordedWith('sessions/aaa', 'workout/aaa', 'sessions/bbb')
    expect(unreachableListedWorkouts(recorded)).toEqual(views.map((url) => `bbb (from ${url})`).sort())
  })

  it('marks those workouts, so none of them is a link', () => {
    const recorded = recordedWith('sessions/aaa', 'workout/aaa')
    const captured = recorded.get(views[0]!)
    markWorkoutsWithoutPage(recorded)
    expect(unreachableListedWorkouts(recorded)).toEqual([])
    for (const url of views) expect(recorded.get(url)).toEqual({ workoutCount: 2, workouts: [{ id: 'aaa' }, { id: 'bbb', noPage: true }] })
    expect(captured, 'the recorded body itself is left alone').toEqual({ workoutCount: 2, workouts: [{ id: 'aaa' }, { id: 'bbb' }] })
  })

  it('leaves a list whose workouts all open as it was', () => {
    const recorded = recordedWith('sessions/aaa', 'workout/aaa', 'sessions/bbb', 'workout/bbb')
    const before = recorded.get(views[0]!)
    markWorkoutsWithoutPage(recorded)
    expect(recorded.get(views[0]!)).toBe(before)
  })
})

describe('trimWorkoutLinks and unreachableWorkoutLinks', () => {
  // Six workouts in a row, a to f, of which the demo has the pages of a, c, d and f.
  const page = (id: string, nav: { previous: string | null, next: string | null }, before: string | null, dots: string[], over: object = {}) => ({
    sessionId: id, nav, previous: before === null ? null : { sessionId: before, localDate: '2026-01-01', values: { pace: 300 } },
    figures: { pace: { strip: dots.map((sessionId) => ({ sessionId, value: 1 })) } }, day: { otherWorkouts: [] },
    before: { night: null as object | null }, after: { night: null as object | null }, ...over,
  })
  const recordedPages = () => new Map<string, unknown>([
    [`${P}/workout/a`, page('a', { previous: null, next: 'b' }, null, ['a'])],
    [`${P}/workout/c`, page('c', { previous: 'b', next: 'd' }, 'b', ['a', 'b', 'c'])],
    [`${P}/workout/d`, page('d', { previous: 'c', next: 'e' }, 'c', ['c', 'd'])],
    [`${P}/workout/f`, page('f', { previous: 'e', next: 'g' }, 'e', ['e', 'f'])],
    ...['a', 'c', 'd', 'f'].map((id) => [`${P}/sessions/${id}`, { id, startMs: id.charCodeAt(0) }] as const),
  ])
  const body = (recorded: Map<string, unknown>, id: string) => recorded.get(`${P}/workout/${id}`) as ReturnType<typeof page>

  it('names each arrow, link to the previous one and dot without a page', () => {
    expect(unreachableWorkoutLinks(recordedPages())).toEqual([
      `b (from ${P}/workout/a)`, `b (from ${P}/workout/c)`, `e (from ${P}/workout/d)`, `e (from ${P}/workout/f)`, `g (from ${P}/workout/f)`,
    ])
  })

  it('leads an arrow to the nearest workout with a page, and turns it off where there is none', () => {
    const recorded = recordedPages()
    trimWorkoutLinks(recorded)
    expect(['a', 'c', 'd', 'f'].map((id) => body(recorded, id).nav)).toEqual([
      { previous: null, next: 'c' }, { previous: 'a', next: 'd' }, { previous: 'c', next: 'f' }, { previous: 'd', next: null },
    ])
    expect(unreachableWorkoutLinks(recorded)).toEqual([])
  })

  it('keeps the comparison and the dots, marked where they have no page to open', () => {
    const recorded = recordedPages()
    const captured = structuredClone(body(recorded, 'c'))
    const before = body(recorded, 'c')
    trimWorkoutLinks(recorded)
    expect(body(recorded, 'c').previous).toEqual({ sessionId: 'b', localDate: '2026-01-01', values: { pace: 300 }, noPage: true })
    expect(body(recorded, 'c').figures.pace.strip).toEqual([{ sessionId: 'a', value: 1 }, { sessionId: 'b', value: 1, noPage: true }, { sessionId: 'c', value: 1 }])
    expect(body(recorded, 'd').previous).toEqual({ sessionId: 'c', localDate: '2026-01-01', values: { pace: 300 } })
    expect(before, 'the recorded body itself is left alone').toEqual(captured)
  })

  it('passes over the second address of a merged workout, and orders two that start together by id', () => {
    const recorded = recordedPages()
    // The copy merged into d answers at its own address with d's page.
    recorded.set(`${P}/workout/copy`, page('d', { previous: 'c', next: 'e' }, 'c', ['d']))
    recorded.set(`${P}/sessions/copy`, { id: 'd', startMs: 'd'.charCodeAt(0) })
    recorded.set(`${P}/sessions/c`, { id: 'c', startMs: 'd'.charCodeAt(0) })
    trimWorkoutLinks(recorded)
    expect(body(recorded, 'a').nav.next).toBe('c')
    expect(body(recorded, 'f').nav.previous).toBe('d')
    expect(body(recorded, 'copy').nav).toEqual({ previous: 'c', next: 'f' })
  })

  it('keeps the nights around a workout, marked where they have no page to open', () => {
    const recorded = recordedPages()
    recorded.set(`${P}/workout/a`, page('a', { previous: null, next: null }, null, [], {
      before: { night: { localDate: '2026-01-01', asleep: 1 } }, after: { night: { localDate: '2026-01-02', asleep: 2 } },
    }))
    recorded.set(`${P}/night/2026-01-01`, {})
    expect(unreachableWorkoutLinks(recorded)).toContain(`night 2026-01-02 (from ${P}/workout/a)`)
    trimWorkoutLinks(recorded)
    expect(body(recorded, 'a').before).toEqual({ night: { localDate: '2026-01-01', asleep: 1 } })
    expect(body(recorded, 'a').after).toEqual({ night: { localDate: '2026-01-02', asleep: 2, noPage: true } })
    expect(unreachableWorkoutLinks(recorded)).toEqual([])
  })

  it('names a workout of the same day without a page', () => {
    const recorded = recordedPages()
    recorded.set(`${P}/workout/a`, page('a', { previous: null, next: null }, null, [], { day: { otherWorkouts: [{ id: 'zzz' }] } }))
    trimWorkoutLinks(recorded)
    expect(unreachableWorkoutLinks(recorded)).toEqual([`zzz (from ${P}/workout/a)`])
  })
})

describe('unreachableWorthNoting', () => {
  const noting = (on: string, ...kinds: string[]) => ({ ...glance(on), worthNoting: kinds.map((kind) => ({ kind })) })

  it('names the Health week and the Weight month an item opens, each once, until their read is recorded', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance`, noting('2026-08-22', 'weight')],
      [`${P}/glance?day=2026-08-05`, noting('2026-08-05', 'vital', 'vital')],
      // Read, but for another range and for one source.
      [`${P}/health/period?anchor=2026-08-05&range=month`, {}],
      [`${P}/health/period?anchor=2026-08-05&range=week&source=abc`, {}],
    ])
    expect(unreachableWorthNoting(recorded)).toEqual(['/health?range=week&on=2026-08-05', '/weight?range=month&on=2026-08-22'])
    recorded.set(`${P}/health/period?anchor=2026-08-05&range=week`, {})
    recorded.set(`${P}/weight/period?anchor=2026-08-22&range=month`, {})
    expect(unreachableWorthNoting(recorded)).toEqual([])
  })

  it('names nothing for a record, whose page every demo has, or a day without items', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance?day=2026-08-05`, noting('2026-08-05', 'record')],
      [`${P}/glance?day=2026-08-06`, noting('2026-08-06')],
    ])
    expect(unreachableWorthNoting(recorded)).toEqual([])
  })
})

describe('unreachableRouteWorkouts', () => {
  const page = (sameRoute: unknown) => ({ sessionId: 'run', sameRoute })
  const card = {
    // A previous time the strip leaves out, so each source is checked on its own.
    previous: { sessionId: 'prev-link' },
    time: { strip: [{ sessionId: 'old' }, { sessionId: 'prev' }, { sessionId: 'run' }] },
    rate: { strip: [{ sessionId: 'rate-only' }, { sessionId: 'run' }] },
  }

  it('names the previous time and every strip dot on a same-route card with no recorded session page', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/workout/run`, page(card)],
      [`${P}/sessions/run`, { id: 'run' }],
      [`${P}/sessions/old`, { id: 'old' }],
    ])
    expect(unreachableRouteWorkouts(recorded)).toEqual([
      { id: 'prev', from: `${P}/workout/run` },
      { id: 'prev-link', from: `${P}/workout/run` },
      { id: 'rate-only', from: `${P}/workout/run` },
    ])
  })

  it('is empty when every one has its page, and for a page with no same-route card', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/workout/run`, page(card)],
      [`${P}/workout/ride`, page(null)],
      ...['run', 'old', 'prev', 'prev-link', 'rate-only'].map((id) => [`${P}/sessions/${id}`, { id }] as [string, unknown]),
    ])
    expect(unreachableRouteWorkouts(recorded)).toEqual([])
    expect(unreachableRouteWorkouts(new Map([[`${P}/workout/run`, page({ ...card, previous: null, rate: null })]])))
      .toEqual([{ id: 'old', from: `${P}/workout/run` }, { id: 'prev', from: `${P}/workout/run` }, { id: 'run', from: `${P}/workout/run` }])
  })
})

describe('unreachableRecordWorkouts', () => {
  const records = (...ids: string[]) => ({ sessionRecords: ids.map((sessionId) => ({ sessionId, top: [{ sessionId }] })) })

  it('names every record row whose workout has no recorded page or session read, each once', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/all-time`, records('run', 'ride', 'swim', 'walk', 'ride')],
      [`${P}/workout/run`, {}],
      [`${P}/sessions/run`, { id: 'run' }],
      // Half an opening each: the page without its session read, the session without its page.
      [`${P}/workout/ride`, {}],
      [`${P}/sessions/swim`, { id: 'swim' }],
    ])
    expect(unreachableRecordWorkouts(recorded)).toEqual([
      { id: 'ride', from: `${P}/all-time` },
      { id: 'swim', from: `${P}/all-time` },
      { id: 'walk', from: `${P}/all-time` },
    ])
  })

  it('follows the 3 best of every record, each workout once', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/all-time`, { sessionRecords: [
        { sessionId: 'run', top: [{ sessionId: 'run' }, { sessionId: 'second' }, { sessionId: 'third' }] },
        { sessionId: 'second', top: [{ sessionId: 'second' }, { sessionId: 'run' }] },
      ] }],
      [`${P}/workout/run`, {}],
      [`${P}/sessions/run`, { id: 'run' }],
    ])
    expect(unreachableRecordWorkouts(recorded).map(({ id }) => id)).toEqual(['second', 'third'])
  })

  it('is empty when every record opens, and reads no other url', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/all-time`, records('run')],
      [`${P}/workout/run`, {}],
      [`${P}/sessions/run`, { id: 'run' }],
      [`${P}/insights`, records('elsewhere')],
    ])
    expect(unreachableRecordWorkouts(recorded)).toEqual([])
  })
})

describe('the best days', () => {
  const allTime = { sessionRecords: [], records: [
    { top: [{ localDate: '2026-01-09' }, { localDate: '2026-08-21' }, { localDate: '2025-12-07' }] },
    { top: [{ localDate: '2026-08-22' }, { localDate: '2026-01-09' }] },
  ] }

  it('names a best day outside the window that has no glance', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/all-time`, allTime],
      [`${P}/glance`, glance('2026-08-22')],
      [`${P}/glance?day=2026-08-21`, glance('2026-08-21')],
      [`${P}/glance?day=2025-12-07`, glance('2025-12-07')],
    ])
    expect(recordDays(recorded)).toEqual(['2025-12-07', '2026-01-09', '2026-08-21', '2026-08-22'])
    // The demo's own day opens the plain read.
    expect(unreachableRecordDays(recorded, '2026-08-22')).toEqual(['2026-01-09'])
  })

  it('gives a day outside the window no arrows and no dots to other days', () => {
    const captured = glance('2026-01-09', { previous: '2026-01-08', next: '2026-01-10' })
    const island = islandGlance(captured, '2026-01-09')
    expect(island.nav).toEqual({ previous: null, next: null })
    expect(island.day.steps.strip.map((day) => day.value)).toEqual([null, null, null, null, null, null, 7000])
    expect(island.day.steps.value).toBe(7000)
    expect(captured.nav.next).toBe('2026-01-10')

    // The slice leaves such a day to it, so nothing on the day leads to one the demo has no answer for.
    const recorded = new Map<string, unknown>([[`${P}/glance?day=2026-01-09`, captured]])
    sliceToFirstDay(recorded, '2026-08-20')
    expect(recorded.get(`${P}/glance?day=2026-01-09`)).toEqual(island)
    expect(unreachableDays(recorded, '2026-08-22')).toEqual([])
  })
})

describe('unreachableRecordPeriods', () => {
  const week = (from: string) => ({ from })
  const allTime = { records: [], sessionRecords: [], totals: [
    { range: 'week', top: [week('2026-08-10'), week('2025-12-22')] },
    { range: 'week', top: [week('2025-12-22')] },
    { range: 'month', top: [week('2026-08-01')] },
  ] }

  it('names a best week or month whose Activity page is not captured', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/all-time`, allTime],
      [`${P}/activity/period?anchor=2026-08-10&range=week`, {}],
      // The same first day, but another range and another source.
      [`${P}/activity/period?anchor=2025-12-22&range=month`, {}],
      [`${P}/activity/period?anchor=2026-08-01&range=month&source=abc`, {}],
    ])
    expect(unreachableRecordPeriods(recorded)).toEqual(['/activity?range=month&on=2026-08-01', '/activity?range=week&on=2025-12-22'])
    recorded.set(`${P}/activity/period?anchor=2025-12-22&range=week`, {})
    recorded.set(`${P}/activity/period?anchor=2026-08-01&range=month`, {})
    expect(unreachableRecordPeriods(recorded)).toEqual([])
  })
})

describe('unreachableRecordPeriodWorkouts', () => {
  const best = `${P}/activity/period?anchor=2026-08-10&range=week`
  const month = `${P}/activity/period?anchor=2026-08-01&range=month`
  const list = (...ids: string[]) => ({ workouts: ids.map((id) => ({ id })) })

  it('names every workout a best week or month lists that has no page or session read, each once', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/all-time`, { totals: [{ range: 'week', top: [{ from: '2026-08-10' }] }, { range: 'month', top: [{ from: '2026-08-01' }] }] }],
      [best, list('run', 'ride', 'a b')],
      [month, list('ride', 'swim')],
      // A period no record links to, and a best week read for one source.
      [`${P}/activity/period?anchor=2026-08-03&range=week`, list('elsewhere')],
      [`${best}&source=abc`, list('one-source')],
      [`${P}/workout/run`, {}],
      [`${P}/sessions/run`, { id: 'run' }],
      // Half an opening each: the page without its session read, the session without its page.
      [`${P}/workout/ride`, {}],
      [`${P}/sessions/swim`, { id: 'swim' }],
    ])
    expect(unreachableRecordPeriodWorkouts(recorded)).toEqual([
      { id: 'a b', from: best }, { id: 'ride', from: month }, { id: 'swim', from: month },
    ])
    for (const id of ['a%20b', 'ride', 'swim']) recorded.set(`${P}/workout/${id}`, {}).set(`${P}/sessions/${id}`, {})
    expect(unreachableRecordPeriodWorkouts(recorded)).toEqual([])
  })

  it('leaves a best week that is not captured to unreachableRecordPeriods', () => {
    const recorded = new Map<string, unknown>([[`${P}/all-time`, { totals: [{ range: 'week', top: [{ from: '2026-08-10' }] }] }]])
    expect(unreachableRecordPeriodWorkouts(recorded)).toEqual([])
    expect(unreachableRecordPeriods(recorded)).toEqual(['/activity?range=week&on=2026-08-10'])
  })
})

describe('unreachableActivityDays', () => {
  it('names the activity read of every glance that has none, by the day the glance shows', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/glance`, glance('2026-09-06')],
      [`${P}/glance?day=2026-09-05`, glance('2026-09-05')],
      [`${P}/glance/calendar?month=2026-09`, { month: '2026-09', firstDay: null, days: [] }],
      [`${P}/activity/day/2026-09-05`, {}],
    ])
    expect(unreachableActivityDays(recorded)).toEqual([`${P}/activity/day/2026-09-06`])
  })
})

describe('unreachableNutritionDays', () => {
  const day = (from: string, value: number | null) => ({ from, value })
  const period = (o: { log?: string[], daily?: ReturnType<typeof day>[], weeks?: object[] | null }) => ({
    calories: null,
    log: (o.log ?? []).map((localDate) => ({ localDate })),
    drinks: o.daily === undefined ? null : { figure: { daily: o.daily }, weeks: o.weeks ?? null },
  })

  it('names the read of every day in a food log and of every drinks bar, for the source of its period', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/nutrition/period?anchor=2026-09-06&range=month`,
        period({ log: ['2026-09-02', '2026-09-01'], daily: [day('2026-09-01', 1800), day('2026-09-03', 0), day('2026-09-04', null)] })],
      [`${P}/nutrition/period?anchor=2026-09-06&range=week&source=abc`, period({ log: ['2026-09-02'] })],
      [`${P}/nutrition/day/2026-09-01`, {}],
      [`${P}/weight/period?anchor=2026-09-06&range=month`, { readings: [] }],
    ])
    expect(unreachableNutritionDays(recorded)).toEqual([
      `${P}/nutrition/day/2026-09-02`, `${P}/nutrition/day/2026-09-02?source=abc`, `${P}/nutrition/day/2026-09-03`,
    ])
  })

  it('asks nothing for a bar that is a week, which opens no day', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/nutrition/period?anchor=2026-09-06&range=3months`, period({ daily: [day('2026-09-01', 1800)], weeks: [{}] })],
    ])
    expect(unreachableNutritionDays(recorded)).toEqual([])
  })
})

describe('unreachableNutritionWeeks', () => {
  const week = (from: string, value: number | null) => ({ from, value })
  const period = (calories: object[] | null, drinks: object[] | null) => ({ log: [], calories: { weeks: calories }, drinks: { figure: { daily: [] }, weeks: drinks } })

  it('names the page behind each week bar\'s "View week" that has no recorded read, once, with its source', () => {
    const recorded = new Map<string, unknown>([
      [`${P}/nutrition/period?anchor=2026-09-06&range=3months`, period([week('2026-07-01', 2100), week('2026-07-06', null)], [week('2026-07-01', 1800), week('2026-07-13', 1900)])],
      [`${P}/nutrition/period?anchor=2026-09-06&range=year&source=abc`, period([week('2026-07-13', 2100)], null)],
      [`${P}/nutrition/period?anchor=2026-07-13&range=week`, period(null, null)],
    ])
    expect(unreachableNutritionWeeks(recorded)).toEqual(['/nutrition?range=week&on=2026-07-01', '/nutrition?range=week&on=2026-07-13&source=abc'])
  })

  it('has links to check only where a week has an average', () => {
    const url = `${P}/nutrition/period?anchor=2026-07-13&range=year`
    expect([...nutritionWeekLinks(new Map([[url, period([week('2026-07-13', 2100)], null)]])).values()]).toEqual(['/nutrition?range=week&on=2026-07-13'])
    expect(nutritionWeekLinks(new Map([[url, period([week('2026-07-13', null)], null)]])).size).toBe(0)
  })
})
