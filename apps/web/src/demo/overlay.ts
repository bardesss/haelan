import { groupSources, homeKeyOf } from '@haelan/core/source-groups'
import { shownByDefault } from '@haelan/core/status-panel'
import { countsAsWorkout } from '@haelan/core/exercise-category'
import { parseDayMetricTarget, parseSampleTarget, parseSessionTarget, sampleTarget, sessionTarget } from '@haelan/core/target-key'
import { ApiError } from '../api/apiError.js'
import type { OverriddenSession } from '../data/useAnnotations.js'
import type { Night } from '../data/useNights.js'
import type { NamedSourceWithActivity, SourceGroupWithActivity } from '../data/useSourceNames.js'
import type { PriorityBody } from '../data/useSourcePriority.js'
import type { ActivityPeriodData, BodyFigure, FigureDirection, Judged, LinePoint, NutritionDayData, NutritionPeriodData, PeriodFigure, PeriodHigh, PeriodUsual, WeightPeriodData, WorkoutListRow } from '../data/periodTypes.js'
import type { GlanceStanding } from '../data/useGlance.js'
import { DEMO_CLOCK_MS, amsterdamOffsetSeconds } from './instant.js'

// Mirrors OverrideAction in apps/web/src/data/useAnnotations.ts, mirrored there by value for the
// same reason this is: the enum has no browser safe subpath of its own.
type OverrideAction = 'exclude' | 'correct' | 'confirm'

interface OverlayNote { id: string, localDate: string, body: string, updatedAtMs: number }

interface OverlayEvent {
  id: string
  kind: string
  startedAtMs: number
  startedAtOffsetMinutes: number
  endedAtMs: number | null
  endedAtOffsetMinutes: number | null
  value: number | null
  note: string | null
  localDate: string
}

interface OverlayOverride {
  id: string
  scope: string
  targetKey: string
  action: OverrideAction
  correctedValue: number | null
  reason: string
}

interface AffectedRange { from: string, to: string }

/**
 * Every write a demo visitor has made this session, kept in memory rather than in the fixtures:
 * the captured files are read only, so a write has nowhere else to live. Nothing here persists
 * across a reload, which is the same thing a real instance's writes are not - a demo visitor
 * cannot corrupt the recording, and the next visitor (or this one, on refresh) starts from it
 * clean.
 *
 * Notes are keyed by `localDate` rather than by their own id: the route itself takes no id
 * (`PUT`/`DELETE /notes/:localDate`), the schema's own unique constraint is one note per person
 * per local day (useAnnotations.ts's own comment on `notesPath` says so), and a demo id would
 * have nothing to be looked up by. `deletedNoteDates` exists because a capture can already have a
 * note on a date this session then deletes - `notes` losing the entry is not enough on its own to
 * suppress a captured row on the same date.
 */
export interface Overlay {
  notes: Map<string, OverlayNote>
  deletedNoteDates: Set<string>
  events: Map<string, OverlayEvent>
  deletedEventIds: Set<string>
  overrides: Map<string, OverlayOverride>
  deletedOverrideIds: Set<string>
  // sourceId -> alias, or null once cleared. Cleared is its own state, not an absent key: a
  // capture can already carry an alias on a source this session clears, and only a stored null
  // can override that captured value back out at read time.
  aliases: Map<string, string | null>
  // sourceId -> the status panel choice this session wrote: true (show), false (hide), or null
  // once cleared back to "follow the default" - the same three-state shape SourceVisibilityStore
  // itself documents, and the same reason `aliases` above stores an explicit null rather than
  // deleting the key: a capture can already show a source under its own default, and only a
  // stored null can tell composeSources and composeStatusPanel "no override, answer the captured
  // default" apart from "never written at all", which behaves identically here but would not once
  // a future write path needed to tell a visitor had touched this source at all.
  panelChoices: Map<string, boolean | null>
  // sourceId -> taken out of its group (true) or put back (false) in this session, over what the
  // capture already says about it.
  ungrouped: Map<string, boolean>
  // The rows this session joined, from one group's key to the other's, and the key of the group each
  // source was in by itself when the list was last read.
  joins: Map<string, string>
  homes: Map<string, string>
  // The groups as last read: a write names one source and holds for its whole group, and never sees
  // the captured list.
  sourceGroups: SourceGroupWithActivity[]
  // The captured list itself, to put the groups together again for a reader that comes before the list does.
  recordedSources: unknown
  // The order of the sources as this session last moved it, or null while it has not. The figures do
  // not follow: the capture holds the merge the recorded order made, and no other.
  sourceOrder: string[] | null
  // The recorded order, kept by its read, since "Use the default order" has to answer with it. The
  // demo is recorded without an order of its own, so that is the default one.
  recordedOrder: PriorityBody | null
  // sessionId -> what the session's own captured read said it was, recorded on every read of a workout
  // or a night regardless of whether that session carries an override: affectedRangeFor needs its date
  // for a session-scope write, and the corrections list names the session by the rest.
  sessions: Map<string, OverriddenSession>
  // localDate -> what was logged on it, recorded by every read of a Nutrition day: a food's id and a
  // drink's instant name no day, and the period read lists neither.
  nutritionDays: Map<string, NutritionDayData>
  // localDate -> the mood this session set, or null once cleared: the same explicit-null reason as
  // `aliases`, since a captured day can already carry a mood this session then clears.
  moods: Map<string, number | null>
  // The chips as this session saved them, or null while it never has (the capture's list stands).
  presets: string[] | null
}

export function createOverlay(): Overlay {
  return {
    notes: new Map(),
    deletedNoteDates: new Set(),
    events: new Map(),
    deletedEventIds: new Set(),
    overrides: new Map(),
    deletedOverrideIds: new Set(),
    aliases: new Map(),
    panelChoices: new Map(),
    ungrouped: new Map(),
    joins: new Map(),
    homes: new Map(),
    sourceGroups: [],
    recordedSources: null,
    sourceOrder: null,
    recordedOrder: null,
    sessions: new Map(),
    nutritionDays: new Map(),
    moods: new Map(),
    presets: null,
  }
}

const NOTES_LIST = /^\/api\/v1\/p\/[^/]+\/notes$/
const NOTE_ITEM = /^\/api\/v1\/p\/[^/]+\/notes\/([^/]+)$/
const EVENTS_LIST = /^\/api\/v1\/p\/[^/]+\/events$/
const EVENT_ITEM = /^\/api\/v1\/p\/[^/]+\/events\/([^/]+)$/
const OVERRIDES_LIST = /^\/api\/v1\/p\/[^/]+\/overrides$/
const OVERRIDE_ITEM = /^\/api\/v1\/p\/[^/]+\/overrides\/([^/]+)$/
const SOURCES_LIST = /^\/api\/v1\/p\/[^/]+\/sources$/
const SOURCE_ALIAS = /^\/api\/v1\/p\/[^/]+\/sources\/([^/]+)\/alias$/
const SOURCE_PANEL = /^\/api\/v1\/p\/[^/]+\/sources\/([^/]+)\/(?:group-)?panel$/
const SOURCE_PRIORITY = /^\/api\/v1\/p\/[^/]+\/source-priority$/
const SOURCE_JOINED = /^\/api\/v1\/p\/[^/]+\/sources\/([^/]+)\/joined$/
const SOURCE_UNGROUPED = /^\/api\/v1\/p\/[^/]+\/sources\/([^/]+)\/ungrouped$/
// Flat, with no personId segment: apps/server/src/routes/status.ts's own doc comment on
// /api/status says why - it answers for the caller's own person off the session, the same as
// /api/sync/status beside it, never off a path segment the way every /p/:personId route is.
const STATUS = /^\/api\/status$/
const SERIES = /^\/api\/v1\/p\/[^/]+\/series$/
const WEIGHT_PERIOD = /^\/api\/v1\/p\/[^/]+\/weight\/period$/
const NUTRITION_PERIOD = /^\/api\/v1\/p\/[^/]+\/nutrition\/period$/
const NUTRITION_DAY = /^\/api\/v1\/p\/[^/]+\/nutrition\/day\/([^/]+)$/
const INTRADAY = /^\/api\/v1\/p\/[^/]+\/intraday(?:\/window)?$/
const NIGHT_ITEM = /^\/api\/v1\/p\/[^/]+\/night\/[^/]+$/
const SESSIONS_LIST = /^\/api\/v1\/p\/[^/]+\/sessions$/
const SESSION_ITEM = /^\/api\/v1\/p\/[^/]+\/sessions\/([^/]+)$/
// Matched against the path alone (applyOverlay splits the query off first), so a past day's
// `/glance?day=` (M9c) is marked exactly as today's `/glance` is. `/glance/calendar` does not match
// and needs no overlay of its own: its verdicts are sleep and steps against their bands, and the
// one session exclusion a demo visitor can write (a workout, from its own page) changes neither. A
// day-metric exclusion is left out of both on purpose, as composeGlance leaves it out of the
// glance's figures, so the calendar's dots and the day they open still agree.
const GLANCE = /^\/api\/v1\/p\/[^/]+\/glance$/
const ACTIVITY_PERIOD = /^\/api\/v1\/p\/[^/]+\/activity\/period$/
const QUICK_LOG = /^\/api\/v1\/p\/[^/]+\/quick-log$/
const QUICK_LOG_PRESETS = /^\/api\/v1\/p\/[^/]+\/quick-log\/presets$/
const MOODS_LIST = /^\/api\/v1\/p\/[^/]+\/moods$/
const MOOD_ITEM = /^\/api\/v1\/p\/[^/]+\/moods\/([^/]+)$/

