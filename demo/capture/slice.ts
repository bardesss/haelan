// The demo's days (M9c): the dashboard steps through the days of a five-week window, so the
// capture records a past day's glance for each of them and the calendar months they fall in. The
// seeded archive reaches much further back than that, and the server answers as it should for the
// archive it has: the earliest captured day's back arrow points at a day before the window, the
// calendar's `firstDay` is the archive's first day and its months list days nobody captured, and a
// strip's dots on the window's first days sit on days before it. Each of those would open a day the
// demo has no answer for.
//
// Trimmed here, after the sweep, rather than bounded in the capture server: a bound there would have
// to reach core's `nearestDayWithData`, the route's validation and the calendar reader, three places
// whose only reason to change would be the demo, while the captured JSON is the demo's own and is
// already the only thing it replays. The rewrite says what the demo's slice is (an archive that
// begins on its first captured day), and a real instance whose archive began that day answers the
// same nav and calendar.
//
// The strips are the one place that is not simply the server's answer with a bound applied: a day
// before the first day keeps its value on a real instance, and its dot would open that day. Emptied
// here instead, so the dot is never drawn and so never offered, which is what the calendar already
// says of those days (greyed, no data). Each emptied day's own band goes with it, so the strip's
// per-day band shades nothing before the first day either. The days from the first day on keep
// their bands as captured, windows that still reach back over earlier synthetic days, as the
// figures' own bands always have. The figures themselves (each day's own value, its band, its
// verdict) are the capture's, untouched. The week card's averages are recounted over what is left,
// with core's own weekOf rules and the server's own rounding, so a week of three bars never claims
// seven days. The recount starts from the strip's rounded daily values where the server averaged
// the raw ones, so on the window's first six days (the only ones whose strips reach before it) the
// asleep average can differ from what a real instance would show by up to a minute.
import { weekOf, weekOfFinished } from '../../packages/core/src/query/glance.ts'
import type { Glance, GlanceStripDay, GlanceWeekFigure } from '../../packages/core/src/query/glance.ts'
import { roundMetricValue } from '../../apps/server/src/routes/v1/shared.ts'

const GLANCE = /^\/api\/v1\/p\/[^/]+\/glance$/
const CALENDAR = /^\/api\/v1\/p\/[^/]+\/glance\/calendar$/

interface CalendarBody { month: string, firstDay: string | null, days: { localDate: string }[] }

/** Empties every strip day before `firstDay` (value, band and verdict), anywhere in the glance. Answers the strips where a day had a value. */
function emptyStripsBefore(node: unknown, firstDay: string): Set<GlanceStripDay[]> {
  const changed = new Set<GlanceStripDay[]>()
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(walk); return }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'strip' && Array.isArray(child)) {
        const strip = child as GlanceStripDay[]
        for (const day of strip) {
          if (day.localDate >= firstDay) continue
          day.band = null
          if (day.value === null) continue
          day.value = null
          day.standing = null
          changed.add(strip)
        }
      } else {
        walk(child)
      }
    }
  }
  walk(node)
  return changed
}

function roundWeek(metric: string, figure: GlanceWeekFigure | null): GlanceWeekFigure | null {
  return figure === null ? null : {
    ...figure, perDay: roundMetricValue(metric, figure.perDay), total: roundMetricValue(metric, figure.total),
  }
}

/** A captured glance as the demo's slice has it: nothing before `firstDay` to open. A copy. */
export function trimGlance(captured: Glance, firstDay: string): Glance {
  const glance = structuredClone(captured)
  const changed = emptyStripsBefore(glance, firstDay)
  // readGlance's own choice between the two: a finished day's own strip day is a whole day.
  const days = glance.finished ? weekOfFinished : weekOf
  if (changed.has(glance.day.steps.strip)) glance.week.steps = roundWeek('steps', days(glance.day.steps.strip))
  if (changed.has(glance.day.activeMinutes.strip)) {
    glance.week.activeMinutes = roundWeek('active_minutes_light', days(glance.day.activeMinutes.strip))
  }
  // Without a night the week's asleep figure came from a strip the payload does not carry, and the
  // week card draws no asleep row then (WeekCard.tsx), so there is nothing on screen to recount.
  if (glance.sleep !== null && changed.has(glance.sleep.asleep.strip)) {
    glance.week.asleep = roundWeek('sleep_asleep_minutes', weekOfFinished(glance.sleep.asleep.strip))
  }
  if (glance.nav.previous !== null && glance.nav.previous < firstDay) glance.nav = { ...glance.nav, previous: null }
  return glance
}

