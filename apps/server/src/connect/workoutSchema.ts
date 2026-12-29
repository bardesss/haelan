import { z } from 'zod'
import { ConfigError, EXERCISE_TYPES } from '@haelan/core'
import type { ConnectorWorkout } from '@haelan/core'

/**
 * The format of a connected app's workouts, and what is refused about it.
 *
 * Strict throughout: a field nobody knows is a typo or a misunderstanding (`weight` for `kg`), and
 * ignoring it would lose the value without a word. The mapper behind it would also turn a side or
 * kind it does not know into "not known", so everything has to be decided here.
 */

const MAX_WORKOUTS = 200
const MAX_EXERCISES = 100
const MAX_SETS = 100
const DAY_MS = 86_400_000
/** An earlier start is a clock that was never set, or a time that was read wrong. */
const FIRST_DATE = '1980-01-01'

/** What a value of the wrong kind or size is told. Absent and null say so by themselves. */
const says = (text: string) => ({
  error: (issue: { input?: unknown }): string => {
    if (issue.input === undefined) return 'is missing'
    return issue.input === null ? 'must not be null, leave out a field that is not known' : text
  },
})

const number = (min: number, max: number) => {
  const rule = says(`must be a number from ${min} to ${max}`)
  return z.number(rule).min(min, rule).max(max, rule)
}

const whole = (min: number, max: number) => {
  const rule = says(`must be a whole number from ${min} to ${max}`)
  return z.number(rule).int(rule).min(min, rule).max(max, rule)
}

const NO_NUL = says('must not contain a NUL character')
const WELL_FORMED = says('contains half a character, such as an emoji cut in two (a lone surrogate)')

/**
 * Stored without the spaces around it, so that one of only spaces is empty. SQLite's own functions
 * stop at a NUL character, and half a character cannot be written as UTF-8, so it would not be read
 * back as it was sent.
 */
const text = (max: number) => {
  const rule = says(`must be text of 1 to ${max} characters`)
  return z.string(rule).trim().min(1, rule).max(max, rule)
    .refine((value) => !value.includes('\0'), NO_NUL)
    .refine((value) => !/\p{Surrogate}/u.test(value), WELL_FORMED)
}

const list = <T extends z.ZodType>(item: T, min: number, max: number, items: string) => {
  const rule = says(min === 0 ? `must be a list of at most ${max} ${items}` : `must be a list of ${min} to ${max} ${items}`)
  return z.array(item, rule).min(min, rule).max(max, rule)
}

const object = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape, says('must be an object'))

// The offset decides which day a workout is on, and Z does not say where the person was.
const TIME = says('must be a date and time with seconds and an offset, such as 2026-12-28T18:30:00+01:00 (UTC is +00:00, not Z)')
const TIME_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$/
const NO_SUCH_DATE = says('has a date that does not exist')
const NO_SUCH_TIME = says('has a time or offset that does not exist')
const OFFSET = says('must have an offset from -12:00 to +14:00')

/** No place on earth has an offset outside these. */
function isOffsetInUse(value: string): boolean {
  const [, sign, hours, minutes] = /([+-])(\d{2}):(\d{2})$/.exec(value) ?? []
  const offset = Number(hours) * 60 + Number(minutes)
  return offset <= (sign === '-' ? 12 : 14) * 60
}

// Each step only sees what the one before it let through, so its message says the one thing that is wrong.
const time = z.string(TIME).regex(TIME_SHAPE, TIME)
  .pipe(z.string().refine((value) => z.iso.date().safeParse(value.slice(0, 10)).success, NO_SUCH_DATE))
  .pipe(z.iso.datetime({ offset: true, ...NO_SUCH_TIME }).refine(isOffsetInUse, OFFSET))

const ID = says('must be 1 to 100 letters, digits, dots, dashes, underscores or colons')
const workoutId = z.string(ID).regex(/^[A-Za-z0-9._:-]{1,100}$/, ID)

const SECONDS = says('must be a number above 0, up to 86400')

