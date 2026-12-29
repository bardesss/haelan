import { createHash } from 'node:crypto'
import { catalogueExercise } from './catalogue.ts'

/**
 * openGym's document to the workouts of Haelan's connector API.
 *
 * The shapes read here are those of openGym 1.4.7 (frontend/src/types/model.ts). Every field is
 * checked before use: a document can hold rows of much older versions and of imports.
 */

export interface ConnectSet {
  set: number
  kg?: number
  reps?: number
  seconds?: number
  side?: 'left' | 'right'
  kind?: 'warmup' | 'drop'
  rpe?: number
  rir?: number
}

export interface ConnectExercise { name: string, externalId: string, note?: string, sets: ConnectSet[] }

export interface ConnectWorkout {
  id: string
  startedAt: string
  endedAt: string
  type: 'STRENGTH_TRAINING'
  title?: string
  exercises: ConnectExercise[]
}

export interface Translation {
  workouts: ConnectWorkout[]
  /** The ids of every workout in the document, also of those that cannot be sent. */
  present: Set<string>
  /** Workouts that are not sent, by reason. */
  withoutTimes: number
  withoutSets: number
  withoutId: number
  /** Sets that hold metres and neither reps nor seconds. Haelan has no field for them. */
  distanceSets: number
  /** Ids that neither the catalogue nor the profile can name. */
  unknownExercises: Set<string>
}

type Row = Record<string, unknown>

const LB_IN_KG = 0.45359237
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : [])
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const above0 = (value: unknown): number | null => { const found = number(value); return found !== null && found > 0 ? found : null }
const within = (value: unknown, max: number): number | null => { const found = number(value); return found !== null && found >= 0 && found <= max ? found : null }

/** Milliseconds up to the year 9999. Past that a date throws, and one workout would stop all of them. */
const momentOf = (value: unknown): number | null => { const found = above0(value); return found !== null && found < 253_370_000_000_000 ? found : null }

/** Text as Haelan accepts it, or null: no NUL, no half of a character that was cut in two, not empty. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  return value.replaceAll('\0', '').trim().slice(0, max).replace(/\p{Surrogate}/gu, '').trim() || null
}

/** The id as it is, or a hash of one that Haelan would refuse. The same id always gives the same answer. */
function workoutId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const id = String(value)
  if (id === '') return null
  return /^[A-Za-z0-9._:-]{1,100}$/.test(id) ? id : `x-${createHash('sha256').update(id).digest('hex').slice(0, 32)}`
}

const formats = new Map<string, Intl.DateTimeFormat>()

/** Throws a RangeError for a zone that does not exist. */
function formatOf(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone)
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    formats.set(timeZone, format)
  }
  return format
}

/** A moment on the clock of a time zone, with its offset: 2026-12-28T18:30:00+01:00. */
export function timeWithOffset(ms: number, timeZone: string): string {
  const name = formatOf(timeZone).formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value ?? ''
  const [, sign = '+', hours = '00', minutes = '00'] = /([+-])(\d{2}):(\d{2})/.exec(name) ?? []
  const offsetMs = (Number(hours) * 60 + Number(minutes)) * 60_000 * (sign === '-' ? -1 : 1)
  return `${new Date(ms + offsetMs).toISOString().slice(0, 19)}${sign}${hours}:${minutes}`
}

/** The zone the workout was done in. Only newer versions of openGym store it. */
function zoneOf(workout: Row, otherwise: string): string {
  if (typeof workout.tz !== 'string' || workout.tz === '') return otherwise
  try {
    formatOf(workout.tz)
    return workout.tz
  } catch {
    return otherwise
  }
}

function isWarmup(set: Row): boolean {
  if (set.phase != null && set.phase !== '') return /^warm[-_]?up$/i.test(String(set.phase).trim())
  return set.warmup === true
}

type Mode = 'reps' | 'time' | 'cardio' | 'distance'

/** openGym's own rule (modeOf in frontend/src/lib/history/modes.ts). */
function modeOf(target: Row, isCardio: boolean): Mode {
  const { mode } = target
  if (mode === 'reps' || mode === 'time' || mode === 'cardio' || mode === 'distance') return mode
  return target.min != null || target.speed != null || isCardio ? 'cardio' : 'reps'
}

/** openGym's own rule (assistedShape in frontend/src/lib/exercises.ts): the mark, else the name of a machine. */
const isAssisted = ({ assisted, eq, n }: Row): boolean =>
  (typeof assisted === 'boolean' ? assisted : eq === 'leverage machine' && /\bassist(ed)?\b/i.test(String(n)))

interface Known { externalId: string, name: string, assisted: boolean, cardio: boolean }

function exerciseOf(id: string, own: Map<string, Row>, unknown: Set<string>): Known {
  const custom = own.get(id)
  const listed = catalogueExercise(id)
  const externalId = text(listed?.id ?? id, 200) ?? 'unknown'
  if (custom === undefined && listed === null) unknown.add(externalId)
  const name = text(custom?.n, 200) ?? listed?.name ?? externalId
  return {
    externalId, name,
    assisted: custom === undefined ? listed?.assisted ?? false : isAssisted(custom),
    cardio: custom === undefined ? listed?.cardio ?? false : custom.bp === 'cardio',
  }
}

interface SetReader { mode: Mode, assisted: boolean, kgPerUnit: number }
interface ReadSet { set: ConnectSet, helpKg: number | null }