/**
 * A captured glance of a day before the slice, which only a record on the Records page opens: a best
 * day can lie months before the window. Its own figures, and no arrow or dot to a day around it.
 */
export function islandGlance(captured: Glance, day: string): Glance {
  const glance = trimGlance(captured, day)
  glance.nav = { ...glance.nav, next: null }
  return glance
}

/**
 * Rewrites the captured glances and calendars in place so the demo's archive begins on `firstDay`:
 * no glance steps back past it or offers a dot before it, every calendar names it as the first day
 * and lists no day before it, and a calendar month wholly before it is dropped, since the calendar
 * never pages back past the first day's own month. A best day before it stands alone (islandGlance).
 */
export function sliceToFirstDay(recorded: Map<string, unknown>, firstDay: string): void {
  for (const [url, body] of [...recorded]) {
    const [path = '', search = ''] = url.split('?')
    if (GLANCE.test(path)) {
      const day = new URLSearchParams(search).get('day')
      const alone = day !== null && day < firstDay
      recorded.set(url, alone ? islandGlance(body as Glance, day) : trimGlance(body as Glance, firstDay))
    } else if (CALENDAR.test(path)) {
      const month = new URLSearchParams(search).get('month')
      if (month !== null && month < firstDay.slice(0, 7)) {
        recorded.delete(url)
        continue
      }
      const calendar = body as CalendarBody
      recorded.set(url, { ...calendar, firstDay, days: calendar.days.filter((day) => day.localDate >= firstDay) })
    }
  }
}

/**
 * Every day the dashboard can open from a captured response that has no captured glance to open:
 * the arrows (`nav`), a strip's dots and a week bar (every strip day with a value, bar the day
 * shown), and the calendar's days. `today` opens the plain `/glance` (useDashboardDay drops a
 * `?day=` naming today). Empty when the demo can answer every one.
 *
 * The strip walk mirrors the app's openers rather than calling them: `useOpensDay` (a strip's
 * dots) and `WeekBars.opens` (a week bar) both read a card's `strip` array and open any day on it
 * with a value other than the one shown. Should either start opening from something else, this has
 * to follow, or it will pass while the demo misses.
 */
export function unreachableDays(recorded: ReadonlyMap<string, unknown>, today: string): string[] {
  const glanceDays = new Set<string>()
  const opened = new Map<string, string>()
  const note = (day: string, from: string) => { if (!opened.has(day)) opened.set(day, from) }
  for (const [url, body] of recorded) {
    const [path = '', search = ''] = url.split('?')
    if (GLANCE.test(path)) {
      const glance = body as Glance
      glanceDays.add(new URLSearchParams(search).get('day') ?? today)
      for (const day of [glance.nav.previous, glance.nav.next]) if (day !== null) note(day, url)
      const walk = (value: unknown): void => {
        if (value === null || typeof value !== 'object') return
        if (Array.isArray(value)) { value.forEach(walk); return }
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
          if (key === 'strip' && Array.isArray(child)) {
            for (const day of child as GlanceStripDay[]) {
              if (day.value !== null && day.localDate !== glance.today) note(day.localDate, url)
            }
          } else {
            walk(child)
          }
        }
      }
      walk(glance)
    } else if (CALENDAR.test(path)) {
      for (const day of (body as CalendarBody).days) if (day.localDate <= today) note(day.localDate, url)
    }
  }
  return [...opened].filter(([day]) => !glanceDays.has(day)).map(([day, from]) => `${day} (from ${from})`).sort()
}

/**
 * Every workout a captured glance lists (`day.workouts`, each row a link to its own page) whose
 * page the demo cannot open: no recorded `/sessions/:id`, the one read WorkoutDetail makes for it
 * (useWorkoutSession's sessionPath, the same encoding). Empty when every row has its page.
 */
export function unreachableWorkouts(recorded: ReadonlyMap<string, unknown>): string[] {
  const missing = new Set<string>()
  for (const [url, body] of recorded) {
    const [path = ''] = url.split('?')
    if (!GLANCE.test(path)) continue
    const base = path.slice(0, -'/glance'.length)
    for (const { id } of (body as Glance).day.workouts) {
      if (!recorded.has(`${base}/sessions/${encodeURIComponent(id)}`)) missing.add(`${id} (from ${url})`)
    }
  }
  return [...missing].sort()
}