const setSchema = object({
  set: whole(1, 1_000),
  kg: number(0, 2_000).optional(),
  reps: whole(0, 10_000).optional(),
  seconds: z.number(SECONDS).gt(0, SECONDS).max(86_400, SECONDS).optional(),
  side: z.enum(['left', 'right'], says('must be left or right')).optional(),
  kind: z.enum(['warmup', 'drop'], says('must be warmup or drop, and is left out for a work set')).optional(),
  rpe: number(0, 10).optional(),
  rir: number(0, 20).optional(),
}).refine((set) => set.reps !== undefined || set.seconds !== undefined, says('needs reps, seconds or both'))

const exerciseSchema = object({
  name: text(200),
  externalId: text(200).optional(),
  muscles: list(text(50), 0, 20, 'muscles').optional(),
  note: text(2_000).optional(),
  sets: list(setSchema, 1, MAX_SETS, 'sets'),
})

const workoutSchema = object({
  id: workoutId,
  startedAt: time,
  endedAt: time,
  type: z.string(says('must be text')).refine((type) => EXERCISE_TYPES.includes(type), {
    error: () => `must be one of ${EXERCISE_TYPES.join(', ')}`,
  }).optional(),
  title: text(200).optional(),
  exercises: list(exerciseSchema, 0, MAX_EXERCISES, 'exercises').optional(),
})

// The workouts themselves are read one by one, so that a message can name the one it is about.
const requestSchema = object({ workouts: list(z.unknown(), 0, MAX_WORKOUTS, 'workouts') })

/** The workouts of a request body, or a ConfigError that names the workout and the field. */
export function parseWorkouts(body: unknown, nowMs: number): ConnectorWorkout[] {
  const request = requestSchema.safeParse(body)
  if (!request.success) throw new ConfigError(problemOf(request.error, 'the body'))

  const places = new Map<string, number>()
  return request.data.workouts.map((sent, at) => {
    const id = workoutId.safeParse((sent as { id?: unknown } | null)?.id)
    const which = `workouts[${at}]${id.success ? ` (${id.data})` : ''}`
    const parsed = workoutSchema.safeParse(sent)
    if (!parsed.success) throw new ConfigError(`${which}: ${problemOf(parsed.error, 'the workout')}`)
    const workout = parsed.data
    const problem = timeProblemOf(workout, nowMs)
    if (problem !== null) throw new ConfigError(`${which}: ${problem}`)
    const earlier = places.get(workout.id)
    // Which of the two would stay is not something to guess.
    if (earlier !== undefined) throw new ConfigError(`${which}: id is already used by workouts[${earlier}] of this request`)
    places.set(workout.id, at)
    return workout
  })
}

/** The id of a workout in a path, by the same rule as in a body. */
export function parseWorkoutId(id: string): string {
  const parsed = workoutId.safeParse(id)
  if (!parsed.success) throw new ConfigError(`id ${parsed.error.issues[0]!.message}`)
  return parsed.data
}

/** One very long session, or one from a clock that is years ahead, would take in or outrank every other. */
function timeProblemOf(workout: { startedAt: string, endedAt: string }, nowMs: number): string | null {
  const startMs = Date.parse(workout.startedAt), endMs = Date.parse(workout.endedAt)
  if (endMs <= startMs) return 'endedAt must be after startedAt'
  if (endMs - startMs > DAY_MS) return 'endedAt must be at most 24 hours after startedAt'
  if (workout.startedAt < FIRST_DATE) return `startedAt must not be before ${FIRST_DATE}`
  if (startMs - nowMs > DAY_MS) return 'startedAt is more than 24 hours ahead of the clock of this server'
  return null
}

/** The first problem alone, with its field: `exercises[0].sets[2].reps must be ...`. */
function problemOf(error: z.ZodError, itself: string): string {
  const issue = error.issues[0]!
  const unknown = issue.code === 'unrecognized_keys' ? issue.keys[0]! : null
  const field = [...issue.path, ...(unknown === null ? [] : [shortened(unknown)])]
    .reduce<string>((path, part) => (typeof part === 'number' ? `${path}[${part}]` : `${path}${path === '' ? '' : '.'}${String(part)}`), '')
  return `${field === '' ? itself : field} ${unknown === null ? issue.message : 'is not a known field'}`
}

/** The name of an unknown field is the one thing from the request that a message repeats. */
const shortened = (name: string): string => (name.length > 40 ? `${name.slice(0, 40)}...` : name)