/** One set, or one side of it, with a row for each of its weight drops after it. */
function readSet(row: Row, whole: Row, at: Pick<ConnectSet, 'set' | 'side'>, reader: SetReader): ReadSet[] {
  // Both marks are on the whole set, also when left and right have rows of their own.
  const warmup = isWarmup(whole), toFailure = whole.failure === true
  const read = (weight: unknown, reps: unknown, seconds: unknown, more: Partial<ConnectSet>): ReadSet[] => {
    // openGym writes 0 where nothing was entered, and for body weight.
    const load = above0(weight)
    const kg = load === null ? null : Math.round(load * reader.kgPerUnit * 100) / 100
    const time = above0(seconds)
    // 0 reps beside nothing else is a lift that failed. It is that only where reps are counted.
    const count = above0(reps) ?? (time === null && reader.mode === 'reps' ? number(reps) : null)
    if (count === null && time === null) return []
    return [{
      helpKg: reader.assisted ? kg : null,
      set: {
        ...at,
        // The weight on an assistance machine is what it takes off: sent as kg, the easiest set would be the best.
        ...(kg !== null && !reader.assisted && { kg }),
        ...(count !== null && { reps: Math.round(count) }),
        ...(time !== null && { seconds: time }),
        ...more,
      },
    }]
  }
  const rpe = within(row.rpe, 10)
  // A set to failure that was not rated is RIR 0, as openGym reads it.
  const rir = within(row.rir, 20) ?? (toFailure && !warmup && rpe === null ? 0 : null)
  // The bursts of a rest-pause set are not read: its reps are already their total.
  const drops = row.type === 'dropset' ? rows(row.drops) : []
  return [
    ...read(row.w, row.r, row.sec, {
      ...(warmup && { kind: 'warmup' as const }), ...(rpe !== null && { rpe }), ...(rir !== null && { rir }),
    }),
    ...drops.flatMap((drop) => read(drop.w, drop.r, null, { kind: warmup ? 'warmup' : 'drop' })),
  ]
}

const SIDES = { L: 'left', R: 'right' } as const
const sideOf = (row: Row | undefined): 'left' | 'right' | null =>
  (row?.side === 'L' || row?.side === 'R' ? SIDES[row.side] : null)

/** The sets of one exercise that were ticked as done, numbered as they were listed. */
function readSets(sets: Row[], reader: SetReader): { read: ReadSet[], distanceSets: number } {
  const read: ReadSet[] = []
  let distanceSets = 0
  let numbered = 0
  const add = (row: Row, whole: Row, side: 'left' | 'right' | null) => {
    if (row.done !== true) return
    const found = readSet(row, whole, { set: numbered, ...(side !== null && { side }) }, reader)
    if (found.length === 0 && above0(row.m) !== null) distanceSets++
    read.push(...found)
  }
  sets.forEach((row, at) => {
    // A hold per side is a row for the left and then one for the right. Only that pair is one set.
    const previous = sets[at - 1]
    const pairsUp = sideOf(row) === 'right' && sideOf(previous) === 'left' && isWarmup(row) === isWarmup(previous!)
    if (!pairsUp) numbered++
    const sides = isRow(row.sides) ? row.sides : null
    if (sides !== null && isRow(sides.L) && isRow(sides.R)) {
      add(sides.L, row, 'left')
      add(sides.R, row, 'right')
    } else {
      add(row, row, sideOf(row))
    }
  })
  return { read, distanceSets }
}

/** Every workout of the document that can be sent. `timeZone` is for those that name none. */
export function translate(document: Row, timeZone: string): Translation {
  const own = new Map(rows(document.customEx).map((exercise) => [String(exercise.id), exercise]))
  const kgPerUnit = document.unit === 'lb' ? LB_IN_KG : 1
  const workouts = new Map<string, ConnectWorkout>()
  const result = {
    present: new Set<string>(), withoutTimes: 0, withoutSets: 0, withoutId: 0, distanceSets: 0, unknownExercises: new Set<string>(),
  }

  for (const workout of rows(document.workouts)) {
    const id = workoutId(workout.id)
    // Without one it could not be corrected or deleted later. Only very old records have none.
    if (id === null) {
      result.withoutId++
      continue
    }
    result.present.add(id)

    const start = momentOf(workout.start), end = momentOf(workout.end)
    // To the second, as they are sent. An import without a time has an end equal to its start.
    if (start === null || end === null || Math.floor(end / 1000) <= Math.floor(start / 1000)) {
      result.withoutTimes++
      continue
    }

    const exercises = rows(workout.entries).flatMap((entry): ConnectExercise[] => {
      const known = exerciseOf(String(entry.id), own, result.unknownExercises)
      const target = isRow(entry.target) ? entry.target : {}
      const mode = modeOf(target, known.cardio)
      if (mode === 'cardio') return []
      const assisted = typeof target.assisted === 'boolean' ? target.assisted : known.assisted
      const { read, distanceSets } = readSets(rows(entry.sets), { mode, assisted, kgPerUnit })
      result.distanceSets += distanceSets
      if (read.length === 0) return []
      const help = read.some(({ helpKg }) => helpKg !== null)
        ? `Assistance machine, kg of help per row: ${read.map(({ helpKg }) => helpKg ?? '-').join(', ')}`
        : null
      const note = text([help, text(entry.note, 2_000)].filter((part) => part !== null).join('\n'), 2_000)
      return [{ name: known.name, externalId: known.externalId, ...(note !== null && { note }), sets: read.map(({ set }) => set) }]
    })
    if (exercises.length === 0) {
      result.withoutSets++
      continue
    }

    const zone = zoneOf(workout, timeZone)
    const title = text(workout.name, 200)
    // By id, since a request that names one id twice is refused whole.
    workouts.set(id, {
      id, startedAt: timeWithOffset(start, zone), endedAt: timeWithOffset(end, zone), type: 'STRENGTH_TRAINING',
      ...(title !== null && { title }), exercises,
    })
  }
  return { workouts: [...workouts.values()], ...result }
}