/**
 * Every day a captured glance shows whose distance, energy and zone minutes are not recorded, by the
 * url of the missing read (useActivityDay): the dashboard asks for them beside each glance.
 */
export function unreachableActivityDays(recorded: ReadonlyMap<string, unknown>): string[] {
  const missing: string[] = []
  for (const [url, body] of recorded) {
    const [path = ''] = url.split('?')
    if (!GLANCE.test(path)) continue
    const read = `${path.slice(0, -'/glance'.length)}/activity/day/${(body as Glance).today}`
    if (!recorded.has(read)) missing.push(read)
  }
  return missing.sort()
}

/**
 * The page behind every item a captured glance finds worth noting whose read is not recorded, each
 * once: a vital opens Health on that week, a weigh-in Weight on that month (worthNotingText.ts). A
 * record opens Records, one page the sweep always mounts. A record's best day (islandGlance) can lie
 * months before the window, so the recorder mounts these after it.
 */
export function unreachableWorthNoting(recorded: ReadonlyMap<string, unknown>): string[] {
  const missing = new Set<string>()
  for (const [url, body] of recorded) {
    const [path = ''] = url.split('?')
    if (!GLANCE.test(path)) continue
    const base = path.slice(0, -'/glance'.length)
    const { today, worthNoting } = body as Glance
    for (const { kind } of worthNoting) {
      if (kind === 'record') continue
      const [page, range] = kind === 'vital' ? ['health', 'week'] : ['weight', 'month']
      if (!recorded.has(`${base}/${page}/period?anchor=${today}&range=${range}`)) missing.add(`/${page}?range=${range}&on=${today}`)
    }
  }
  return [...missing].sort()
}

const WORKOUT = /^\/api\/v1\/p\/[^/]+\/workout\/[^/]+$/

/**
 * Every workout a captured workout page's same-route card opens whose page the demo cannot open:
 * its "view the previous time" link (`sameRoute.previous`) and each dot on its time and rate strips,
 * with no recorded `/sessions/:id` (the read WorkoutDetail makes for it, as unreachableWorkouts
 * checks). The same route's earlier runs can lie months before the window the sweep mounts, so the
 * recorder mounts these until this is empty. Each entry is the missing id; `from` is the page.
 */
export function unreachableRouteWorkouts(recorded: ReadonlyMap<string, unknown>): { id: string, from: string }[] {
  const missing = new Map<string, string>()
  for (const [url, body] of recorded) {
    const [path = ''] = url.split('?')
    if (!WORKOUT.test(path)) continue
    const base = path.slice(0, path.lastIndexOf('/workout/'))
    const same = (body as { sameRoute?: RouteCard | null }).sameRoute
    if (same === null || same === undefined) continue
    const ids = [
      ...(same.previous === null ? [] : [same.previous.sessionId]),
      ...[same.time, ...(same.rate === null ? [] : [same.rate])].flatMap((figure) => figure.strip.flatMap((p) => (p.sessionId === undefined ? [] : [p.sessionId]))),
    ]
    for (const id of ids) {
      if (!recorded.has(`${base}/sessions/${encodeURIComponent(id)}`) && !missing.has(id)) missing.set(id, url)
    }
  }
  return [...missing].map(([id, from]) => ({ id, from })).sort((a, b) => a.id.localeCompare(b.id))
}

const ALL_TIME = /^\/api\/v1\/p\/[^/]+\/all-time$/

/**
 * Every workout a captured Records page links to (a record of a workout opens on its 3 best, each
 * with a link to its workout) whose page the demo cannot open: no recorded `/workout/:id` or `/sessions/:id`, the two
 * reads WorkoutDetail makes. A record can be set months before anything the sweep mounts, so the
 * recorder mounts these after it. Each entry is the missing id; `from` is the Records read.
 */
export function unreachableRecordWorkouts(recorded: ReadonlyMap<string, unknown>): { id: string, from: string }[] {
  const missing = new Map<string, string>()
  for (const [url, body] of recorded) {
    const [path = ''] = url.split('?')
    if (!ALL_TIME.test(path)) continue
    const base = path.slice(0, -'/all-time'.length)
    for (const { sessionId } of (body as RecordCards).sessionRecords.flatMap((record) => record.top)) {
      const id = encodeURIComponent(sessionId)
      const opens = recorded.has(`${base}/workout/${id}`) && recorded.has(`${base}/sessions/${id}`)
      if (!opens) missing.set(sessionId, url)
    }
  }
  return [...missing].map(([id, from]) => ({ id, from })).sort((a, b) => a.id.localeCompare(b.id))
}