function splitUrl(url: string): { path: string, params: URLSearchParams } {
  const [path = '', search = ''] = url.split('?')
  return { path, params: new URLSearchParams(search) }
}

/**
 * Composes overlay state over one captured response. Returns `body` itself, not a copy, whenever
 * nothing in the overlay touches the path asked for: an unrecognised path always does (the demo
 * answers plenty of reads this module has no opinion on), and a recognised one does too once its
 * own overlay state is empty, which keeps every read that nobody has written over exactly the
 * object the manifest produced.
 */
export function applyOverlay(url: string, body: unknown, overlay: Overlay): unknown {
  const { path, params } = splitUrl(url)
  if (NOTES_LIST.test(path)) return composeNotes(params, body, overlay)
  if (EVENTS_LIST.test(path)) return composeEvents(params, body, overlay)
  if (OVERRIDES_LIST.test(path)) return composeOverrides(body, overlay)
  if (SOURCES_LIST.test(path)) return composeSources(body, overlay)
  if (SOURCE_PRIORITY.test(path)) return composeOrder(body as PriorityBody, overlay)
  if (STATUS.test(path)) return composeStatusPanel(body, overlay)
  if (SERIES.test(path)) return composeSeries(body, overlay)
  if (WEIGHT_PERIOD.test(path)) return composeWeightPeriod(body, overlay)
  if (NUTRITION_PERIOD.test(path)) return composeNutritionPeriod(body as NutritionPeriodData, overlay)
  const nutritionDay = path.match(NUTRITION_DAY)
  if (nutritionDay) return composeNutritionDay(nutritionDay[1]!, body as NutritionDayData, overlay)
  if (INTRADAY.test(path)) return composeIntraday(params, body, overlay)
  if (NIGHT_ITEM.test(path)) return rememberNight(body, overlay)
  if (SESSIONS_LIST.test(path)) return composeSessionsList(body, overlay)
  const sessionItem = path.match(SESSION_ITEM)
  if (sessionItem) return composeSessionDetail(sessionItem[1]!, body, overlay)
  if (GLANCE.test(path)) return composeGlance(body, overlay)
  if (ACTIVITY_PERIOD.test(path)) return composeActivityPeriod(body as ActivityPeriodData, overlay)
  if (MOODS_LIST.test(path)) return composeMoods(params, body, overlay)
  if (QUICK_LOG_PRESETS.test(path)) return overlay.presets === null ? body : { kinds: overlay.presets }
  return body
}

/**
 * Performs one write against the overlay and answers exactly what the real route would: the
 * contract table in this task's brief names every shape below. `client.ts` is the only caller,
 * routing every non-GET method here instead of at the manifest, which has never captured a write.
 */
export function writeThrough(method: string, url: string, payload: unknown, overlay: Overlay): unknown {
  const path = url.split('?')[0] ?? ''
  let match: RegExpMatchArray | null

  if (method === 'POST' && OVERRIDES_LIST.test(path)) return addOverride(payload, overlay)
  if (method === 'DELETE' && (match = path.match(OVERRIDE_ITEM))) return removeOverride(match[1]!, overlay)
  if (method === 'PUT' && (match = path.match(NOTE_ITEM))) return writeNote(match[1]!, payload, overlay)
  if (method === 'DELETE' && (match = path.match(NOTE_ITEM))) return removeNote(match[1]!, overlay)
  if (method === 'POST' && EVENTS_LIST.test(path)) return addEvent(payload, overlay)
  if (method === 'DELETE' && (match = path.match(EVENT_ITEM))) return removeEvent(match[1]!, overlay)
  if (method === 'PUT' && (match = path.match(SOURCE_ALIAS))) return renameSource(match[1]!, payload, overlay)
  if (method === 'DELETE' && (match = path.match(SOURCE_ALIAS))) return clearSourceAlias(match[1]!, overlay)
  if (method === 'PUT' && (match = path.match(SOURCE_PANEL))) return setPanelChoice(match[1]!, payload, overlay)
  if (method === 'DELETE' && (match = path.match(SOURCE_PANEL))) return clearPanelChoice(match[1]!, overlay)
  if (method === 'PUT' && SOURCE_PRIORITY.test(path)) return setOrder(payload, overlay)
  if (method === 'PUT' && (match = path.match(SOURCE_JOINED))) return joinSources(match[1]!, (payload as { with: string }).with, overlay)
  if (method === 'DELETE' && (match = path.match(SOURCE_JOINED))) return unjoinSource(match[1]!, overlay)
  if (method === 'PUT' && (match = path.match(SOURCE_UNGROUPED))) return setUngrouped(match[1]!, true, overlay)
  if (method === 'DELETE' && (match = path.match(SOURCE_UNGROUPED))) return setUngrouped(match[1]!, false, overlay)
  if (method === 'POST' && QUICK_LOG.test(path)) return quickLog(payload, overlay)
  if (method === 'PUT' && QUICK_LOG_PRESETS.test(path)) return savePresets(payload, overlay)
  if (method === 'PUT' && (match = path.match(MOOD_ITEM))) return setMood(match[1]!, payload, overlay)
  if (method === 'DELETE' && (match = path.match(MOOD_ITEM))) return clearMood(match[1]!, overlay)

  // The recorder only ever captured GETs, and every write this build knows how to answer is
  // matched above - reaching here means either a route the app has grown since this file was
  // written, or a demo bug sending the wrong method or path.
  throw new ApiError('not_found', 404, `the demo has no recorded response for ${method} ${url}`)
}

// ---- notes ----------------------------------------------------------------------------------

function writeNote(localDate: string, payload: unknown, overlay: Overlay): { id: string } {
  const body = payload as { body: string }
  // The id survives an edit to the same day: PUT is an upsert on (person, localDate) in the real
  // store too, so a note written twice is one row, not two.
  const id = overlay.notes.get(localDate)?.id ?? crypto.randomUUID()
  // DEMO_CLOCK_MS, not Date.now(): every captured row is stamped at the seed instant, and a demo
  // build freezes the browser's own clock to it (frozenClock.ts) - but a unit test never installs
  // that freeze, and importing the same constant this module's caller does is what keeps a note
  // written here on the same clock as everything else in the demo, tested or not.
  overlay.notes.set(localDate, { id, localDate, body: body.body, updatedAtMs: DEMO_CLOCK_MS })
  overlay.deletedNoteDates.delete(localDate)
  return { id }
}

function removeNote(localDate: string, overlay: Overlay): { id: string } {
  overlay.notes.delete(localDate)
  // Marked even when this date was never in `notes`: a captured fixture can already have a note
  // here, and only this set can suppress that captured row from a later read.
  overlay.deletedNoteDates.add(localDate)
  return { id: localDate }
}

function composeNotes(params: URLSearchParams, body: unknown, overlay: Overlay): unknown {
  if (overlay.notes.size === 0 && overlay.deletedNoteDates.size === 0) return body
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  // A captured date also in `notes` is dropped, not kept alongside it: PUT is an upsert on
  // (person, localDate) in the real store, one row per day, so a demo edit to an already
  // captured day has to replace that day's row rather than add a second one beside it.
  const captured = (body as { items: { localDate: string }[] }).items
    .filter((item) => !overlay.deletedNoteDates.has(item.localDate) && !overlay.notes.has(item.localDate))
  const written = [...overlay.notes.values()].filter((item) => item.localDate >= from && item.localDate <= to)
  return { items: [...captured, ...written] }
}

// ---- events -----------------------------------------------------------------------------------