/** Every day a captured Records page links to: the 3 best days of each day record, oldest first. */
export function recordDays(recorded: ReadonlyMap<string, unknown>): string[] {
  const days = new Set<string>()
  for (const [url, body] of recorded) {
    if (!ALL_TIME.test(url.split('?')[0] ?? '')) continue
    for (const { localDate } of (body as RecordCards).records.flatMap((record) => record.top)) days.add(localDate)
  }
  return [...days].sort()
}

/** Those days with no captured glance to open. `today` opens the plain `/glance`, as in unreachableDays. */
export function unreachableRecordDays(recorded: ReadonlyMap<string, unknown>, today: string): string[] {
  const glances = new Set<string>()
  for (const url of recorded.keys()) {
    const [path = '', search = ''] = url.split('?')
    if (GLANCE.test(path)) glances.add(new URLSearchParams(search).get('day') ?? today)
  }
  return recordDays(recorded).filter((day) => !glances.has(day))
}

/**
 * The Activity page behind the "View week" or "View month" of every best week and month whose read
 * (GET /activity/period, all sources) is not recorded, each once.
 */
export function unreachableRecordPeriods(recorded: ReadonlyMap<string, unknown>): string[] {
  const missing = recordPeriods(recorded).filter(({ url }) => !recorded.has(url))
  return [...new Set(missing.map(({ page }) => page))].sort()
}

/**
 * Every workout those Activity pages list, each row a link to its own page, whose page the demo
 * cannot open: no recorded `/workout/:id` or `/sessions/:id`, as in unreachableRecordWorkouts. A
 * page that is not captured lists nothing here; unreachableRecordPeriods names it. `from` is the
 * page's read.
 */
export function unreachableRecordPeriodWorkouts(recorded: ReadonlyMap<string, unknown>): { id: string, from: string }[] {
  const missing = new Map<string, string>()
  for (const { base, url } of recordPeriods(recorded)) {
    const period = recorded.get(url) as { workouts: { id: string }[] } | undefined
    for (const { id } of period?.workouts ?? []) {
      const key = encodeURIComponent(id)
      const opens = recorded.has(`${base}/workout/${key}`) && recorded.has(`${base}/sessions/${key}`)
      if (!opens) missing.set(id, url)
    }
  }
  return [...missing].map(([id, from]) => ({ id, from })).sort((a, b) => a.id.localeCompare(b.id))
}

/** The page and the read behind every best week and month a captured Records page links to. */
function recordPeriods(recorded: ReadonlyMap<string, unknown>): { base: string, page: string, url: string }[] {
  return [...recorded].flatMap(([allTime, body]) => {
    const [path = ''] = allTime.split('?')
    if (!ALL_TIME.test(path)) return []
    const base = path.slice(0, -'/all-time'.length)
    return (body as RecordCards).totals.flatMap(({ range, top }) => top.map(({ from }) => (
      { base, page: `/activity?range=${range}&on=${from}`, url: `${base}/activity/period?anchor=${from}&range=${range}` })))
  })
}

const ACTIVITY_PERIOD = /^\/api\/v1\/p\/[^/]+\/activity\/period$/

interface ListedWorkout { id: string, noPage?: true }

/** Every captured Activity period with, for a workout's id, whether both reads of its page are recorded. */
function activityLists(recorded: ReadonlyMap<string, unknown>): { url: string, workouts: ListedWorkout[], opens: (id: string) => boolean }[] {
  return [...recorded].flatMap(([url, body]) => {
    const [path = ''] = url.split('?')
    if (!ACTIVITY_PERIOD.test(path)) return []
    const base = path.slice(0, -'/activity/period'.length)
    const opens = (id: string) => ['workout', 'sessions'].every((read) => recorded.has(`${base}/${read}/${encodeURIComponent(id)}`))
    return [{ url, workouts: (body as { workouts: ListedWorkout[] }).workouts, opens }]
  })
}

/**
 * Marks each workout an Activity list holds whose page is not recorded, so its row is drawn without a
 * link (SessionRowView's `noPage`). The longer ranges and the earlier periods list more workouts than
 * the capture has room to record. After the last page is mounted, or a workout recorded later stays marked.
 */
export function markWorkoutsWithoutPage(recorded: Map<string, unknown>): void {
  for (const { url, workouts, opens } of activityLists(recorded)) {
    if (workouts.every(({ id }) => opens(id))) continue
    const marked = workouts.map((workout) => (opens(workout.id) ? workout : { ...workout, noPage: true as const }))
    recorded.set(url, { ...(recorded.get(url) as object), workouts: marked })
  }
}

/** Every workout an Activity list links to whose page the demo cannot open. */
export function unreachableListedWorkouts(recorded: ReadonlyMap<string, unknown>): string[] {
  return activityLists(recorded).flatMap(({ url, workouts, opens }) =>
    workouts.filter(({ id, noPage }) => noPage !== true && !opens(id)).map(({ id }) => `${id} (from ${url})`)).sort()
}

/** What the links of a workout's page go by (WorkoutTop, WorkoutHero, WorkoutCompared, WorkoutDay, WorkoutBefore, WorkoutAfter). */
interface WorkoutLinks {
  sessionId: string
  nav: { previous: string | null, next: string | null }
  previous: { sessionId: string, noPage?: true } | null
  figures: Record<string, { strip: { sessionId: string, value: number | null, noPage?: true }[] }>
  day: { otherWorkouts: { id: string }[] }
  before: { night: NightLink | null }
  after: { night: NightLink | null }
}
interface NightLink { localDate: string, noPage?: true }

interface Stop { session: { startMs: number }, body: { sessionId: string } }

/** Every captured workout page with, for a workout's id, whether both reads of its page are recorded. */
function workoutPages(recorded: ReadonlyMap<string, unknown>): { url: string, base: string, id: string, body: WorkoutLinks, opens: (id: string) => boolean }[] {
  return [...recorded].flatMap(([url, body]) => {
    const [path = ''] = url.split('?')
    if (!WORKOUT.test(path)) return []
    const [base = '', id = ''] = path.split('/workout/')
    const opens = (other: string) => ['workout', 'sessions'].every((read) => recorded.has(`${base}/${read}/${encodeURIComponent(other)}`))
    return [{ url, base, id: decodeURIComponent(id), body: body as WorkoutLinks, opens }]
  })
}

/**
 * Rewrites the links of every captured workout page that lead to a workout or a night without one. An arrow goes to
 * the nearest workout in its direction that has a page, or is off (null) where there is none. The previous
 * workout stays in the comparison, a dot on its strip and a night in its card, each marked `noPage`, so none
 * of them opens. After the last page is mounted, for the reason markWorkoutsWithoutPage gives.
 */
export function trimWorkoutLinks(recorded: Map<string, unknown>): void {
  const pages = workoutPages(recorded).flatMap((page) => {
    const session = recorded.get(`${page.base}/sessions/${encodeURIComponent(page.id)}`) as { startMs: number } | undefined
    return session === undefined ? [] : [{ ...page, session }]
  })
  // In the server's order (workoutPage.ts's navOf). Without the second address of a merged workout, which
  // answers with the page of the workout it was merged into.
  const before = (a: Stop, b: Stop) => a.session.startMs < b.session.startMs || (a.session.startMs === b.session.startMs && a.body.sessionId < b.body.sessionId)
  const stops = pages.filter(({ id, body }) => id === body.sessionId).sort((a, b) => (before(a, b) ? -1 : 1))
  for (const page of pages) {
    const { url, base, body, opens } = page
    const around = stops.filter((stop) => stop.base === base)
    const arrow = (id: string | null, nearest: { id: string } | undefined) => (id === null || opens(id) ? id : nearest?.id ?? null)
    const mark = <T extends { sessionId: string }>(link: T): T => (opens(link.sessionId) ? link : { ...link, noPage: true as const })
    const markNight = <T extends { night: NightLink | null }>(card: T): T => (card.night === null || recorded.has(`${base}/night/${card.night.localDate}`)
      ? card : { ...card, night: { ...card.night, noPage: true as const } })
    recorded.set(url, {
      ...body,
      before: markNight(body.before),
      after: markNight(body.after),
      nav: {
        previous: arrow(body.nav.previous, around.filter((stop) => before(stop, page)).at(-1)),
        next: arrow(body.nav.next, around.find((stop) => before(page, stop))),
      },
      previous: body.previous === null ? null : mark(body.previous),
      figures: Object.fromEntries(Object.entries(body.figures).map(([key, figure]) => [key, { ...figure, strip: figure.strip.map(mark) }])),
    })
  }
}

/**
 * Every workout a captured workout page links to whose page the demo cannot open: its arrows, the previous
 * workout, each dot with a value, the other workouts of its day, and the nights around it. The same-route card has its own
 * check (unreachableRouteWorkouts), since its workouts are recorded rather than unlinked.
 */