// Mirrors packages/core/src/derive/localDay.ts's localDateOf, which has no browser safe subpath
// (useAnnotations.ts's own comment on StoredEvent.localDate names the same gap): a demo written
// event still has to answer which local day it falls on, the way the real route computes it
// before ever reaching the store, or the range filter below could not place it.
function localDateOf(utcMs: number, tzOffsetMinutes: number): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const shifted = new Date(utcMs + tzOffsetMinutes * 60_000)
  // Four digits always, as core writes it: dates are compared as text, and a mistyped year can be 202.
  return `${String(shifted.getUTCFullYear()).padStart(4, '0')}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

function addEvent(payload: unknown, overlay: Overlay): { id: string } {
  const body = payload as {
    kind: string
    startedAtMs: number
    startedAtOffsetMinutes?: number
    endedAtMs?: number
    endedAtOffsetMinutes?: number
    value?: number
    note?: string
  }
  const id = crypto.randomUUID()
  const startedAtOffsetMinutes = body.startedAtOffsetMinutes ?? 0
  overlay.events.set(id, {
    id,
    kind: body.kind,
    startedAtMs: body.startedAtMs,
    startedAtOffsetMinutes,
    endedAtMs: body.endedAtMs ?? null,
    endedAtOffsetMinutes: body.endedAtOffsetMinutes ?? null,
    value: body.value ?? null,
    note: body.note ?? null,
    localDate: localDateOf(body.startedAtMs, startedAtOffsetMinutes),
  })
  return { id }
}

function removeEvent(eventId: string, overlay: Overlay): { id: string } {
  overlay.events.delete(eventId)
  overlay.deletedEventIds.add(eventId)
  return { id: eventId }
}

function composeEvents(params: URLSearchParams, body: unknown, overlay: Overlay): unknown {
  if (overlay.events.size === 0 && overlay.deletedEventIds.size === 0) return body
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const captured = (body as { items: { id: string }[] }).items
    .filter((item) => !overlay.deletedEventIds.has(item.id))
  const written = [...overlay.events.values()].filter((item) => item.localDate >= from && item.localDate <= to)
  return { items: [...captured, ...written] }
}

// ---- overrides --------------------------------------------------------------------------------

/**
 * The range a `day_metric` or `session` write touches, or null when neither applies or the date
 * needed to answer isn't known yet.
 *
 * `day_metric` reads its date straight out of the target key. `session` cannot: the real route
 * resolves the session's own `localDate` from its store, but `WriteOverrideInput` (the payload a
 * demo write actually receives) carries only `{ scope, targetKey, action, reason,
 * correctedValue }` - no date - so this function has no captured row of its own to look one up in
 * either. `composeSessionDetail`'s own read path is what closes that gap: every `/sessions/:id`
 * read this session has made (unconditionally, whether or not that session carries an override)
 * leaves its `localDate` in `overlay.sessions`, keyed by sessionId, and this function
 * reads it back by the same key `parseSessionTarget` pulls out of the write's own target key.
 * AnnotatePanel's one caller for `scope: 'session'` (WorkoutDetail.tsx) always mounts the page,
 * and so always makes that read, before a reader can ever reach the button that writes this
 * override - so in practice the id is always there by the time this runs. A session this overlay
 * has never read (in principle reachable if a future caller wrote this scope from somewhere that
 * never fetched the session itself) still answers null rather than guessing, the same as `sample`
 * always does below: `useWriteOverride`'s `onSuccess` invalidates the `session` and
 * `intraday-window` resources by name unconditionally for exactly this scope, precisely because it
 * cannot fully trust `affected` here either, so the workout page's own excluded flag still
 * refetches and redraws even on that null. What null no longer costs, now that the common case
 * answers a real range, is the `/sessions` LIST staying stale: `invalidateAffected` matches a
 * cached query by scanning its key for a string `from`/`to` overlapping this range, which
 * `invalidateResource(..., 'session')` above never reaches because the list's own resource name is
 * `'sessions'` (useSessions.ts), not `'session'` (useWorkoutSession.ts) - the exact mismatch a
 * demo visitor who excludes a workout and returns to Activity within `staleTime` used to see as a
 * row that forgot it was just excluded.
 *
 * One food (`session`) or drink (`sample`) of the Nutrition page is found in the day it was read
 * with. Any other `sample` has no equivalent read path: nothing in this app reads one intraday sample
 * by itself the way `/sessions/:id` reads one session, so there is no captured body this module could
 * record an instant off before a `sample` write needs one.
 */
function affectedRangeFor(scope: string, targetKey: string, overlay: Overlay): AffectedRange | null {
  if (scope === 'day_metric') {
    try {
      const { localDate } = parseDayMetricTarget(targetKey)
      return { from: localDate, to: localDate }
    } catch {
      // Mirrors annotations.ts's own route: a malformed target throws before anything is written,
      // and the shared 400 it answers with is the right answer for a demo write too.
      throw new ApiError('config', 400, `malformed day_metric target key: ${targetKey}`)
    }
  }
  for (const [localDate, day] of scope === 'day_metric' ? [] : overlay.nutritionDays) {
    if (entryKeysOf(day).has(targetKey)) return { from: localDate, to: localDate }
  }
  if (scope === 'session') {
    let sessionId: string
    try {
      sessionId = parseSessionTarget(targetKey)
    } catch {
      return null
    }
    const localDate = overlay.sessions.get(sessionId)?.localDate
    return localDate === undefined ? null : { from: localDate, to: localDate }
  }
  return null
}

/** A workout was strength training or it was not, and a new answer replaces the other. OverrideStore.put
 *  asks the caller to name the one it `replaces`; one visitor alone has nobody to clash with. */
function dropAnswer(targetKey: string, overlay: Overlay): void {
  for (const [id, held] of overlay.overrides) {
    if (held.scope === 'session_strength' && parseSessionTarget(held.targetKey) === parseSessionTarget(targetKey)) overlay.overrides.delete(id)
  }
}

/** As OverrideStore.put does: a day of nutrition holds one override, and a new one replaces it. */
function dropReplaced(targetKey: string, overlay: Overlay): void {
  const target = parseDayMetricTarget(targetKey)
  if (target.metric !== 'nutrition') return
  for (const [id, held] of overlay.overrides) {
    if (held.scope !== 'day_metric') continue
    const other = parseDayMetricTarget(held.targetKey)
    if (other.metric === target.metric && other.localDate === target.localDate) overlay.overrides.delete(id)
  }
}

/** The confirm rule of OverrideStore's `validate`: only a day of nutrition can be marked complete, only a session as strength, and no value goes with either. */
function refuseConfirm(body: { scope: string, targetKey: string, correctedValue?: number }): void {
  if (body.scope !== 'session_strength' && (body.scope !== 'day_metric' || parseDayMetricTarget(body.targetKey).metric !== 'nutrition')) {
    throw new ApiError('config', 400, 'a confirming override can only name a day of nutrition or a session_strength')
  }
  if (body.correctedValue !== undefined) {
    throw new ApiError('config', 400, 'a confirming override cannot carry a corrected value')
  }
}

function addOverride(payload: unknown, overlay: Overlay): { id: string, affected: AffectedRange | null, applied: boolean } {
  const body = payload as {
    scope: string, targetKey: string, action: OverrideAction, reason: string, correctedValue?: number
  }
  const affected = affectedRangeFor(body.scope, body.targetKey, overlay)
  if (body.action === 'confirm') refuseConfirm(body)
  if (body.scope === 'day_metric') dropReplaced(body.targetKey, overlay)
  if (body.scope === 'session_strength') dropAnswer(body.targetKey, overlay)
  const id = crypto.randomUUID()
  overlay.overrides.set(id, {
    id, scope: body.scope, targetKey: body.targetKey, action: body.action, reason: body.reason,
    correctedValue: body.correctedValue ?? null,
  })
  // Always true, unlike the real route: `applied` there answers whether a background drain
  // caught up with the write before the request returned, and the demo has no drain to wait on -
  // every write here is visible to the very next read, on the same tick that made it.
  return { id, affected, applied: true }
}

function removeOverride(overrideId: string, overlay: Overlay): { id: string, affected: AffectedRange | null, applied: boolean } {
  const existing = overlay.overrides.get(overrideId)
  overlay.overrides.delete(overrideId)
  overlay.deletedOverrideIds.add(overrideId)
  // Only an override this session itself wrote can answer a real range - see affectedRangeFor's
  // own comment for why an id this overlay never saw (a captured row, if the demo ever seeds one)
  // cannot. The list composition below still drops it either way.
  const affected = existing ? affectedRangeFor(existing.scope, existing.targetKey, overlay) : null
  return { id: overrideId, affected, applied: true }
}

/** The row with its session beside it, as OverrideStore.listNamed sends it. */
function named(item: OverlayOverride, overlay: Overlay): OverlayOverride & { session?: OverriddenSession } {
  if (item.scope !== 'session' && item.scope !== 'session_strength') return item
  const session = overlay.sessions.get(parseSessionTarget(item.targetKey))
  if (session !== undefined) return { ...item, session }
  const food = [...overlay.nutritionDays].find(([, day]) => entryKeysOf(day).has(item.targetKey))
  return food === undefined ? item : { ...item, session: { kind: 'food', localDate: food[0] } }
}

function composeOverrides(body: unknown, overlay: Overlay): unknown {
  if (overlay.overrides.size === 0 && overlay.deletedOverrideIds.size === 0) return body
  const captured = (body as { items: { id: string }[] }).items
    .filter((item) => !overlay.deletedOverrideIds.has(item.id))
  return { items: [...captured, ...[...overlay.overrides.values()].map((item) => named(item, overlay))] }
}

/** Every `day_metric` exclusion (or confirmation) this session has written: by the metric it names, each day with its override's id. */
function dayMetricOverrides(overlay: Overlay, action: 'exclude' | 'confirm' = 'exclude'): Map<string, Map<string, string>> {
  const byMetric = new Map<string, Map<string, string>>()
  for (const override of overlay.overrides.values()) {
    if (override.scope !== 'day_metric' || override.action !== action) continue
    // Skipped, not thrown, the same guard chartAnnotations.ts's overridesByMetric keeps: a
    // malformed row must not take a chart down. addOverride already refuses one at write time,
    // so reaching an unparsable key here would mean a version ahead of this one wrote it.
    let target
    try {
      target = parseDayMetricTarget(override.targetKey)
    } catch {
      continue
    }
    const dates = byMetric.get(target.metric) ?? new Map<string, string>()
    dates.set(target.localDate, override.id)
    byMetric.set(target.metric, dates)
  }
  return byMetric
}

/**
 * Deletes an excluded day's point out of whichever metric object it belongs to, wherever the
 * captured body nests it. `/series` answers `{ [metric]: { points } }` directly; this task's own
 * hand built fixtures nest that one level deeper. Walking the tree once, by matching the property
 * name against the metric rather than assuming a fixed depth, answers both without this module
 * having to pick one captured shape to trust over the other. A point's date is read as either
 * `localDate` (the real wire field, per apps/web/src/data/useSeries.ts's SeriesPoint) or `date`
 * (this task's own fixtures), for the same reason.
 */
function removeSeriesPoints(node: unknown, metric: string, dates: ReadonlyMap<string, string>): void {
  if (node === null || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object') continue
    const points = (value as { points?: unknown }).points
    if (key === metric && Array.isArray(points)) {
      const series = value as { points: Record<string, unknown>[] }
      series.points = series.points.filter((point) => {
        const date = point['localDate'] ?? point['date']
        return !(typeof date === 'string' && dates.has(date))
      })
    } else {
      removeSeriesPoints(value, metric, dates)
    }
  }
}

function composeSeries(body: unknown, overlay: Overlay): unknown {
  const excludedByMetric = dayMetricOverrides(overlay)
  if (excludedByMetric.size === 0) return body
  // Cloned rather than mutated in place: the caller may hold onto `body` (a test fixture reused
  // across cases, or a query cache entry a second read shares), and deriveDay's own reasoning
  // applies here too - a filter has to answer a new list, never edit the one it was handed.
  const clone = structuredClone(body)
  for (const [metric, dates] of excludedByMetric) removeSeriesPoints(clone, metric, dates)
  return clone
}

// ---- the weight page ----------------------------------------------------------------------------

/** `points` without the excluded days. A restart on one moves to the next point left, or the line would join across the gap. */
function withoutDays(points: LinePoint[], excluded: ReadonlyMap<string, string>): LinePoint[] {
  const kept: LinePoint[] = []
  let restart = false
  for (const point of points) {
    if (excluded.has(point.localDate)) {
      restart ||= point.restart
    } else {
      kept.push(restart ? { ...point, restart } : point)
      restart = false
    }
  }
  return kept
}

/** Body fat and what is worked out from it, the weight without it included. */
const WITH_BODY_FAT: ReadonlySet<string> = new Set(['body_fat', 'fat_mass', 'rest_mass'])

/**
 * Marks each weigh-in this session excluded in the list, and takes its point off the weight and its
 * parts, since the fat read off a weigh-in goes with it. Body fat excluded alone goes from its own
 * figure and the two worked out from it. That is what the page needs to say "excluded"
 * and offer "Put back". The limit: the smoothed values, changes, usual, last weigh-in and months stay
 * as recorded, because only the server smooths and judges.
 */
function composeWeightPeriod(body: unknown, overlay: Overlay): unknown {
  const none: ReadonlyMap<string, string> = new Map()
  const excluded = dayMetricOverrides(overlay).get('weight') ?? none
  const excludedFat = dayMetricOverrides(overlay).get('body_fat') ?? none
  const data = body as WeightPeriodData
  if (!data.readings.some((day) => excluded.has(day.localDate) || excludedFat.has(day.localDate))) return body
  const withoutFat = new Map([...excludedFat, ...excluded])
  // Without a point there is no figure, as on the server.
  const figures = (figure: BodyFigure): BodyFigure[] => {
    const points = withoutDays(figure.points, WITH_BODY_FAT.has(figure.metric) ? withoutFat : excluded)
    return points.length === 0 ? [] : [{ ...figure, points }]
  }
  return {
    ...data,
    weight: data.weight === null ? null : figures(data.weight)[0] ?? null,
    parts: data.parts.flatMap(figures),
    readings: data.readings.map((day) => {
      const excludedBy = excluded.get(day.localDate) ?? day.excludedBy
      const bodyFatExcludedBy = excludedFat.get(day.localDate) ?? day.bodyFatExcludedBy
      return {
        ...day, excludedBy, bodyFatExcludedBy,
        weight: excludedBy === null ? day.weight : null, bodyFat: excludedBy === null && bodyFatExcludedBy === null ? day.bodyFat : null,
      }
    }),
  }
}

// ---- the nutrition page -------------------------------------------------------------------------

const foodKeyOf = (id: string | null) => (id === null ? null : sessionTarget(id))
const drinkKeyOf = ({ sourceId, utcMs }: NutritionDayData['drinks'][number]) => sampleTarget({ source: sourceId, metric: 'hydration', utcMs })
const entryKeysOf = ({ meals, drinks }: NutritionDayData): Set<string | null> =>
  new Set([...meals.flatMap((meal) => meal.foods.map((food) => foodKeyOf(food.id))), ...drinks.map(drinkKeyOf)])

/** What this session excluded of a day, food by food and drink by drink: how many, and what the rest adds up to, null with nothing left. */
interface EntriesOut { foods: number, kcal: number | null, drinks: number, milliliters: number | null }

/** The day with what this session excluded one by one marked and taken off, rounded as the server does, or null where it excluded none of it. */
function withoutEntries(day: NutritionDayData, overlay: Overlay): { day: NutritionDayData, out: EntriesOut } | null {
  const ids = new Map([...overlay.overrides].filter(([, held]) => held.scope !== 'day_metric' && held.action === 'exclude').map(([id, held]) => [held.targetKey, id]))
  const isOut = (key: string | null): key is string => key !== null && ids.has(key)
  if (![...entryKeysOf(day)].some(isOut)) return null
  const sum = (values: (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0)
  const kept = <E extends { excludedBy: string | null }>(entries: E[]) => entries.filter((entry) => entry.excludedBy === null)
  const total = (values: (number | null)[], step: number) => (values.every((value) => value === null) ? null : Math.round(sum(values) / step) * step)
  const meals = day.meals.map((meal) => {
    const foods = meal.foods.map((food) => { const key = foodKeyOf(food.id); return isOut(key) ? { ...food, excludedBy: ids.get(key)! } : food })
    return { ...meal, foods, kcal: total(kept(foods).map((food) => food.kcal), 1) }
  })
  const drinks = day.drinks.map((drink) => (isOut(drinkKeyOf(drink)) ? { ...drink, excludedBy: ids.get(drinkKeyOf(drink))! } : drink))
  const foods = meals.flatMap((meal) => meal.foods)
  // Added up again from what is left: taken off the rounded total it could be a step out.
  const out: EntriesOut = {
    foods: foods.length - kept(foods).length, kcal: total(kept(foods).map((food) => food.kcal), 10),
    drinks: drinks.length - kept(drinks).length, milliliters: total(kept(drinks).map((drink) => drink.milliliters), 100),
  }
  return { out, day: {
    ...day, meals, drinks,
    ...(out.foods > 0 && { kcal: out.kcal }), ...(foods.length > 0 && out.foods === foods.length && { state: 'excluded' as const }),
    ...(out.drinks > 0 && { drinksMilliliters: out.milliliters }),
  } }
}

/** The period with each day's foods and drinks this session excluded one by one taken off its row and its bars. */
function withoutPeriodEntries(data: NutritionPeriodData, overlay: Overlay): { data: NutritionPeriodData, noFood: string[], noDrinks: string[] } {
  const changed = [...overlay.nutritionDays].flatMap(([localDate, recorded]) => {
    const composed = withoutEntries(recorded, overlay)
    return composed === null ? [] : [{ localDate, ...composed }]
  })
  if (changed.length === 0) return { data, noFood: [], noDrinks: [] }
  const food = new Map(changed.filter(({ out }) => out.foods > 0).map(({ localDate, out }) => [localDate, out]))
  const drunk = new Map(changed.filter(({ out }) => out.drinks > 0).map(({ localDate, out }) => [localDate, out.milliliters]))
  const noFood = changed.filter(({ day }) => day.state === 'excluded').map(({ localDate }) => localDate)
  const noDrinks = changed.filter(({ day }) => day.drinks.length > 0 && day.drinks.every((drink) => drink.excludedBy !== null)).map(({ localDate }) => localDate)
  // Only a day that counts has a value to change; one with nothing left is emptied by the caller.
  const drawn = (figure: PeriodFigure, left: (localDate: string) => number | null | undefined): PeriodFigure =>
    ({ ...figure, daily: figure.daily.map((day) => (day.value === null ? day : { ...day, value: left(day.from) ?? day.value })) })
  const kcalOf = (localDate: string) => food.get(localDate)?.kcal
  const { calories, drinks } = data
  const figure = calories === null ? null : drawn(calories.figure, kcalOf)
  return {
    noFood, noDrinks,
    data: {
      ...data,
      log: data.log.map((row) => {
        const out = food.get(row.localDate)
        if (out === undefined) return row
        return noFood.includes(row.localDate) ? { ...row, kcal: null, entries: 0, state: 'excluded' as const }
          : { ...row, kcal: out.kcal, entries: row.entries - out.foods }
      }),
      calories: calories === null || figure === null || food.size === 0 ? calories : {
        ...calories, figure, high: highestOf(figure),
        partly: calories.partly.map((day) => ({ ...day, value: kcalOf(day.localDate) ?? day.value })),
      },
      drinksToday: data.drinksToday !== null && drunk.has(data.period.today) ? { milliliters: drunk.get(data.period.today) ?? null } : data.drinksToday,
      drinks: drinks === null || drunk.size === 0 ? drinks : { ...drinks, figure: drawn(drinks.figure, (localDate) => drunk.get(localDate)) },
    },
  }
}

/** Empties the excluded days. With no day left there is no average either, as on the server. */
function withoutFigureDays(figure: PeriodFigure, excluded: ReadonlyMap<string, string>): PeriodFigure {
  if (!figure.daily.some((day) => day.value !== null && excluded.has(day.from))) return figure
  const daily = figure.daily.map((day) => (
    excluded.has(day.from) ? { ...day, value: null, standing: null, judged: null, days: 0 } : day
  ))
  return daily.some((day) => day.value !== null) ? { ...figure, daily } : { ...figure, daily, value: null, days: 0, standing: null }
}

const highestOf = ({ daily }: PeriodFigure): PeriodHigh | null => daily.reduce<PeriodHigh | null>((best, { from, value }) => (
  value === null || (best !== null && value <= best.value) ? best : { localDate: from, value, good: false }
), null)

/**
 * Marks each day this session excluded or marked complete in the food log, and draws its bar to match:
 * none for an excluded day, on the macros and meals too, and a plain one for a complete day. That is what
 * the panel needs to say so and to offer "Put back" or "Undo". The limit is the weight page's: the
 * averages, shares, usual, nutrients and weeks stay as recorded, because only the server averages and judges.
 * The one exception is in caloriesLeft: a recording without an average has none to keep.
 *
 * A food or drink excluded by itself comes off its day's row and its calorie or drink bar; a day with
 * none left is emptied as an excluded one is, though no override stands on the day.
 */
function composeNutritionPeriod(recorded: NutritionPeriodData, overlay: Overlay): NutritionPeriodData {
  const { data, noFood, noDrinks } = withoutPeriodEntries(recorded, overlay)
  const exclusions = dayMetricOverrides(overlay)
  const food = exclusions.get('nutrition') ?? new Map<string, string>()
  const drunk = exclusions.get('hydration') ?? new Map<string, string>()
  const confirmed = dayMetricOverrides(overlay, 'confirm').get('nutrition') ?? new Map<string, string>()
  const emptied = new Map([...food, ...noFood.map((localDate) => [localDate, ''] as const)])
  const dry = new Map([...drunk, ...noDrinks.map((localDate) => [localDate, ''] as const)])
  const hasFood = data.log.some(({ localDate }) => emptied.has(localDate) || confirmed.has(localDate))
  const hasDrinks = data.drinks?.figure.daily.some((day) => day.value !== null && dry.has(day.from)) === true
  const drinksToday = data.drinksToday !== null && drunk.has(data.period.today) ? { milliliters: null } : data.drinksToday
  if (!hasFood && !hasDrinks) return drinksToday === data.drinksToday ? data : { ...data, drinksToday }

  const log = data.log.map((row) => {
    const excludedBy = food.get(row.localDate)
    if (excludedBy !== undefined) return { ...row, kcal: null, state: 'excluded' as const, overrideId: excludedBy }
    const confirmedBy = confirmed.get(row.localDate)
    if (confirmedBy === undefined) return row
    if (noFood.includes(row.localDate)) return { ...row, overrideId: confirmedBy }
    // Today counts once it is over, whatever was said of it.
    return { ...row, state: row.state === 'today' ? row.state : 'confirmed' as const, overrideId: confirmedBy }
  })
  const left = (figure: PeriodFigure) => withoutFigureDays(figure, emptied)
  const { calories, macros, meals } = data
  const protein = macros === null ? null : left(macros.protein)
  const mealFigures = meals === null ? [] : meals.meals.map((meal) => ({ ...meal, figure: left(meal.figure) }))
  const drinks = data.drinks === null ? null : {
    ...data.drinks, figure: withoutFigureDays(data.drinks.figure, dry),
    excludedDays: [...data.drinks.excludedDays, ...data.drinks.figure.daily.map((day) => day.from).filter((from) => noDrinks.includes(from) && !drunk.has(from))].sort(),
  }
  return {
    ...data,
    log,
    calories: calories === null || !log.some((row) => row.kcal !== null) ? null : caloriesLeft(calories, emptied, confirmed),
    macros: macros === null || protein === null || protein.value === null ? null
      : { ...macros, protein, carbs: left(macros.carbs), fat: left(macros.fat) },
    meals: meals === null || mealFigures.every(({ figure }) => figure.value === null) ? null : { ...meals, meals: mealFigures },
    drinks: drinks === null || (drinks.figure.value === null && drinks.excludedDays.length === 0) ? null : drinks,
    drinksToday,
    nutrients: log.some(({ state }) => state === 'logged' || state === 'confirmed') ? data.nutrients : [],
  }
}

type Calories = NonNullable<NutritionPeriodData['calories']>

/**
 * Where every recorded day looked partly logged there is no average, and marking one complete would
 * leave the hero saying there is no finished day. So those days get theirs, to 10 kcal as the server
 * rounds, and no verdict.
 */
function withAverage(figure: PeriodFigure): PeriodFigure {
  const values = figure.daily.flatMap((day) => (day.value === null ? [] : [day.value]))
  if (figure.value !== null || values.length === 0) return figure
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return { ...figure, value: Math.round(mean / 10) * 10, days: values.length }
}

function caloriesLeft(calories: Calories, excluded: ReadonlyMap<string, string>, confirmed: ReadonlyMap<string, string>): Calories {
  const completed = new Map(calories.partly.filter((day) => confirmed.has(day.localDate)).map((day) => [day.localDate, day.value]))
  const drawn = { ...calories.figure, daily: calories.figure.daily.map((day) => {
    const value = completed.get(day.from)
    return value === undefined ? day : { ...day, value, days: 1 }
  }) }
  const figure = withAverage(withoutFigureDays(drawn, excluded))
  return {
    ...calories,
    figure,
    partly: calories.partly.filter((day) => !excluded.has(day.localDate) && !confirmed.has(day.localDate)),
    high: highestOf(figure),
    ...(calories.figure.value === null && { loggedDays: figure.days }),
    ...(figure.value === null && { loggedDays: 0, burned: null }),
  }
}

/** The open day, in step with its row above. Its foods stay listed on an excluded day, as the server keeps them. */
function composeNutritionDay(localDate: string, recorded: NutritionDayData, overlay: Overlay): NutritionDayData {
  overlay.nutritionDays.set(localDate, recorded)
  const day = withoutEntries(recorded, overlay)?.day ?? recorded
  const exclusions = dayMetricOverrides(overlay)
  const excludedBy = exclusions.get('nutrition')?.get(localDate)
  const confirmedBy = dayMetricOverrides(overlay, 'confirm').get('nutrition')?.get(localDate)
  let composed = day
  // A day without foods has no state to change.
  if (day.state !== null && excludedBy !== undefined) composed = { ...day, state: 'excluded', kcal: null, overrideId: excludedBy }
  else if (day.state !== null && confirmedBy !== undefined) {
    composed = { ...day, state: day.state === 'today' || day.state === 'excluded' ? day.state : 'confirmed', overrideId: confirmedBy }
  }
  return exclusions.get('hydration')?.has(localDate) === true ? { ...composed, drinksMilliliters: null } : composed
}

// ---- intraday -----------------------------------------------------------------------------------

interface SampleOverride { action: OverrideAction, correctedValue: number | null }

/** Every `sample` scoped override naming an instant of `metric`, keyed by source and instant. */
function sampleOverridesFor(overlay: Overlay, metric: string): Map<string, SampleOverride> {
  const map = new Map<string, SampleOverride>()
  for (const override of overlay.overrides.values()) {
    if (override.scope !== 'sample') continue
    let target
    try {
      target = parseSampleTarget(override.targetKey)
    } catch {
      continue
    }
    if (target.metric !== metric) continue
    map.set(`${target.source}:${target.utcMs}`, { action: override.action, correctedValue: override.correctedValue })
  }
  return map
}

/**
 * A sample correction rewrites the point's value; a sample exclusion marks it `excluded` rather
 * than dropping it, the same asymmetry `readIntraday`'s own comment keeps: a chart needs the
 * excluded point still present to anchor its marker on.
 *
 * Every aggregate the point carries takes the corrected reading, matching tier2.ts's own
 * `readWindow`: the person corrected one reading, not one of its three summaries.
 */
function composeIntraday(params: URLSearchParams, body: unknown, overlay: Overlay): unknown {
  const metric = params.get('metric')
  if (metric === null) return body
  const corrections = sampleOverridesFor(overlay, metric)
  if (corrections.size === 0) return body

  const clone = structuredClone(body) as { points: Record<string, unknown>[] }
  for (const point of clone.points) {
    const key = `${point['sourceId']}:${point['utcMs']}`
    const override = corrections.get(key)
    if (!override) continue
    if (override.action === 'exclude') {
      point['excluded'] = true
    } else if (override.action === 'correct' && override.correctedValue !== null) {
      point['min'] = override.correctedValue
      point['mean'] = override.correctedValue
      point['max'] = override.correctedValue
    }
  }
  return clone
}

// ---- sessions -----------------------------------------------------------------------------------

/**
 * A session-scope exclusion has to be visible on `/sessions/:id` and on the matching row in
 * `/sessions`, or excluding a workout looks like it did nothing: `useWriteOverride`'s `onSuccess`
 * invalidates the `session` and `intraday-window` resources by name for exactly this write
 * (useWorkoutSession.ts's own comment says why: its key carries a sessionId, not a from/to range,
 * so `overlapsAffected` can never match it), which means the page refetches and, without this,
 * redraws the identical captured row.
 *
 * This stays inside the fidelity limit rather than crossing it: `excluded` and `excludeReason`
 * are fields the capture already carries (packages/core/src/query/sessions.ts serialises the
 * reader's row unchanged), so this substitutes two recorded fields the same way `composeSources`
 * substitutes a name - it does not recompute anything a real instance derives from the exclusion,
 * the way a cardio load recompute would.
 *
 * Only ever one override, never a stack: `session` scope accepts only `exclude`
 * (`OverrideStore.validate` refuses `correct` here), so the way a demo visitor undoes one is by
 * removing the row, not by writing an opposing action - `removeOverride` already deletes it from
 * `overlay.overrides`, and an id with no entry here answers with whatever the capture says, which
 * is the correct un-excluded state to fall back to.
 */
function sessionOverrideFor(overlay: Overlay, sessionId: string): OverlayOverride | undefined {
  for (const override of overlay.overrides.values()) {
    if (override.scope !== 'session') continue
    let target: string
    try {
      target = parseSessionTarget(override.targetKey)
    } catch {
      continue
    }
    if (target === sessionId) return override
  }
  return undefined
}

function excludedFieldsFor(override: OverlayOverride): { excluded: boolean, excludeReason: string | null } {
  const excluded = override.action === 'exclude'
  return { excluded, excludeReason: excluded ? override.reason : null }
}

function composeSessionDetail(sessionId: string, captured: unknown, overlay: Overlay): unknown {
  // Without it the page offers no merge: every figure here is a recording, which none could change.
  const { mergeId: _, ...body } = captured as Record<string, unknown>
  // Recorded on every read, whether or not this session carries an override (yet): see
  // affectedRangeFor's own comment for why a session-scope write has no date of its own to send,
  // and why this is where one has to come from instead.
  const { kind, startMs, startOffsetMinutes, localDate, attrs, alternateIds } = body as unknown as OverriddenSession
    & { attrs?: { exerciseType?: string | null }, alternateIds?: string[] }
  if (typeof localDate === 'string') {
    const read = {
      kind, startMs, startOffsetMinutes, localDate, ...(kind === 'exercise' ? { exerciseType: attrs?.exerciseType ?? null } : {}),
    }
    // Excluding a merged workout writes one row for each copy, and the corrections name them all.
    for (const id of [sessionId, ...alternateIds ?? []]) overlay.sessions.set(id, read)
  }

  const override = sessionOverrideFor(overlay, sessionId)
  if (!override) return body
  return { ...body, ...excludedFieldsFor(override) }
}

/** A night is drawn as captured; its recordings are remembered, since each can be excluded from its page. */
function rememberNight(body: unknown, overlay: Overlay): unknown {
  const night = (body as { night?: Pick<Night, 'localDate' | 'sessionSpans'> | null }).night
  for (const { id, startMs, startOffsetMinutes } of night?.sessionSpans ?? []) {
    overlay.sessions.set(id, { kind: 'sleep', startMs, startOffsetMinutes, localDate: night!.localDate })
  }
  return body
}

function hasSessionOverride(overlay: Overlay): boolean {
  return [...overlay.overrides.values()].some((o) => o.scope === 'session')
}

/** Marks every row an override names, leaving the rest as the capture recorded them. */
function markSessionRows(rows: Record<string, unknown>[], overlay: Overlay): Record<string, unknown>[] {
  return rows.map((row) => {
    const override = sessionOverrideFor(overlay, row['id'] as string)
    return override ? { ...row, ...excludedFieldsFor(override) } : row
  })
}

function composeSessionsList(body: unknown, overlay: Overlay): unknown {
  if (!hasSessionOverride(overlay)) return body
  const typed = body as { items: Record<string, unknown>[] }
  return { ...typed, items: markSessionRows(typed.items, overlay) }
}

/**
 * The dashboard's "Today's activities" is the third place a workout is drawn, and it reads neither
 * session route: it lists `day.workouts` out of the one /glance response (TodayWorkouts.tsx), the
 * same merged rows the Activity list gets (packages/core/src/query/glance.ts reads them through
 * the same sessions query), with `excluded` and `excludeReason` on each. Marking only the two
 * session routes left the dashboard listing a workout the visitor had just excluded as if nothing
 * had happened, while the workout page and the Activity list both said excluded.
 *
 * Only those two recorded fields on the matching rows change, for the fidelity reason
 * sessionOverrideFor gives: the rest of the glance (today's steps, active minutes, heart rate, last
 * night, recovery) is captured as a real instance derived it, and none of it is recomputed here.
 * Copied along the path it changes and nowhere else, since the manifest's object is shared by every
 * read of this URL; untouched, and the same object back, when there is no session override. The day's
 * log is not composed here: the client works it out from the captured lists (logbook.ts's withLog).
 */
function composeGlance(body: unknown, overlay: Overlay): unknown {
  const glance = body as { day?: { workouts?: Record<string, unknown>[] } }
  const workouts = glance.day?.workouts
  if (!hasSessionOverride(overlay) || !Array.isArray(workouts)) return body
  return { ...glance, day: { ...glance.day, workouts: markSessionRows(workouts, overlay) } }
}

/** A changed value against its recorded usual, by core's standingOf and judge. One the server left unjudged, as in a running period, stays so. */
function rejudged(value: number, usual: PeriodUsual | null, was: GlanceStanding | null, direction: FigureDirection): { standing: GlanceStanding | null, judged: Judged } {
  if (was === null || usual === null) return { standing: null, judged: null }
  const standing = value < usual.low ? 'below' : value > usual.high ? 'above' : 'within'
  if (standing === 'within' || direction === 'neutral') return { standing, judged: null }
  return { standing, judged: (standing === 'above') === (direction === 'up') ? 'better' : 'worse' }
}

/**
 * Activity's own list, which has `excluded` on each workout and no reason. As on the server an excluded
 * workout stays in the list and leaves what is added up from it: the count, its month's, its type's and
 * the workout time, all worked out again from the rows that are left. Every other figure stays as recorded.
 */
function composeActivityPeriod(data: ActivityPeriodData, overlay: Overlay): ActivityPeriodData {
  if (!hasSessionOverride(overlay)) return data
  const now = new Set(data.workouts.filter((row) => !row.excluded && sessionOverrideFor(overlay, row.id)?.action === 'exclude'))
  if (now.size === 0) return data
  const out = [...now].filter((row) => countsAsWorkout(row.type))
  const left = data.workouts.filter((row) => !row.excluded && !now.has(row) && countsAsWorkout(row.type))
  const secondsOf = (rows: WorkoutListRow[]) => rows.reduce((sum, row) => sum + (row.durationSeconds ?? 0), 0)
  return {
    ...data,
    workouts: data.workouts.map((row) => (now.has(row) ? { ...row, excluded: true } : row)),
    workoutCount: data.workoutCount - out.length,
    workoutMonths: data.workoutMonths.flatMap((month) => {
      const own = out.filter((row) => row.localDate.startsWith(month.month))
      return own.length === month.count ? [] : [{ ...month, count: month.count - own.length, seconds: month.seconds - secondsOf(own) }]
    }),
    types: data.types.flatMap((type) => {
      const own = out.filter((row) => row.type === type.type)
      if (own.length === 0) return [type]
      const count = type.count - own.length
      if (count === 0) return []
      // An estimate from the phone's samples is on the row and never in the sum.
      const distances = left.flatMap((row) => (row.type !== type.type || row.filled === true || row.distanceMeters === null ? [] : [row.distanceMeters]))
      return [{
        ...type, count, seconds: type.seconds - secondsOf(own), ...rejudged(count, type.usualCount, type.standing, 'up'),
        distanceMeters: distances.length === 0 ? null : distances.reduce((sum, distance) => sum + distance, 0),
      }]
    }).sort((a, b) => b.count - a.count),
    more: out.length === 0 ? data.more : data.more.flatMap((figure) => (figure.metric === 'workout_minutes' ? workoutTimeOf(figure, left, data.period.today) : [figure])),
  }
}

/** The workout time over `rows`, none without a day: a figure counts to yesterday, and its average is over the days with a workout. */
function workoutTimeOf(figure: PeriodFigure, rows: WorkoutListRow[], today: string): PeriodFigure[] {
  const timed = rows.filter((row) => row.localDate < today)
  const days = new Set(timed.map((row) => row.localDate)).size
  if (days === 0) return []
  const total = timed.reduce((sum, row) => sum + Math.round((row.endMs - row.startMs) / 60_000), 0)
  const value = Math.round(total / days)
  const ofTotal = rejudged(total, figure.usualTotal, figure.totalStanding, figure.direction)
  return [{
    ...figure, total, days, value, ...rejudged(value, figure.usual, figure.standing, figure.direction),
    totalStanding: ofTotal.standing, totalJudged: ofTotal.judged,
  }]
}

// ---- quick logging ------------------------------------------------------------------------------

/** The demo person's local date at `ms`: the seed's zone, Europe/Amsterdam, as instant.ts has it. */
export function demoLocalDate(ms: number): string {
  return localDateOf(ms, amsterdamOffsetSeconds(ms) / 60)
}

/** The demo person's today, on which every tap of this session counts as live. */
export const DEMO_TODAY = demoLocalDate(DEMO_CLOCK_MS)

/**
 * A chip tap, answered as the real route answers it. The time rule is the production one only for
 * today (the demo clock, as writeNote stamps a note); a past day goes at 21:00 local, which is the
 * real rule's answer for a day with no night after it. The real rule places it an hour before the
 * following night's bedtime when there is one, but the static demo has no night to look up at write
 * time, so the day's list of events says 21:00.
 */
function quickLog(payload: unknown, overlay: Overlay): OverlayEvent {
  const { day } = payload as { kind: string, day: string }
  // Trimmed as the route trims it, so a padded kind still counts under its chip.
  const kind = (payload as { kind: string }).kind.trim()
  const today = DEMO_TODAY
  if (day > today) throw new ApiError('config', 400, `${day} is after today`)
  let startedAtMs = DEMO_CLOCK_MS
  if (day !== today) {
    // The same two-step read as core's wallClockMs, so a day the clocks change on still reads 21:00.
    const naive = Date.parse(`${day}T21:00:00Z`)
    startedAtMs = naive - amsterdamOffsetSeconds(naive - amsterdamOffsetSeconds(naive) * 1000) * 1000
  }
  const startedAtOffsetMinutes = amsterdamOffsetSeconds(startedAtMs) / 60
  const event: OverlayEvent = {
    id: crypto.randomUUID(), kind, startedAtMs, startedAtOffsetMinutes,
    endedAtMs: null, endedAtOffsetMinutes: null, value: null, note: null,
    localDate: localDateOf(startedAtMs, startedAtOffsetMinutes),
  }
  // Into the same map POST /events writes, so the Logbook lists it and Undo's DELETE removes it.
  overlay.events.set(event.id, event)
  return event
}

function savePresets(payload: unknown, overlay: Overlay): { kinds: string[] } {
  // Trimmed as the store trims; the editor has already refused duplicates, lengths and counts in
  // the reader's own language before a Done can send them (PresetEditor.tsx).
  overlay.presets = (payload as { kinds: string[] }).kinds.map((kind) => kind.trim())
  return { kinds: overlay.presets }
}

function setMood(localDate: string, payload: unknown, overlay: Overlay): { localDate: string, score: number } {
  const { score } = payload as { score: number }
  overlay.moods.set(localDate, score)
  return { localDate, score }
}

function clearMood(localDate: string, overlay: Overlay): { localDate: string } {
  overlay.moods.set(localDate, null)
  return { localDate }
}

/** The captured moods with this session's over them: one per day, as the store keeps them. */
function composeMoods(params: URLSearchParams, body: unknown, overlay: Overlay): unknown {
  if (overlay.moods.size === 0) return body
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const captured = (body as { items: { localDate: string }[] }).items.filter((item) => !overlay.moods.has(item.localDate))
  const written = [...overlay.moods]
    .flatMap(([localDate, score]) => (score === null || localDate < from || localDate > to ? [] : [{ localDate, score, updatedAtMs: DEMO_CLOCK_MS }]))
  return { items: [...written, ...captured] }
}

// ---- source aliases -----------------------------------------------------------------------------

/**
 * Mirrors `nameFor` in packages/core/src/store/sourceAliases.ts, which has no browser safe
 * subpath (it lives in a module that imports drizzle-orm and the schema): alias, then the
 * provider's own name, then the id, so a demo composed source resolves its name the same way a
 * real one does. The known-app default step nameFor now takes between the alias and the display
 * name is not repeated here: the captured row keeps its `defaultName`, and sourceLabel in
 * useSourceNames.ts reads that ahead of `name` whenever the alias is cleared, so the page still
 * says the readable default.
 */
function nameFor(id: string, displayName: string, alias: string | null): string {
  if (alias !== null) return alias
  return displayName === '' ? id : displayName
}

function renameSource(sourceId: string, payload: unknown, overlay: Overlay): { name: string } {
  const body = payload as { alias: string }
  overlay.aliases.set(sourceId, body.alias)
  // Always the alias itself: nameFor above resolves to it whenever one is set, so there is
  // nothing about the captured row this answer needs to know.
  return { name: body.alias }
}

function clearSourceAlias(sourceId: string, overlay: Overlay): { name: string } {
  overlay.aliases.set(sourceId, null)
  // The real route echoes back the provider's own display name (or the id, once that is blank
  // too) once an alias is cleared - the value nameFor falls back to. writeThrough only ever sees
  // the sourceId a caller sent, never the captured source list, so it cannot look that fallback
  // up; nothing reads this field back (useClearSourceName's onSuccess only invalidates the
  // query), and the composed /sources read below still resolves the real provider name from the
  // captured row, so the id here is a placeholder nothing on screen ever shows.
  return { name: sourceId }
}

function composeSources(body: unknown, overlay: Overlay): unknown {
  const captured = (body as { groups?: SourceGroupWithActivity[] }).groups
  const items = (body as { items: Record<string, unknown>[] }).items.map((item) => {
    // The real wire field is `id` (useSourceNames.ts's NamedSource); read `sourceId` too, the
    // name this task's own fixture uses for the same row, for the reason removeSeriesPoints
    // above reads a point's date under either spelling: this module answers to how the write
    // side names the thing (`renameSource`'s `sourceId` parameter, taken straight off the URL)
    // without insisting the read side's capture spell it identically.
    const sourceId = (item['id'] ?? item['sourceId']) as string | undefined
    if (sourceId === undefined) return item
    let result = item
    if (overlay.aliases.has(sourceId)) {
      const alias = overlay.aliases.get(sourceId)!
      const displayName = (item['displayName'] as string | undefined) ?? ''
      result = { ...result, alias, name: nameFor(sourceId, displayName, alias) }
    }
    // The route's own field name (sources.ts's registerSourceRoutes) - a choice this session
    // wrote (true, false, or an explicit null once cleared) always wins over whatever the capture
    // answered, the same way an alias write above does.
    if (overlay.panelChoices.has(sourceId)) {
      result = { ...result, panelChoice: overlay.panelChoices.get(sourceId) ?? null }
    }
    return result
  })
  if (captured === undefined) return { items }
  overlay.recordedSources = body
  const groups = regroup(items as unknown as NamedSourceWithActivity[], captured, overlay)
  overlay.sourceGroups = groups
  // Nothing was written, so this is what was recorded; the groups are only remembered for the writes.
  const untouched = overlay.aliases.size + overlay.panelChoices.size + overlay.ungrouped.size + overlay.joins.size === 0 && overlay.sourceOrder === null
  return untouched ? body : { items, groups }
}

function composeOrder(recorded: PriorityBody, overlay: Overlay): PriorityBody {
  overlay.recordedOrder = recorded
  return overlay.sourceOrder === null ? recorded
    : { configured: true, order: overlay.sourceOrder.map((sourceId) => ({ sourceId, configured: true })) }
}

/** An empty list is the default order again, as on the server. */
function setOrder(payload: unknown, overlay: Overlay): PriorityBody {
  const { sourceIds } = payload as { sourceIds: string[] }
  overlay.sourceOrder = sourceIds.length === 0 ? null : sourceIds
  return composeOrder(overlay.recordedOrder ?? { configured: false, order: [] }, overlay)
}

/** The server's join, over the rows as last read: also here the row that takes the other in keeps its place. */
function joinSources(sourceId: string, joinedId: string, overlay: Overlay): { joined: boolean } {
  const row = overlay.sourceGroups.find((group) => group.sourceIds.includes(sourceId))
  const other = overlay.sourceGroups.find((group) => group.sourceIds.includes(joinedId))
  if (row === undefined || other === undefined || row === other) return { joined: false }
  const order = overlay.sourceOrder ?? overlay.sourceGroups.flatMap((group) => group.sourceIds)
  if (order.indexOf(other.sourceIds[0]!) < order.indexOf(row.sourceIds[0]!)) {
    const next = order.filter((id) => !other.sourceIds.includes(id))
    next.splice(next.indexOf(row.sourceIds.at(-1)!) + 1, 0, ...other.sourceIds)
    overlay.sourceOrder = next
  }
  for (const [key, into] of overlay.joins) if (into === other.key) overlay.joins.set(key, row.key)
  overlay.joins.set(other.key, row.key)
  return { joined: true }
}

function unjoinSource(sourceId: string, overlay: Overlay): { joined: boolean } {
  // As on the server: the row that comes loose loses a name that another one was given meanwhile.
  const part = overlay.sourceGroups.flatMap((group) => group.joined).find((one) => one.sourceIds.includes(sourceId))
  if (part !== undefined && part.alias !== null && overlay.sourceGroups.some((group) => group.alias === part.alias)) {
    for (const id of part.sourceIds) overlay.aliases.set(id, null)
  }
  overlay.joins.delete(overlay.homes.get(sourceId) ?? '')
  return { joined: false }
}

function setUngrouped(sourceId: string, ungrouped: boolean, overlay: Overlay): { ungrouped: boolean } {
  overlay.ungrouped.set(sourceId, ungrouped)
  return { ungrouped }
}

/**
 * The groups after this session's writes, by the server's own rule. A group that is still what the
 * capture held keeps its captured figures; of any other the days are those of its busiest source,
 * since the capture does not say which days two sources share.
 */
function regroup(
  items: readonly NamedSourceWithActivity[], captured: readonly SourceGroupWithActivity[], overlay: Overlay,
): SourceGroupWithActivity[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const takenOut = new Set(captured.filter((group) => group.returnsTo !== null).flatMap((group) => group.sourceIds))
  for (const [sourceId, out] of overlay.ungrouped) {
    if (out) takenOut.add(sourceId)
    else takenOut.delete(sourceId)
  }
  overlay.homes = new Map(items.map((item) => [item.id, homeKeyOf(item, takenOut)]))
  const sources = items.map((item) => ({ ...item, firstSeenDate: new Date(item.createdAtMs).toISOString().slice(0, 10) }))
  return groupSources(sources, overlay.sourceOrder ?? captured.flatMap((group) => group.sourceIds), {
    takenOut, joins: overlay.joins, names: new Map(),
  }).map((group) => {
    const standing = (sourceIds: readonly string[]) => {
      const members = sourceIds.map((id) => byId.get(id)!)
      const latest = members.reduce((best, one) => ((one.lastReportedDate ?? '') > (best.lastReportedDate ?? '') ? one : best))
      const same = captured.find((one) => [...one.sourceIds].sort().join() === [...sourceIds].sort().join())
      return {
        lastReportedDate: latest.lastReportedDate,
        status: latest.status,
        reportingNow: members.some((one) => one.reportingNow),
        reportingDates: same?.reportingDates ?? Math.max(...members.map((one) => one.reportingDates)),
      }
    }
    const members = group.ownIds.map((id) => byId.get(id)!)
    const today = new Date(DEMO_CLOCK_MS).toISOString().slice(0, 10)
    return {
      ...group,
      ...standing(group.sourceIds),
      joined: group.joined.map((part) => ({ ...part, ...standing(part.sourceIds) })),
      panelChoice: members.every((one) => (one.panelChoice ?? null) === null) ? null
        : members.some((one) => one.panelChoice ?? shownByDefault(one.lastReportedDate, today)),
    }
  })
}

// ---- status panel choices -----------------------------------------------------------------------

function setPanelChoice(sourceId: string, payload: unknown, overlay: Overlay): { visible: boolean } {
  const body = payload as { visible: boolean }
  for (const id of groupOf(sourceId, overlay)) overlay.panelChoices.set(id, body.visible)
  return { visible: body.visible }
}

function clearPanelChoice(sourceId: string, overlay: Overlay): { visible: null } {
  // Stored as an explicit null, not deleted - see the Overlay interface's own comment on
  // `panelChoices` for why an absent key and a cleared one cannot be collapsed into each other.
  for (const id of groupOf(sourceId, overlay)) overlay.panelChoices.set(id, null)
  return { visible: null }
}

/** The sources a choice for this one holds for, by the list as it was last read. */
function groupOf(sourceId: string, overlay: Overlay): string[] {
  return overlay.sourceGroups.find((group) => group.sourceIds.includes(sourceId))?.ownIds ?? [sourceId]
}

interface OverlayStatusDevice { sourceId: string, choice: boolean | null, stale?: boolean, lastReportedDate?: string | null, [key: string]: unknown }
interface OverlayStatusConnection { problem: string | null, devices: OverlayStatusDevice[], [key: string]: unknown }
interface OverlayStatusPanel {
  connections: OverlayStatusConnection[]
  hiddenDevices: number
  problems: number
  [key: string]: unknown
}

/**
 * Applies every panel-choice write this session has made to the captured `/api/status` read.
 *
 * Hiding a device the capture already shows is the direction this can answer in full: the device
 * is dropped from its connection's own list, `hiddenDevices` grows by one for it, and `problems`
 * is recomputed from what is left (composeStatus's own formula - a connection with a problem plus
 * every visible, stale device - recomputed rather than decremented ad hoc, so a later change to
 * that formula in packages/core cannot quietly drift the two apart).
 *
 * Showing a device the capture already counted as hidden cannot be answered the same way:
 * composeStatus's own doc comment says `hiddenDevices` is a count, never a list, so there is no
 * name or lastReportedDate recorded anywhere in this response for a device that was never in it to
 * begin with - the same fidelity limit `clearSourceAlias` above documents for a cleared alias
 * whose fallback name this overlay was never told either. A visitor who un-hides an
 * already-hidden device sees the choice recorded (a future capture that includes the device would
 * honour it), but the row itself does not appear and `hiddenDevices` does not fall, rather than
 * this module guessing whether the count it cannot itself verify still applies.
 *
 * Always recomposed from the untouched captured `body`, never from a previous call's own answer:
 * every device this function has not this time filtered out is exactly the device the capture
 * itself carried, so a choice reversed later (hide, then show again) needs nothing undone here -
 * the next read starts over from the same source of truth every other read does.
 *
 * Two devices this session joined are one line, as on the server: under the connection that brought
 * the last day in, called what the row is called, and quiet only when both are.
 *
 * Every device field this does not rewrite is carried as captured, which is how a stale device's
 * `metrics` (what it stopped sending, listed under its row in the panel) reaches the demo: the
 * capture records the real server's answer, and the clone keeps it.
 */
function composeStatusPanel(body: unknown, overlay: Overlay): unknown {
  if (overlay.panelChoices.size === 0 && overlay.joins.size === 0) return body
  // After a join the panel and the list are asked for together, and the panel can be the first.
  if (overlay.recordedSources !== null) composeSources(overlay.recordedSources, overlay)
  const clone = structuredClone(body) as OverlayStatusPanel
  for (const group of overlay.sourceGroups.filter((one) => one.joined.length > 0)) {
    const lines = clone.connections.flatMap((connection) => connection.devices)
      .filter((device) => group.sourceIds.includes(device.sourceId))
    if (lines.length === 0) continue
    const latest = lines.reduce((best, one) => ((one.lastReportedDate ?? '') > (best.lastReportedDate ?? '') ? one : best))
    for (const connection of clone.connections) {
      connection.devices = connection.devices.filter((device) => device === latest || !lines.includes(device))
    }
    latest.name = group.name
    latest.defaultName = group.alias === null ? group.defaultName : null
    latest.stale = lines.every((line) => line.stale === true)
    if (!latest.stale) latest.metrics = []
  }
  let hiddenDelta = 0
  for (const connection of clone.connections) {
    connection.devices = connection.devices.filter((device) => {
      const choice = overlay.panelChoices.get(groupOf(device.sourceId, overlay)[0]!)
      if (choice === undefined) return true
      device.choice = choice
      if (choice === false) { hiddenDelta += 1; return false }
      return true
    })
  }
  clone.hiddenDevices += hiddenDelta
  clone.problems = clone.connections.reduce((total, connection) => {
    const connectionProblem = connection.problem !== null ? 1 : 0
    const staleDevices = connection.devices.filter((device) => device.stale === true).length
    return total + connectionProblem + staleDevices
  }, 0)
  return clone
}