export function unreachableWorkoutLinks(recorded: ReadonlyMap<string, unknown>): string[] {
  const missing = new Set<string>()
  for (const { url, base, body, opens } of workoutPages(recorded)) {
    const dots = Object.values(body.figures).flatMap(({ strip }) => strip.filter(({ value }) => value !== null))
    const marked = [...(body.previous === null ? [] : [body.previous]), ...dots].filter(({ noPage }) => noPage !== true)
    for (const id of [body.nav.previous, body.nav.next, ...marked.map(({ sessionId }) => sessionId), ...body.day.otherWorkouts.map((other) => other.id)]) {
      if (id !== null && !opens(id)) missing.add(`${id} (from ${url})`)
    }
    for (const { night } of [body.before, body.after]) {
      if (night !== null && night.noPage !== true && !recorded.has(`${base}/night/${night.localDate}`)) missing.add(`night ${night.localDate} (from ${url})`)
    }
  }
  return [...missing].sort()
}

/** The fields of a Records read the functions above follow. */
interface RecordCards {
  records: { top: { localDate: string }[] }[]
  sessionRecords: { top: { sessionId: string }[] }[]
  totals: { range: string, top: { from: string }[] }[]
}

const NUTRITION_PERIOD = /^\/api\/v1\/p\/[^/]+\/nutrition\/period$/

/**
 * Every day the Nutrition page can open from a captured period whose foods the demo cannot show: the
 * url of each missing `/nutrition/day/:date`, for the source its period was read with
 * (useNutritionDay). A row of the food log opens its day on every range; a bar of the drinks opens
 * one where the bars are days. Every day with a calories bar is in the log.
 */
export function unreachableNutritionDays(recorded: ReadonlyMap<string, unknown>): string[] {
  const missing = new Set<string>()
  for (const [url, body] of recorded) {
    const [path = '', search = ''] = url.split('?')
    if (!NUTRITION_PERIOD.test(path)) continue
    const source = new URLSearchParams(search).get('source')
    const query = source === null ? '' : `?${new URLSearchParams({ source }).toString()}`
    const { log, drinks } = body as NutritionCards
    const bars = drinks === null || drinks.weeks !== null ? [] : drinks.figure.daily.filter((day) => day.value !== null)
    for (const day of [...log.map((row) => row.localDate), ...bars.map((bar) => bar.from)]) {
      const read = `${path.slice(0, -'/period'.length)}/day/${day}${query}`
      if (!recorded.has(read)) missing.add(read)
    }
  }
  return [...missing].sort()
}

/**
 * The page behind the "View week" of every bar of a captured Nutrition period that is a week, by the
 * read that page needs: a bar with a value opens the panel (WeekPanel) that links there.
 */
export function nutritionWeekLinks(recorded: ReadonlyMap<string, unknown>): Map<string, string> {
  const links = new Map<string, string>()
  for (const [url, body] of recorded) {
    const [path = '', search = ''] = url.split('?')
    if (!NUTRITION_PERIOD.test(path)) continue
    const source = new URLSearchParams(search).get('source')
    const from = source === null ? '' : `&source=${encodeURIComponent(source)}`
    const { calories, drinks } = body as NutritionCards
    for (const week of [...calories?.weeks ?? [], ...drinks?.weeks ?? []]) {
      if (week.value !== null) links.set(`${path}?anchor=${week.from}&range=week${from}`, `/nutrition?range=week&on=${week.from}${from}`)
    }
  }
  return links
}

/** Those pages whose read is not recorded. */
export function unreachableNutritionWeeks(recorded: ReadonlyMap<string, unknown>): string[] {
  return [...new Set([...nutritionWeekLinks(recorded)].filter(([read]) => !recorded.has(read)).map(([, page]) => page))].sort()
}

/** The fields of a Nutrition period the two functions above read. */
interface NutritionCards {
  calories: { weeks: NutritionWeek[] | null } | null
  log: { localDate: string }[]
  drinks: { figure: { daily: { from: string, value: number | null }[] }, weeks: NutritionWeek[] | null } | null
}
interface NutritionWeek { from: string, value: number | null }

/** The fields of a workout page's same-route card unreachableRouteWorkouts reads. */
interface RouteCard {
  previous: { sessionId: string } | null
  time: { strip: { sessionId?: string }[] }
  rate: { strip: { sessionId?: string }[] } | null
}
